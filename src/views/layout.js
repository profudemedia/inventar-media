import { h } from '../dom.js';
import { signOut } from '../auth.js';
import { navigate } from '../router.js';

// Page frame for logged-in screens: title bar with the user's name and "Ieșire".
export function page(profile, title, ...content) {
  return h('div', { class: 'shell' },
    h('header', { class: 'topbar' },
      h('a', { class: 'brand', href: '#/' }, 'Inventar Media'),
      h('div', { class: 'who' },
        h('a', { class: 'who-name', href: '#/parola', title: 'Schimbă parola' }, profile.full_name),
        h('button', {
          class: 'link-button',
          onclick: async () => { await signOut(); navigate('/autentificare'); },
        }, 'Ieșire'),
      ),
    ),
    h('main', { class: 'page' },
      title ? h('h1', {}, title) : null,
      ...content,
    ),
  );
}

// Page frame for the login screens, without a user.
export function publicPage(title, ...content) {
  return h('main', { class: 'page narrow' },
    h('p', { class: 'brand-large' }, 'Inventar Media'),
    h('h1', {}, title),
    ...content,
  );
}

export function backLink(href = '#/', label = '← Înapoi') {
  return h('a', { class: 'back', href }, label);
}
