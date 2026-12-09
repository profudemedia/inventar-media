import { h, message, busy } from '../dom.js';
import { supabase } from '../supabase.js';
import { dbErrorMessage } from '../errors.js';
import { page, backLink } from './layout.js';

// Admin only: invite teachers, deactivate or reactivate accounts.
// Inviting and (de)activating need the service-role key, so they go through
// the admin-users Edge Function; renaming is a plain update allowed by RLS.
export async function teachersView({ profile }) {
  const list = h('div', {});
  const listStatus = h('p', { class: 'message' });

  async function refresh() {
    const { data, error } = await supabase
      .from('profiles')
      .select('id, full_name, email, role, active')
      .order('active', { ascending: false })
      .order('full_name');
    if (error) return message(listStatus, dbErrorMessage(error));
    list.replaceChildren(
      h('ul', { class: 'people' }, data.map((person) => personRow(person, profile, refresh, listStatus))),
    );
  }

  await refresh();

  return page(profile, 'Profesori',
    inviteForm(refresh),
    h('section', { class: 'card' },
      h('h2', {}, 'Conturi'),
      listStatus,
      list,
    ),
    backLink(),
  );
}

function inviteForm(refresh) {
  const status = h('p', { class: 'message' });
  const name = h('input', { type: 'text', name: 'full_name', required: true, autocomplete: 'off' });
  const email = h('input', { type: 'email', name: 'email', required: true, autocomplete: 'off', inputmode: 'email' });

  const form = h('form', {
    class: 'stack',
    onsubmit: async (event) => {
      event.preventDefault();
      message(status, '');
      const fullName = name.value.trim().replace(/\s+/g, ' ');
      const address = email.value.trim().toLowerCase();
      const result = await busy(form, () => callAdminUsers({ action: 'invite', full_name: fullName, email: address }));
      if (result.error) return message(status, result.error);
      message(status, `Invitația a fost trimisă la ${address}.`, 'ok');
      form.reset();
      await refresh();
    },
  },
    h('label', {}, 'Nume complet', name),
    h('label', {}, 'Email', email),
    h('button', { class: 'button primary', type: 'submit' }, 'Trimite invitația'),
    status,
  );

  return h('section', { class: 'card' },
    h('h2', {}, 'Adaugă un profesor'),
    h('p', { class: 'hint' }, 'Profesorul primește un email cu un link prin care își alege parola.'),
    form,
  );
}

function personRow(person, me, refresh, status) {
  const isMe = person.id === me.id;

  const act = (action, confirmText) => async (event) => {
    if (confirmText && !confirm(confirmText)) return;
    const button = event.currentTarget;
    button.disabled = true;
    const result = await callAdminUsers({ action, user_id: person.id });
    button.disabled = false;
    if (result.error) return message(status, result.error);
    message(status, result.message ?? '', 'ok');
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
      person.active ? null : h('span', { class: 'badge muted' }, 'dezactivat'),
      h('span', { class: 'person-email' }, person.email),
    ),
    h('div', { class: 'row-actions' },
      h('button', { class: 'link-button', onclick: rename }, 'Redenumește'),
      person.active && !isMe
        ? h('button', { class: 'link-button', onclick: act('resend_invite') }, 'Retrimite invitația')
        : null,
      isMe ? null : person.active
        ? h('button', {
            class: 'link-button danger',
            onclick: act('deactivate', `Dezactivați contul lui ${person.full_name}? Istoricul rămâne păstrat.`),
          }, 'Dezactivează')
        : h('button', { class: 'link-button', onclick: act('reactivate') }, 'Reactivează'),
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
