import { h, message, busy } from '../dom.js';
import { supabase } from '../supabase.js';
import { authErrorMessage } from '../errors.js';
import { page, backLink } from './layout.js';

// A logged-in teacher replaces the password the admin gave them.
export async function changePasswordView({ profile }) {
  const status = h('p', { class: 'message' });
  const password = h('input', {
    type: 'password', name: 'new-password', autocomplete: 'new-password',
    minlength: '8', required: true, autofocus: true,
  });
  const repeat = h('input', {
    type: 'password', name: 'repeat-password', autocomplete: 'new-password',
    minlength: '8', required: true,
  });
  // Lets the phone's password manager save the new password under the right account.
  const username = h('input', {
    type: 'email', name: 'email', autocomplete: 'username', value: profile.email,
    readonly: true, hidden: true,
  });

  const form = h('form', {
    class: 'stack',
    onsubmit: async (event) => {
      event.preventDefault();
      if (password.value.length < 8) return message(status, 'Parola trebuie să aibă cel puțin 8 caractere.');
      if (password.value !== repeat.value) return message(status, 'Cele două parole nu sunt la fel.');
      const { error } = await busy(form, () => supabase.auth.updateUser({ password: password.value }));
      if (error) return message(status, authErrorMessage(error));
      form.reset();
      message(status, 'Parola a fost schimbată. Folosiți-o de acum înainte la autentificare.', 'ok');
    },
  },
    username,
    h('label', {}, 'Parola nouă (cel puțin 8 caractere)', password),
    h('label', {}, 'Repetați parola', repeat),
    h('button', { class: 'button primary', type: 'submit' }, 'Salvează parola'),
    status,
  );

  return page(profile, 'Schimbă parola',
    h('p', {}, `Alegeți o parolă nouă pentru ${profile.email}.`),
    form,
    backLink(),
  );
}
