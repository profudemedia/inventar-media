import { h, message, busy } from '../dom.js';
import { supabase } from '../supabase.js';
import { authErrorMessage } from '../errors.js';
import { publicPage } from './layout.js';

export async function loginView({ params, navigate }) {
  const { data: { session } } = await supabase.auth.getSession();
  if (session && !params.get('motiv')) {
    navigate('/');
    return h('div');
  }

  const status = h('p', { class: 'message' });
  const email = h('input', {
    type: 'email', name: 'email', autocomplete: 'username', required: true, autofocus: true,
    inputmode: 'email',
  });
  const password = h('input', {
    type: 'password', name: 'password', autocomplete: 'current-password', required: true,
  });

  const form = h('form', {
    class: 'stack',
    onsubmit: async (event) => {
      event.preventDefault();
      message(status, '');
      const { error } = await busy(form, () =>
        supabase.auth.signInWithPassword({ email: email.value.trim(), password: password.value }));
      if (error) return message(status, authErrorMessage(error));
      navigate('/');
    },
  },
    h('label', {}, 'Email', email),
    h('label', {}, 'Parolă', password),
    h('button', { class: 'button primary', type: 'submit' }, 'Intră în cont'),
    status,
  );

  if (params.get('motiv') === 'inactiv') {
    message(status, 'Contul este dezactivat. Contactați administratorul.');
  }

  return publicPage('Autentificare',
    form,
    h('p', {}, h('a', { href: '#/parola-uitata' }, 'Ați uitat parola?')),
    h('p', { class: 'hint' }, 'Conturile sunt create de administrator. Dacă nu aveți cont, cereți o invitație.'),
  );
}
