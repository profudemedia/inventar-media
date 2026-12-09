import './style.css';
import { supabase } from './supabase.js';
import { route, render, navigate } from './router.js';
import { loginView } from './views/login.js';
import { changePasswordView } from './views/change-password.js';
import { homeView } from './views/home.js';
import { teachersView } from './views/teachers.js';
import { borrowView } from './views/borrow.js';
import { returnView } from './views/return.js';
import { historyView } from './views/history.js';
import { equipmentView } from './views/equipment.js';
import { importView } from './views/import.js';

route('/autentificare', loginView, 'public');
route('/', homeView);
route('/parola', changePasswordView);
route('/imprumut', borrowView);
route('/returnare', returnView);
route('/istoric', historyView, 'admin');
route('/echipamente', equipmentView, 'admin');
route('/echipamente/import', importView, 'admin');
route('/profesori', teachersView, 'admin');

window.addEventListener('hashchange', render);

// If the session ends elsewhere (sign-out in another tab, expired refresh
// token), go back to the login page. Deferred: Supabase advises against
// awaiting its own calls inside this callback.
const PUBLIC_SCREENS = /^#\/autentificare/;
supabase.auth.onAuthStateChange((event) => {
  if (event !== 'SIGNED_OUT') return;
  setTimeout(() => {
    if (!PUBLIC_SCREENS.test(location.hash)) navigate('/autentificare');
  }, 0);
});

render();
