// Supabase Auth errors -> Romanian, for the people using the app.
const AUTH_MESSAGES = {
  invalid_credentials: 'Email sau parolă greșită.',
  user_banned: 'Contul este dezactivat. Contactați administratorul.',
  email_not_confirmed: 'Contul nu a fost activat încă. Folosiți linkul din emailul de invitație.',
  over_request_rate_limit: 'Prea multe încercări. Așteptați câteva minute și încercați din nou.',
  over_email_send_rate_limit: 'S-au trimis prea multe emailuri. Așteptați puțin și încercați din nou.',
  weak_password: 'Parola este prea slabă. Folosiți cel puțin 8 caractere.',
  same_password: 'Parola nouă trebuie să fie diferită de cea veche.',
  otp_expired: 'Linkul a expirat sau a fost deja folosit. Cereți unul nou.',
  session_not_found: 'Sesiunea a expirat. Intrați din nou în cont.',
};

export function authErrorMessage(error) {
  if (!error) return '';
  if (error.code && AUTH_MESSAGES[error.code]) return AUTH_MESSAGES[error.code];
  if (/invalid login credentials/i.test(error.message)) return AUTH_MESSAGES.invalid_credentials;
  if (/fetch|network/i.test(error.message)) return 'Nu există conexiune la internet. Încercați din nou.';
  return `A apărut o eroare: ${error.message}`;
}

// Database errors raised by our own functions are already in Romanian.
export function dbErrorMessage(error) {
  if (!error) return '';
  if (/fetch|network/i.test(error.message)) return 'Nu există conexiune la internet. Încercați din nou.';
  return error.message;
}
