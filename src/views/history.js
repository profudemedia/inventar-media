import { h, formatDate } from '../dom.js';
import { supabase } from '../supabase.js';
import { dbErrorMessage } from '../errors.js';
import { xlsxBlob, download } from '../xlsx.js';
import { page, backLink } from './layout.js';

// Istoric (admin only): every borrowed piece, by item or by teacher.
// Filters: search, date range, category, still out, came back defect.
// Each record opens to show the signature and any damage photo.
// "Export Excel" downloads exactly what the filters show.

const STATUS_LABEL = {
  disponibil: 'disponibil', imprumutat: 'împrumutat', in_service: 'în service', retras: 'retras',
};

const PAGE = 1000; // Supabase returns at most 1000 rows per request

async function loadHistory() {
  const rows = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from('borrowing_items')
      .select(`id, condition_out, condition_in, returned_at, damaged, return_notes, damage_photo_path, return_signature_path,
        unit:units(id, inventory_code, status),
        model:models(name, category:categories(id, name)),
        borrowing:borrowings(id, created_at, signature_path, notes, teacher:profiles(id, full_name)),
        returner:profiles(full_name)`)
      .order('id', { ascending: false })
      .range(from, from + PAGE - 1);
    if (error) throw error;
    rows.push(...data);
    if (data.length < PAGE) break;
  }
  return rows.map((r) => ({
    id: r.id,
    code: r.unit.inventory_code,
    unitStatus: r.unit.status,
    model: r.model.name,
    categoryId: r.model.category.id,
    category: r.model.category.name,
    teacherId: r.borrowing.teacher.id,
    teacher: r.borrowing.teacher.full_name,
    takenAt: new Date(r.borrowing.created_at),
    conditionOut: r.condition_out,
    notes: r.borrowing.notes,
    signaturePath: r.borrowing.signature_path,
    returnedAt: r.returned_at ? new Date(r.returned_at) : null,
    returnedBy: r.returner?.full_name ?? null,
    conditionIn: r.condition_in,
    damaged: r.damaged,
    returnNotes: r.return_notes,
    photoPath: r.damage_photo_path,
    returnSignaturePath: r.return_signature_path,
  }));
}

// Case- and diacritic-insensitive matching: "stefan" finds "Ștefan".
const fold = (s) => (s ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
const byCode = new Intl.Collator('ro', { numeric: true }).compare;

export async function historyView({ profile }) {
  let records;
  try {
    records = await loadHistory();
  } catch (error) {
    return page(profile, 'Istoric',
      h('p', { class: 'message error', role: 'alert' }, dbErrorMessage(error)), backLink());
  }

  const state = {
    view: 'item', search: '', from: '', to: '', categoryId: null, onlyOut: false, onlyDamaged: false,
  };
  const results = h('div', {});
  const exportButton = h('button', { type: 'button', class: 'button' });

  const categories = [...new Map(records.map((r) => [r.categoryId, r.category])).entries()]
    .sort((a, b) => a[1].localeCompare(b[1], 'ro'));

  function filtered() {
    const q = fold(state.search.trim());
    const from = state.from ? new Date(`${state.from}T00:00:00`) : null;
    const to = state.to ? new Date(`${state.to}T23:59:59.999`) : null;
    return records.filter((r) => {
      if (from && r.takenAt < from) return false;
      if (to && r.takenAt > to) return false;
      if (state.categoryId && r.categoryId !== state.categoryId) return false;
      if (state.onlyOut && r.returnedAt) return false;
      if (state.onlyDamaged && !r.damaged) return false;
      if (q) {
        const hay = state.view === 'item' ? `${r.code} ${r.model}` : r.teacher;
        if (!fold(hay).includes(q)) return false;
      }
      return true;
    });
  }

  function update() {
    const list = filtered();
    exportButton.textContent = `Export Excel (${list.length} ${list.length === 1 ? 'rând' : 'rânduri'})`;
    exportButton.disabled = list.length === 0;
    exportButton.onclick = () => exportExcel(list);
    results.replaceChildren(renderGroups(list, state.view));
  }

  const viewButtons = h('div', { class: 'segmented', role: 'group', 'aria-label': 'Vizualizare' });
  function renderViewButtons() {
    viewButtons.replaceChildren(
      ...[['item', 'Pe echipament'], ['teacher', 'Pe profesor']].map(([value, label]) =>
        h('button', {
          type: 'button', 'aria-pressed': String(state.view === value),
          class: state.view === value ? 'active' : '',
          onclick: () => {
            state.view = value;
            search.placeholder = searchHint();
            renderViewButtons();
            update();
          },
        }, label)),
    );
  }
  const searchHint = () => (state.view === 'item' ? 'cod sau model, ex. SONCAM1' : 'numele profesorului');

  const search = h('input', {
    type: 'search', placeholder: searchHint(),
    oninput: (e) => { state.search = e.target.value; update(); },
  });
  const from = h('input', { type: 'date', oninput: (e) => { state.from = e.target.value; update(); } });
  const to = h('input', { type: 'date', oninput: (e) => { state.to = e.target.value; update(); } });
  const category = h('select', {
    onchange: (e) => { state.categoryId = e.target.value ? Number(e.target.value) : null; update(); },
  },
    h('option', { value: '' }, 'Toate categoriile'),
    categories.map(([id, name]) => h('option', { value: String(id) }, name)),
  );
  const check = (label, key) => h('label', { class: 'check' },
    h('input', { type: 'checkbox', onchange: (e) => { state[key] = e.target.checked; update(); } }),
    label);

  renderViewButtons();
  update();

  return page(profile, 'Istoric',
    h('section', { class: 'card stack filters' },
      viewButtons,
      h('label', {}, 'Caută', search),
      h('div', { class: 'two' }, h('label', {}, 'De la', from), h('label', {}, 'Până la', to)),
      h('label', {}, 'Categorie', category),
      check('Doar ce este încă împrumutat', 'onlyOut'),
      check('Doar ce a fost returnat cu defect', 'onlyDamaged'),
      exportButton,
    ),
    results,
    backLink(),
  );
}

// ---------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------

function renderGroups(list, view) {
  if (list.length === 0) {
    return h('p', { class: 'empty' }, 'Nicio înregistrare pentru filtrele alese.');
  }
  const key = view === 'item' ? (r) => r.code : (r) => r.teacherId;
  const groups = new Map();
  for (const r of list) {
    if (!groups.has(key(r))) groups.set(key(r), []);
    groups.get(key(r)).push(r);
  }
  const ordered = [...groups.values()].sort(view === 'item'
    ? (a, b) => byCode(a[0].code, b[0].code)
    : (a, b) => a[0].teacher.localeCompare(b[0].teacher, 'ro'));
  for (const g of ordered) g.sort((a, b) => b.takenAt - a.takenAt);

  return h('div', {},
    h('p', { class: 'hint' }, `${list.length} ${list.length === 1 ? 'înregistrare' : 'înregistrări'}`),
    ordered.map((group) => {
      const first = group[0];
      const out = group.filter((r) => !r.returnedAt).length;
      const title = view === 'item'
        ? h('h2', {}, h('span', { class: 'code' }, first.code), ` ${first.model}`)
        : h('h2', {}, first.teacher);
      const sub = view === 'item'
        ? `${first.category} · acum: ${STATUS_LABEL[first.unitStatus]}`
        : `${group.length} ${group.length === 1 ? 'echipament împrumutat' : 'echipamente împrumutate'}${out ? ` · ${out} încă la el/ea` : ''}`;
      return h('section', { class: 'card history-group' },
        title,
        h('p', { class: 'hint' }, sub),
        h('div', { class: 'records' }, group.map((r) => recordRow(r, view))),
      );
    }),
  );
}

function recordRow(r, view) {
  const who = view === 'item' ? r.teacher : `${r.code} · ${r.model}`;
  const badges = [
    !r.returnedAt ? h('span', { class: 'badge' }, 'împrumutat') : null,
    r.damaged ? h('span', { class: 'badge danger' }, 'defect') : null,
  ];
  const media = h('div', { class: 'media' });
  let loaded = false;

  const details = h('details', {
    class: 'record',
    ontoggle: async () => {
      if (!details.open || loaded) return;
      loaded = true;
      media.replaceChildren(h('p', { class: 'hint' }, 'Se încarcă imaginile…'));
      media.replaceChildren(...await images(r));
    },
  },
    h('summary', {},
      h('span', { class: 'record-date' }, formatDate(r.takenAt.toISOString())),
      h('span', { class: 'record-who' }, who),
      h('span', { class: 'record-badges' }, badges),
    ),
    h('dl', { class: 'facts' },
      h('dt', {}, 'Luat de'), h('dd', {}, r.teacher),
      h('dt', {}, 'Luat la'), h('dd', {}, formatDate(r.takenAt.toISOString())),
      h('dt', {}, 'Starea la preluare'), h('dd', {}, r.conditionOut),
      r.notes ? [h('dt', {}, 'Observații'), h('dd', {}, r.notes)] : null,
      h('dt', {}, 'Returnat la'), h('dd', {}, r.returnedAt ? formatDate(r.returnedAt.toISOString()) : '— încă împrumutat'),
      r.returnedAt && r.returnedBy !== r.teacher ? [h('dt', {}, 'Returnat de'), h('dd', {}, r.returnedBy)] : null,
      r.returnedAt ? [h('dt', {}, 'Starea la returnare'), h('dd', {}, r.conditionIn)] : null,
      r.returnNotes ? [h('dt', {}, 'Observații la returnare'), h('dd', {}, r.returnNotes)] : null,
    ),
    media,
  );
  return details;
}

// Signature and damage photo live in private buckets: the admin gets
// short-lived links to them.
async function images(r) {
  const out = [];
  const signed = async (bucket, path) => {
    const { data, error } = await supabase.storage.from(bucket).createSignedUrl(path, 3600);
    return error ? null : data.signedUrl;
  };
  const sig = await signed('signatures', r.signaturePath);
  out.push(h('figure', {},
    sig ? h('img', { src: sig, alt: `Semnătura lui ${r.teacher}`, class: 'signature-img' })
        : h('p', { class: 'message error' }, 'Semnătura nu poate fi afișată.'),
    h('figcaption', {}, 'Semnătura la preluare')));
  if (r.returnSignaturePath) {
    const back = await signed('signatures', r.returnSignaturePath);
    out.push(h('figure', {},
      back ? h('img', { src: back, alt: `Semnătura la returnare, ${r.code}`, class: 'signature-img' })
           : h('p', { class: 'message error' }, 'Semnătura nu poate fi afișată.'),
      h('figcaption', {}, 'Semnătura la returnare')));
  } else if (r.returnedAt) {
    out.push(h('p', { class: 'hint' }, `Returnat de ${r.returnedBy} fără semnătură (în numele profesorului).`));
  }
  if (r.photoPath) {
    const photo = await signed('damage-photos', r.photoPath);
    out.push(h('figure', {},
      photo ? h('a', { href: photo, target: '_blank', rel: 'noopener' },
                h('img', { src: photo, alt: `Fotografie ${r.code}`, class: 'photo-img' }))
            : h('p', { class: 'message error' }, 'Fotografia nu poate fi afișată.'),
      h('figcaption', {}, 'Fotografie la returnare')));
  }
  return out;
}

// ---------------------------------------------------------------------------
// Excel
// ---------------------------------------------------------------------------

function exportExcel(list) {
  const columns = [
    { title: 'Data împrumutului', width: 18, type: 'date' },
    { title: 'Profesor', width: 24 },
    { title: 'Categorie', width: 16 },
    { title: 'Model', width: 24 },
    { title: 'Nr. inventar', width: 14 },
    { title: 'Starea la preluare', width: 24 },
    { title: 'Observații la împrumut', width: 28 },
    { title: 'Data returnării', width: 18, type: 'date' },
    { title: 'Returnat de', width: 22 },
    { title: 'Starea la returnare', width: 24 },
    { title: 'Defect', width: 8 },
    { title: 'Observații la returnare', width: 30 },
  ];
  const rows = [...list].sort((a, b) => b.takenAt - a.takenAt).map((r) => [
    r.takenAt, r.teacher, r.category, r.model, r.code, r.conditionOut, r.notes,
    r.returnedAt, r.returnedBy, r.conditionIn, r.returnedAt ? (r.damaged ? 'Da' : 'Nu') : '', r.returnNotes,
  ]);
  const today = new Date().toLocaleDateString('sv-SE'); // YYYY-MM-DD
  download(xlsxBlob('Istoric', columns, rows), `istoric-inventar-media-${today}.xlsx`);
}
