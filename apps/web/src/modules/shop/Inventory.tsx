import { useEffect, useRef, useState } from 'react';
import { ClipboardList, PackageMinus, PackagePlus, ScanBarcode, X } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api, post } from '../../shared/api/client';
import { som } from '../../shared/format';
import { Empty, Kpi } from '../../shared/ui/kit';

// Inventarizatsiya (051): sanoq hujjati — skaner bilan sanash (har o'qish +1) yoki sonni yozish, farqlar (kam / ortiqcha, so'mda),
// bir tugma bilan qoldiqqa qo'llash. Farq = sanalgan − sanoq boshidagi qoldiq (sanoq paytidagi sotuvlar buzmaydi).
interface Count { id: string; number: number; status: 'draft' | 'applied' | 'cancelled'; category: string; note: string; created_at: string; applied_at: string | null; branch: string; created_by: string; lines: number; counted: number }
interface Line { product_id: string; name: string; code: string | null; unit: string; category: string; expected: number; counted: number | null; buy_price: number; diff: number | null; diff_value: number | null }
interface CountFull extends Omit<Count, 'lines' | 'counted' | 'created_by'> { lines: Line[] }

const STATUS = { draft: 'Sanalmoqda', applied: "Qo'llangan", cancelled: 'Bekor' } as const;
const num = (s: string) => Number(s.replace(/\s/g, '').replace(',', '.'));
const qty = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(3).replace(/0+$/, ''));
const dmy = (d: string) => new Date(d).toLocaleDateString('ru-RU');
const errText = (e: unknown) => (e instanceof ApiError ? e.message : "Aloqa yo'q");

export function Inventory() {
  const qc = useQueryClient();
  const counts = useQuery({ queryKey: ['inv-counts'], queryFn: () => api<Count[]>('/v1/inv/counts') });
  const [open, setOpen] = useState<string | null>(null);
  const [category, setCategory] = useState('');
  const [msg, setMsg] = useState('');
  const start = useMutation({ mutationFn: () => post<{ id: string }>('/v1/inv/counts', category.trim() ? { category: category.trim() } : {}),
    onSuccess: (r) => { void qc.invalidateQueries({ queryKey: ['inv-counts'] }); setMsg(''); setOpen(r.id); }, onError: (e) => setMsg(errText(e)) });
  const draft = counts.data?.find((c) => c.status === 'draft');
  if (open) return <Sheet id={open} onClose={() => { setOpen(null); void qc.invalidateQueries({ queryKey: ['inv-counts'] }); }} />;
  return (
    <>
      <div className="card acc-newacc">
        <b>Yangi sanoq</b>
        <small className="muted">Hozirgi qoldiq suratga olinadi. Keyin tovarlarni skaner bilan yoki sonini yozib sanaysiz — farqlar o'zi hisoblanadi.</small>
        <div className="proj-add">
          <input className="input" placeholder="Toifa (bo'sh — hamma tovar)" value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Toifa" />
          {draft ? <button className="btn btn-primary" onClick={() => setOpen(draft.id)}>Ochiq sanoqni davom ettirish (№{draft.number})</button>
            : <button className="btn btn-primary" disabled={start.isPending} onClick={() => start.mutate()}><ClipboardList size={17} aria-hidden />Sanoqni boshlash</button>}
        </div>
        {msg && <p className="error" role="alert">{msg}</p>}
      </div>
      {counts.data?.length === 0 && <Empty icon={ClipboardList} title="Hali sanoq o'tkazilmagan" />}
      {counts.data?.map((c) => (
        <button key={c.id} className="card hd-row" onClick={() => setOpen(c.id)}>
          <span className="row"><b>Sanoq №{c.number}{c.category ? ` · ${c.category}` : ''}</b><span className={`badge ${c.status === 'draft' ? 'badge-warn' : c.status === 'applied' ? 'badge-ok' : 'badge-bad'}`}>{STATUS[c.status]}</span></span>
          <small className="muted">{dmy(c.created_at)} · {c.branch} · {c.created_by} · {c.counted} / {c.lines} tovar sanalgan</small>
        </button>
      ))}
    </>
  );
}

function Sheet({ id, onClose }: { id: string; onClose: () => void }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['inv-count', id], queryFn: () => api<CountFull>(`/v1/inv/counts/${id}`) });
  const c = q.data;
  const [scan, setScan] = useState('');
  const [last, setLast] = useState('');
  const [filter, setFilter] = useState<'all' | 'diff' | 'uncounted'>('all');
  const [search, setSearch] = useState('');
  const [zero, setZero] = useState(false);
  const [msg, setMsg] = useState('');
  const scanRef = useRef<HTMLInputElement>(null);
  const refresh = () => void qc.invalidateQueries({ queryKey: ['inv-count', id] });
  useEffect(() => { scanRef.current?.focus(); }, [c?.status]);
  const add = useMutation({ mutationFn: (code: string) => post<{ name: string; counted: number }>(`/v1/inv/counts/${id}/lines`, { barcode: code, add: 1 }),
    onSuccess: (r) => { setLast(`${r.name}: ${qty(r.counted)}`); setMsg(''); refresh(); }, onError: (e) => setMsg(errText(e)) });
  const set = useMutation({ mutationFn: ({ pid, v }: { pid: string; v: number }) => post(`/v1/inv/counts/${id}/lines`, { product_id: pid, counted: v }), onSuccess: refresh, onError: (e) => setMsg(errText(e)) });
  const apply = useMutation({ mutationFn: () => post<{ changed: number; shortage: number; surplus: number }>(`/v1/inv/counts/${id}/apply`, { zero_uncounted: zero }),
    onSuccess: (r) => { setMsg(`Qo'llandi: ${r.changed} ta tovar qoldig'i o'zgardi. Kamomad ${som(r.shortage)}, ortiqcha ${som(r.surplus)}.`); refresh(); }, onError: (e) => setMsg(errText(e)) });
  const cancel = useMutation({ mutationFn: () => post(`/v1/inv/counts/${id}/cancel`, {}), onSuccess: onClose, onError: (e) => setMsg(errText(e)) });
  if (!c) return <p className="muted">Yuklanmoqda…</p>;
  const draft = c.status === 'draft';
  const counted = c.lines.filter((l) => l.counted !== null);
  const short = counted.reduce((a, l) => a + Math.min(l.diff_value ?? 0, 0), 0);
  const surplus = counted.reduce((a, l) => a + Math.max(l.diff_value ?? 0, 0), 0);
  const s = search.trim().toLowerCase();
  const rows = c.lines.filter((l) => (filter === 'all' || (filter === 'diff' ? (l.diff ?? 0) !== 0 : l.counted === null))
    && (!s || l.name.toLowerCase().includes(s) || (l.code ?? '').toLowerCase().includes(s)));
  return (
    <>
      <div className="toolbar" style={{ marginBottom: 12 }}>
        <button className="btn btn-ghost" onClick={onClose}><X size={17} aria-hidden />Ro'yxatga</button>
        <b>Sanoq №{c.number}{c.category ? ` · ${c.category}` : ''} · {c.branch}</b>
        <span className={`badge ${draft ? 'badge-warn' : c.status === 'applied' ? 'badge-ok' : 'badge-bad'}`}>{STATUS[c.status]}</span>
      </div>
      <div className="kpis2">
        <Kpi icon={ClipboardList} tone="info" label="Sanalgan" value={`${counted.length} / ${c.lines.length}`} />
        <Kpi icon={PackageMinus} tone={short ? 'bad' : 'ok'} label="Kamomad" value={som(Math.abs(short))} />
        <Kpi icon={PackagePlus} tone="violet" label="Ortiqcha" value={som(surplus)} />
        <Kpi icon={ScanBarcode} tone="ok" label="Oxirgi skaner" value={last || '—'} />
      </div>
      {draft && (
        <form className="card acc-newacc proj-add" onSubmit={(e) => { e.preventDefault(); if (scan.trim()) { add.mutate(scan.trim()); setScan(''); } }}>
          <ScanBarcode size={20} aria-hidden />
          <input ref={scanRef} className="input num" placeholder="Shtrix-kodni skanerlang — har o'qishda +1" value={scan} onChange={(e) => setScan(e.target.value)} aria-label="Shtrix-kod" />
          <button className="btn">+1</button>
        </form>
      )}
      {msg && <p className={msg.startsWith("Qo'llandi") ? 'muted' : 'error'} role="status">{msg}</p>}
      <div className="toolbar" style={{ margin: '8px 0' }}>
        {(['all', 'diff', 'uncounted'] as const).map((k) => <button key={k} className="btn chip" aria-pressed={filter === k} onClick={() => setFilter(k)}>{k === 'all' ? 'Hammasi' : k === 'diff' ? 'Farqi borlar' : 'Sanalmaganlar'}</button>)}
        <input className="input" style={{ maxWidth: 240 }} placeholder="Qidirish" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Tovar qidirish" />
      </div>
      <div className="card" style={{ padding: 0, overflowX: 'auto' }}>
        <table className="table">
          <thead><tr><th>Tovar</th><th className="num">Hisobda</th><th className="num">Sanalgan</th><th className="num">Farq</th><th className="num">So'mda</th></tr></thead>
          <tbody>
            {rows.slice(0, 500).map((l) => (
              <tr key={l.product_id}>
                <td>{l.name}<small className="muted">{l.code ? ` · ${l.code}` : ''}</small></td>
                <td className="num">{qty(l.expected)}</td>
                <td className="num">{draft
                  ? <input className="input num" style={{ maxWidth: 90, minHeight: 34 }} inputMode="decimal" defaultValue={l.counted ?? ''} key={`${l.product_id}-${l.counted}`}
                      onBlur={(e) => { const v = e.target.value.trim(); if (v !== '' && num(v) >= 0 && num(v) !== l.counted) set.mutate({ pid: l.product_id, v: num(v) }); }} aria-label={`${l.name} sanalgan`} />
                  : l.counted !== null ? qty(l.counted) : '—'}</td>
                <td className={`num ${(l.diff ?? 0) < 0 ? 'error' : ''}`}>{l.diff === null ? '' : l.diff > 0 ? `+${qty(l.diff)}` : qty(l.diff)}</td>
                <td className={`num ${(l.diff_value ?? 0) < 0 ? 'error' : ''}`}>{l.diff_value ? som(l.diff_value) : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > 500 && <small className="muted">Birinchi 500 ta ko'rsatildi — qidiruvdan foydalaning.</small>}
      {draft && (
        <div className="card acc-newacc" style={{ marginTop: 12 }}>
          <label className="row" style={{ justifyContent: 'flex-start', gap: 8 }}><input type="checkbox" checked={zero} onChange={(e) => setZero(e.target.checked)} /> Sanalmagan tovarlarni 0 deb olish</label>
          <div className="cats">
            <button className="btn btn-primary" disabled={apply.isPending || counted.length === 0} onClick={() => { if (confirm(`Farqlar qoldiqqa qo'llansinmi? Kamomad ${som(Math.abs(short))}, ortiqcha ${som(surplus)}.`)) apply.mutate(); }}>Sanoqni yakunlash va qo'llash</button>
            <button className="btn btn-ghost" onClick={() => { if (confirm('Sanoq bekor qilinsinmi? Qoldiq o\'zgarmaydi.')) cancel.mutate(); }}>Bekor qilish</button>
          </div>
        </div>
      )}
    </>
  );
}
