import { h, message } from '../dom.js';
import { supabase } from '../supabase.js';
import { dbErrorMessage } from '../errors.js';
import { readTextFile, parseCsv, mapColumns, TEMPLATE_CSV } from '../csv.js';
import { download } from '../xlsx.js';
import { page, backLink } from './layout.js';

// Import CSV (admin only): read a file (or pasted text), preview every row
// with what will happen to it, then send the good rows to import_units,
// which saves them all in one transaction.

// "1 rând", "2 rânduri", "20 de rânduri" (Romanian adds "de" from 20 on).
function plural(n, one, many) {
  if (n === 1) return `1 ${one}`;
  const de = n >= 20 && (n % 100 === 0 || n % 100 >= 20) ? 'de ' : '';
  return `${n} ${de}${many}`;
}

// Same rule as app_private.fold_name in the database (keep the two in step):
// ignore capitals, extra spaces and these diacritics.
const FOLD_FROM = 'ăâîșşțţáàäéèëíìïóòöőúùüűçñĂÂÎȘŞȚŢÁÀÄÉÈËÍÌÏÓÒÖŐÚÙÜŰÇÑ';
const FOLD_TO = 'aaissttaaaeeeiiioooouuuucnaaissttaaaeeeiiioooouuuucn';
export function foldName(s) {
  const spaced = (s ?? '').trim().replace(/\s+/g, ' ');
  let out = '';
  for (const c of spaced) {
    const i = FOLD_FROM.indexOf(c);
    out += i >= 0 ? FOLD_TO[i] : c;
  }
  return out.toLowerCase();
}
const fold = foldName;

async function loadExisting() {
  const [categories, models, units] = await Promise.all([
    supabase.from('categories').select('id, name'),
    supabase.from('models').select('id, category_id, name'),
    supabase.from('units').select('inventory_code').range(0, 9999),
  ]);
  const error = categories.error || models.error || units.error;
  if (error) throw error;
  return {
    categories: categories.data,
    models: models.data,
    codes: new Set(units.data.map((u) => u.inventory_code)),
  };
}

// What will happen to each row: a problem, or which new things it creates.
function analyse(records, existing) {
  const seenCodes = new Map();
  const newCategories = new Set();
  const newModels = new Set();
  const catByName = new Map(existing.categories.map((c) => [fold(c.name), c]));

  const rows = records.map((r) => {
    let problem = null;
    if (!r.categorie) problem = 'lipsește categoria';
    else if (!r.model) problem = 'lipsește modelul';
    else if (!r.cod_inventar) problem = 'lipsește codul de inventar';
    else if (existing.codes.has(r.cod_inventar)) problem = 'codul există deja în aplicație';
    else if (seenCodes.has(r.cod_inventar)) problem = `codul apare și pe rândul ${seenCodes.get(r.cod_inventar)}`;
    if (r.cod_inventar && !seenCodes.has(r.cod_inventar)) seenCodes.set(r.cod_inventar, r.rand);

    const notes = [];
    if (!problem) {
      const cat = catByName.get(fold(r.categorie));
      const catKey = fold(r.categorie);
      if (!cat) {
        if (!newCategories.has(catKey)) notes.push('categorie nouă');
        newCategories.add(catKey);
      }
      const modelKey = `${catKey}|${fold(r.model)}`;
      const exists = cat && existing.models.some((m) => m.category_id === cat.id && fold(m.name) === fold(r.model));
      if (!exists) {
        if (!newModels.has(modelKey)) notes.push('model nou');
        newModels.add(modelKey);
      }
    }
    return { ...r, problem, notes };
  });

  return {
    rows,
    good: rows.filter((r) => !r.problem),
    bad: rows.filter((r) => r.problem),
    newCategories: newCategories.size,
    newModels: newModels.size,
  };
}

export async function importView({ profile }) {
  let existing;
  try {
    existing = await loadExisting();
  } catch (error) {
    return page(profile, 'Import CSV',
      h('p', { class: 'message error', role: 'alert' }, dbErrorMessage(error)), backLink('#/echipamente'));
  }

  const status = h('p', { class: 'message' });
  const preview = h('div', {});
  const pasted = h('textarea', { rows: '5', placeholder: 'categorie;model;cod_inventar;serie;stare\nCamere video;Sony FX30;SONCAM1;5012345;bună' });

  function show(text) {
    message(status, '');
    const rows = parseCsv(text);
    if (rows.length < 2) {
      preview.replaceChildren();
      return message(status, 'Fișierul nu are rânduri de importat (primul rând trebuie să fie capul de tabel).');
    }
    const { missing, records } = mapColumns(rows);
    if (missing.length) {
      preview.replaceChildren();
      return message(status, `Lipsesc coloanele: ${missing.join(', ')}. Primul rând trebuie să conțină: categorie, model, cod_inventar (serie și stare sunt opționale).`);
    }
    preview.replaceChildren(previewView(analyse(records, existing)));
  }

  const file = h('input', {
    type: 'file', accept: '.csv,.txt,text/csv', class: 'visually-hidden', 'aria-label': 'Fișier CSV',
    onchange: async (e) => {
      const f = e.target.files[0];
      if (f) show(await readTextFile(f));
    },
  });

  return page(profile, 'Import CSV',
    h('section', { class: 'card stack' },
      h('p', {}, 'Un rând pentru fiecare bucată de echipament. Coloane: ',
        h('strong', {}, 'categorie, model, cod_inventar'), ' și, opțional, ', h('strong', {}, 'serie, stare'), '.'),
      h('p', { class: 'hint' },
        'Din Excel: Fișier → Salvare ca → CSV. Categoriile și modelele noi se creează singure; ',
        'nimic nu se salvează înainte să vedeți lista și să confirmați.'),
      h('button', {
        type: 'button', class: 'link-button',
        onclick: () => download(new Blob([TEMPLATE_CSV], { type: 'text/csv' }), 'model-echipamente.csv'),
      }, 'Descarcă un fișier model'),
      h('label', { class: 'button primary photo-button' }, 'Alege fișierul CSV', file),
      h('label', {}, 'sau lipiți aici rândurile (din Excel sau dintr-un fișier)', pasted),
      h('button', { type: 'button', class: 'button', onclick: () => show(pasted.value) }, 'Previzualizează'),
      status,
    ),
    preview,
    backLink('#/echipamente', '← Înapoi la Echipamente'),
  );
}

function previewView(result) {
  const status = h('p', { class: 'message' });
  const { rows, good, bad } = result;
  const importButton = h('button', { type: 'button', class: 'button primary', disabled: good.length === 0 },
    bad.length
      ? `Importă cele ${good.length} rânduri corecte (${bad.length} ${bad.length === 1 ? 'rămâne' : 'rămân'} pe dinafară)`
      : `Importă ${good.length} ${good.length === 1 ? 'unitate' : 'unități'}`);

  importButton.addEventListener('click', async () => {
    importButton.disabled = true;
    message(status, 'Se importă…', 'info');
    const { data, error } = await supabase.rpc('import_units', {
      p_rows: good.map(({ rand, categorie, model, cod_inventar, serie, stare }) =>
        ({ rand, categorie, model, cod_inventar, serie, stare })),
    });
    if (error) {
      importButton.disabled = false;
      return message(status, `${dbErrorMessage(error)} Nu s-a salvat nimic.`);
    }
    status.closest('section').replaceWith(h('section', { class: 'card done', role: 'status' },
      h('h2', {}, 'Import reușit'),
      h('p', {}, `Au fost adăugate: ${plural(data.units, 'unitate', 'unități')}, `
        + `${plural(data.models, 'model nou', 'modele noi')}, ${plural(data.categories, 'categorie nouă', 'categorii noi')}.`),
      h('a', { class: 'button primary', href: '#/echipamente' }, 'Vezi Echipamente'),
    ));
  });

  return h('section', { class: 'card stack' },
    h('h2', {}, 'Previzualizare'),
    h('p', {},
      `${plural(rows.length, 'rând citit', 'rânduri citite')}: ${plural(good.length, 'corect', 'corecte')}`,
      bad.length ? h('strong', { class: 'error-text' }, `, ${bad.length} cu probleme`) : '',
      `. Se vor crea ${plural(result.newCategories, 'categorie nouă', 'categorii noi')} și `
        + `${plural(result.newModels, 'model nou', 'modele noi')}.`),
    h('div', { class: 'table-wrap' },
      h('table', { class: 'preview' },
        h('thead', {}, h('tr', {},
          ['Rând', 'Cod', 'Ce se întâmplă', 'Categorie', 'Model', 'Serie', 'Stare'].map((t) => h('th', {}, t)))),
        h('tbody', {}, rows.map((r) => h('tr', { class: r.problem ? 'bad' : '' },
          h('td', {}, String(r.rand)),
          h('td', { class: 'mono' }, r.cod_inventar),
          h('td', { class: 'what' }, r.problem ?? (r.notes.length ? `se adaugă (${r.notes.join(', ')})` : 'se adaugă')),
          h('td', {}, r.categorie),
          h('td', {}, r.model),
          h('td', {}, r.serie),
          h('td', {}, r.stare || 'bună'),
        ))),
      ),
    ),
    status,
    importButton,
  );
}
