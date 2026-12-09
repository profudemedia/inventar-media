import { h } from '../dom.js';
import { supabase } from '../supabase.js';
import { authErrorMessage } from '../errors.js';
import { publicPage } from './layout.js';

// Landing page for the links in the invitation and password-reset emails:
//   #/confirmare?token_hash=...&type=invite   (or type=recovery)
// Verifying the token logs the person in; they then choose a password.
export async function confirmView({ params, navigate }) {
  const tokenHash = params.get('token_hash');
  const type = params.get('type');

  if (tokenHash && (type === 'invite' || type === 'recovery')) {
    await supabase.auth.signOut({ scope: 'local' });
    const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type });
    if (!error) {
      navigate(`/parola-noua?pentru=${type}`);
      return h('div');
    }
    return failed(authErrorMessage({ ...error, code: error.code || 'otp_expired' }));
  }
  return failed('Linkul nu este complet. Deschideți-l din nou din email.');
}

function failed(text) {
  return publicPage('Linkul nu mai funcționează',
    h('p', { class: 'message error', role: 'alert' }, text),
    h('p', {}, 'Dacă ați primit o invitație, cereți administratorului să o retrimită. ',
      'Dacă aveți deja cont, puteți cere un link nou.'),
    h('a', { class: 'button primary', href: '#/parola-uitata' }, 'Cere un link nou'),
    h('p', {}, h('a', { href: '#/autentificare' }, 'Mergi la autentificare')),
  );
}
