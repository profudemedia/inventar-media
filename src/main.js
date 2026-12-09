import './style.css';
import { supabase } from './supabase.js';
import { route, render, navigate } from './router.js';
import { loginView } from './views/login.js';
import { forgotView } from './views/forgot.js';
import { confirmView } from './views/confirm.js';
import { newPasswordView } from './views/new-password.js';
import { homeView } from './views/home.js';
import { teachersView } from './views/teachers.js';
import { placeholder } from './views/placeholder.js';

route('/autentificare', loginView, 'public');
route('/parola-uitata', forgotView, 'public');
route('/confirmare', confirmView, 'public');
route('/parola-noua', newPasswordView, 'session');
route('/', homeView);
route('/imprumut', placeholder('Luare în inventar'));
route('/returnare', placeholder('Returnare'));
route('/istoric', placeholder('Istoric'), 'admin');
route('/echipamente', placeholder('Echipamente'), 'admin');
route('/profesori', teachersView, 'admin');

window.addEventListener('hashchange', render);

// If the session ends elsewhere (sign-out in another tab, expired refresh
// token), go back to the login page. Deferred: Supabase advises against
// awaiting its own calls inside this callback.
const PUBLIC_SCREENS = /^#\/(autentificare|parola-uitata|confirmare)/;
supabase.auth.onAuthStateChange((event) => {
  if (event !== 'SIGNED_OUT') return;
  setTimeout(() => {
    if (!PUBLIC_SCREENS.test(location.hash)) navigate('/autentificare');
  }, 0);
});

render();
