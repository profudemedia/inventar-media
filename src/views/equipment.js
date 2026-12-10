import { h, message, formatDate } from '../dom.js';
import { supabase } from '../supabase.js';
import { dbErrorMessage } from '../errors.js';
import { formDialog } from '../dialog.js';
import { page, backLink } from './layout.js';

// Echipamente (admin; the observator role sees the same screen read-only).
//   - "De rezolvat": what is out right now (mark returned on a teacher's
//     behalf) and what is in service (make available again).
//   - The catalog: categories -> models -> units, with add / edit / retire.
//   - Import CSV lives on its own screen (#/echipamente/import).

const STATUS = {
  disponibil: 'disponibil', imprumutat: 'împrumutat', in_service: 'în service', retras: 'retras',
};
const byCode = new Intl.Collator('ro', { numeric: true }).compare;
const fold = (s) => (s ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

async function selectAll(build) {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build().range(from, from + 999);
    if (error) throw error;
    rows.push(...data);
    if (data.length < 1000) return rows;
  }
}

async function load() {
  const [categories, models, units, out] = await Promise.all([
    selectAll(() => supabase.from('categories').select('id, name, sort_order').order('sort_order').order('name')),
    selectAll(() => supabase.from('models').select('id, category_id, name, code_prefix, notes, retired').order('name')),
    selectAll(() => supabase.from('units')
      .select('id, model_id, inventory_code, serial_number, status, current_condition').order('id')),
    selectAll(() => supabase.from('borrowing_items')
      .select('id, unit_id, condition_out, borrowing:borrowings(created_at, teacher:profiles(full_name))')
      .is('returned_at', null).order('id')),
  ]);
  units.sort((a, b) => byCode(a.inventory_code, b.inventory_code));
  const openByUnit = new Map(out.map((o) => [o.unit_id, o]));
  return { categories, models, units, out, openByUnit };
}

// Whether the person on this screen may change things (admin) or only look
// (observator). The database enforces the same rule.
let canEdit = false;

export async function equipmentView({ profile }) {
  canEdit = profile.role === 'admin';
  const root = h('div', {});
  const state = { search: '', showRetired: false };

  async function refresh(note) {
    let data;
    try {
      data = await load();
    } catch (error) {
      root.replaceChildren(h('p', { class: 'message error', role: 'alert' }, dbErrorMessage(error)));
      return;
    }
    render(root, data, state, refresh, note);
  }
  await refresh();
  return page(profile, 'Echipamente', root, backLink());
}

function render(root, data, state, refresh, note) {
  const status = h('p', { class: 'message' });
  if (note) message(status, note, 'ok');
  const catalog = h('div', {});
  const drawCatalog = () => catalog.replaceChildren(catalogView(data, state, refresh, status));

  const search = h('input', {
    type: 'search', placeholder: 'cod, model sau serie', value: state.search,
    oninput: (e) => { state.search = e.target.value; drawCatalog(); },
  });
  const showRetired = h('label', { class: 'check' },
    h('input', {
      type: 'checkbox', checked: state.showRetired,
      onchange: (e) => { state.showRetired = e.target.checked; drawCatalog(); },
    }),
    'Arată și ce este retras');

  drawCatalog();
  root.replaceChildren(
    canEdit
      ? h('div', { class: 'toolbar' },
          h('button', { type: 'button', class: 'button', onclick: () => addCategory(refresh) }, '+ Categorie'),
          h('button', {
            type: 'button', class: 'button', disabled: data.categories.length === 0,
            onclick: () => addModel(data, null, refresh),
          }, '+ Model'),
          h('a', { class: 'button', href: '#/echipamente/import' }, 'Import CSV'),
        )
      : h('p', { class: 'hint' }, 'Doar vizualizare: modificările le face administratorul.'),
    status,
    attention(data, refresh),
    h('section', { class: 'card stack' },
      h('h2', {}, 'Catalog'),
      h('label', {}, 'Caută', search),
      showRetired,
    ),
    catalog,
  );
}

// ---------------------------------------------------------------------------
// De rezolvat: out now, in service
// ---------------------------------------------------------------------------

function attention(data, refresh) {
  const unit = (id) => data.units.find((u) => u.id === id);
  const model = (id) => data.models.find((m) => m.id === id);
  const inService = data.units.filter((u) => u.status === 'in_service');
  const out = [...data.out].sort((a, b) => a.borrowing.created_at.localeCompare(b.borrowing.created_at));

  return h('section', { class: 'card' },
    h('h2', {}, `Împrumutate acum (${out.length})`),
    out.length === 0
      ? h('p', { class: 'empty' }, 'Nimic nu este împrumutat.')
      : h('ul', { class: 'items' }, out.map((o) => {
          const u = unit(o.unit_id);
          return h('li', {},
            h('span', { class: 'code' }, u.inventory_code),
            h('span', { class: 'item-name' }, `${model(u.model_id).name} · ${o.borrowing.teacher.full_name}`),
            h('span', { class: 'item-date' }, `din ${formatDate(o.borrowing.created_at)}`,
              canEdit ? ' · ' : null,
              canEdit
                ? h('button', { type: 'button', class: 'link-button', onclick: () => returnForTeacher(o, u, refresh) },
                    'Marchează returnat')
                : null),
          );
        })),
    h('h2', { class: 'spaced' }, `În service (${inService.length})`),
    inService.length === 0
      ? h('p', { class: 'empty' }, 'Niciun echipament în service.')
      : h('ul', { class: 'items' }, inService.map((u) => h('li', {},
          h('span', { class: 'code' }, u.inventory_code),
          h('span', { class: 'item-name' }, model(u.model_id).name),
          h('span', { class: 'item-date' }, `Stare: ${u.current_condition ?? '—'}`,
            canEdit ? ' · ' : null,
            canEdit
              ? h('button', { type: 'button', class: 'link-button', onclick: () => backFromService(u, refresh) },
                  'Disponibil din nou')
              : null),
        ))),
  );
}

async function returnForTeacher(open, unit, refresh) {
  const saved = await formDialog({
    title: `Returnare ${unit.inventory_code}`,
    intro: `Împrumutat de ${open.borrowing.teacher.full_name} din ${formatDate(open.borrowing.created_at)}. `
      + 'Returnarea se înregistrează în numele dumneavoastră.',
    fields: [
      { name: 'condition', label: 'Starea la returnare', value: open.condition_out, required: true },
      { name: 'damaged', type: 'checkbox', label: 'Are un defect (merge în service)' },
      { name: 'notes', type: 'textarea', label: 'Observații', rows: '2' },
    ],
    submitLabel: 'Marchează returnat',
    onSubmit: async (v) => {
      if (!v.condition.trim()) return 'Completați starea la returnare.';
      if (v.damaged && !v.notes.trim()) return 'Descrieți pe scurt defectul la Observații.';
      const { error } = await supabase.rpc('return_items', {
        p_items: [{
          borrowing_item_id: open.id, condition_in: v.condition.trim(), damaged: v.damaged,
          return_notes: v.notes.trim() || null, damage_photo_path: null,
        }],
      });
      return error ? dbErrorMessage(error) : null;
    },
  });
  if (saved) refresh(`${unit.inventory_code} a fost marcat returnat.`);
}

async function backFromService(unit, refresh) {
  const saved = await formDialog({
    title: `${unit.inventory_code} din nou disponibil`,
    fields: [{ name: 'condition', label: 'Starea acum', value: unit.current_condition ?? '', required: true }],
    submitLabel: 'Disponibil din nou',
    onSubmit: async (v) => {
      if (!v.condition.trim()) return 'Completați starea.';
      const { error } = await supabase.from('units')
        .update({ status: 'disponibil', current_condition: v.condition.trim() }).eq('id', unit.id);
      return error ? dbErrorMessage(error) : null;
    },
  });
  if (saved) refresh(`${unit.inventory_code} este din nou disponibil.`);
}

// ---------------------------------------------------------------------------
// Catalog
// ---------------------------------------------------------------------------

function catalogView(data, state, refresh, status) {
  const q = fold(state.search.trim());
  const unitMatches = (u, m) => !q || fold(`${u.inventory_code} ${u.serial_number ?? ''} ${m.name}`).includes(q);

  const cards = data.categories.map((c) => {
    const models = data.models
      .filter((m) => m.category_id === c.id && (state.showRetired || !m.retired))
      .map((m) => ({
        model: m,
        units: data.units.filter((u) => u.model_id === m.id
          && (state.showRetired || u.status !== 'retras') && unitMatches(u, m)),
        all: data.units.filter((u) => u.model_id === m.id),
      }))
      .filter(({ model, units }) => !q || units.length || fold(model.name).includes(q));
    if (q && models.length === 0) return null;

    return h('section', { class: 'card category' },
      h('div', { class: 'line-head' },
        h('h2', {}, c.name),
        canEdit
          ? h('span', { class: 'row-actions' },
              h('button', { type: 'button', class: 'link-button', onclick: () => editCategory(c, data, refresh) }, 'Editează'),
              h('button', { type: 'button', class: 'link-button', onclick: () => addModel(data, c.id, refresh) }, '+ Model'),
            )
          : null,
      ),
      models.length === 0
        ? h('p', { class: 'empty' }, 'Niciun model în această categorie.')
        : models.map((entry) => modelBlock(entry, data, refresh, Boolean(q))),
    );
  }).filter(Boolean);

  if (data.categories.length === 0) {
    return h('p', { class: 'empty' }, 'Catalogul este gol. Adăugați o categorie sau importați un fișier CSV.');
  }
  if (cards.length === 0) return h('p', { class: 'empty' }, 'Nimic nu se potrivește căutării.');
  return h('div', {}, cards);
}

function modelBlock({ model, units, all }, data, refresh, open) {
  const free = all.filter((u) => u.status === 'disponibil').length;
  const active = all.filter((u) => u.status !== 'retras').length;
  return h('details', { class: `model${model.retired ? ' retired' : ''}`, open },
    h('summary', {},
      h('span', { class: 'model-name' }, model.name),
      model.retired ? h('span', { class: 'badge muted' }, 'retras') : null,
      h('span', { class: 'model-count' }, `${active} ${active === 1 ? 'unitate' : 'unități'} · ${free} ${free === 1 ? 'disponibilă' : 'disponibile'}`),
    ),
    h('div', { class: 'model-body' },
      h('p', { class: 'hint' },
        model.code_prefix ? `Prefix coduri: ${model.code_prefix}` : 'Fără prefix de cod',
        model.notes ? ` · ${model.notes}` : ''),
      canEdit
        ? h('div', { class: 'row-actions' },
            h('button', { type: 'button', class: 'link-button', onclick: () => addUnits(model, data, refresh) }, '+ Unități'),
            h('button', { type: 'button', class: 'link-button', onclick: () => editModel(model, data, refresh) }, 'Editează modelul'),
          )
        : null,
      units.length === 0
        ? h('p', { class: 'empty' }, 'Nicio unitate.')
        : h('ul', { class: 'units' }, units.map((u) => unitRow(u, data, refresh))),
    ),
  );
}

function unitRow(u, data, refresh) {
  const open = data.openByUnit.get(u.id);
  return h('li', { class: `unit status-${u.status}` },
    h(canEdit ? 'button' : 'div', {
      type: canEdit ? 'button' : null, class: `unit-button${canEdit ? '' : ' readonly'}`,
      onclick: canEdit ? () => editUnit(u, data, refresh) : null,
    },
      h('span', { class: 'code' }, u.inventory_code),
      h('span', { class: `badge status ${u.status}` }, STATUS[u.status]),
      h('span', { class: 'unit-meta' },
        open ? `la ${open.borrowing.teacher.full_name}` : `Stare: ${u.current_condition ?? '—'}`,
        u.serial_number ? ` · Serie: ${u.serial_number}` : ''),
    ),
  );
}

// ---------------------------------------------------------------------------
// Dialogs: categories, models, units
// ---------------------------------------------------------------------------

const cleanName = (s) => s.trim().replace(/\s+/g, ' ');
const cleanPrefix = (s) => s.trim().toUpperCase().replace(/\s+/g, '');

function duplicateMessage(error, what) {
  return error.code === '23505' ? `Există deja ${what}.` : dbErrorMessage(error);
}

async function addCategory(refresh) {
  let name = '';
  const saved = await formDialog({
    title: 'Categorie nouă',
    fields: [{ name: 'name', label: 'Nume', required: true, placeholder: 'ex. Camere video' }],
    onSubmit: async (v) => {
      name = cleanName(v.name);
      if (!name) return 'Scrieți numele categoriei.';
      const { error } = await supabase.from('categories').insert({ name, sort_order: 100 });
      return error ? duplicateMessage(error, 'o categorie cu acest nume') : null;
    },
  });
  if (saved) refresh(`Categoria „${name}” a fost adăugată.`);
}

async function editCategory(category, data, refresh) {
  const empty = !data.models.some((m) => m.category_id === category.id);
  const saved = await formDialog({
    title: 'Editează categoria',
    fields: [
      { name: 'name', label: 'Nume', value: category.name, required: true },
      { name: 'sort_order', type: 'number', label: 'Ordinea în listă', value: category.sort_order, hint: 'Numerele mai mici apar primele.' },
    ],
    onSubmit: async (v) => {
      const name = cleanName(v.name);
      if (!name) return 'Scrieți numele categoriei.';
      const { error } = await supabase.from('categories')
        .update({ name, sort_order: Number(v.sort_order) || 0 }).eq('id', category.id);
      return error ? duplicateMessage(error, 'o categorie cu acest nume') : null;
    },
    extra: (close) => empty
      ? h('button', {
          type: 'button', class: 'link-button danger',
          onclick: async () => {
            if (!confirm(`Ștergeți categoria „${category.name}”?`)) return;
            const { error } = await supabase.from('categories').delete().eq('id', category.id);
            if (error) return alert(dbErrorMessage(error));
            close(true);
          },
        }, 'Șterge categoria (este goală)')
      : h('p', { class: 'hint' }, 'O categorie cu modele nu poate fi ștearsă.'),
  });
  if (saved) refresh('Categoria a fost salvată.');
}

function modelFields(data, model, categoryId) {
  return [
    {
      name: 'category_id', type: 'select', label: 'Categorie', value: model?.category_id ?? categoryId ?? '',
      options: data.categories.map((c) => [c.id, c.name]),
    },
    { name: 'name', label: 'Nume model', value: model?.name ?? '', required: true, placeholder: 'ex. Sony FX30' },
    {
      name: 'code_prefix', label: 'Prefix coduri (opțional)', value: model?.code_prefix ?? '',
      placeholder: 'ex. SONCAM', hint: 'Unitățile noi primesc coduri ca SONCAM1, SONCAM2…',
    },
    { name: 'notes', type: 'textarea', label: 'Observații (opțional)', value: model?.notes ?? '', rows: '2' },
  ];
}

function modelValues(v) {
  const prefix = cleanPrefix(v.code_prefix);
  if (prefix && !/^[A-Z0-9][A-Z0-9-]*$/.test(prefix)) return { error: 'Prefixul poate conține doar litere, cifre și „-”.' };
  const name = cleanName(v.name);
  if (!name) return { error: 'Scrieți numele modelului.' };
  return { row: { category_id: Number(v.category_id), name, code_prefix: prefix || null, notes: v.notes.trim() || null } };
}

function modelError(error) {
  if (error.code === '23505') {
    return /code_prefix/.test(error.message)
      ? 'Prefixul este deja folosit de alt model.'
      : 'Există deja un model cu acest nume în categorie.';
  }
  return dbErrorMessage(error);
}

async function addModel(data, categoryId, refresh) {
  let name = '';
  const saved = await formDialog({
    title: 'Model nou',
    fields: modelFields(data, null, categoryId),
    onSubmit: async (v) => {
      const { row, error: invalid } = modelValues(v);
      if (invalid) return invalid;
      name = row.name;
      const { error } = await supabase.from('models').insert(row);
      return error ? modelError(error) : null;
    },
  });
  if (saved) refresh(`Modelul „${name}” a fost adăugat. Adăugați-i unități cu „+ Unități”.`);
}

async function editModel(model, data, refresh) {
  const saved = await formDialog({
    title: 'Editează modelul',
    fields: [
      ...modelFields(data, model),
      {
        name: 'retired', type: 'checkbox', value: model.retired,
        label: 'Retras (nu mai apare la Luare în inventar; istoricul rămâne)',
      },
    ],
    onSubmit: async (v) => {
      const { row, error: invalid } = modelValues(v);
      if (invalid) return invalid;
      const { error } = await supabase.from('models').update({ ...row, retired: v.retired }).eq('id', model.id);
      return error ? modelError(error) : null;
    },
  });
  if (saved) refresh('Modelul a fost salvat.');
}

// Next free number after the highest existing PREFIX<n>.
function nextNumber(prefix, data) {
  let max = 0;
  const re = new RegExp(`^${prefix.replace(/[-]/g, '\\-')}(\\d+)$`);
  for (const u of data.units) {
    const m = u.inventory_code.match(re);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return max + 1;
}

async function addUnits(model, data, refresh) {
  const prefix = model.code_prefix;
  const preview = h('p', { class: 'hint', 'aria-live': 'polite' });
  let count = 0;

  const codesFor = (v) => {
    if (prefix) {
      const n = Math.max(0, Math.min(50, Number(v.count) || 0));
      const start = Math.max(1, Number(v.start) || 1);
      return Array.from({ length: n }, (_, i) => `${prefix}${start + i}`);
    }
    return v.codes.split(/[\n,;]+/).map((c) => c.replace(/\s+/g, '').toUpperCase()).filter(Boolean);
  };

  const showPreview = (_, inputs) => {
    const codes = codesFor({ count: inputs.count.value, start: inputs.start.value });
    preview.textContent = codes.length
      ? `Se vor adăuga: ${codes.length > 6 ? `${codes.slice(0, 3).join(', ')} … ${codes.at(-1)}` : codes.join(', ')}`
      : '';
  };
  const firstNumber = nextNumber(prefix ?? '', data);
  preview.textContent = prefix ? `Se vor adăuga: ${prefix}${firstNumber}` : '';

  const fields = prefix
    ? [
        { name: 'count', type: 'number', label: 'Câte unități', value: '1', min: '1', max: '50', inputmode: 'numeric', onInput: showPreview },
        { name: 'start', type: 'number', label: 'Începând cu numărul', value: String(firstNumber), min: '1', inputmode: 'numeric', onInput: showPreview },
        { type: 'element', element: preview },
      ]
    : [
        { name: 'codes', type: 'textarea', label: 'Codurile de inventar, câte unul pe rând', rows: '4', placeholder: 'MF123\nMF124' },
      ];
  fields.push({ name: 'condition', label: 'Starea', value: 'bună', required: true });

  const saved = await formDialog({
    title: `Unități noi: ${model.name}`,
    intro: prefix ? null : 'Acest model nu are prefix, așa că scrieți codurile complete.',
    fields,
    onSubmit: async (v) => {
      const codes = codesFor(v);
      if (codes.length === 0) return 'Nu este niciun cod de adăugat.';
      const taken = codes.filter((c) => data.units.some((u) => u.inventory_code === c));
      if (taken.length) return `Există deja: ${taken.join(', ')}.`;
      if (new Set(codes).size !== codes.length) return 'Un cod apare de două ori.';
      const { error } = await supabase.from('units').insert(codes.map((code) => ({
        model_id: model.id, inventory_code: code, current_condition: v.condition.trim() || 'bună',
      })));
      if (error) return duplicateMessage(error, 'o unitate cu unul dintre aceste coduri');
      count = codes.length;
      return null;
    },
  });
  if (saved) refresh(`${count === 1 ? 'O unitate a fost adăugată' : `${count} unități au fost adăugate`} la ${model.name}.`);
}

async function editUnit(unit, data, refresh) {
  const open = data.openByUnit.get(unit.id);
  const model = data.models.find((m) => m.id === unit.model_id);
  const statusOptions = open
    ? [['imprumutat', 'împrumutat']]
    : [['disponibil', 'disponibil'], ['in_service', 'în service'], ['retras', 'retras']];

  const saved = await formDialog({
    title: `${unit.inventory_code} · ${model.name}`,
    intro: open ? `Împrumutat acum de ${open.borrowing.teacher.full_name}. Starea se poate schimba după returnare.` : null,
    fields: [
      { name: 'inventory_code', label: 'Cod de inventar', value: unit.inventory_code, required: true },
      { name: 'serial_number', label: 'Serie (opțional)', value: unit.serial_number ?? '' },
      { name: 'current_condition', label: 'Starea', value: unit.current_condition ?? '' },
      { name: 'status', type: 'select', label: 'Status', value: unit.status, options: statusOptions, disabled: Boolean(open) },
    ],
    onSubmit: async (v) => {
      const code = v.inventory_code.replace(/\s+/g, '').toUpperCase();
      if (!code) return 'Codul de inventar nu poate fi gol.';
      const row = { inventory_code: code, serial_number: v.serial_number.trim() || null, current_condition: v.current_condition.trim() || null };
      if (!open) row.status = v.status;
      const { error } = await supabase.from('units').update(row).eq('id', unit.id);
      return error ? duplicateMessage(error, 'o unitate cu acest cod') : null;
    },
    extra: (close) => open ? null : h('button', {
      type: 'button', class: 'link-button danger',
      onclick: async () => {
        if (!confirm(`Ștergeți definitiv ${unit.inventory_code}? Se poate doar dacă nu a fost împrumutată niciodată.`)) return;
        const { error } = await supabase.from('units').delete().eq('id', unit.id);
        if (error) {
          return alert(error.code === '23503'
            ? `${unit.inventory_code} are istoric de împrumuturi și nu poate fi ștearsă. Alegeți statusul „retras”.`
            : dbErrorMessage(error));
        }
        close(true);
      },
    }, 'Șterge unitatea'),
  });
  if (saved) refresh(`${unit.inventory_code} a fost salvat.`);
}
