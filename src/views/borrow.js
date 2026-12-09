import { h, message, formatDate } from '../dom.js';
import { supabase } from '../supabase.js';
import { dbErrorMessage } from '../errors.js';
import { loadAvailable } from '../catalog.js';
import { signaturePad } from '../signature.js';
import { page, backLink } from './layout.js';

// Luare în inventar.
//   1. For each line: Categorie -> Model -> Cantitate -> one Nr. inventar per piece,
//      each with its Starea la preluare (pre-filled with the unit's last condition).
//   2. Review: every line, the teacher's name, date and time; one signature.
//   3. Upload the signature, call borrow_items, show the result.
// #/imprumut?unitate=SONCAM1 starts with that unit already chosen (QR labels).

const CONDITION_SUGGESTIONS = [
  'bună', 'foarte bună', 'ca nouă', 'zgârieturi minore', 'uzură normală', 'lipsește capacul',
];

let lineKey = 0;
const newLine = () => ({ key: ++lineKey, categoryId: null, modelId: null, slots: [] });
const newSlot = () => ({ unitId: null, condition: '' });

export async function borrowView({ profile, params }) {
  const root = h('div', {});
  let catalog;
  try {
    catalog = await loadAvailable();
  } catch (error) {
    return page(profile, 'Luare în inventar',
      h('p', { class: 'message error', role: 'alert' }, dbErrorMessage(error)), backLink());
  }

  const state = { lines: [newLine()], notes: '' };
  const notice = preselect(catalog, state, params.get('unitate'));

  if (catalog.units.length === 0) {
    return page(profile, 'Luare în inventar',
      h('p', { class: 'empty' }, 'Nu este niciun echipament disponibil acum.'), backLink());
  }

  showForm(root, catalog, state, profile, notice);
  return page(profile, 'Luare în inventar', root);
}

// ---------------------------------------------------------------------------
// Availability, taking into account what is already chosen in this borrowing
// ---------------------------------------------------------------------------

function unitById(catalog, id) {
  return catalog.units.find((u) => u.id === id);
}

// Units chosen anywhere in this borrowing, except in one slot.
function chosenElsewhere(state, exceptSlot) {
  const ids = new Set();
  for (const line of state.lines) {
    for (const slot of line.slots) if (slot !== exceptSlot && slot.unitId) ids.add(slot.unitId);
  }
  return ids;
}

// How many units of a model are still free for this line.
function freeForLine(catalog, state, line, modelId) {
  const taken = new Set();
  for (const other of state.lines) {
    if (other === line) continue;
    for (const slot of other.slots) if (slot.unitId) taken.add(slot.unitId);
  }
  return catalog.units.filter((u) => u.model_id === modelId && !taken.has(u.id)).length;
}

function preselect(catalog, state, code) {
  if (!code) return null;
  const unit = catalog.units.find((u) => u.inventory_code === code.toUpperCase());
  if (!unit) return `Unitatea ${code.toUpperCase()} nu este disponibilă acum. Alegeți alt echipament.`;
  const model = catalog.models.find((m) => m.id === unit.model_id);
  state.lines = [{
    key: ++lineKey,
    categoryId: model.category_id,
    modelId: model.id,
    slots: [{ unitId: unit.id, condition: unit.current_condition ?? '' }],
  }];
  return null;
}

// ---------------------------------------------------------------------------
// Step 1: choosing
// ---------------------------------------------------------------------------

function showForm(root, catalog, state, profile, notice) {
  const status = h('p', { class: 'message' });
  const rerender = () => showForm(root, catalog, state, profile);
  const anythingLeft = catalog.units.length > chosenElsewhere(state, null).size;

  const form = h('form', {
    class: 'stack',
    novalidate: true,
    onsubmit: (event) => {
      event.preventDefault();
      const problem = validate(state);
      if (problem) return message(status, problem);
      showReview(root, catalog, state, profile);
    },
  },
    state.lines.map((line, index) => lineCard(catalog, state, line, index, rerender)),
    h('button', {
      type: 'button', class: 'button', disabled: !anythingLeft,
      onclick: () => { state.lines.push(newLine()); rerender(); },
    }, '+ Adaugă alt echipament'),
    status,
    h('button', { type: 'submit', class: 'button primary' }, 'Continuă'),
  );

  root.replaceChildren(
    notice ? h('p', { class: 'message info', role: 'status' }, notice) : '',
    form,
    h('datalist', { id: 'condition-suggestions' },
      CONDITION_SUGGESTIONS.map((text) => h('option', { value: text }))),
    backLink('#/', '← Renunță'),
  );
}

function lineCard(catalog, state, line, index, rerender) {
  const categories = catalog.categories.filter((c) =>
    c.id === line.categoryId
    || catalog.models.some((m) => m.category_id === c.id && freeForLine(catalog, state, line, m.id) > 0));

  const categorySelect = select('Categorie', line.categoryId,
    categories.map((c) => [c.id, c.name]), '— alegeți categoria —',
    (value) => {
      line.categoryId = value;
      line.modelId = null;
      line.slots = [];
      rerender();
    });

  const parts = [categorySelect];

  if (line.categoryId) {
    const models = catalog.models
      .filter((m) => m.category_id === line.categoryId)
      .map((m) => ({ ...m, free: freeForLine(catalog, state, line, m.id) }))
      .filter((m) => m.free > 0 || m.id === line.modelId);
    parts.push(select('Model', line.modelId,
      models.map((m) => [m.id, `${m.name} (${m.free} ${m.free === 1 ? 'disponibil' : 'disponibile'})`]),
      '— alegeți modelul —',
      (value) => {
        line.modelId = value;
        line.slots = value ? [newSlot()] : [];
        rerender();
      }));
  }

  if (line.modelId) {
    const max = freeForLine(catalog, state, line, line.modelId);
    const options = Array.from({ length: Math.max(max, line.slots.length) }, (_, i) => [i + 1, String(i + 1)]);
    parts.push(select('Cantitate', line.slots.length, options, null, (value) => {
      while (line.slots.length < value) line.slots.push(newSlot());
      line.slots.length = value;
      rerender();
    }));

    line.slots.forEach((slot, j) => {
      parts.push(slotFields(catalog, state, line, slot, j, rerender));
    });
  }

  return h('section', { class: 'card line' },
    h('div', { class: 'line-head' },
      h('h2', {}, `Echipament ${index + 1}`),
      state.lines.length > 1
        ? h('button', {
            type: 'button', class: 'link-button danger',
            onclick: () => { state.lines.splice(index, 1); rerender(); },
          }, 'Elimină')
        : null,
    ),
    h('div', { class: 'stack' }, parts),
  );
}

function slotFields(catalog, state, line, slot, j, rerender) {
  const taken = chosenElsewhere(state, slot);
  const units = catalog.units.filter((u) => u.model_id === line.modelId && !taken.has(u.id));
  const suffix = line.slots.length > 1 ? ` — bucata ${j + 1}` : '';

  const unitSelect = select(`Nr. inventar${suffix}`, slot.unitId,
    units.map((u) => [u.id, u.inventory_code]),
    units.length ? '— alegeți codul de pe echipament —' : 'nu mai sunt unități libere',
    (value) => {
      slot.unitId = value;
      slot.condition = value ? (unitById(catalog, value).current_condition ?? '') : '';
      rerender();
    });

  const condition = h('input', {
    type: 'text', value: slot.condition, list: 'condition-suggestions', autocomplete: 'off',
    placeholder: 'ex. bună, zgârieturi minore',
    oninput: (event) => { slot.condition = event.target.value; },
  });

  return h('div', { class: 'slot' },
    unitSelect,
    slot.unitId ? h('label', {}, `Starea la preluare${suffix}`, condition) : null,
  );
}

// A labelled <select>. Values are numbers; '' means nothing chosen.
function select(label, current, options, placeholder, onChange) {
  const el = h('select', {
    onchange: (event) => onChange(event.target.value === '' ? null : Number(event.target.value)),
  },
    placeholder ? h('option', { value: '' }, placeholder) : null,
    options.map(([value, text]) => h('option', { value: String(value), selected: value === current }, text)),
  );
  return h('label', {}, label, el);
}

function validate(state) {
  for (const [i, line] of state.lines.entries()) {
    const n = i + 1;
    if (!line.categoryId) return `Echipamentul ${n}: alegeți categoria.`;
    if (!line.modelId) return `Echipamentul ${n}: alegeți modelul.`;
    for (const slot of line.slots) {
      if (!slot.unitId) return `Echipamentul ${n}: alegeți numărul de inventar al fiecărei bucăți.`;
      if (!slot.condition.trim()) return `Echipamentul ${n}: completați starea la preluare.`;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Step 2: review and sign
// ---------------------------------------------------------------------------

function chosenItems(catalog, state) {
  return state.lines.flatMap((line) => {
    const model = catalog.models.find((m) => m.id === line.modelId);
    return line.slots.map((slot) => ({
      unitId: slot.unitId,
      code: unitById(catalog, slot.unitId).inventory_code,
      model: model.name,
      condition: slot.condition.trim(),
    }));
  });
}

function itemList(items) {
  return h('ul', { class: 'items' }, items.map((item) => h('li', {},
    h('span', { class: 'code' }, item.code),
    h('span', { class: 'item-name' }, item.model),
    h('span', { class: 'item-date' }, `Stare: ${item.condition}`),
  )));
}

function showReview(root, catalog, state, profile) {
  const items = chosenItems(catalog, state);
  const status = h('p', { class: 'message' });
  const pad = signaturePad();
  const notes = h('textarea', {
    rows: '2', oninput: (event) => { state.notes = event.target.value; },
  }, state.notes);

  const confirm = h('button', { type: 'button', class: 'button primary', disabled: true }, 'Confirmă împrumutul');
  const back = h('button', {
    type: 'button', class: 'button',
    onclick: () => showForm(root, catalog, state, profile),
  }, '← Modifică');
  pad.element.addEventListener('change', () => { confirm.disabled = pad.isEmpty(); });

  confirm.addEventListener('click', async () => {
    if (pad.isEmpty()) return message(status, 'Semnați în chenar înainte de a confirma.');
    confirm.disabled = true;
    back.disabled = true;
    message(status, 'Se salvează…', 'info');
    const result = await submit(profile, items, state.notes, pad);
    if (result.error) {
      confirm.disabled = false;
      back.disabled = false;
      message(status, result.error);
      if (result.stale) status.after(reloadButton());
      return;
    }
    showDone(root, items, result.signedAt);
  });

  root.replaceChildren(
    h('section', { class: 'card' },
      h('h2', {}, 'Verificați înainte de semnare'),
      h('dl', { class: 'facts' },
        h('dt', {}, 'Profesor'), h('dd', {}, profile.full_name),
        h('dt', {}, 'Data și ora'), h('dd', {}, formatDate(new Date().toISOString())),
        h('dt', {}, 'Echipamente'), h('dd', {}, String(items.length)),
      ),
      itemList(items),
    ),
    h('section', { class: 'card stack' },
      h('label', {}, 'Observații (opțional)', notes),
      h('div', {},
        h('h2', {}, 'Semnătura'),
        h('p', { class: 'hint' }, 'Prin semnare confirmați că ați primit echipamentele de mai sus, în starea descrisă.'),
        pad.element,
      ),
      status,
      h('div', { class: 'button-row' }, back, confirm),
    ),
  );
  window.scrollTo(0, 0);
}

async function submit(profile, items, notes, pad) {
  const blob = await pad.toBlob();
  const path = `${profile.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.png`;
  const upload = await supabase.storage.from('signatures')
    .upload(path, blob, { contentType: 'image/png', upsert: false });
  if (upload.error) {
    return { error: 'Semnătura nu a putut fi salvată. Verificați conexiunea și încercați din nou.' };
  }

  const { error } = await supabase.rpc('borrow_items', {
    p_items: items.map((item) => ({ unit_id: item.unitId, condition_out: item.condition })),
    p_signature_path: path,
    p_notes: notes?.trim() || null,
  });
  if (error) {
    return { error: dbErrorMessage(error), stale: /Nu mai sunt disponibile/.test(error.message) };
  }
  return { signedAt: new Date().toISOString() };
}

function reloadButton() {
  return h('button', {
    type: 'button', class: 'button',
    onclick: () => { location.hash = '#/imprumut'; location.reload(); },
  }, 'Reîncarcă lista de echipamente');
}

// ---------------------------------------------------------------------------
// Step 3: done
// ---------------------------------------------------------------------------

function showDone(root, items, signedAt) {
  root.replaceChildren(
    h('section', { class: 'card done', role: 'status' },
      h('h2', {}, 'Împrumut înregistrat'),
      h('p', {}, `Semnat la ${formatDate(signedAt)}. Echipamentele apar acum la „Echipamente la mine”.`),
      itemList(items),
    ),
    h('div', { class: 'button-row' },
      h('a', { class: 'button', href: '#/' }, 'Pagina principală'),
      h('a', {
        class: 'button primary', href: '#/imprumut',
        onclick: (event) => { event.preventDefault(); location.hash = '#/imprumut?nou=' + Date.now(); },
      }, 'Alt împrumut'),
    ),
  );
  window.scrollTo(0, 0);
}
