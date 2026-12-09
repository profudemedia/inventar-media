import { h, message, formatDate } from '../dom.js';
import { supabase } from '../supabase.js';
import { dbErrorMessage } from '../errors.js';
import { compressPhoto } from '../photos.js';
import { signaturePad } from '../signature.js';
import { page, backLink } from './layout.js';

// Returnare: the logged-in person's items that are still out, grouped by
// borrowing. Tick what you are returning; for each ticked item give the
// condition, optional notes, an optional photo, and whether it is defect.
// One signature covers everything returned together. Photos and the
// signature are uploaded first, then return_items records everything in one
// transaction.

const CONDITION_SUGGESTIONS = [
  'bună', 'foarte bună', 'ca la preluare', 'zgârieturi minore', 'uzură normală', 'murdar', 'nu funcționează',
];

export async function returnView({ profile }) {
  const root = h('div', {});
  const { data, error } = await supabase
    .from('borrowing_items')
    .select('id, condition_out, unit:units(inventory_code), model:models(name), borrowing:borrowings!inner(id, created_at, teacher_id)')
    .eq('borrowing.teacher_id', profile.id)
    .is('returned_at', null)
    .order('id');

  if (error) {
    return page(profile, 'Returnare',
      h('p', { class: 'message error', role: 'alert' }, dbErrorMessage(error)), backLink());
  }
  if (data.length === 0) {
    return page(profile, 'Returnare',
      h('p', { class: 'empty' }, 'Nu aveți niciun echipament de returnat.'), backLink());
  }

  // One entry per item out; `selected` and the fields fill in as the person works.
  const items = data.map((row) => ({
    id: row.id,
    code: row.unit.inventory_code,
    model: row.model.name,
    conditionOut: row.condition_out,
    borrowingId: row.borrowing.id,
    borrowedAt: row.borrowing.created_at,
    selected: data.length === 1,
    condition: '',
    damaged: false,
    notes: '',
    photo: null, // File
  }));

  // One pad for the whole screen: the form is redrawn when items are ticked,
  // and the signature must survive that.
  const pad = signaturePad();
  showForm(root, items, profile, pad);
  return page(profile, 'Returnare', root);
}

function groupByBorrowing(items) {
  const groups = new Map();
  for (const item of items) {
    if (!groups.has(item.borrowingId)) groups.set(item.borrowingId, []);
    groups.get(item.borrowingId).push(item);
  }
  return [...groups.values()];
}

// ---------------------------------------------------------------------------
// Choosing and describing
// ---------------------------------------------------------------------------

function showForm(root, items, profile, pad) {
  const status = h('p', { class: 'message' });
  const submit = h('button', { type: 'submit', class: 'button primary' });
  const redraw = () => showForm(root, items, profile, pad);
  const selectedCount = items.filter((i) => i.selected).length;
  const updateSubmit = () => {
    const n = items.filter((i) => i.selected).length;
    submit.textContent = n === 0 ? 'Alegeți ce returnați' : `Returnează ${n === 1 ? '1 echipament' : `${n} echipamente`}`;
    submit.disabled = n === 0 || pad.isEmpty();
  };
  pad.onChange = updateSubmit;

  const allSelected = items.every((i) => i.selected);
  const form = h('form', {
    class: 'stack',
    novalidate: true,
    onsubmit: async (event) => {
      event.preventDefault();
      const chosen = items.filter((i) => i.selected);
      const problem = validate(chosen);
      if (problem) return message(status, problem);
      if (pad.isEmpty()) return message(status, 'Semnați în chenar înainte de a returna.');
      submit.disabled = true;
      message(status, 'Se salvează…', 'info');
      const result = await save(profile, chosen, pad, (text) => message(status, text, 'info'));
      if (result.error) {
        updateSubmit();
        return message(status, result.error);
      }
      showDone(root, chosen);
    },
  },
    items.length > 1
      ? h('button', {
          type: 'button', class: 'link-button',
          onclick: () => {
            items.forEach((i) => { i.selected = !allSelected; });
            redraw();
          },
        }, allSelected ? 'Debifează tot' : 'Bifează tot')
      : null,
    groupByBorrowing(items).map((group) => h('section', { class: 'card' },
      h('h2', {}, `Împrumut din ${formatDate(group[0].borrowedAt)}`),
      h('ul', { class: 'return-list' },
        group.map((item) => itemRow(item, redraw))),
    )),
    selectedCount > 0
      ? h('section', { class: 'card' },
          h('h2', {}, 'Semnătura'),
          h('p', { class: 'hint' }, 'Prin semnare confirmați că ați predat echipamentele bifate, în starea descrisă.'),
          pad.element,
        )
      : null,
    status,
    submit,
  );
  updateSubmit();

  root.replaceChildren(
    form,
    h('datalist', { id: 'return-condition-suggestions' },
      CONDITION_SUGGESTIONS.map((text) => h('option', { value: text }))),
    backLink('#/', '← Renunță'),
  );
}

function itemRow(item, rerender) {
  const tick = h('input', {
    type: 'checkbox', checked: item.selected,
    onchange: (event) => { item.selected = event.target.checked; rerender(); },
  });

  const head = h('label', { class: 'return-head' },
    tick,
    h('span', { class: 'code' }, item.code),
    h('span', { class: 'item-name' }, item.model),
    h('span', { class: 'item-date' }, `Luat în starea: ${item.conditionOut}`),
  );
  if (!item.selected) return h('li', {}, head);

  const condition = h('input', {
    type: 'text', value: item.condition, list: 'return-condition-suggestions', autocomplete: 'off',
    placeholder: 'ex. bună, zgârieturi minore',
    oninput: (event) => { item.condition = event.target.value; },
  });
  const sameAsBefore = h('button', {
    type: 'button', class: 'link-button',
    onclick: () => { item.condition = item.conditionOut; condition.value = item.conditionOut; },
  }, `La fel ca la preluare („${item.conditionOut}”)`);

  const damaged = h('label', { class: 'check' },
    h('input', {
      type: 'checkbox', checked: item.damaged,
      onchange: (event) => { item.damaged = event.target.checked; rerender(); },
    }),
    'Are un defect și trebuie verificat (merge în service)',
  );

  const notes = h('textarea', {
    rows: '2', placeholder: item.damaged ? 'Ce s-a întâmplat?' : '',
    oninput: (event) => { item.notes = event.target.value; },
  }, item.notes);

  const preview = h('div', { class: 'photo-preview' });
  if (item.photo) {
    const url = URL.createObjectURL(item.photo);
    preview.append(
      h('img', { src: url, alt: `Fotografie ${item.code}` }),
      h('button', {
        type: 'button', class: 'link-button danger',
        onclick: () => { item.photo = null; rerender(); },
      }, 'Șterge fotografia'),
    );
  }
  // The phone offers camera or gallery. The real file input is hidden inside a
  // Romanian-labelled button (the browser's own label would be in English).
  const photoButton = h('label', { class: 'button photo-button' },
    item.photo ? 'Schimbă fotografia' : 'Adaugă o fotografie',
    h('input', {
      type: 'file', accept: 'image/*', class: 'visually-hidden',
      'aria-label': `Fotografie ${item.code}`,
      onchange: (event) => { item.photo = event.target.files[0] ?? null; rerender(); },
    }),
  );

  return h('li', { class: `selected${item.damaged ? ' damaged' : ''}` },
    head,
    h('div', { class: 'stack return-fields' },
      h('label', {}, 'Starea la returnare', condition),
      sameAsBefore,
      damaged,
      h('label', {}, item.damaged ? 'Observații (descrieți defectul)' : 'Observații (opțional)', notes),
      h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Fotografie (opțional)'), preview, photoButton),
    ),
  );
}

function validate(chosen) {
  for (const item of chosen) {
    if (!item.condition.trim()) return `${item.code}: completați starea la returnare.`;
    if (item.damaged && !item.notes.trim()) return `${item.code}: descrieți pe scurt defectul la Observații.`;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Saving
// ---------------------------------------------------------------------------

async function save(profile, chosen, pad, progress) {
  const lines = [];
  const withPhoto = chosen.filter((i) => i.photo);
  let uploaded = 0;
  for (const item of chosen) {
    let photoPath = null;
    if (item.photo) {
      progress(`Se încarcă fotografia ${++uploaded} din ${withPhoto.length}…`);
      let blob;
      try {
        blob = await compressPhoto(item.photo);
      } catch {
        return { error: `${item.code}: fotografia nu poate fi citită. Alegeți altă fotografie.` };
      }
      photoPath = `${profile.id}/${Date.now()}-${item.code.replace(/[^A-Za-z0-9]+/g, '-')}.jpg`;
      const upload = await supabase.storage.from('damage-photos')
        .upload(photoPath, blob, { contentType: 'image/jpeg', upsert: false });
      if (upload.error) {
        return { error: 'Fotografia nu a putut fi încărcată. Verificați conexiunea și încercați din nou.' };
      }
    }
    lines.push({
      borrowing_item_id: item.id,
      condition_in: item.condition.trim(),
      damaged: item.damaged,
      return_notes: item.notes.trim() || null,
      damage_photo_path: photoPath,
    });
  }

  progress('Se salvează semnătura…');
  const signaturePath = `${profile.id}/${Date.now()}-retur-${Math.random().toString(36).slice(2, 8)}.png`;
  const signature = await supabase.storage.from('signatures')
    .upload(signaturePath, await pad.toBlob(), { contentType: 'image/png', upsert: false });
  if (signature.error) {
    return { error: 'Semnătura nu a putut fi salvată. Verificați conexiunea și încercați din nou.' };
  }

  progress('Se salvează…');
  const { error } = await supabase.rpc('return_items', { p_items: lines, p_signature_path: signaturePath });
  if (error) return { error: dbErrorMessage(error) };
  return {};
}

function showDone(root, chosen) {
  const anyDamaged = chosen.some((i) => i.damaged);
  root.replaceChildren(
    h('section', { class: 'card done', role: 'status' },
      h('h2', {}, 'Returnare înregistrată'),
      h('p', {}, `Returnat la ${formatDate(new Date().toISOString())}.`),
      h('ul', { class: 'items' }, chosen.map((item) => h('li', {},
        h('span', { class: 'code' }, item.code),
        h('span', { class: 'item-name' }, item.model),
        h('span', { class: 'item-date' }, item.damaged
          ? `Stare: ${item.condition.trim()} — trimis în service`
          : `Stare: ${item.condition.trim()} — din nou disponibil`),
      ))),
      anyDamaged ? h('p', { class: 'hint' }, 'Administratorul vede echipamentele defecte marcate în listă.') : null,
    ),
    h('div', { class: 'button-row' },
      h('a', { class: 'button primary', href: '#/' }, 'Pagina principală'),
    ),
  );
  window.scrollTo(0, 0);
}
