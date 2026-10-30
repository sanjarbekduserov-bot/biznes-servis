import { useMemo, useState } from 'react';
import { Banknote, Download, Receipt, ShoppingCart, TrendingUp, Wallet } from 'lucide-react';
import { Avatar, Kpi } from '../../shared/ui/kit';
import { useQuery } from '@tanstack/react-query';
import { BASE, api } from '../../shared/api/client';
import { useAuth } from '../../shared/auth';
import { dayShort, som, somShort, qty } from '../../shared/format';

export interface Report {
  from: string; to: string; days: number;
  totals: { revenue: number; profit: number; sales_count: number; avg_check: number; margin: number; cancelled: number;
    nasiya_given: number; debt_collected: number; purchases: number; net_profit?: number };
  expenses?: { total: number; by_category: Record<string, number> };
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
      <div className="kpis2" style={{ margin: 0 }}>
        <Kpi icon={Banknote} tone="info" label="Savdo" value={r ? somShort(r.totals.revenue) : '—'} delta={r && pct(r.totals.revenue, r.previous.revenue)} hint="oldingi davrga nisbatan" />
        <Kpi icon={TrendingUp} tone="ok" label="Foyda" value={r ? somShort(r.totals.profit) : '—'} delta={r && pct(r.totals.profit, r.previous.profit)} hint={r ? `marja ${String(r.totals.margin).replace('.', ',')}%` : undefined} />
        <Kpi icon={Receipt} tone="violet" label="Sotuvlar" value={r ? r.totals.sales_count : '—'} delta={r && pct(r.totals.sales_count, r.previous.sales_count)} />
        <Kpi icon={Wallet} tone="bad" label="Xarajatlar" value={r?.expenses ? somShort(r.expenses.total) : '—'} hint="ijara, maosh, transport…" />
        <Kpi icon={TrendingUp} tone={r && (r.totals.net_profit ?? 0) < 0 ? 'bad' : 'ok'} label="Sof foyda" value={r?.totals.net_profit !== undefined ? somShort(r.totals.net_profit) : '—'} hint="foyda − xarajatlar" />
        <Kpi icon={ShoppingCart} tone="warn" label="O'rtacha chek" value={r ? somShort(r.totals.avg_check) : '—'} hint={r?.totals.cancelled ? `${r.totals.cancelled} ta bekor` : undefined} />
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
            <div className="ranked">
              {r.top_products.map((p, i) => (
                <div key={p.product_id} className="rk">
                  <span className={`rk-n${i < 3 ? ' top' : ''}`}>{i + 1}</span>
                  <span className="rk-body"><span className="row"><b>{p.name}</b><b className="num">{somShort(p.revenue)}</b></span>
                    <small className="muted num">{qty(p.qty)} {p.unit} · foyda {somShort(p.profit)}</small>
                    <div className="track mini"><span style={{ width: `${(p.revenue / r.top_products[0]!.revenue) * 100}%` }} /></div></span>
                </div>
              ))}
            </div>
          </div>

          <div className="card">
            <h2 className="h2">Kategoriyalar</h2>
            <Bars rows={r.by_category.map((c) => ({ label: c.category, value: c.revenue, sub: `foyda ${somShort(c.profit)}` }))} total={r.totals.revenue} />
          </div>

          <div className="card">
            <h2 className="h2">Kassirlar</h2>
            <div className="mini-list">
              {r.by_cashier.map((c) => (
                <div key={c.user_id} className="who2">
                  <Avatar name={c.name} size={38} />
                  <span style={{ flex: 1 }}><b>{c.name}</b><small>{c.sales_count} ta sotuv{c.cancelled ? ` · ${c.cancelled} bekor` : ''}</small>
                    <div className="track mini"><span className="t-violet" style={{ width: `${r.totals.revenue ? (c.revenue / r.totals.revenue) * 100 : 0}%` }} /></div></span>
                  <b className="num">{som(c.revenue)}</b>
                </div>
              ))}
            </div>
          </div>

          {r.by_hour.length > 0 && <Hours rows={r.by_hour} />}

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

const pct = (now: number, before: number) => (before ? Math.round(((now - before) / before) * 100) : null);

// Soatlar bo'yicha savdo: qachon gavjum
function Hours({ rows }: { rows: Report['by_hour'] }) {
  const by = new Map(rows.map((h) => [h.hour, h]));
  const hours = Array.from({ length: 15 }, (_, i) => i + 7);   // 07:00 – 21:00
  const max = Math.max(1, ...rows.map((h) => h.revenue));
  const peak = [...rows].sort((a, b) => b.revenue - a.revenue)[0]!;
  return (
    <div className="card">
      <div className="card-title"><h2>Soatlar bo'yicha</h2><small>Eng gavjum soat: <b>{peak.hour}:00</b></small></div>
      <div className="colchart hours" role="img" aria-label="Soatlar bo'yicha savdo">
        {hours.map((h) => {
          const x = by.get(h);
          return (
            <div key={h} className={x && x.hour === peak.hour ? 'now' : undefined} title={x ? `${h}:00 — ${som(x.revenue)}, ${x.sales_count} ta` : `${h}:00`}>
              <span className="v" />
              <span className="c" style={{ height: `${Math.max(3, ((x?.revenue ?? 0) / max) * 100)}%` }} />
              <span className="m">{h % 2 ? '' : h}</span>
            </div>
          );
        })}
      </div>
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
        <text x={0} y={H + 14} className="axis">{dayShort(days[0]!.day)}</text>
        <text x={W} y={H + 14} className="axis" textAnchor="end">{dayShort(days.at(-1)!.day)}</text>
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
        <button className="btn" disabled={busy !== ''} onClick={() => void download('sales')}><Download size={17} aria-hidden />{busy === 'sales' ? 'Tayyorlanmoqda…' : 'Sotuvlar (har qator)'}</button>
        <button className="btn" disabled={busy !== ''} onClick={() => void download('products')}><Download size={17} aria-hidden />{busy === 'products' ? 'Tayyorlanmoqda…' : 'Tovarlar bo\'yicha'}</button>
      </div>
    </div>
  );
}
