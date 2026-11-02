import { useState } from 'react';
import { AlarmClock, Plus, Scissors, Shirt, Wallet, X } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api, post } from '../../shared/api/client';
import { useAuth } from '../../shared/auth';
import { phoneFmt, som, somShort } from '../../shared/format';
import { Empty, Kpi, Tabs } from '../../shared/ui/kit';

// Buyurtma sexi (063): tikuvchilik, mebel. Mijoz o'lchovlari, bosqichlar, avans, topshirish kuni, material va foyda.
type Status = 'new' | 'work' | 'fitting' | 'ready' | 'issued' | 'cancelled';
interface Row { id: string; number: number; title: string; status: Status; due_on: string; days_left: number; master_name: string | null; customer_name: string; phone: string; price: number | null; paid: number | null }
interface Full { id: string; number: number; title: string; details: string; measurements: Record<string, string>; price: number; paid: number; due_on: string; status: Status; master_id: string | null; master_name: string | null; customer_name: string; phone: string;
  payments: { id: string; amount: number; payment_type: string; created_at: string; cancelled: boolean }[]; costs: { id: string; name: string; amount: number; method: string; cancelled: boolean }[] }
interface Stats { in_work: number; ready: number; late: number; unpaid: number; paid_month: number }

const ST: Record<Status, string> = { new: 'Yangi', work: 'Ishda', fitting: 'Primerka', ready: 'Tayyor', issued: 'Topshirildi', cancelled: 'Bekor' };
const TONE: Record<Status, string> = { new: 'badge-warn', work: 'badge-warn', fitting: 'badge-warn', ready: 'badge-ok', issued: 'badge-ok', cancelled: 'badge-bad' };
const NEXT: Partial<Record<Status, { to: Status; label: string }[]>> = {
  new: [{ to: 'work', label: 'Ishga olish' }], work: [{ to: 'fitting', label: 'Primerkaga' }, { to: 'ready', label: 'Tayyor' }],
  fitting: [{ to: 'work', label: 'Qayta ishlash' }, { to: 'ready', label: 'Tayyor' }], ready: [{ to: 'work', label: 'Qayta ishlash' }],
};
const num = (s: string) => Math.round(Number(s.replace(/\s/g, '').replace(',', '.')) || 0);
const dmy = (d: string) => d.slice(0, 10).split('-').reverse().join('.');
const errText = (e: unknown) => (e instanceof ApiError ? e.message : "Aloqa yo'q");
const useRefresh = () => { const qc = useQueryClient(); return () => { for (const k of ['at-stats', 'at-orders', 'at-order']) void qc.invalidateQueries({ queryKey: [k] }); }; };

export function Atelier() {
  const can = useAuth((s) => s.can);
  const desk = can('atelier.desk') || can('atelier.manage');
  const manage = can('atelier.manage');
  const [tab, setTab] = useState<'open' | 'done'>('open');
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const s = useQuery({ queryKey: ['at-stats'], queryFn: () => api<Stats>('/v1/at/stats'), enabled: desk }).data;
  const list = useQuery({ queryKey: ['at-orders', tab, q], queryFn: () => api<Row[]>(`/v1/at/orders?status=${tab}${q.trim() ? `&q=${encodeURIComponent(q.trim())}` : ''}`) });
  return (
    <>
      {desk && <div className="kpis2">
        <Kpi icon={Scissors} tone="info" label="Ishda" value={s?.in_work ?? '—'} hint={s ? `tayyor ${s.ready}` : undefined} />
        <Kpi icon={AlarmClock} tone={s?.late ? 'bad' : 'ok'} label="Kechikkan" value={s?.late ?? '—'} />
        <Kpi icon={Wallet} tone="ok" label="Shu oy to'landi" value={s ? somShort(s.paid_month) : '—'} />
        <Kpi icon={Wallet} tone={s?.unpaid ? 'warn' : 'ok'} label="To'lanmagan" value={s ? somShort(s.unpaid) : '—'} />
      </div>}
      <div className="toolbar" style={{ marginBottom: 10 }}>
        <Tabs value={tab} onChange={setTab} items={[{ id: 'open', label: 'Ishdagilar' }, { id: 'done', label: 'Tarix' }]} />
        <input className="input" style={{ maxWidth: 220 }} placeholder="Mijoz, telefon, buyurtma" aria-label="Qidirish" value={q} onChange={(e) => setQ(e.target.value)} />
        {desk && <button className="btn btn-primary" onClick={() => setAdding(true)}><Plus size={17} aria-hidden />Buyurtma</button>}
      </div>
      {list.data?.length === 0 && <Empty icon={Shirt} title={tab === 'open' ? "Ishda buyurtma yo'q" : "Tarix bo'sh"} />}
      <div className="list">{list.data?.map((o) => {
        const late = tab === 'open' && o.status !== 'ready' && o.days_left < 0;
        const left = o.price !== null ? o.price - (o.paid ?? 0) : 0;
        return (
          <button key={o.id} className="card sale-row" onClick={() => setOpen(o.id)}>
            <span className="who"><b>{o.title}</b><small>№{o.number} · {o.customer_name}{o.master_name ? ` · ${o.master_name}` : ''}</small></span>
            <span className="r"><span className={`badge ${TONE[o.status]}`}>{ST[o.status]}</span>
              <small className={late ? 'error' : 'muted'}>{late ? `${-o.days_left} kun kechikdi` : dmy(o.due_on)}{left > 0 ? ` · qoldi ${somShort(left)}` : ''}</small></span>
          </button>
        );
      })}</div>
      {adding && <NewOrder onClose={() => setAdding(false)} onDone={(id) => { setAdding(false); setOpen(id); }} />}
      {open && <OrderSheet id={open} desk={desk} manage={manage} onClose={() => setOpen(null)} />}
    </>
  );
}

// O'lchovlar: "nomi: qiymati" — har biri alohida qator. Mijoz topilsa, eskilari chiqadi.
function NewOrder({ onClose, onDone }: { onClose: () => void; onDone: (id: string) => void }) {
  const refresh = useRefresh();
  const masters = useQuery({ queryKey: ['at-masters'], queryFn: () => api<{ id: string; name: string }[]>('/v1/at/masters') });
  const [f, setF] = useState({ name: '', phone: '+998', title: '', details: '', price: '', due_on: '', master_id: '', prepay: '', method: 'naqd' });
  const [meas, setMeas] = useState<{ k: string; v: string }[]>([{ k: '', v: '' }]);
  const [error, setError] = useState('');
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const lookup = async () => {
    if (!/^\+998\d{9}$/.test(f.phone)) return;
    const c = await api<{ name: string; measurements: Record<string, string> } | null>(`/v1/at/customers?phone=${encodeURIComponent(f.phone)}`).catch(() => null);
    if (c) { setF((x) => ({ ...x, name: x.name || c.name })); const m = Object.entries(c.measurements).map(([k, v]) => ({ k, v })); if (m.length) setMeas([...m, { k: '', v: '' }]); }
  };
  const save = useMutation({
    mutationFn: () => post<{ id: string }>('/v1/at/orders', {
      customer: { name: f.name.trim(), phone: f.phone, measurements: Object.fromEntries(meas.filter((m) => m.k.trim() && m.v.trim()).map((m) => [m.k.trim(), m.v.trim()])) },
      title: f.title.trim(), details: f.details.trim(), price: num(f.price), due_on: f.due_on, ...(f.master_id ? { master_id: f.master_id } : {}),
      ...(num(f.prepay) > 0 ? { prepay: num(f.prepay), payment_type: f.method } : {}) }, crypto.randomUUID()),
    onSuccess: (r) => { refresh(); onDone(r.id); }, onError: (e) => setError(errText(e)),
  });
  const ok = f.name.trim().length >= 2 && /^\+998\d{9}$/.test(f.phone) && f.title.trim() && f.due_on;
  return (
    <div className="sheet" onClick={onClose}>
      <form className="card" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); setError(''); save.mutate(); }}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>Yangi buyurtma</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        <div className="field"><label htmlFor="tp">Mijoz telefoni</label><input id="tp" className="input num" inputMode="tel" autoFocus value={f.phone} onChange={set('phone')} onBlur={() => void lookup()} /></div>
        <div className="field"><label htmlFor="tn">Mijoz ismi</label><input id="tn" className="input" value={f.name} onChange={set('name')} /></div>
        <div className="field"><label htmlFor="tt">Nima buyurtma</label><input id="tt" className="input" placeholder="Ko'ylak, oshxona mebeli" value={f.title} onChange={set('title')} /></div>
        <div className="field"><label htmlFor="td">Tafsilot</label><input id="td" className="input" maxLength={2000} value={f.details} onChange={set('details')} /></div>
        <fieldset className="pack-fields"><legend className="muted">O'lchovlar</legend>
          {meas.map((m, i) => <div key={i} className="proj-add" style={{ gridColumn: '1 / -1' }}>
            <input className="input" placeholder="Bel, Bo'y, Eni" aria-label={`O'lchov nomi ${i + 1}`} value={m.k} onChange={(e) => setMeas(meas.map((x, j) => (j === i ? { ...x, k: e.target.value } : x)))} />
            <input className="input" placeholder="68" aria-label={`O'lchov qiymati ${i + 1}`} value={m.v} onChange={(e) => setMeas(meas.map((x, j) => (j === i ? { ...x, v: e.target.value } : x)))} />
          </div>)}
          <button type="button" className="btn btn-ghost" style={{ gridColumn: '1 / -1' }} onClick={() => setMeas([...meas, { k: '', v: '' }])}><Plus size={15} aria-hidden />O'lchov</button>
        </fieldset>
        <div className="field"><label htmlFor="tr">Narx (so'm)</label><input id="tr" className="input num" inputMode="numeric" value={f.price} onChange={set('price')} /></div>
        <div className="field"><label htmlFor="tu">Topshirish kuni</label><input id="tu" type="date" className="input" min={new Date().toLocaleDateString('sv-SE')} value={f.due_on} onChange={set('due_on')} /></div>
        <div className="field"><label htmlFor="tm">Usta</label><select id="tm" className="input" value={f.master_id} onChange={set('master_id')}><option value="">Keyin</option>{masters.data?.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></div>
        <div className="proj-add">
          <input className="input num" inputMode="numeric" placeholder="Avans" aria-label="Avans" value={f.prepay} onChange={set('prepay')} />
          <select className="input" aria-label="Avans turi" value={f.method} onChange={set('method')}><option value="naqd">Naqd</option><option value="karta">Karta</option><option value="click_payme">Click / Payme</option></select>
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn btn-primary" style={{ width: '100%', marginTop: 10 }} disabled={save.isPending || !ok}>Saqlash</button>
      </form>
    </div>
  );
}

function OrderSheet({ id, desk, manage, onClose }: { id: string; desk: boolean; manage: boolean; onClose: () => void }) {
  const refresh = useRefresh();
  const q = useQuery({ queryKey: ['at-order', id], queryFn: () => api<Full>(`/v1/at/orders/${id}`) });
  const masters = useQuery({ queryKey: ['at-masters'], enabled: desk, queryFn: () => api<{ id: string; name: string }[]>('/v1/at/masters') });
  const o = q.data;
  const [pay, setPay] = useState({ amount: '', method: 'naqd' });
  const [cost, setCost] = useState({ name: '', amount: '' });
  const [msg, setMsg] = useState('');
  const fail = (e: unknown) => setMsg(errText(e));
  const done = () => { setMsg(''); refresh(); };
  const status = useMutation({ mutationFn: (b: Record<string, unknown>) => post(`/v1/at/orders/${id}/status`, b), onSuccess: done, onError: fail });
  const patch = useMutation({ mutationFn: (b: Record<string, unknown>) => api(`/v1/at/orders/${id}`, { method: 'PATCH', body: JSON.stringify(b) }), onSuccess: done, onError: fail });
  const payM = useMutation({ mutationFn: () => post(`/v1/at/orders/${id}/payments`, { amount: num(pay.amount), payment_type: pay.method }, crypto.randomUUID()), onSuccess: () => { setPay({ ...pay, amount: '' }); done(); }, onError: fail });
  const payC = useMutation({ mutationFn: (pid: string) => post(`/v1/at/payments/${pid}/cancel`, {}), onSuccess: done, onError: fail });
  const costA = useMutation({ mutationFn: () => post(`/v1/at/orders/${id}/costs`, { name: cost.name.trim(), amount: num(cost.amount), method: 'naqd' }), onSuccess: () => { setCost({ name: '', amount: '' }); done(); }, onError: fail });
  const costC = useMutation({ mutationFn: (cid: string) => post(`/v1/at/costs/${cid}/cancel`, {}), onSuccess: done, onError: fail });
  if (!o) return <div className="sheet" onClick={onClose}><div className="card"><div className="skeleton" style={{ height: 160 }} /></div></div>;
  const left = o.price - o.paid;
  const costs = o.costs.filter((c) => !c.cancelled).reduce((s, c) => s + c.amount, 0);
  const closed = o.status === 'issued' || o.status === 'cancelled';
  return (
    <div className="sheet" onClick={onClose}>
      <div className="card" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Buyurtma">
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>{o.title} · №{o.number}</h2>
          <button className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        <p className="muted" style={{ margin: '4px 0 8px' }}>{o.customer_name} · <a href={`tel:${o.phone}`}>{phoneFmt(o.phone)}</a> · topshirish {dmy(o.due_on)}{o.details ? ` · ${o.details}` : ''}</p>
        <div className="row" style={{ marginBottom: 8 }}><span className={`badge ${TONE[o.status]}`}>{ST[o.status]}</span>
          {desk && !closed ? <select className="input" style={{ width: 'auto', minHeight: 34 }} aria-label="Usta" value={o.master_id ?? ''} onChange={(e) => patch.mutate({ master_id: e.target.value })}><option value="">Usta…</option>{masters.data?.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>
            : <small className="muted">{o.master_name}</small>}</div>
        {Object.keys(o.measurements).length > 0 && <dl className="cart-sum">{Object.entries(o.measurements).map(([k, v]) => <div key={k} style={{ display: 'contents' }}><dt>{k}</dt><dd className="num">{v}</dd></div>)}</dl>}
        {msg && <p className="error" role="alert">{msg}</p>}
        {desk && <>
          <dl className="cart-sum"><dt>Narx</dt><dd className="num">{som(o.price)}</dd><dt>To'landi</dt><dd className="num">{som(o.paid)}</dd>
            {left > 0 && <><dt><b>Qoldi</b></dt><dd className="num error"><b>{som(left)}</b></dd></>}
            {costs > 0 && <><dt>Material</dt><dd className="num">{som(costs)}</dd><dt><b>Foyda</b></dt><dd className="num"><b>{som(o.price - costs)}</b></dd></>}</dl>
          {left > 0 && o.status !== 'cancelled' && <form className="proj-add" onSubmit={(e) => { e.preventDefault(); if (num(pay.amount) > 0) payM.mutate(); }}>
            <input className="input num" inputMode="numeric" placeholder={String(left)} aria-label="To'lov summasi" value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} />
            <select className="input" aria-label="To'lov turi" value={pay.method} onChange={(e) => setPay({ ...pay, method: e.target.value })}><option value="naqd">Naqd</option><option value="karta">Karta</option><option value="click_payme">Click / Payme</option></select>
            <button className="btn" disabled={payM.isPending}>To'lov</button>
            <button type="button" className="btn btn-ghost" onClick={() => setPay({ ...pay, amount: String(left) })}>Hammasi</button>
          </form>}
          {o.payments.length > 0 && <table className="table"><tbody>{o.payments.map((p) => <tr key={p.id} className={p.cancelled ? 'muted' : undefined}><td className="num">{new Date(p.created_at).toLocaleDateString('ru-RU')}</td><td>{p.payment_type}{p.cancelled ? ' · bekor' : ''}</td><td className="num">{som(p.amount)}</td>
            <td style={{ textAlign: 'right' }}>{manage && !p.cancelled && <button className="btn btn-ghost" style={{ minHeight: 28, padding: '0 6px' }} onClick={() => { if (confirm("To'lov bekor qilinsinmi?")) payC.mutate(p.id); }}>Bekor</button>}</td></tr>)}</tbody></table>}
          {o.status !== 'cancelled' && <form className="proj-add" style={{ marginTop: 6 }} onSubmit={(e) => { e.preventDefault(); if (cost.name.trim() && num(cost.amount) > 0) costA.mutate(); }}>
            <input className="input" placeholder="Material: mato, ip" aria-label="Material nomi" value={cost.name} onChange={(e) => setCost({ ...cost, name: e.target.value })} />
            <input className="input num" inputMode="numeric" placeholder="Summa" aria-label="Material summasi" value={cost.amount} onChange={(e) => setCost({ ...cost, amount: e.target.value })} />
            <button className="btn"><Plus size={15} aria-hidden />Xarajat</button>
          </form>}
          {o.costs.filter((c) => !c.cancelled).map((c) => <div key={c.id} className="row"><small>{c.name} · {som(c.amount)}</small>{manage && <button className="btn btn-ghost" style={{ minHeight: 26, padding: '0 6px' }} onClick={() => costC.mutate(c.id)}>Bekor</button>}</div>)}
        </>}
        <div className="toolbar" style={{ marginTop: 10 }}>
          {NEXT[o.status]?.map((n) => <button key={n.to} className={n.to === 'ready' || n.to === 'work' && o.status === 'new' ? 'btn btn-primary' : 'btn'} disabled={status.isPending} onClick={() => status.mutate({ status: n.to })}>{n.label}</button>)}
          {o.status === 'ready' && desk && <button className="btn btn-success" disabled={left > 0} onClick={() => status.mutate({ status: 'issued' })}>Topshirish</button>}
          {o.status === 'ready' && manage && left > 0 && <button className="btn" onClick={() => { if (confirm(`To'liq to'lanmagan (${som(left)}). Baribir topshirilsinmi?`)) status.mutate({ status: 'issued', force: true }); }}>Qarzga topshirish</button>}
          {desk && !closed && o.paid === 0 && <button className="btn btn-ghost" onClick={() => { if (confirm('Buyurtma bekor qilinsinmi?')) status.mutate({ status: 'cancelled' }); }}>Bekor qilish</button>}
        </div>
      </div>
    </div>
  );
}
