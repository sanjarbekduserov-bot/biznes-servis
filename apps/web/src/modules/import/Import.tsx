import { useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ApiError, post } from '../../shared/api/client';
import { som } from '../../shared/format';
import { DEBT_FIELDS, PRODUCT_FIELDS, buildRows, guessMapping, parseTable, templateCsv, type Field } from './parse';

interface Result { dry_run: boolean; total: number; created: number; updated?: number; amount?: number;
  errors: { row: number; code: string | null; error: string }[] }

const ERRORS: Record<string, string> = {
  code_required: 'kod yo\'q', name_required: 'nom yo\'q', price_required: 'sotuv narxi yo\'q',
  product_code_taken: 'kod band', barcode_taken: 'shtrix-kod boshqa tovarda', invalid_qty: 'qoldiq noto\'g\'ri',
  invalid_amount: 'summa noto\'g\'ri', customer_name_required: 'mijoz ismi yo\'q', already_imported: 'avval yuklangan',
  validation: 'qiymat noto\'g\'ri (raqam, sana yoki birlikni tekshiring)',
};

const KINDS = {
  products: { title: 'Tovarlar va qoldiqlar', fields: PRODUCT_FIELDS, url: '/v1/import/products',
    example: ['T001', 'Shakar 1 kg', 'Oziq-ovqat', 'dona', '12000', '14000', '50', '5', '4780000000101'] },
  debts: { title: "Mijozlar qarzi (boshlang'ich)", fields: DEBT_FIELDS, url: '/v1/import/debts',
    example: ['Karim aka', '+998901234567', '250000', '2026-11-30', 'Daftardan'] },
} as const;
type Kind = keyof typeof KINDS;

// Eski fayldan yuklash (TZ 2.0, 3.2): Excel/Sheets → CSV fayl yoki nusxa → ustunlarni moslash → tekshirish → yuklash.
export function ImportCard() {
  const [open, setOpen] = useState<Kind | null>(null);
  return (
    <div className="card">
      <h2 style={{ marginTop: 0, fontSize: 17 }}>Eski fayldan yuklash</h2>
      <p className="muted">Excel yoki Google Sheets'dagi tovarlar, qoldiqlar va qarzlarni bir marta yuklang. Avval tekshiriladi — xato qatorlar ko'rsatiladi.</p>
      <div className="toolbar">
        <button className="btn btn-primary" onClick={() => setOpen('products')}>Tovarlarni yuklash</button>
        <button className="btn" onClick={() => setOpen('debts')}>Qarzlarni yuklash</button>
      </div>
      {open && <ImportSheet kind={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function ImportSheet({ kind, onClose }: { kind: Kind; onClose: () => void }) {
  const qc = useQueryClient();
  const k = KINDS[kind];
  const [table, setTable] = useState<string[][] | null>(null);
  const [map, setMap] = useState<Record<string, number>>({});
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState('');

  function load(text: string) {
    const t = parseTable(text);
    if (t.length < 2) { setError("Jadval topilmadi: birinchi qatorda sarlavhalar, keyin ma'lumot bo'lsin"); return; }
    setError(''); setResult(null);
    setTable(t);
    setMap(guessMapping(t[0]!, k.fields));
  }

  const rows = useMemo(() => (table ? buildRows(table.slice(1), map, k.fields) : []), [table, map, k.fields]);
  const missing = k.fields.filter((f) => f.required && map[f.key] === undefined);

  const send = useMutation({
    mutationFn: (dry: boolean) => post<Result>(k.url, { rows, dry_run: dry }),
    onSuccess: (r) => {
      setResult(r);
      if (!r.dry_run) {
        void qc.invalidateQueries({ queryKey: ['products'] });
        void qc.invalidateQueries({ queryKey: ['debts'] });
        void qc.invalidateQueries({ queryKey: ['dashboard'] });
      }
    },
    onError: (e) => setError(e instanceof ApiError ? e.message : "Aloqa yo'q"),
  });

  const download = () => {
    const url = URL.createObjectURL(new Blob([templateCsv(k.fields, [...k.example])], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = kind === 'products' ? 'tovarlar_shablon.csv' : 'qarzlar_shablon.csv'; a.click();
    URL.revokeObjectURL(url);
  };

  const done = result && !result.dry_run;
  return (
    <div className="sheet" onClick={onClose}>
      <div className="card import-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>{k.title}</h2><button className="btn" onClick={onClose} aria-label="Yopish">✕</button></div>

        {!table && (
          <>
            <ol className="muted" style={{ paddingLeft: 18 }}>
              <li>Excel'da: Fayl → Saqlash → <strong>CSV</strong>. Google Sheets'da: Fayl → Yuklab olish → <strong>CSV</strong>.</li>
              <li>Yoki jadvalni belgilab nusxa oling (Ctrl+C) va pastga qo'ying.</li>
              <li>Birinchi qator — sarlavhalar ({k.fields.filter((f) => f.required).map((f) => f.label).join(', ')} majburiy).</li>
            </ol>
            <div className="toolbar">
              <label className="btn btn-primary">Fayl tanlash
                <input type="file" accept=".csv,.tsv,.txt,text/csv" hidden onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void f.text().then(load);
                }} /></label>
              <button className="btn" onClick={download}>Shablonni yuklab olish</button>
            </div>
            <textarea className="input" rows={5} placeholder="…yoki jadvalni shu yerga qo'ying (Ctrl+V)" aria-label="Jadval matni"
              onPaste={(e) => { e.preventDefault(); load(e.clipboardData.getData('text')); }} />
          </>
        )}

        {table && !done && (
          <>
            <p className="muted">{table.length - 1} ta qator. Ustunlarni tekshiring:</p>
            <div className="map-grid">
              {k.fields.map((f) => (
                <label key={f.key} className="field" style={{ margin: 0 }}>
                  <span>{f.label}{f.required ? ' *' : ''}</span>
                  <select className="input" value={map[f.key] ?? ''} onChange={(e) => {
                    const v = e.target.value; setResult(null);
                    setMap((m) => { const n = { ...m }; if (v === '') delete n[f.key]; else n[f.key] = Number(v); return n; });
                  }}>
                    <option value="">— yo'q</option>
                    {table[0]!.map((h, i) => <option key={i} value={i}>{h || `${i + 1}-ustun`}</option>)}
                  </select>
                </label>
              ))}
            </div>
            <Preview rows={rows.slice(0, 5)} fields={k.fields} />
            {missing.length > 0 && <p className="error">Majburiy ustun tanlanmagan: {missing.map((f) => f.label).join(', ')}</p>}
            {rows.length > 2000 && <p className="error">Bir martada 2000 qatorgacha. Faylni bo'lib yuklang.</p>}
          </>
        )}

        {result && <ResultView r={result} kind={kind} />}
        {error && <p className="error" role="alert">{error}</p>}

        <div className="toolbar" style={{ marginTop: 12 }}>
          {table && !done && (
            <>
              <button className="btn" disabled={missing.length > 0 || rows.length > 2000 || send.isPending} onClick={() => send.mutate(true)}>Tekshirish</button>
              <button className="btn btn-primary" disabled={!result?.dry_run || send.isPending || result.created + (result.updated ?? 0) === 0}
                onClick={() => send.mutate(false)}>
                Yuklash{result?.dry_run ? ` (${result.created + (result.updated ?? 0)} ta)` : ''}</button>
              <button className="btn" onClick={() => { setTable(null); setResult(null); }}>Boshqa fayl</button>
            </>
          )}
          {done && <button className="btn btn-primary" onClick={onClose}>Tayyor</button>}
        </div>
      </div>
    </div>
  );
}

function Preview({ rows, fields }: { rows: Record<string, string | number | null>[]; fields: readonly Field[] }) {
  const cols = fields.filter((f) => rows.some((r) => r[f.key] !== undefined));
  if (!rows.length || !cols.length) return null;
  return (
    <div style={{ overflowX: 'auto' }}>
      <table className="table">
        <thead><tr>{cols.map((f) => <th key={f.key}>{f.label}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i}>{cols.map((f) => <td key={f.key}>{String(r[f.key] ?? '')}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

function ResultView({ r, kind }: { r: Result; kind: Kind }) {
  return (
    <div className="card" style={{ marginTop: 12, borderColor: r.errors.length ? 'var(--warning)' : 'var(--success)' }}>
      <strong>{r.dry_run ? 'Tekshiruv natijasi' : 'Yuklandi ✅'}</strong>
      <p style={{ margin: '6px 0' }}>
        {kind === 'products'
          ? <>Yangi: <strong>{r.created}</strong> · yangilanadi: <strong>{r.updated ?? 0}</strong></>
          : <>Mijozlar: <strong>{r.created}</strong> · jami qarz: <strong className="num">{som(r.amount ?? 0)}</strong></>}
        {' '}· xato: <strong>{r.errors.length}</strong> / {r.total}
      </p>
      {r.errors.length > 0 && (
        <>
          <p className="muted" style={{ margin: 0 }}>Xato qatorlar yuklanmaydi (qolganlari yuklanadi). Faylda tuzatib, keyin qayta yuklash mumkin.</p>
          <ul style={{ maxHeight: 200, overflowY: 'auto', paddingLeft: 18 }}>
            {r.errors.slice(0, 200).map((e) => (
              <li key={e.row}>{e.row + 1}-qator{e.code ? ` (${e.code})` : ''}: {ERRORS[e.error] ?? e.error}</li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
