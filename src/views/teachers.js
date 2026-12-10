import { h, message, busy } from '../dom.js';
import { supabase } from '../supabase.js';
import { dbErrorMessage } from '../errors.js';
import { suggestPassword } from '../passwords.js';
import { page, backLink } from './layout.js';

// Admin only: create teacher accounts with a starting password, give someone a
// new password, deactivate or reactivate. No emails are ever sent: the admin
// hands the email + password to the teacher in person.
// Creating accounts and setting passwords need the service-role key, so they go
// through the admin-users Edge Function; renaming is a plain update allowed by RLS.
export async function teachersView({ profile }) {
  const list = h('div', {});
  const listStatus = h('p', { class: 'message' });
  const handover = h('div', {});

  async function refresh() {
    const { data, error } = await supabase
      .from('profiles')
      .select('id, full_name, email, role, active')
      .order('active', { ascending: false })
      .order('full_name');
    if (error) return message(listStatus, dbErrorMessage(error));
    list.replaceChildren(
      h('ul', { class: 'people' },
        data.map((person) => personRow(person, profile, { refresh, status: listStatus, handover }))),
    );
  }

  await refresh();

  return page(profile, 'Profesori',
    createForm(refresh, handover),
    handover,
    h('section', { class: 'card' },
      h('h2', {}, 'Conturi'),
      listStatus,
      list,
    ),
    backLink(),
  );
}

// The box that shows what to hand over. Shown once; the password is not stored
// anywhere the admin can look it up again.
function showHandover(target, title, email, password) {
  target.replaceChildren(
    h('section', { class: 'card', role: 'status' },
      h('h2', {}, title),
      h('p', {}, 'Dați profesorului aceste date (pe hârtie sau personal):'),
      h('div', { class: 'password-box' },
        h('p', {}, 'Email: ', h('strong', {}, email)),
        h('p', {}, 'Parolă: ', h('span', { class: 'code' }, password)),
      ),
      h('p', { class: 'hint' },
        'Parola apare doar acum. Profesorul o poate schimba din aplicație, la „Schimbă parola”.'),
      h('button', { class: 'link-button', onclick: () => target.replaceChildren() }, 'Am notat, ascunde'),
    ),
  );
  target.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function passwordField(name) {
  const input = h('input', {
    type: 'text', name, required: true, minlength: '8',
    autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', value: suggestPassword(),
  });
  const regenerate = h('button', {
    type: 'button', class: 'button',
    onclick: () => { input.value = suggestPassword(); },
  }, 'Alta');
  return { input, row: h('div', { class: 'inline' }, input, regenerate) };
}

function createForm(refresh, handover) {
  const status = h('p', { class: 'message' });
  const name = h('input', { type: 'text', name: 'full_name', required: true, autocomplete: 'off' });
  const email = h('input', { type: 'email', name: 'email', required: true, autocomplete: 'off', inputmode: 'email' });
  const password = passwordField('initial_password');

  const form = h('form', {
    class: 'stack',
    onsubmit: async (event) => {
      event.preventDefault();
      message(status, '');
      const fullName = name.value.trim().replace(/\s+/g, ' ');
      const address = email.value.trim().toLowerCase();
      const pass = password.input.value.trim();
      if (pass.length < 8) return message(status, 'Parola trebuie să aibă cel puțin 8 caractere.');
      const result = await busy(form, () =>
        callAdminUsers({ action: 'create', full_name: fullName, email: address, password: pass }));
      if (result.error) return message(status, result.error);
      form.reset();
      password.input.value = suggestPassword();
      showHandover(handover, `Cont creat: ${fullName}`, address, pass);
      await refresh();
    },
  },
    h('label', {}, 'Nume complet', name),
    h('label', {}, 'Email (folosit doar ca nume de utilizator)', email),
    h('label', {}, 'Parolă de început', password.row),
    h('button', { class: 'button primary', type: 'submit' }, 'Creează contul'),
    status,
  );

  return h('section', { class: 'card' },
    h('h2', {}, 'Adaugă un profesor'),
    h('p', { class: 'hint' }, 'Nu se trimite niciun email. După creare, dați-i profesorului emailul și parola.'),
    form,
  );
}

function personRow(person, me, { refresh, status, handover }) {
  const isMe = person.id === me.id;

  const setActive = (active) => async (event) => {
    if (!active && !confirm(`Dezactivați contul lui ${person.full_name}? Istoricul rămâne păstrat.`)) return;
    const button = event.currentTarget;
    button.disabled = true;
    const result = await callAdminUsers({ action: active ? 'reactivate' : 'deactivate', user_id: person.id });
    button.disabled = false;
    if (result.error) return message(status, result.error);
    message(status, result.message ?? '', 'ok');
    await refresh();
  };

  const newPassword = async (event) => {
    const chosen = prompt(`Parola nouă pentru ${person.full_name} (cel puțin 8 caractere):`, suggestPassword())?.trim();
    if (!chosen) return;
    if (chosen.length < 8) return message(status, 'Parola trebuie să aibă cel puțin 8 caractere.');
    const button = event.currentTarget;
    button.disabled = true;
    const result = await callAdminUsers({ action: 'set_password', user_id: person.id, password: chosen });
    button.disabled = false;
    if (result.error) return message(status, result.error);
    message(status, '');
    showHandover(handover, `Parolă nouă: ${person.full_name}`, person.email, chosen);
  };

  // Teacher <-> observator (sees Istoric and Echipamente, changes nothing).
  // Admin accounts are not switched from here.
  const toggleViewer = async (event) => {
    const next = person.role === 'observator' ? 'profesor' : 'observator';
    const question = next === 'observator'
      ? `${person.full_name} va putea vedea Istoricul și Echipamentele (fără să modifice nimic). Continuați?`
      : `${person.full_name} nu va mai vedea Istoricul și Echipamentele. Continuați?`;
    if (!confirm(question)) return;
    event.currentTarget.disabled = true;
    const { error } = await supabase.from('profiles').update({ role: next }).eq('id', person.id);
    if (error) return message(status, dbErrorMessage(error));
    message(status, next === 'observator'
      ? `${person.full_name} poate vedea acum Istoricul și Echipamentele.`
      : `${person.full_name} are din nou drepturi de profesor.`, 'ok');
    await refresh();
  };

  const rename = async (event) => {
    const next = prompt('Numele complet:', person.full_name)?.trim().replace(/\s+/g, ' ');
    if (!next || next === person.full_name) return;
    event.currentTarget.disabled = true;
    const { error } = await supabase.from('profiles').update({ full_name: next }).eq('id', person.id);
    if (error) return message(status, dbErrorMessage(error));
    await refresh();
  };

  return h('li', { class: person.active ? '' : 'inactive' },
    h('div', { class: 'person' },
      h('span', { class: 'person-name' }, person.full_name),
      person.role === 'admin' ? h('span', { class: 'badge' }, 'admin') : null,
      person.role === 'observator' ? h('span', { class: 'badge' }, 'doar vizualizare') : null,
      person.active ? null : h('span', { class: 'badge muted' }, 'dezactivat'),
      h('span', { class: 'person-email' }, person.email),
    ),
    h('div', { class: 'row-actions' },
      h('button', { class: 'link-button', onclick: rename }, 'Redenumește'),
      person.active && !isMe ? h('button', { class: 'link-button', onclick: newPassword }, 'Parolă nouă') : null,
      person.active && person.role !== 'admin'
        ? h('button', { class: 'link-button', onclick: toggleViewer },
            person.role === 'observator' ? 'Fă-l profesor' : 'Acces vizualizare')
        : null,
      isMe ? null : person.active
        ? h('button', { class: 'link-button danger', onclick: setActive(false) }, 'Dezactivează')
        : h('button', { class: 'link-button', onclick: setActive(true) }, 'Reactivează'),
    ),
  );
}

async function callAdminUsers(body) {
  const { data, error } = await supabase.functions.invoke('admin-users', { body });
  if (error) {
    // The function answers errors as { error: "..." } in Romanian.
    try {
      const payload = await error.context?.json();
      if (payload?.error) return { error: payload.error };
    } catch { /* fall through */ }
    return { error: 'Serverul nu a răspuns. Încercați din nou.' };
  }
  return data;
}
