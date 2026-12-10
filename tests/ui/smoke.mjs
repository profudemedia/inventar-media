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
import { unzipSync, strFromU8 } from 'fflate';

// require() so a globally installed Playwright is found through NODE_PATH.
const { chromium } = createRequire(import.meta.url)('playwright');

const DIST = fileURLToPath(new URL('../../dist/', import.meta.url));
const API = 'http://supabase.test';
const SHOTS = process.env.SHOTS_DIR;

const people = {
  'ana@scoala.test':    { id: '00000000-0000-4000-8000-00000000000b', full_name: 'Ana Popescu',    role: 'profesor', active: true },
  'andrei@scoala.test': { id: '00000000-0000-4000-8000-00000000000a', full_name: 'Andrei Admin',   role: 'admin',    active: true },
  'fost@scoala.test':   { id: '00000000-0000-4000-8000-00000000000f', full_name: 'Fost Profesor',  role: 'profesor', active: false },
  'dana@scoala.test':  { id: '00000000-0000-4000-8000-0000000000d1', full_name: 'Dana Observator', role: 'observator', active: true },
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
const uploads = [];
const borrowCalls = [];
const returnCalls = [];

// A 1x1 PNG served for signed image links.
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

// Istoric fixture: two borrowings of SONCAM1 (one returned defect by the admin
// on Ștefan's behalf) and one MANTRE1 still out.
const ana = { id: '00000000-0000-4000-8000-00000000000b', full_name: 'Ana Popescu' };
const stefan = { id: '00000000-0000-4000-8000-00000000000c', full_name: 'Ștefan Ionescu' };
const camere = { id: 1, name: 'Camere video' };
const trepiede = { id: 3, name: 'Trepiede' };
const history = [
  { id: 13, condition_out: 'bună', condition_in: null, returned_at: null, damaged: false, return_notes: null, damage_photo_path: null,
    unit: { id: 301, inventory_code: 'MANTRE1', status: 'imprumutat' }, model: { name: 'Manfrotto 290', category: trepiede },
    borrowing: { id: 23, created_at: '2026-12-08T08:00:00Z', signature_path: `${ana.id}/c.png`, notes: null, teacher: ana },
    returner: null },
  { id: 12, condition_out: 'bună', condition_in: 'ecran crăpat', returned_at: '2026-12-06T12:00:00Z', damaged: true,
    return_notes: 'A căzut.', damage_photo_path: `${stefan.id}/1-SONCAM1.jpg`,
    unit: { id: 101, inventory_code: 'SONCAM1', status: 'in_service' }, model: { name: 'Sony FX30', category: camere },
    borrowing: { id: 22, created_at: '2026-12-05T09:30:00Z', signature_path: `${stefan.id}/b.png`, notes: 'Serbare', teacher: stefan },
    returner: { full_name: 'Andrei Admin' } },
  { id: 11, condition_out: 'bună', condition_in: 'bună', returned_at: '2026-12-01T14:00:00Z', damaged: false, return_notes: null,
    damage_photo_path: null,
    unit: { id: 101, inventory_code: 'SONCAM1', status: 'in_service' }, model: { name: 'Sony FX30', category: camere },
    borrowing: { id: 21, created_at: '2026-12-01T08:00:00Z', signature_path: `${ana.id}/a.png`, notes: null, teacher: ana },
    return_signature_path: `${ana.id}/retur-a.png`,
    returner: { full_name: 'Ana Popescu' } },
];
let borrowAnswer = null; // set to fake a database refusal

// A small available catalog. Lumini has a model but no free units, so it
// must not be offered; Canon has no free units either.
const catalog = {
  categories: [
    { id: 1, name: 'Camere video', sort_order: 1 },
    { id: 3, name: 'Trepiede', sort_order: 3 },
    { id: 4, name: 'Lumini', sort_order: 4 },
  ],
  models: [
    { id: 10, category_id: 1, name: 'Sony FX30', code_prefix: 'SONCAM', notes: null, retired: false },
    { id: 11, category_id: 1, name: 'Canon R50', code_prefix: null, notes: null, retired: false },
    { id: 12, category_id: 1, name: 'Canon XA10', code_prefix: 'CANXA', notes: null, retired: true },
    { id: 30, category_id: 3, name: 'Manfrotto 290', code_prefix: 'MANTRE', notes: 'cu cap fluid', retired: false },
    { id: 40, category_id: 4, name: 'Godox SL60W', code_prefix: 'GODLUM', notes: null, retired: false },
  ],
  units: [
    { id: 101, model_id: 10, inventory_code: 'SONCAM1', serial_number: '5012345', status: 'disponibil', current_condition: 'bună' },
    { id: 102, model_id: 10, inventory_code: 'SONCAM2', serial_number: null, status: 'disponibil', current_condition: null },
    { id: 110, model_id: 10, inventory_code: 'SONCAM10', serial_number: null, status: 'disponibil', current_condition: 'ecran zgâriat' },
    { id: 301, model_id: 30, inventory_code: 'MANTRE1', serial_number: 'cu cap', status: 'disponibil', current_condition: 'bună' },
    { id: 302, model_id: 30, inventory_code: 'MANTRE2', serial_number: null, status: 'imprumutat', current_condition: 'bună' },
    { id: 401, model_id: 40, inventory_code: 'GODLUM1', serial_number: null, status: 'in_service', current_condition: 'bec ars' },
  ],
};
const writes = []; // PATCH / POST / DELETE sent to tables
const profileWrites = [];
const rpcCalls = {}; // name -> [bodies]
const functionCalls = [];
async function fakeSupabase(route) {
  const request = route.request();
  const url = new URL(request.url());
  const json = (status, body) => route.fulfill({
    status, contentType: 'application/json', body: JSON.stringify(body),
    headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' },
  });
  if (request.method() === 'OPTIONS') return json(200, {});
  let body = null;
  try { body = request.postDataJSON(); } catch { /* not JSON, e.g. a file upload */ }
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

  if (url.pathname === '/rest/v1/profiles' && request.method() === 'PATCH') {
    profileWrites.push({ query: url.search, body });
    return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*' } });
  }
  if (url.pathname === '/rest/v1/profiles') {
    const me = whoFrom(request);
    const single = (request.headers().accept ?? '').includes('vnd.pgrst.object');
    if (url.searchParams.get('id')) {
      const row = Object.values(people).find((p) => `eq.${p.id}` === url.searchParams.get('id'));
      return single ? json(200, row) : json(200, row ? [row] : []);
    }
    return json(200, ['admin', 'observator'].includes(me?.role) ? Object.values(people) : [me]);
  }
  if (url.pathname === '/rest/v1/borrowing_items' && (url.searchParams.get('select') ?? '').includes('unit_id')) {
    const offset = Number((request.headers().range ?? '0-').split('-')[0]);
    return json(200, offset > 0 ? [] : [
      { id: 55, unit_id: 302, condition_out: 'bună', borrowing: { created_at: '2026-12-08T08:00:00Z', teacher: { full_name: 'Ana Popescu' } } },
    ]);
  }
  if (url.pathname === '/rest/v1/borrowing_items' && (url.searchParams.get('select') ?? '').includes('returner')) {
    const me = whoFrom(request);
    if (!['admin', 'observator'].includes(me?.role)) return json(200, []);
    const offset = Number((request.headers().range ?? '0-').split('-')[0]);
    return json(200, offset === 0 ? history : []);
  }
  if (url.pathname.startsWith('/storage/v1/object/sign/')) {
    if (request.method() === 'POST') {
      return json(200, { signedURL: `${url.pathname.replace('/storage/v1', '')}?token=t` });
    }
    return route.fulfill({ status: 200, contentType: 'image/png', body: PIXEL, headers: { 'access-control-allow-origin': '*' } });
  }
  if (url.pathname === '/rest/v1/borrowing_items') {
    const me = whoFrom(request);
    if (me?.email !== 'ana@scoala.test') return json(200, []);
    return json(200, [
      { id: 1, condition_out: 'bună', unit: { inventory_code: 'SONCAM1' }, model: { name: 'Sony FX30' },
        borrowing: { id: 7, created_at: '2026-12-08T09:15:00Z', teacher_id: me.id } },
      { id: 2, condition_out: 'bună', unit: { inventory_code: 'MANTRE2' }, model: { name: 'Manfrotto 290' },
        borrowing: { id: 7, created_at: '2026-12-08T09:15:00Z', teacher_id: me.id } },
      { id: 3, condition_out: 'fără husă', unit: { inventory_code: 'RODAUD1' }, model: { name: 'Rode Wireless GO II' },
        borrowing: { id: 8, created_at: '2026-12-09T07:30:00Z', teacher_id: me.id } },
    ]);
  }
  const table = url.pathname.match(/^\/rest\/v1\/(categories|models|units)$/)?.[1];
  if (table && request.method() !== 'GET') {
    writes.push({ method: request.method(), table, query: url.search, body });
    if (table === 'units' && request.method() === 'DELETE' && url.searchParams.get('id') === 'eq.101') {
      return json(409, { code: '23503', message: 'update or delete on table "units" violates foreign key constraint', details: null, hint: null });
    }
    return route.fulfill({ status: request.method() === 'POST' ? 201 : 204, headers: { 'access-control-allow-origin': '*' } });
  }
  if (table) {
    // Honour the two filters the borrowing screen uses.
    let rows = catalog[table];
    if (url.searchParams.get('status') === 'eq.disponibil') rows = rows.filter((r) => r.status === 'disponibil');
    if (url.searchParams.get('retired') === 'eq.false') rows = rows.filter((r) => !r.retired);
    const offset = Number((request.headers().range ?? '0-').split('-')[0]);
    return json(200, offset === 0 ? rows : []);
  }
  const rpc = url.pathname.match(/^\/rest\/v1\/rpc\/(import_units)$/)?.[1];
  if (rpc) {
    (rpcCalls[rpc] ??= []).push(body);
    return json(200, { categories: 1, models: 2, units: body.p_rows.length });
  }
  const upload = url.pathname.match(/^\/storage\/v1\/object\/(signatures|damage-photos)\/(.+)$/);
  if (upload) {
    const [, bucket, raw] = upload;
    const path = decodeURIComponent(raw);
    const bytes = request.postDataBuffer() ?? Buffer.alloc(0);
    uploads.push({ bucket, path, bytes: bytes.length, jpeg: bytes.includes(Buffer.from('image/jpeg')) });
    return json(200, { Key: `${bucket}/${path}`, Id: 'obj-1' });
  }
  if (url.pathname === '/rest/v1/rpc/return_items') {
    returnCalls.push(body);
    return json(200, body.p_items.length);
  }
  if (url.pathname === '/rest/v1/rpc/borrow_items') {
    borrowCalls.push(body);
    if (borrowAnswer) return json(400, borrowAnswer);
    return json(200, 42);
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

await check('the borrow button opens Luare în inventar', async () => {
  await page.getByRole('link', { name: /Luare în inventar/ }).click();
  await page.getByRole('heading', { name: 'Echipament 1' }).waitFor();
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

async function sign() {
  await page.locator('canvas.signature-canvas').scrollIntoViewIfNeeded();
  const box = await page.locator('canvas.signature-canvas').boundingBox();
  await page.mouse.move(box.x + 30, box.y + 120);
  await page.mouse.down();
  for (const [dx, dy] of [[60, -50], [120, 30], [180, -40], [240, 20]]) {
    await page.mouse.move(box.x + dx, box.y + 100 + dy, { steps: 5 });
  }
  await page.mouse.up();
}
// How much of the box the ink covers, as fractions of its width and height.
// The test signature is a zigzag spanning about half the box's height; a
// squashed or smeared signature covers much less.
async function inkSpan() {
  return page.locator('canvas.signature-canvas').evaluate((c) => {
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let top = c.height, bottom = -1, left = c.width, right = -1;
    for (let y = 0; y < c.height; y++) {
      for (let x = 0; x < c.width; x++) {
        if (d[(y * c.width + x) * 4 + 3] > 128) {
          top = Math.min(top, y); bottom = Math.max(bottom, y);
          left = Math.min(left, x); right = Math.max(right, x);
        }
      }
    }
    return bottom < 0 ? { w: 0, h: 0 } : { w: (right - left) / c.width, h: (bottom - top) / c.height };
  });
}
async function expectSignatureIntact(label) {
  const span = await inkSpan();
  if (span.h < 0.3 || span.w < 0.5) throw new Error(`${label}: signature damaged (${JSON.stringify(span)})`);
}
const optionsOf = (locator) => locator.locator('option').allTextContents();

await check('Luare în inventar offers only categories and models with free units', async () => {
  await page.goto(`${SITE}#/imprumut`);
  await page.getByRole('heading', { name: 'Luare în inventar' }).waitFor();
  const categories = await optionsOf(page.getByLabel('Categorie'));
  if (categories.join('|') !== '— alegeți categoria —|Camere video|Trepiede') throw new Error(`categories: ${categories}`);
  await page.getByLabel('Categorie').selectOption({ label: 'Camere video' });
  const models = await optionsOf(page.getByLabel('Model'));
  if (models.join('|') !== '— alegeți modelul —|Sony FX30 (3 disponibile)') throw new Error(`models: ${models}`);
  await shot('7-borrow-start');
});

await check('quantity lists 1..available and adds one inventory-number dropdown per piece', async () => {
  await page.getByLabel('Model').selectOption({ label: 'Sony FX30 (3 disponibile)' });
  const quantities = await optionsOf(page.getByLabel('Cantitate'));
  if (quantities.join('|') !== '1|2|3') throw new Error(`quantities: ${quantities}`);
  await page.getByLabel('Cantitate').selectOption('2');
  await page.getByLabel('Nr. inventar — bucata 1').waitFor();
  const codes = await optionsOf(page.getByLabel('Nr. inventar — bucata 1'));
  if (codes.slice(1).join('|') !== 'SONCAM1 · 5012345|SONCAM2|SONCAM10') {
    throw new Error(`codes in natural order, with the serie when there is one: ${codes}`);
  }
});

await check('a chosen unit disappears from the other dropdowns; condition is pre-filled', async () => {
  await page.getByLabel('Nr. inventar — bucata 1').selectOption({ label: 'SONCAM10' });
  const condition = await page.getByLabel('Starea la preluare — bucata 1').inputValue();
  if (condition !== 'ecran zgâriat') throw new Error(`condition: ${condition}`);
  const codes = await optionsOf(page.getByLabel('Nr. inventar — bucata 2'));
  if (codes.includes('SONCAM10')) throw new Error('SONCAM10 offered twice');
});

await check('Continuă refuses an unfinished line', async () => {
  await page.getByRole('button', { name: 'Continuă' }).click();
  await expectText('Echipamentul 1: alegeți numărul de inventar al fiecărei bucăți.');
  await page.getByLabel('Nr. inventar — bucata 2').selectOption({ label: 'SONCAM2' });
  await page.getByRole('button', { name: 'Continuă' }).click();
  await expectText('Echipamentul 1: completați starea la preluare.');
  await page.getByLabel('Starea la preluare — bucata 2').fill('bună, fără card');
});

await check('a second line: Camere video now shows only the units left', async () => {
  await page.getByRole('button', { name: '+ Adaugă alt echipament' }).click();
  await page.getByRole('heading', { name: 'Echipament 2' }).waitFor();
  await page.getByLabel('Categorie').nth(1).selectOption({ label: 'Camere video' });
  const models = await optionsOf(page.getByLabel('Model').nth(1));
  if (!models.includes('Sony FX30 (1 disponibil)')) throw new Error(`models: ${models}`);
  await page.getByLabel('Categorie').nth(1).selectOption({ label: 'Trepiede' });
  await page.getByLabel('Model').nth(1).selectOption({ label: 'Manfrotto 290 (1 disponibil)' });
  await page.getByLabel('Nr. inventar').nth(2).selectOption({ label: 'MANTRE1 · cu cap' });
  await shot('8-borrow-two-lines');
});

await check('review shows the teacher, the date and every piece; confirm waits for a signature', async () => {
  await page.getByRole('button', { name: 'Continuă' }).click();
  await page.getByRole('heading', { name: 'Verificați înainte de semnare' }).waitFor();
  for (const t of ['Ana Popescu', 'SONCAM10', 'SONCAM2', 'MANTRE1', 'Stare: bună, fără card', 'Data și ora']) await expectText(t);
  await expectText('Manfrotto 290 cu cap'); // model + serie in the review list
  if (!(await page.getByRole('button', { name: 'Confirmă împrumutul' }).isDisabled())) throw new Error('confirm enabled before signing');
  await sign();
  if (await page.getByRole('button', { name: 'Confirmă împrumutul' }).isDisabled()) throw new Error('confirm still disabled after signing');
  // Rotating the phone (or a scrollbar appearing) must not wipe the signature.
  await page.setViewportSize({ width: 360, height: 844 });
  await page.waitForTimeout(200);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(200);
  await expectSignatureIntact('after rotating');
  await page.getByLabel('Observații (opțional)').fill('Pentru filmarea de la serbare');
  await shot('9-borrow-review');
});

await check('a refusal from the database is shown with a way to reload', async () => {
  borrowAnswer = { code: 'P0001', message: 'Nu mai sunt disponibile: SONCAM2. Reîncărcați pagina și alegeți din nou.', details: null, hint: null };
  await page.getByRole('button', { name: 'Confirmă împrumutul' }).click();
  await expectText('Nu mai sunt disponibile: SONCAM2.');
  await page.getByRole('button', { name: 'Reîncarcă lista de echipamente' }).waitFor();
  borrowAnswer = null;
});

await check('confirming uploads the signature, then records the borrowing', async () => {
  uploads.length = 0;
  borrowCalls.length = 0;
  await page.getByRole('button', { name: 'Confirmă împrumutul' }).click();
  await expectText('Împrumut înregistrat');
  const up = uploads.at(-1);
  if (!up || !up.path.startsWith(`${people['ana@scoala.test'].id}/`) || !up.path.endsWith('.png') || up.bytes < 500) {
    throw new Error(`upload: ${JSON.stringify(up)}`);
  }
  const call = borrowCalls.at(-1);
  const sent = JSON.stringify(call.p_items);
  const expected = JSON.stringify([
    { unit_id: 110, condition_out: 'ecran zgâriat' },
    { unit_id: 102, condition_out: 'bună, fără card' },
    { unit_id: 301, condition_out: 'bună' },
  ]);
  if (sent !== expected) throw new Error(`items: ${sent}`);
  if (call.p_signature_path !== up.path) throw new Error('signature path differs from the upload');
  if (call.p_notes !== 'Pentru filmarea de la serbare') throw new Error(`notes: ${call.p_notes}`);
  await shot('10-borrow-done');
});

await check('Alt împrumut starts a fresh, empty borrowing', async () => {
  await page.getByRole('link', { name: 'Alt împrumut' }).click();
  await page.getByRole('heading', { name: 'Echipament 1' }).waitFor();
  if (await page.getByLabel('Model').count()) throw new Error('old choices still there');
});

await check('Returnare lists the items out, grouped by borrowing, nothing ticked yet', async () => {
  await page.goto(`${SITE}#/`);
  await expectText('Bună, Ana!');
  await page.getByRole('link', { name: 'Returnează' }).click();
  await page.getByRole('heading', { name: 'Returnare' }).waitFor();
  const groups = await page.getByRole('heading', { name: /^Împrumut din/ }).count();
  if (groups !== 2) throw new Error(`groups: ${groups}`);
  const submit = page.getByRole('button', { name: 'Alegeți ce returnați' });
  if (!(await submit.isDisabled())) throw new Error('submit enabled with nothing ticked');
});

await check('Bifează tot ticks everything; an empty condition is refused', async () => {
  await page.getByRole('button', { name: 'Bifează tot' }).click();
  if (!(await page.getByRole('button', { name: 'Returnează 3 echipamente' }).isDisabled())) {
    throw new Error('return enabled before signing');
  }
  await sign();
  await page.getByRole('button', { name: 'Returnează 3 echipamente' }).click();
  await expectText('SONCAM1: completați starea la returnare.');
});

await check('a defect item needs a description, and takes a photo', async () => {
  await page.getByRole('button', { name: 'La fel ca la preluare („bună”)' }).first().click();
  await page.locator('li', { hasText: 'RODAUD1' }).getByRole('checkbox').first().uncheck();
  await page.getByRole('button', { name: 'Returnează 2 echipamente' }).waitFor();
  const mantre = page.locator('li', { hasText: 'MANTRE2' });
  await mantre.getByLabel('Starea la returnare').fill('picior îndoit');
  await mantre.getByLabel('Are un defect și trebuie verificat (merge în service)').check();
  await page.getByRole('button', { name: 'Returnează 2 echipamente' }).click();
  await expectText('MANTRE2: descrieți pe scurt defectul la Observații.');
  await mantre.getByLabel('Observații (descrieți defectul)').fill('A căzut de pe masă.');
  // A real 2000x1500 photo, made in the browser.
  const png = Buffer.from(await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 2000; c.height = 1500;
    const g = c.getContext('2d');
    for (let i = 0; i < 400; i++) { g.fillStyle = `hsl(${i * 7},70%,50%)`; g.fillRect((i * 97) % 2000, (i * 53) % 1500, 120, 90); }
    return c.toDataURL('image/png').split(',')[1];
  }), 'base64');
  await mantre.getByLabel('Fotografie MANTRE2').setInputFiles({ name: 'poza.png', mimeType: 'image/png', buffer: png });
  await mantre.getByRole('img', { name: 'Fotografie MANTRE2' }).waitFor();
  // Ticking another item redraws the form: the signature must survive.
  await page.locator('li', { hasText: 'RODAUD1' }).getByRole('checkbox').first().check();
  await page.locator('li', { hasText: 'RODAUD1' }).getByRole('checkbox').first().uncheck();
  if (await page.getByRole('button', { name: 'Returnează 2 echipamente' }).isDisabled()) {
    throw new Error('signature lost when the form was redrawn');
  }
  await expectSignatureIntact('after the form was redrawn');
  await mantre.getByText('Schimbă fotografia').waitFor();
  await shot('11-return-form');
});

await check('returning uploads a compressed photo, then records both items in one call', async () => {
  uploads.length = 0;
  returnCalls.length = 0;
  await page.getByRole('button', { name: 'Returnează 2 echipamente' }).click();
  await expectText('Returnare înregistrată');
  const up = uploads.find((u) => u.bucket === 'damage-photos');
  const sig = uploads.find((u) => u.bucket === 'signatures');
  if (uploads.length !== 2 || !up || !up.path.startsWith(`${people['ana@scoala.test'].id}/`)
      || !up.path.endsWith('-MANTRE2.jpg') || !up.jpeg) {
    throw new Error(`uploads: ${JSON.stringify(uploads)}`);
  }
  if (!sig || !sig.path.startsWith(`${people['ana@scoala.test'].id}/`) || !sig.path.includes('-retur-') || sig.bytes < 500) {
    throw new Error(`signature upload: ${JSON.stringify(sig)}`);
  }
  if (returnCalls.at(-1).p_signature_path !== sig.path) throw new Error('return_items did not get the signature path');
  const lines = returnCalls.at(-1).p_items;
  const expected = [
    { borrowing_item_id: 1, condition_in: 'bună', damaged: false, return_notes: null, damage_photo_path: null },
    { borrowing_item_id: 2, condition_in: 'picior îndoit', damaged: true, return_notes: 'A căzut de pe masă.', damage_photo_path: up.path },
  ];
  if (JSON.stringify(lines) !== JSON.stringify(expected)) throw new Error(`lines: ${JSON.stringify(lines)}`);
  await expectText('picior îndoit — trimis în service');
  await expectText('bună — din nou disponibil');
  await shot('12-return-done');
});

const groupTitles = () => page.locator('.history-group h2').allInnerTexts();
const exportLabel = () => page.getByRole('button', { name: /^Export Excel/ }).innerText();

await check('a teacher cannot open Istoric', async () => {
  await page.goto(`${SITE}#/istoric`);
  await page.waitForURL(/#\/$/);
  await logout();
});

await check('Istoric by item groups every borrowing of a unit', async () => {
  await login('andrei@scoala.test');
  await expectText('Bună, Andrei!');
  await page.getByRole('link', { name: 'Istoric' }).click();
  await page.getByRole('heading', { name: 'Istoric' }).waitFor();
  await expectText('3 înregistrări');
  const titles = await groupTitles();
  if (titles.join('|') !== 'MANTRE1 Manfrotto 290|SONCAM1 Sony FX30') throw new Error(`groups: ${titles}`);
  await expectText('acum: în service');
  if ((await exportLabel()) !== 'Export Excel (3 rânduri)') throw new Error(await exportLabel());
  await shot('13-history-items');
});

await check('search, dates, category and the two checkboxes filter the list', async () => {
  await page.getByLabel('Caută').fill('mantre');
  if ((await groupTitles()).length !== 1) throw new Error('search by code');
  await page.getByLabel('Caută').fill('');
  await page.getByLabel('De la').fill('2026-12-04');
  await expectText('2 înregistrări');
  await page.getByLabel('De la').fill('');
  await page.getByLabel('Categorie').selectOption({ label: 'Trepiede' });
  await expectText('1 înregistrare');
  await page.getByLabel('Categorie').selectOption({ label: 'Toate categoriile' });
  await page.getByLabel('Doar ce este încă împrumutat').check();
  if ((await groupTitles()).join() !== 'MANTRE1 Manfrotto 290') throw new Error('still out');
  await page.getByLabel('Doar ce este încă împrumutat').uncheck();
  await page.getByLabel('Doar ce a fost returnat cu defect').check();
  await expectText('1 înregistrare');
  if ((await exportLabel()) !== 'Export Excel (1 rând)') throw new Error(await exportLabel());
  await page.getByLabel('Doar ce a fost returnat cu defect').uncheck();
});

await check('by teacher, with diacritic-insensitive search', async () => {
  await page.getByRole('button', { name: 'Pe profesor' }).click();
  const titles = await groupTitles();
  if (titles.join('|') !== 'Ana Popescu|Ștefan Ionescu') throw new Error(`groups: ${titles}`);
  await expectText('2 echipamente împrumutate · 1 încă la el/ea');
  await page.getByLabel('Caută').fill('stefan');
  if ((await groupTitles()).join() !== 'Ștefan Ionescu') throw new Error('stefan should find Ștefan');
  await page.getByLabel('Caută').fill('');
});

await check('a record opens to show who returned it, the signature and the damage photo', async () => {
  await page.getByRole('button', { name: 'Pe echipament' }).click();
  const record = page.locator('details.record', { hasText: 'Ștefan Ionescu' });
  await record.locator('summary').click();
  await record.getByText('Andrei Admin').waitFor();
  await record.getByText('A căzut.').waitFor();
  const sig = record.getByRole('img', { name: 'Semnătura lui Ștefan Ionescu' });
  const photo = record.getByRole('img', { name: 'Fotografie SONCAM1' });
  await sig.waitFor();
  await photo.waitFor();
  for (const img of [sig, photo]) {
    await page.waitForFunction((el) => el.complete && el.naturalWidth > 0, await img.elementHandle());
  }
  await record.getByText('Returnat de Andrei Admin fără semnătură').waitFor();
  const ana = page.locator('details.record', { hasText: 'Ana Popescu' }).filter({ hasText: '1 dec. 2026' });
  await ana.locator('summary').click();
  await ana.getByRole('img', { name: 'Semnătura la returnare, SONCAM1' }).waitFor();
  await shot('14-history-record');
});

await check('Export Excel downloads a real .xlsx with the filtered rows', async () => {
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /^Export Excel/ }).click(),
  ]);
  if (!/^istoric-inventar-media-\d{4}-\d{2}-\d{2}\.xlsx$/.test(file.suggestedFilename())) {
    throw new Error(`name: ${file.suggestedFilename()}`);
  }
  const path = await file.path();
  const zip = unzipSync(new Uint8Array(await readFile(path)));
  const sheet = strFromU8(zip['xl/worksheets/sheet1.xml']);
  const rows = sheet.match(/<row /g).length;
  if (rows !== 4) throw new Error(`rows: ${rows}`);
  for (const t of ['Data împrumutului', 'Ștefan Ionescu', 'ecran crăpat', 'SONCAM1', '>Da<']) {
    if (!sheet.includes(t)) throw new Error(`missing ${t}`);
  }
  if (!/<c r="A2" s="2"><v>[\d.]+<\/v><\/c>/.test(sheet)) throw new Error('date is not an Excel date');
  if (SHOTS) await file.saveAs(`${SHOTS}/istoric.xlsx`);
});

const dialog = () => page.locator('dialog[open]');
const lastWrite = () => writes.at(-1);

await check('Echipamente shows what is out and what is in service', async () => {
  await page.goto(`${SITE}#/echipamente`);
  await page.getByRole('heading', { name: 'Împrumutate acum (1)' }).waitFor();
  await expectText('Manfrotto 290 · Ana Popescu');
  await page.getByRole('heading', { name: 'În service (1)' }).waitFor();
  await expectText('Stare: bec ars');
  await shot('15-equipment-top');
});

await check('the admin marks an item returned on a teacher\'s behalf', async () => {
  returnCalls.length = 0;
  await page.getByRole('button', { name: 'Marchează returnat' }).click();
  const d = dialog();
  if ((await d.getByLabel('Starea la returnare').inputValue()) !== 'bună') throw new Error('condition not pre-filled');
  await d.getByLabel('Are un defect (merge în service)').check();
  await d.getByRole('button', { name: 'Marchează returnat' }).click();
  await d.getByText('Descrieți pe scurt defectul').waitFor();
  await d.getByLabel('Observații').fill('Picior blocat');
  await d.getByRole('button', { name: 'Marchează returnat' }).click();
  await expectText('MANTRE2 a fost marcat returnat.');
  const line = returnCalls.at(-1).p_items[0];
  if (line.borrowing_item_id !== 55 || !line.damaged || line.return_notes !== 'Picior blocat') throw new Error(JSON.stringify(line));
});

await check('a unit comes back from service', async () => {
  await page.getByRole('button', { name: 'Disponibil din nou' }).click();
  await dialog().getByLabel('Starea acum').fill('bec schimbat');
  await dialog().getByRole('button', { name: 'Disponibil din nou' }).click();
  await expectText('GODLUM1 este din nou disponibil.');
  const w = lastWrite();
  if (w.method !== 'PATCH' || w.table !== 'units' || w.query !== '?id=eq.401' || w.body.status !== 'disponibil' || w.body.current_condition !== 'bec schimbat') {
    throw new Error(JSON.stringify(w));
  }
});

await check('retired models are hidden until asked for', async () => {
  if ((await text()).includes('Canon XA10')) throw new Error('retired model shown');
  await page.getByLabel('Arată și ce este retras').check();
  await expectText('Canon XA10');
  await page.getByLabel('Arată și ce este retras').uncheck();
});

await check('+ Unități continues the numbering and previews the codes', async () => {
  const sony = page.locator('details.model', { hasText: 'Sony FX30' });
  await sony.locator('summary').click();
  await sony.getByRole('button', { name: '+ Unități' }).click();
  const d = dialog();
  if ((await d.getByLabel('Începând cu numărul').inputValue()) !== '11') throw new Error('should continue after SONCAM10');
  await d.getByLabel('Câte unități').fill('3');
  await d.getByText('Se vor adăuga: SONCAM11, SONCAM12, SONCAM13').waitFor();
  await shot('16-add-units');
  await d.getByRole('button', { name: 'Salvează' }).click();
  await expectText('3 unități au fost adăugate la Sony FX30.');
  const w = lastWrite();
  if (w.method !== 'POST' || JSON.stringify(w.body.map((u) => u.inventory_code)) !== '["SONCAM11","SONCAM12","SONCAM13"]') throw new Error(JSON.stringify(w));
});

await check('a new model: prefix is cleaned to capitals', async () => {
  await page.getByRole('button', { name: '+ Model' }).first().click();
  const d = dialog();
  await d.getByLabel('Categorie').selectOption({ label: 'Lumini' });
  await d.getByLabel('Nume model').fill('  Aputure   MC ');
  await d.getByLabel('Prefix coduri (opțional)').fill('apu lum');
  await d.getByRole('button', { name: 'Salvează' }).click();
  await expectText('Modelul „Aputure MC” a fost adăugat.');
  const w = lastWrite();
  if (w.table !== 'models' || w.body.name !== 'Aputure MC' || w.body.code_prefix !== 'APULUM' || w.body.category_id !== 4) throw new Error(JSON.stringify(w));
});

await check('a unit with history cannot be deleted; the message says to retire it', async () => {
  const sony = page.locator('details.model', { hasText: 'Sony FX30' });
  if ((await sony.getAttribute('open')) === null) await sony.locator('summary').click();
  await sony.locator('button.unit-button', { hasText: /^SONCAM1disponibil/ }).click();
  const messages = [];
  const onDialog = (d) => { messages.push(d.message()); d.accept(); };
  page.on('dialog', onDialog);
  await dialog().getByRole('button', { name: 'Șterge unitatea' }).click();
  await page.waitForTimeout(300);
  page.off('dialog', onDialog);
  if (!messages.some((m) => m.includes('are istoric de împrumuturi'))) throw new Error(messages.join(' | '));
  await dialog().getByRole('button', { name: 'Renunță' }).click();
});

await check('Import CSV previews every row and imports only the good ones', async () => {
  await page.getByRole('link', { name: 'Import CSV' }).click();
  await page.getByRole('heading', { name: 'Import CSV' }).waitFor();
  await page.getByLabel('sau lipiți aici rândurile (din Excel sau dintr-un fișier)').fill([
    'Categorie;Model;Nr. inventar;Serie;Stare',
    'Drone;DJI Mini 4;djidro 1;SN1;',
    'Drone;DJI Mini 4;DJIDRO2;;nouă',
    'Camere video;Sony FX30;SONCAM1;;',
    'Drone;DJI Mini 4;DJIDRO2;;',
    ';Ceva;X1;;',
    '"Lumini; mici";"Lampă ""LED""";LED1;;',
  ].join('\n'));
  await page.getByRole('button', { name: 'Previzualizează' }).click();
  await expectText('6 rânduri citite: 3 corecte, 3 cu probleme. Se vor crea 2 categorii noi și 2 modele noi.');
  for (const t of ['codul există deja în aplicație', 'codul apare și pe rândul 3', 'lipsește categoria', 'se adaugă (categorie nouă, model nou)', 'Lampă "LED"']) await expectText(t);
  await shot('17-import-preview');
  await page.getByRole('button', { name: 'Importă cele 3 rânduri corecte (3 rămân pe dinafară)' }).click();
  await expectText('Import reușit');
  const rows = rpcCalls.import_units.at(-1).p_rows;
  if (JSON.stringify(rows.map((r) => [r.rand, r.cod_inventar])) !== '[[2,"DJIDRO1"],[3,"DJIDRO2"],[7,"LED1"]]') throw new Error(JSON.stringify(rows));
  if (rows[2].categorie !== 'Lumini; mici') throw new Error('quoted separator');
});

await check('a CSV saved by older Romanian Excel (Windows-1250) keeps its diacritics', async () => {
  await page.goto(`${SITE}#/echipamente/import`);
  await page.getByRole('heading', { name: 'Import CSV' }).waitFor();
  // "Cameră;Trepied ușor;TRE9" in Windows-1250: ă = E3, ș = BA
  const csv = 'categorie;model;cod_inventar\r\nCameră;Trepied ușor;TRE9\r\n';
  const bytes = Buffer.from([...csv].map((c) => ({ 'ă': 0xE3, 'ș': 0xBA }[c] ?? c.charCodeAt(0))));
  await page.getByLabel('Fișier CSV').setInputFiles({ name: 'lista.csv', mimeType: 'text/csv', buffer: bytes });
  await expectText('Trepied ușor'); // ş (cedilla) from Windows-1250 becomes ș
  await expectText('Cameră');
  await expectText('1 rând citit: 1 corect. Se vor crea 1 categorie nouă și 1 model nou.');
});

await check('import preview and database fold names with the same character table', async () => {
  const js = await readFile(new URL('../../src/views/import.js', import.meta.url), 'utf8');
  const migrations = new URL('../../supabase/migrations/', import.meta.url);
  const { readdir } = await import('node:fs/promises');
  const file = (await readdir(migrations)).filter((f) => f.endsWith('_import_name_matching.sql'))[0];
  const sql = await readFile(new URL(file, migrations), 'utf8');
  const from = js.match(/FOLD_FROM = '([^']+)'/)[1];
  const to = js.match(/FOLD_TO = '([^']+)'/)[1];
  // The two long strings in translate(...): characters to replace, and their replacements.
  const [, sqlFrom, sqlTo] = sql.match(/'([^'\\]{40,})',\s*'([^']{40,})'/);
  if (sqlFrom !== from || sqlTo !== to || from.length !== to.length) {
    throw new Error('src/views/import.js and the migration fold names differently');
  }
});

await check('the preview matches "CAMERE   VIDEO" to the existing "Camere video"', async () => {
  await page.goto(`${SITE}#/echipamente`);
  await page.getByRole('heading', { name: 'Catalog' }).waitFor();
  await page.getByRole('link', { name: 'Import CSV' }).click();
  await page.getByRole('heading', { name: 'Import CSV' }).waitFor();
  await page.getByLabel('sau lipiți aici rândurile (din Excel sau dintr-un fișier)').fill(
    'categorie;model;cod_inventar\nCAMERE   VIDEO;SONY fx30;SONCAM50\n');
  await page.getByRole('button', { name: 'Previzualizează' }).click();
  await expectText('1 rând citit: 1 corect. Se vor crea 0 categorii noi și 0 modele noi.');
});

await check('the admin gives a teacher view access from Profesori', async () => {
  await page.goto(`${SITE}#/profesori`);
  await page.getByRole('heading', { name: 'Profesori' }).waitFor();
  await expectText('doar vizualizare'); // the test observator's badge
  if (await page.locator('li', { hasText: 'Andrei Admin' }).getByRole('button', { name: 'Acces vizualizare' }).count()) {
    throw new Error('admin accounts must not be switched');
  }
  page.once('dialog', (d) => d.accept());
  await page.locator('li', { hasText: 'Ana Popescu' }).getByRole('button', { name: 'Acces vizualizare' }).click();
  await expectText('Ana Popescu poate vedea acum Istoricul și Echipamentele.');
  const w = profileWrites.at(-1);
  if (!w || w.body.role !== 'observator' || w.query !== `?id=eq.${people['ana@scoala.test'].id}`) throw new Error(JSON.stringify(w));
  page.once('dialog', (d) => d.accept());
  await page.locator('li', { hasText: 'Dana Observator' }).getByRole('button', { name: 'Fă-l profesor' }).click();
  await expectText('Dana Observator are din nou drepturi de profesor.');
  if (profileWrites.at(-1).body.role !== 'profesor') throw new Error('role back to profesor not sent');
  await logout();
});

await check('an observator sees Istoric and Echipamente, but not Profesori', async () => {
  await login('dana@scoala.test');
  await expectText('Bună, Dana!');
  const t = await text();
  if (!t.includes('Istoric') || !t.includes('Echipamente')) throw new Error('view buttons missing');
  if (t.includes('Profesori')) throw new Error('Profesori shown to an observator');
  for (const path of ['profesori', 'echipamente/import']) {
    await page.goto(`${SITE}#/${path}`);
    await page.waitForURL(/#\/$/);
  }
  await shot('18-observator-home');
});

await check('Echipamente is read-only for an observator', async () => {
  await page.goto(`${SITE}#/echipamente`);
  await page.getByRole('heading', { name: 'Catalog' }).waitFor();
  await expectText('Doar vizualizare: modificările le face administratorul.');
  await expectText('Manfrotto 290 · Ana Popescu');
  for (const name of ['+ Categorie', '+ Model', 'Marchează returnat', 'Disponibil din nou', 'Editează', '+ Unități', 'Editează modelul']) {
    if (await page.getByRole('button', { name, exact: true }).count()) throw new Error(`"${name}" shown to an observator`);
  }
  if (await page.getByRole('link', { name: 'Import CSV' }).count()) throw new Error('Import shown to an observator');
  if (await page.locator('button.unit-button').count()) throw new Error('units are clickable for an observator');
  await shot('19-observator-equipment');
});

await check('Istoric works for an observator, with signatures', async () => {
  await page.goto(`${SITE}#/istoric`);
  await expectText('3 înregistrări');
  const record = page.locator('details.record', { hasText: 'Ștefan Ionescu' });
  await record.locator('summary').click();
  await record.getByRole('img', { name: 'Semnătura lui Ștefan Ionescu' }).waitFor();
  await logout();
});

await check('no JavaScript errors on any screen', async () => {
  if (errors.length) throw new Error(errors.join(' | '));
});

console.log(`All ${passed} UI checks passed.`);
await browser.close();
server.close();
