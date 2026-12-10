import { h, formatDate } from '../dom.js';
import { supabase } from '../supabase.js';
import { dbErrorMessage } from '../errors.js';
import { page } from './layout.js';

export async function homeView({ profile }) {
  const firstName = profile.full_name.split(/\s+/)[0];
  const isAdmin = profile.role === 'admin';

  const actions = h('nav', { class: 'actions', 'aria-label': 'Acțiuni' },
    h('a', { class: 'action primary', href: '#/imprumut' },
      h('span', { class: 'action-title' }, 'Luare în inventar'),
      h('span', { class: 'action-sub' }, 'Împrumută echipamente')),
    h('a', { class: 'action', href: '#/returnare' },
      h('span', { class: 'action-title' }, 'Returnare'),
      h('span', { class: 'action-sub' }, 'Predă echipamentele înapoi')),
  );

  // The admin and the observator (view only) see Istoric and Echipamente;
  // only the admin manages accounts.
  const canView = isAdmin || profile.role === 'observator';
  const admin = canView
    ? h('nav', { class: `actions admin${isAdmin ? '' : ' two'}`, 'aria-label': 'Administrare' },
        h('a', { class: 'action small', href: '#/istoric' }, h('span', { class: 'action-title' }, 'Istoric')),
        h('a', { class: 'action small', href: '#/echipamente' }, h('span', { class: 'action-title' }, 'Echipamente')),
        isAdmin
          ? h('a', { class: 'action small', href: '#/profesori' }, h('span', { class: 'action-title' }, 'Profesori'))
          : null,
      )
    : null;

  return page(profile, `Bună, ${firstName}!`,
    actions,
    admin,
    h('section', { class: 'card' },
      h('h2', {}, 'Echipamente la mine'),
      await myItemsOut(profile.id),
    ),
    h('p', {}, h('a', { href: '#/parola' }, 'Schimbă parola')),
  );
}

// Items this person has borrowed and not yet returned, oldest first.
async function myItemsOut(userId) {
  const { data, error } = await supabase
    .from('borrowing_items')
    .select('id, condition_out, unit:units(inventory_code), model:models(name), borrowing:borrowings!inner(created_at, teacher_id)')
    .eq('borrowing.teacher_id', userId)
    .is('returned_at', null)
    .order('id');

  if (error) return h('p', { class: 'message error', role: 'alert' }, dbErrorMessage(error));
  if (data.length === 0) return h('p', { class: 'empty' }, 'Nu aveți niciun echipament împrumutat.');

  return h('div', {},
    h('ul', { class: 'items' },
      data.map((item) => h('li', {},
        h('span', { class: 'code' }, item.unit.inventory_code),
        h('span', { class: 'item-name' }, item.model.name),
        h('span', { class: 'item-date' }, `din ${formatDate(item.borrowing.created_at)}`),
      )),
    ),
    h('a', { class: 'button card-action', href: '#/returnare' }, 'Returnează'),
  );
}
