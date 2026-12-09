import { h, message, busy } from '../dom.js';
import { supabase } from '../supabase.js';
import { authErrorMessage } from '../errors.js';
import { publicPage, backLink } from './layout.js';

export async function forgotView() {
  const status = h('p', { class: 'message' });
  const email = h('input', {
    type: 'email', name: 'email', autocomplete: 'username', required: true, autofocus: true,
    inputmode: 'email',
  });

  const form = h('form', {
    class: 'stack',
    onsubmit: async (event) => {
      event.preventDefault();
      const { error } = await busy(form, () =>
        supabase.auth.resetPasswordForEmail(email.value.trim()));
      if (error) return message(status, authErrorMessage(error));
      // Same answer whether or not the address has an account.
      message(status, 'Dacă adresa are un cont, veți primi în câteva minute un email cu un link pentru o parolă nouă.', 'ok');
      form.reset();
    },
  },
    h('label', {}, 'Email', email),
    h('button', { class: 'button primary', type: 'submit' }, 'Trimite linkul'),
    status,
  );

  return publicPage('Parolă uitată',
    h('p', {}, 'Scrieți adresa de email a contului. Vă trimitem un link pentru a alege o parolă nouă.'),
    form,
    backLink('#/autentificare', '← Înapoi la autentificare'),
  );
}
