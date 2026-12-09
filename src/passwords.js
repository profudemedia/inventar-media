// Starting passwords the admin reads out or writes down for a teacher:
// three groups of easy-to-tell-apart characters, e.g. "kemu-7tra-ziso".
// No 0/o, 1/l/i, so nothing is misread. About 59 bits of randomness.
const LETTERS = 'abcdefghjkmnpqrstuvwxyz';
const DIGITS = '23456789';

export function suggestPassword() {
  const pick = (set) => set[crypto.getRandomValues(new Uint32Array(1))[0] % set.length];
  const group = () => Array.from({ length: 4 }, () => pick(LETTERS + DIGITS)).join('');
  // Guarantee at least one digit so it reads as a password, not a word.
  let password;
  do {
    password = [group(), group(), group()].join('-');
  } while (!/[2-9]/.test(password));
  return password;
}
