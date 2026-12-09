// Browser smoke test of the login and home screens against a fake Supabase.
// Needs Playwright with Chromium (not a project dependency):
//   npm run build -- --mode test && NODE_PATH=$(npm root -g) node tests/ui/smoke.mjs
// The test build points at http://supabase.test (see .env.test); every request
// to it is answered here, so no real project or network is needed.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

// require() so a globally installed Playwright is found through NODE_PATH.
const { chromium } = createRequire(import.meta.url)('playwright');

const DIST = fileURLToPath(new URL('../../dist/', import.meta.url));
const API = 'http://supabase.test';
const SHOTS = process.env.SHOTS_DIR;

const people = {
  'ana@scoala.test':    { id: '00000000-0000-4000-8000-00000000000b', full_name: 'Ana Popescu',    role: 'profesor', active: true },
  'andrei@scoala.test': { id: '00000000-0000-4000-8000-00000000000a', full_name: 'Andrei Admin',   role: 'admin',    active: true },
  'fost@scoala.test':   { id: '00000000-0000-4000-8000-00000000000f', full_name: 'Fost Profesor',  role: 'profesor', active: false },
};
for (const [email, p] of Object.entries(people)) p.email = email;

// ---------- static server for dist/ ----------
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = createServer(async (req, res) => {
  const path = req.url.split('?')[0];
  try {
    const body = await readFile(join(DIST, path === '/' ? 'index.html' : path));
    res.writeHead(200, { 'Content-Type': types[extname(path)] ?? 'text/html' }).end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const SITE = `http://127.0.0.1:${server.address().port}/`;

// ---------- fake Supabase ----------
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
function session(person) {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  return {
    access_token: `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: person.id, email: person.email, role: 'authenticated', exp })}.sig`,
    token_type: 'bearer', expires_in: 3600, expires_at: exp, refresh_token: 'refresh',
    user: { id: person.id, email: person.email, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {} },
  };
}
function whoFrom(request) {
  const token = (request.headers().authorization ?? '').replace('Bearer ', '');
  try {
    const sub = JSON.parse(Buffer.from(token.split('.')[1], 'base64url')).sub;
    return Object.values(people).find((p) => p.id === sub);
  } catch { return undefined; }
}

const calls = [];
const functionCalls = [];
async function fakeSupabase(route) {
  const request = route.request();
  const url = new URL(request.url());
  const json = (status, body) => route.fulfill({
    status, contentType: 'application/json', body: JSON.stringify(body),
    headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' },
  });
  if (request.method() === 'OPTIONS') return json(200, {});
  const body = request.postDataJSON?.() ?? null;
  calls.push(`${request.method()} ${url.pathname}`);

  if (url.pathname === '/auth/v1/token') {
    const person = people[body.email];
    if (!person || body.password !== 'parola-buna') {
      return json(400, { code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' });
    }
    return json(200, session(person));
  }
  if (url.pathname === '/auth/v1/user' && request.method() === 'PUT') {
    const p = whoFrom(request);
    return json(200, { id: p.id, email: p.email, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {} });
  }
  if (url.pathname === '/auth/v1/logout') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*' } });

  if (url.pathname === '/rest/v1/profiles') {
    const me = whoFrom(request);
    const single = (request.headers().accept ?? '').includes('vnd.pgrst.object');
    if (url.searchParams.get('id')) {
      const row = Object.values(people).find((p) => `eq.${p.id}` === url.searchParams.get('id'));
      return single ? json(200, row) : json(200, row ? [row] : []);
    }
    return json(200, me?.role === 'admin' ? Object.values(people) : [me]);
  }
  if (url.pathname === '/rest/v1/borrowing_items') {
    const me = whoFrom(request);
    if (me?.email !== 'ana@scoala.test') return json(200, []);
    return json(200, [
      { id: 1, condition_out: 'bună', unit: { inventory_code: 'SONCAM1' }, model: { name: 'Sony FX30' },
        borrowing: { created_at: '2026-12-08T09:15:00Z', teacher_id: me.id } },
      { id: 2, condition_out: 'bună', unit: { inventory_code: 'MANTRE2' }, model: { name: 'Manfrotto 290' },
        borrowing: { created_at: '2026-12-08T09:15:00Z', teacher_id: me.id } },
    ]);
  }
  if (url.pathname === '/functions/v1/admin-users') {
    functionCalls.push(body);
    if (body.action === 'create' && body.email === 'exista@scoala.test') {
      return json(409, { error: 'Există deja un cont cu această adresă de email.' });
    }
    return json(200, { message: 'ok' });
  }
  return json(404, { message: `not faked: ${url.pathname}` });
}

// ---------- the checks ----------
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ro-RO' });
await context.route(`${API}/**`, fakeSupabase);
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
if (process.env.DEBUG) { page.on('console', (m) => console.log('  [console]', m.text())); page.on('framenavigated', (f) => f === page.mainFrame() && console.log('  [url]', f.url())); }

let passed = 0;
async function check(label, fn) {
  try {
    await fn();
    passed++;
    console.log(`ok: ${label}`);
  } catch (e) {
    console.error(`FAILED: ${label}\n  ${e.message.split('\n')[0]}`);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/failed.png` });
    await browser.close(); server.close();
    process.exit(1);
  }
}
const shot = async (name) => SHOTS && page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
const text = () => page.locator('#app').innerText();
async function expectText(needle) {
  await page.waitForFunction((n) => document.querySelector('#app')?.innerText.includes(n), needle, { timeout: 5000 })
    .catch(async () => { throw new Error(`"${needle}" not on page. Page says: ${(await text()).slice(0, 300)}`); });
}
async function login(email, password = 'parola-buna') {
  await page.goto(`${SITE}#/autentificare`);
  await page.getByRole('heading', { name: 'Autentificare' }).waitFor();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Parolă').fill(password);
  await page.getByRole('button', { name: 'Intră în cont' }).click();
}
async function logout() {
  await page.getByRole('button', { name: 'Ieșire' }).click();
  await page.waitForURL(/#\/autentificare/);
}

await check('a visitor is sent to the login page', async () => {
  await page.goto(SITE);
  await page.waitForURL(/#\/autentificare/);
  await expectText('Autentificare');
  await shot('1-login');
});

await check('a wrong password shows a Romanian error', async () => {
  await login('ana@scoala.test', 'gresit');
  await expectText('Email sau parolă greșită.');
});

await check('a teacher sees the two buttons and her items out, no admin buttons', async () => {
  await login('ana@scoala.test');
  await expectText('Bună, Ana!');
  await expectText('SONCAM1');
  await expectText('Manfrotto 290');
  const t = await text();
  if (!t.includes('Luare în inventar') || !t.includes('Returnare')) throw new Error('main buttons missing');
  if (t.includes('Istoric') || t.includes('Profesori')) throw new Error('admin buttons shown to a teacher');
  await shot('2-home-teacher');
});

await check('a teacher who opens #/profesori is sent home', async () => {
  await page.goto(`${SITE}#/profesori`);
  await page.waitForURL(/#\/$/);
  await expectText('Bună, Ana!');
});

await check('the borrow button leads to its (placeholder) screen', async () => {
  await page.getByRole('link', { name: /Luare în inventar/ }).click();
  await expectText('va fi disponibilă în curând');
});

await check('Ieșire logs out', async () => {
  await logout();
  await page.goto(SITE);
  await page.waitForURL(/#\/autentificare/);
});

await check('the admin also sees Istoric, Echipamente and Profesori', async () => {
  await login('andrei@scoala.test');
  await expectText('Bună, Andrei!');
  await expectText('Nu aveți niciun echipament împrumutat.');
  for (const t of ['Istoric', 'Echipamente', 'Profesori']) {
    if (!(await text()).includes(t)) throw new Error(`${t} missing`);
  }
  await shot('3-home-admin');
});

await check('Profesori lists accounts and marks the inactive one', async () => {
  await page.getByRole('link', { name: 'Profesori' }).click();
  await page.getByRole('heading', { name: 'Profesori' }).waitFor();
  await expectText('Ana Popescu');
  await expectText('dezactivat');
  await shot('4-profesori');
});

await check('creating a teacher sends name, email and the suggested password, then shows them once', async () => {
  functionCalls.length = 0;
  const suggested = await page.getByLabel('Parolă de început').inputValue();
  if (!/^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/.test(suggested)) throw new Error(`odd suggestion: ${suggested}`);
  await page.getByRole('button', { name: 'Alta' }).click();
  const password = await page.getByLabel('Parolă de început').inputValue();
  if (password === suggested) throw new Error('"Alta" did not change the password');
  await page.getByLabel('Nume complet').fill('  Maria   Ionescu ');
  await page.getByLabel('Email (folosit doar ca nume de utilizator)').fill('Maria@Scoala.test');
  await page.getByRole('button', { name: 'Creează contul' }).click();
  await expectText('Cont creat: Maria Ionescu');
  await expectText(password);
  const sent = functionCalls.at(-1);
  if (sent.action !== 'create' || sent.full_name !== 'Maria Ionescu' || sent.email !== 'maria@scoala.test' || sent.password !== password) {
    throw new Error(`unexpected request ${JSON.stringify(sent)}`);
  }
  await shot('5-account-created');
  await page.getByRole('button', { name: 'Am notat, ascunde' }).click();
  if ((await text()).includes(password)) throw new Error('password still on screen');
});

await check('an error from admin-users is shown as is', async () => {
  await page.getByLabel('Nume complet').fill('Cineva');
  await page.getByLabel('Email (folosit doar ca nume de utilizator)').fill('exista@scoala.test');
  await page.getByRole('button', { name: 'Creează contul' }).click();
  await expectText('Există deja un cont cu această adresă de email.');
});

await check('the admin gives a teacher a new password', async () => {
  page.once('dialog', (d) => d.accept('noua-parola-77'));
  await page.getByRole('listitem').filter({ hasText: 'Ana Popescu' }).getByRole('button', { name: 'Parolă nouă' }).click();
  await expectText('Parolă nouă: Ana Popescu');
  await expectText('noua-parola-77');
  const sent = functionCalls.at(-1);
  if (sent.action !== 'set_password' || sent.user_id !== people['ana@scoala.test'].id) {
    throw new Error(`unexpected request ${JSON.stringify(sent)}`);
  }
  await logout();
});

await check('the login page sends people to the admin for a forgotten password', async () => {
  await page.getByRole('heading', { name: 'Autentificare' }).waitFor();
  await expectText('Dacă ați uitat parola sau nu aveți cont, cereți-i una nouă.');
  if (await page.getByRole('link', { name: /uitat/ }).count()) throw new Error('old reset link still there');
});

await check('a deactivated account is turned back at login', async () => {
  await login('fost@scoala.test');
  await page.waitForURL(/motiv=inactiv/);
  await expectText('Contul este dezactivat');
});

await check('a teacher changes her own password', async () => {
  await login('ana@scoala.test');
  await expectText('Bună, Ana!');
  await page.getByRole('link', { name: 'Schimbă parola' }).click();
  await page.getByRole('heading', { name: 'Schimbă parola' }).waitFor();
  await page.getByLabel('Parola nouă (cel puțin 8 caractere)').fill('parola-mea-1');
  await page.getByLabel('Repetați parola').fill('alta-parola-2');
  await page.getByRole('button', { name: 'Salvează parola' }).click();
  await expectText('Cele două parole nu sunt la fel.');
  calls.length = 0;
  await page.getByLabel('Repetați parola').fill('parola-mea-1');
  await page.getByRole('button', { name: 'Salvează parola' }).click();
  await expectText('Parola a fost schimbată.');
  if (!calls.includes('PUT /auth/v1/user')) throw new Error('password not sent to Supabase');
  await shot('6-change-password');
});

await check('no JavaScript errors on any screen', async () => {
  if (errors.length) throw new Error(errors.join(' | '));
});

console.log(`All ${passed} UI checks passed.`);
await browser.close();
server.close();
