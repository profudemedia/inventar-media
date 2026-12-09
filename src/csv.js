// Reading the equipment CSV.
//
// Excel in Romanian saves CSV with ";" between columns and, depending on the
// version, in Windows-1250 instead of UTF-8. Both are handled here.

export async function readTextFile(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1250').decode(bytes);
  }
}

// Old Romanian files (Windows-1250, older keyboards) use ş/ţ with a cedilla
// instead of the correct ș/ț with a comma below. They look alike but are
// different letters, so a search for "ușor" would miss "uşor". Normalise them.
export function fixRomanian(text) {
  return text.replace(/[\u015F\u015E\u0163\u0162]/g,
    (c) => ({ '\u015F': '\u0219', '\u015E': '\u0218', '\u0163': '\u021B', '\u0162': '\u021A' }[c]));
}

// Parse CSV text into rows of strings. Supports quoted fields ("a;b", "say ""hi""")
// and picks the separator (; , or tab) that splits the first line the most.
export function parseCsv(text) {
  text = fixRomanian(text.replace(/^\uFEFF/, ''));
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
  const sep = [';', ',', '\t']
    .map((s) => [s, firstLine.split(s).length])
    .sort((a, b) => b[1] - a[1])[0][0];

  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') {
      quoted = true;
    } else if (c === sep) {
      row.push(field); field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      rows.push(row); row = [];
    } else {
      field += c;
    }
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((cell) => cell.trim() !== ''));
}

// Header names people are likely to type, without diacritics or spaces.
const HEADERS = {
  categorie: ['categorie', 'categoria', 'category'],
  model: ['model', 'denumire', 'echipament'],
  cod_inventar: ['codinventar', 'nrinventar', 'numarinventar', 'cod', 'inventar', 'nrinv'],
  serie: ['serie', 'seria', 'serial', 'numarserie', 'nrserie', 'serialnumber'],
  stare: ['stare', 'starea', 'conditie', 'condition'],
};

const fold = (s) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/[^a-z0-9]/g, '');

// rows[0] is the header. Returns { columns: {key: index}, missing: [keys], records: [{rand, ...}] }.
export function mapColumns(rows) {
  const header = (rows[0] ?? []).map(fold);
  const columns = {};
  for (const [key, names] of Object.entries(HEADERS)) {
    const index = header.findIndex((h) => names.includes(h));
    if (index >= 0) columns[key] = index;
  }
  const missing = ['categorie', 'model', 'cod_inventar'].filter((k) => !(k in columns));
  const records = rows.slice(1).map((cells, i) => {
    const get = (key) => (key in columns ? (cells[columns[key]] ?? '').trim() : '');
    return {
      rand: i + 2, // line number as the person sees it in Excel
      categorie: get('categorie'),
      model: get('model'),
      cod_inventar: get('cod_inventar').replace(/\s+/g, '').toUpperCase(),
      serie: get('serie'),
      stare: get('stare'),
    };
  });
  return { columns, missing, records };
}

export const TEMPLATE_CSV = '\uFEFFcategorie;model;cod_inventar;serie;stare\r\n'
  + 'Camere video;Sony FX30;SONCAM1;5012345;bună\r\n'
  + 'Camere video;Sony FX30;SONCAM2;5012346;bună\r\n'
  + 'Trepiede;Manfrotto 290;MANTRE1;;zgârieturi minore\r\n';
