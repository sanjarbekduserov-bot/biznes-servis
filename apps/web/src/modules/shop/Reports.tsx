import { useMemo, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { BASE, api } from '../../shared/api/client';
import { useAuth } from '../../shared/auth';
import { som, somShort, qty } from '../../shared/format';

export interface Report {
  from: string; to: string; days: number;
  totals: { revenue: number; profit: number; sales_count: number; avg_check: number; margin: number; cancelled: number;
    nasiya_given: number; debt_collected: number; purchases: number };
  previous: { revenue: number; profit: number; sales_count: number };
  by_day: { day: string; revenue: number; profit: number; sales_count: number }[];
  by_hour: { hour: number; revenue: number; sales_count: number }[];
  by_payment: Record<string, number>;
  top_products: { product_id: string; code: string; name: string; unit: string; qty: number; revenue: number; profit: number }[];
  by_category: { category: string; revenue: number; profit: number }[];
  by_cashier: { user_id: string; name: string; sales_count: number; revenue: number; cancelled: number }[];
  not_sold: { code: string; name: string; stock: number; value: number }[];
  stock_value: { buy: number; sell: number };
}

const PAY: Record<string, string> = { naqd: 'Naqd', karta: 'Karta', click_payme: 'Click/Payme', nasiya: 'Nasiya' };
const iso = (d: Date) => d.toLocaleDateString('sv-SE');
const shift = (d: Date, days: number) => { const x = new Date(d); x.setDate(x.getDate() + days); return x; };

function presets() {
  const t = new Date();
  const m0 = new Date(t.getFullYear(), t.getMonth(), 1);
  const pm0 = new Date(t.getFullYear(), t.getMonth() - 1, 1);
  const pm1 = new Date(t.getFullYear(), t.getMonth(), 0);
  return [
    { id: 'today', label: 'Bugun', from: iso(t), to: iso(t) },
    { id: 'yesterday', label: 'Kecha', from: iso(shift(t, -1)), to: iso(shift(t, -1)) },
    { id: '7', label: '7 kun', from: iso(shift(t, -6)), to: iso(t) },
    { id: 'month', label: 'Shu oy', from: iso(m0), to: iso(t) },
    { id: 'prev', label: "O'tgan oy", from: iso(pm0), to: iso(pm1) },
    { id: '30', label: '30 kun', from: iso(shift(t, -29)), to: iso(t) },
  ];
}

// O'zgarish foizi: oldingi davr 0 bo'lsa ko'rsatilmaydi
function Delta({ now, before }: { now: number; before: number }) {
  if (!before) return null;
  const p = Math.round(((now - before) / before) * 100);
  const up = p >= 0;
  return <small className={up ? 'delta-up' : 'delta-down'}>{up ? '▲' : '▼'} {Math.abs(p)}%</small>;
}

// Hisobotlar (TZ 2.1): davr tanlanadi — jamlar, kunlar grafigi, to'lov turlari, tovarlar, kassirlar, Excel'ga yuklash.
export function Reports() {
  const ps = useMemo(presets, []);
  const [preset, setPreset] = useState('7');
  const [custom, setCustom] = useState({ from: ps[2]!.from, to: ps[2]!.to });
  const range = preset === 'custom' ? custom : ps.find((p) => p.id === preset)!;
  const q = useQuery({
    queryKey: ['report', range.from, range.to],
    queryFn: () => api<Report>(`/v1/reports?from=${range.from}&to=${range.to}`),
    enabled: range.from <= range.to,
  });
  const r = q.data;

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div>
        <div className="tabs" style={{ flexWrap: 'wrap' }}>
          {ps.map((p) => <button key={p.id} className="btn chip" aria-pressed={preset === p.id} onClick={() => setPreset(p.id)}>{p.label}</button>)}
          <button className="btn chip" aria-pressed={preset === 'custom'} onClick={() => setPreset('custom')}>Davr…</button>
        </div>
        {preset === 'custom' && (
          <div className="toolbar">
            <input type="date" className="input" aria-label="Boshlanishi" value={custom.from} max={custom.to} onChange={(e) => setCustom({ ...custom, from: e.target.value })} />
            <input type="date" className="input" aria-label="Oxiri" value={custom.to} min={custom.from} onChange={(e) => setCustom({ ...custom, to: e.target.value })} />
          </div>
        )}
      </div>

      {q.isError && <p className="error">{(q.error as Error).message}</p>}
      <div className="kpis">
        <Kpi label="Savdo" v={r && somShort(r.totals.revenue)} d={r && <Delta now={r.totals.revenue} before={r.previous.revenue} />} />
        <Kpi label="Foyda" v={r && somShort(r.totals.profit)} d={r && <Delta now={r.totals.profit} before={r.previous.profit} />} />
        <Kpi label="Sotuvlar" v={r && String(r.totals.sales_count)} d={r && <Delta now={r.totals.sales_count} before={r.previous.sales_count} />} />
        <Kpi label="O'rtacha chek" v={r && somShort(r.totals.avg_check)} d={r && <small className="muted">marja {String(r.totals.margin).replace('.', ',')}%</small>} />
      </div>

      {r && r.days > 1 && <DayChart days={r.by_day} />}

      {r && (
        <div className="report-grid">
          <div className="card">
            <h2 className="h2">To'lov turlari</h2>
            <Bars rows={Object.entries(r.by_payment).map(([k, v]) => ({ label: PAY[k] ?? k, value: v }))} total={r.totals.revenue} />
            <dl className="kv">
              <dt>Nasiyaga berildi</dt><dd className="num">{som(r.totals.nasiya_given)}</dd>
              <dt>Qarzdan qaytdi</dt><dd className="num">{som(r.totals.debt_collected)}</dd>
              <dt>Kirim (tovar olindi)</dt><dd className="num">{som(r.totals.purchases)}</dd>
              <dt>Bekor qilingan sotuvlar</dt><dd className="num">{r.totals.cancelled}</dd>
            </dl>
          </div>

          <div className="card">
            <h2 className="h2">Eng ko'p sotilgan tovarlar</h2>
            {r.top_products.length === 0 && <p className="muted">Bu davrda sotuv yo'q.</p>}
            <table className="table compact">
              <tbody>
                {r.top_products.map((p, i) => (
                  <tr key={p.product_id}>
                    <td className="muted num">{i + 1}</td>
                    <td>{p.name}<br /><small className="muted num">{qty(p.qty)} {p.unit} · foyda {somShort(p.profit)}</small></td>
                    <td className="num" style={{ textAlign: 'right' }}>{somShort(p.revenue)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="card">
            <h2 className="h2">Kategoriyalar</h2>
            <Bars rows={r.by_category.map((c) => ({ label: c.category, value: c.revenue, sub: `foyda ${somShort(c.profit)}` }))} total={r.totals.revenue} />
          </div>

          <div className="card">
            <h2 className="h2">Kassirlar</h2>
            {r.by_cashier.map((c) => (
              <div key={c.user_id} className="row" style={{ padding: '6px 0', borderBottom: '1px solid var(--border)' }}>
                <span>{c.name}<br /><small className="muted">{c.sales_count} ta sotuv{c.cancelled ? ` · ${c.cancelled} bekor` : ''}</small></span>
                <span className="num">{som(c.revenue)}</span>
              </div>
            ))}
            {r.by_hour.length > 0 && (
              <p className="muted" style={{ marginBottom: 0 }}>Eng gavjum soat: <strong>{
                [...r.by_hour].sort((a, b) => b.revenue - a.revenue)[0]!.hour}:00</strong></p>
            )}
          </div>

          <div className="card">
            <h2 className="h2">Ombor</h2>
            <dl className="kv">
              <dt>Qoldiq (kirim narxida)</dt><dd className="num">{som(r.stock_value.buy)}</dd>
              <dt>Qoldiq (sotuv narxida)</dt><dd className="num">{som(r.stock_value.sell)}</dd>
            </dl>
            {r.not_sold.length > 0 && (
              <>
                <p className="muted" style={{ marginBottom: 4 }}>Bu davrda sotilmagan tovarlar (pul "qotib" turibdi):</p>
                {r.not_sold.slice(0, 8).map((p) => (
                  <div key={p.code} className="row" style={{ padding: '4px 0' }}>
                    <span>{p.name} <small className="muted">· {qty(p.stock)}</small></span><span className="num">{somShort(p.value)}</span>
                  </div>
                ))}
              </>
            )}
          </div>
        </div>
      )}

      <Export from={range.from} to={range.to} />
    </div>
  );
}

function Kpi({ label, v, d }: { label: string; v: string | undefined; d?: ReactNode }) {
  return (
    <div className="card kpi"><div className="label">{label}</div>
      {v === undefined ? <div className="skeleton" style={{ marginTop: 8 }} /> : <div className="value num">{v}</div>}
      {d}
    </div>
  );
}

export function Bars({ rows, total }: { rows: { label: string; value: number; sub?: string }[]; total: number }) {
  if (!rows.length) return <p className="muted">Ma'lumot yo'q.</p>;
  const max = Math.max(...rows.map((r) => r.value), 1);
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      {rows.map((r) => (
        <div key={r.label}>
          <div className="row" style={{ fontSize: 14 }}>
            <span>{r.label}{r.sub && <small className="muted"> · {r.sub}</small>}</span>
            <span className="num">{somShort(r.value)} <small className="muted">{total ? Math.round((r.value / total) * 100) : 0}%</small></span>
          </div>
          <div className="bar"><span style={{ width: `${(r.value / max) * 100}%` }} /></div>
        </div>
      ))}
    </div>
  );
}

// Kunlar bo'yicha savdo (ustunlar) — sichqoncha yoki barmoq bilan bosilganda qiymat
export function DayChart({ days }: { days: Report['by_day'] }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(...days.map((d) => d.revenue), 1);
  const W = 640; const H = 160; const gap = days.length > 40 ? 1 : 3;
  const bw = (W - gap * (days.length - 1)) / days.length;
  const sel = hover !== null ? days[hover] : null;
  const total = days.reduce((s, d) => s + d.revenue, 0);
  return (
    <div className="card">
      <div className="row">
        <h2 className="h2" style={{ margin: 0 }}>Kunlar bo'yicha savdo</h2>
        <span className="muted num" style={{ fontSize: 14 }}>{sel ? `${sel.day}: ${som(sel.revenue)} · ${sel.sales_count} ta` : `jami ${somShort(total)}`}</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H + 18}`} className="daychart" role="img" aria-label="Kunlar bo'yicha savdo grafigi" onMouseLeave={() => setHover(null)}>
        {days.map((d, i) => {
          const h = Math.max(2, (d.revenue / max) * H);
          const x = i * (bw + gap);
          return (
            <g key={d.day} onMouseEnter={() => setHover(i)} onClick={() => setHover(i)}>
              <rect x={x} y={0} width={bw} height={H} fill="transparent" />
              <rect x={x} y={H - h} width={bw} height={h} rx={2} className={hover === i ? 'bar-on' : 'bar-off'} />
            </g>
          );
        })}
        <text x={0} y={H + 14} className="axis">{days[0]!.day.slice(5)}</text>
        <text x={W} y={H + 14} className="axis" textAnchor="end">{days.at(-1)!.day.slice(5)}</text>
      </svg>
    </div>
  );
}

// Excel'ga yuklab olish (CSV). Token bilan olinadi, keyin fayl sifatida saqlanadi.
function Export({ from, to }: { from: string; to: string }) {
  const token = useAuth((s) => s.token);
  const [busy, setBusy] = useState('');
  async function download(kind: 'sales' | 'products') {
    setBusy(kind);
    try {
      const res = await fetch(`${BASE}/v1/reports/export?from=${from}&to=${to}&kind=${kind}`, {
        headers: token ? { authorization: `Bearer ${token}` } : {}, credentials: 'include',
      });
      if (!res.ok) throw new Error('Xato');
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url; a.download = `${kind === 'sales' ? 'sotuvlar' : 'tovarlar'}_${from}_${to}.csv`; a.click();
      URL.revokeObjectURL(url);
    } finally {
      setBusy('');
    }
  }
  return (
    <div className="card">
      <h2 className="h2">Excel'ga yuklab olish</h2>
      <div className="toolbar" style={{ marginBottom: 0 }}>
        <button className="btn" disabled={busy !== ''} onClick={() => void download('sales')}>{busy === 'sales' ? 'Tayyorlanmoqda…' : 'Sotuvlar (har qator)'}</button>
        <button className="btn" disabled={busy !== ''} onClick={() => void download('products')}>{busy === 'products' ? 'Tayyorlanmoqda…' : 'Tovarlar bo\'yicha'}</button>
      </div>
    </div>
  );
}
