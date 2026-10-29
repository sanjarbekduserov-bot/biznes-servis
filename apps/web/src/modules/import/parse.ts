// Jadval matnini o'qish: Excel/Sheets'dan "CSV" yuklab olingan fayl yoki nusxa (Ctrl+C → Ctrl+V, tab bilan).
// Ajratgich avtomatik: tab, nuqta-vergul yoki vergul. Qo'shtirnoqli maydonlar qo'llab-quvvatlanadi.
export function parseTable(text: string): string[][] {
  const src = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const first = src.split('\n', 1)[0] ?? '';
  const delim = first.includes('\t') ? '\t' : (first.split(';').length > first.split(',').length ? ';' : ',');
  const rows: string[][] = [];
  let row: string[] = []; let cell = ''; let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === delim) { row.push(cell.trim()); cell = ''; }
    else if (ch === '\n') { row.push(cell.trim()); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell.trim()); rows.push(row); }
  return rows.filter((r) => r.some((c) => c !== ''));
}

export type Field = { key: string; label: string; required?: boolean; kind?: 'number' | 'money' | 'date' | 'unit' | 'phone';
  synonyms: string[] };

export const PRODUCT_FIELDS: Field[] = [
  { key: 'code', label: 'Kod', required: true, synonyms: ['kod', 'code', 'код', 'артикул', 'sku', 'tovar kodi'] },
  { key: 'name', label: 'Nomi', synonyms: ['nomi', 'nom', 'tovar', 'tovar nomi', 'name', 'наименование', 'название', 'товар'] },
  { key: 'category', label: 'Kategoriya', synonyms: ['kategoriya', 'toifa', 'guruh', 'category', 'категория', 'группа'] },
  { key: 'unit', label: 'Birlik', kind: 'unit', synonyms: ['birlik', "o'lchov", 'olchov', 'unit', 'ед', 'ед.изм', 'единица'] },
  { key: 'buy_price', label: 'Kirim narxi', kind: 'money', synonyms: ['kirim narxi', 'tannarx', 'olish narxi', 'kelish narxi', 'buy', 'cost', 'закуп', 'закупочная цена', 'себестоимость'] },
  { key: 'sell_price', label: 'Sotuv narxi', kind: 'money', synonyms: ['sotuv narxi', 'narx', 'narxi', 'sotish narxi', 'price', 'sell', 'цена', 'цена продажи'] },
  { key: 'stock', label: 'Qoldiq', kind: 'number', synonyms: ['qoldiq', 'soni', 'miqdor', 'ombor', 'stock', 'qty', 'остаток', 'количество', 'кол-во'] },
  { key: 'min_stock', label: 'Min qoldiq', kind: 'number', synonyms: ['min qoldiq', 'minimal', 'min', 'мин', 'минимум', 'мин. остаток'] },
  { key: 'barcode', label: 'Shtrix-kod', synonyms: ['shtrix-kod', 'shtrix kod', 'shtrix', 'barcode', 'ean', 'штрих-код', 'штрихкод'] },
];

export const DEBT_FIELDS: Field[] = [
  { key: 'name', label: 'Mijoz', required: true, synonyms: ['mijoz', 'ism', 'ismi', 'name', 'клиент', 'имя', 'фио'] },
  { key: 'phone', label: 'Telefon', kind: 'phone', synonyms: ['telefon', 'tel', 'phone', 'телефон', 'тел'] },
  { key: 'amount', label: 'Qarz summasi', required: true, kind: 'money', synonyms: ['qarz', 'summa', 'qarz summasi', 'amount', 'debt', 'сумма', 'долг'] },
  { key: 'due_date', label: 'Muddat', kind: 'date', synonyms: ['muddat', 'muddati', 'qaytarish sanasi', 'due', 'срок', 'дата возврата'] },
  { key: 'note', label: 'Izoh', synonyms: ['izoh', 'note', 'комментарий', 'примечание'] },
];

const norm = (s: string) => s.toLowerCase().replace(/[’ʻ`]/g, "'").replace(/\s+/g, ' ').trim();

// Sarlavha → maydon: avval to'liq mos, keyin "boshlanishi" bo'yicha. Har ustun bir marta.
export function guessMapping(header: string[], fields: Field[]): Record<string, number> {
  const map: Record<string, number> = {};
  const used = new Set<number>();
  for (const pass of ['exact', 'prefix'] as const) {
    for (const f of fields) {
      if (map[f.key] !== undefined) continue;
      const idx = header.findIndex((h, i) => !used.has(i) && f.synonyms.some((s) =>
        pass === 'exact' ? norm(h) === s : norm(h).startsWith(s)));
      if (idx >= 0) { map[f.key] = idx; used.add(idx); }
    }
  }
  return map;
}

const UNITS: Record<string, string> = {
  dona: 'dona', 'шт': 'dona', 'шт.': 'dona', pcs: 'dona', ta: 'dona',
  kg: 'kg', 'кг': 'kg', litr: 'litr', l: 'litr', 'л': 'litr', metr: 'metr', m: 'metr', 'м': 'metr', quti: 'quti', 'коробка': 'quti',
};

export function toNumber(v: string): number | null {
  let s = v.replace(/so'?m|сум|uzs/gi, '').replace(/[\s\u00a0]/g, '');
  // "14,000" yoki "1,250,000" — minglik ajratgich; "12,5" — o'nlik vergul
  s = /^-?\d{1,3}(,\d{3})+$/.test(s) ? s.replace(/,/g, '') : s.replace(',', '.');
  if (s === '') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}

export function toDate(v: string): string | null {
  const s = v.trim();
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const m = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);
  return m ? `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}` : s;   // noto'g'ri bo'lsa server rad etadi
}

export function toPhone(v: string): string | null {
  const d = v.replace(/\D/g, '');
  if (!d) return null;
  if (d.length === 9) return `+998${d}`;
  if (d.length === 12 && d.startsWith('998')) return `+${d}`;
  return v;
}

// Qatorlarni serverga yuboriladigan obyektlarga aylantirish
export function buildRows(data: string[][], map: Record<string, number>, fields: Field[]): Record<string, string | number | null>[] {
  return data.map((r) => {
    const o: Record<string, string | number | null> = {};
    for (const f of fields) {
      const idx = map[f.key];
      if (idx === undefined) continue;
      const raw = (r[idx] ?? '').trim();
      if (raw === '') continue;
      if (f.kind === 'number' || f.kind === 'money') {
        const n = toNumber(raw);
        o[f.key] = n === null ? null : Number.isNaN(n) ? raw : f.kind === 'money' ? Math.round(n) : n;
      }
      else if (f.kind === 'date') o[f.key] = toDate(raw);
      else if (f.kind === 'phone') o[f.key] = toPhone(raw);
      else if (f.kind === 'unit') o[f.key] = UNITS[norm(raw)] ?? raw;
      else o[f.key] = raw;
    }
    return o;
  });
}

export function templateCsv(fields: Field[], example: string[]): string {
  return '﻿' + [fields.map((f) => f.label).join(';'), example.join(';')].join('\n');
}
