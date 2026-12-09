import { h } from './dom.js';
import { currentProfile, loadProfile, signOut } from './auth.js';

// Routes live after the # so GitHub Pages never has to know about them:
//   #/autentificare, #/confirmare?token_hash=...&type=invite, #/profesori ...
const routes = new Map();

// access: 'public' (no login), 'session' (logged in, profile not required),
// 'user' (active profile), 'admin' (active admin profile).
export function route(path, view, access = 'user') {
  routes.set(path, { view, access });
}

export function navigate(path) {
  if (location.hash === `#${path}`) render();
  else location.hash = path;
}

function parseHash() {
  const raw = location.hash.replace(/^#/, '') || '/';
  const [path, query = ''] = raw.split('?');
  return { path, params: new URLSearchParams(query) };
}

let renderCount = 0;

export async function render() {
  const ticket = ++renderCount;
  const app = document.getElementById('app');
  const { path, params } = parseHash();
  const entry = routes.get(path) ?? routes.get('/');

  let profile = currentProfile();
  try {
    if (entry.access !== 'public') profile = await loadProfile();
  } catch {
    if (ticket === renderCount) app.replaceChildren(offline());
    return;
  }
  if (ticket !== renderCount) return;

  if (entry.access !== 'public' && entry.access !== 'session') {
    if (!profile) return navigate('/autentificare');
    if (!profile.active) {
      await signOut();
      return navigate('/autentificare?motiv=inactiv');
    }
    if (entry.access === 'admin' && profile.role !== 'admin') return navigate('/');
  }

  const view = await entry.view({ params, profile, navigate });
  if (ticket !== renderCount) return;
  app.replaceChildren(view);
  window.scrollTo(0, 0);
  view.querySelector('[autofocus]')?.focus();
}

function offline() {
  return h('main', { class: 'page narrow' },
    h('h1', {}, 'Nu se poate încărca'),
    h('p', {}, 'Verificați conexiunea la internet și încercați din nou.'),
    h('button', { class: 'button primary', onclick: () => render() }, 'Reîncearcă'),
  );
}
