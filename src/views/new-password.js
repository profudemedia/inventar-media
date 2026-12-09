import { h, message, busy } from '../dom.js';
import { supabase } from '../supabase.js';
import { authErrorMessage } from '../errors.js';
import { publicPage } from './layout.js';

export async function newPasswordView({ params, profile, navigate }) {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) {
    navigate('/autentificare');
    return h('div');
  }

  const isInvite = params.get('pentru') === 'invite';
  const status = h('p', { class: 'message' });
  const password = h('input', {
    type: 'password', name: 'new-password', autocomplete: 'new-password',
    minlength: '8', required: true, autofocus: true,
  });
  const repeat = h('input', {
    type: 'password', name: 'repeat-password', autocomplete: 'new-password',
    minlength: '8', required: true,
  });
  const username = h('input', {
    type: 'email', name: 'email', autocomplete: 'username', value: session.user.email,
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
      navigate('/');
    },
  },
    username,
    h('label', {}, 'Parola nouă (cel puțin 8 caractere)', password),
    h('label', {}, 'Repetați parola', repeat),
    h('button', { class: 'button primary', type: 'submit' }, 'Salvează parola'),
    status,
  );

  const name = profile?.full_name ?? session.user.email;
  return publicPage(isInvite ? 'Bun venit!' : 'Parolă nouă',
    h('p', {}, isInvite
      ? `${name}, alegeți o parolă pentru contul dumneavoastră. Cu ea și cu adresa ${session.user.email} veți intra în aplicație.`
      : `Alegeți o parolă nouă pentru ${session.user.email}.`),
    form,
  );
}
