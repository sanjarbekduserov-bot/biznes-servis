import { useState } from 'react';
import { AlarmClock, CarFront, CheckCircle2, Plus, Trash2, Wallet, Wrench, X } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Product } from '@biznes/schemas';
import { ApiError, api, post } from '../../shared/api/client';
import { useAuth } from '../../shared/auth';
import { phoneFmt, qty, som, somShort } from '../../shared/format';
import { Empty, Kpi, Tabs } from '../../shared/ui/kit';

// Avtoservis (062): ish buyurtmalari, mashina kartasi va tarixi, ish va ehtiyot qism qatorlari, to'lov, mexanik ulushi, keyingi xizmat.
type Status = 'received' | 'repair' | 'ready' | 'issued' | 'cancelled';
interface Row { id: string; number: number; status: Status; complaint: string; mileage: number | null; created_at: string; mechanic_name: string | null; plate: string; model: string; owner_name: string; phone: string | null; total: number | null; paid: number | null }
interface Line { id: string; kind: 'work' | 'part'; name: string; qty: number; price: number }
interface Pay { id: string; amount: number; payment_type: string; created_at: string; cancelled: boolean }
interface Full extends Row { mechanic_id: string | null; mechanic_pct: number; works_total: number; parts_total: number; discount: number; year: number | null; next_service_on: string | null; lines: Line[]; payments: Pay[]; history: { id: string; number: number; created_at: string; mileage: number | null; complaint: string; status: Status }[] }
interface Stats { in_work: number; ready: number; paid_today: number; debt: number; service_due: number }
interface Due { id: string; plate: string; model: string; owner_name: string; phone: string | null; next_service_on: string; days_left: number }
interface Rep { id: string; name: string; orders: number; works: number; parts: number; share: number }

const ST: Record<Status, string> = { received: 'Qabul qilindi', repair: "Ta'mirda", ready: 'Tayyor', issued: 'Topshirildi', cancelled: 'Bekor' };
const TONE: Record<Status, string> = { received: 'badge-warn', repair: 'badge-warn', ready: 'badge-ok', issued: 'badge-ok', cancelled: 'badge-bad' };
const num = (s: string) => Math.round(Number(s.replace(/\s/g, '').replace(',', '.')) || 0);
const dmy = (d: string) => d.slice(0, 10).split('-').reverse().join('.');
const errText = (e: unknown) => (e instanceof ApiError ? e.message : "Aloqa yo'q");
const useRefresh = () => { const qc = useQueryClient(); return () => { for (const k of ['as-stats', 'as-orders', 'as-order', 'as-due', 'products']) void qc.invalidateQueries({ queryKey: [k] }); }; };

export function AutoService() {
  const can = useAuth((s) => s.can);
  const desk = can('autoservice.desk') || can('autoservice.manage');
  const manage = can('autoservice.manage');
  const [tab, setTab] = useState<'open' | 'done' | 'due' | 'report'>('open');
  const s = useQuery({ queryKey: ['as-stats'], queryFn: () => api<Stats>('/v1/as/stats'), enabled: desk }).data;
  return (
    <>
      {desk && <div className="kpis2">
        <Kpi icon={Wrench} tone="info" label="Ishda" value={s?.in_work ?? '—'} hint={s ? `tayyor ${s.ready}` : undefined} />
        <Kpi icon={Wallet} tone="ok" label="Bugun to'landi" value={s ? somShort(s.paid_today) : '—'} />
        <Kpi icon={AlarmClock} tone={s?.debt ? 'bad' : 'ok'} label="Qarz (topshirilgan)" value={s ? somShort(Math.max(s.debt, 0)) : '—'} />
        <Kpi icon={CarFront} tone={s?.service_due ? 'warn' : 'ok'} label="Xizmati kelgan" value={s?.service_due ?? '—'} onClick={() => setTab('due')} />
      </div>}
      <div className="toolbar" style={{ marginBottom: 12 }}>
        <Tabs value={tab} onChange={setTab} items={[{ id: 'open', label: 'Ishdagilar' }, { id: 'done', label: 'Tarix' }, ...(desk ? [{ id: 'due' as const, label: 'Keyingi xizmat' }] : []), ...(manage ? [{ id: 'report' as const, label: 'Mexaniklar' }] : [])]} />
      </div>
      {(tab === 'open' || tab === 'done') && <Orders key={tab} status={tab} desk={desk} manage={manage} />}
      {tab === 'due' && desk && <DueList />}
      {tab === 'report' && manage && <Report />}
    </>
  );
}

function Orders({ status, desk, manage }: { status: 'open' | 'done'; desk: boolean; manage: boolean }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const list = useQuery({ queryKey: ['as-orders', status, q], queryFn: () => api<Row[]>(`/v1/as/orders?status=${status}${q.trim() ? `&q=${encodeURIComponent(q.trim())}` : ''}`) });
  return (
    <>
      <div className="toolbar" style={{ marginBottom: 10 }}>
        <input className="input num" style={{ maxWidth: 240 }} placeholder="Davlat raqami" aria-label="Davlat raqami bo'yicha qidirish" value={q} onChange={(e) => setQ(e.target.value)} />
        {desk && status === 'open' && <button className="btn btn-primary" onClick={() => setAdding(true)}><Plus size={17} aria-hidden />Mashina qabuli</button>}
      </div>
      {list.data?.length === 0 && <Empty icon={CarFront} title={status === 'open' ? "Ishda mashina yo'q" : "Tarix bo'sh"} />}
      <div className="list">{list.data?.map((o) => {
        const left = o.total !== null ? o.total - (o.paid ?? 0) : 0;
        return (
          <button key={o.id} className="card sale-row" onClick={() => setOpen(o.id)}>
            <span className="who"><b className="num">{o.plate}</b> {o.model}<small>№{o.number}{o.complaint ? ` · ${o.complaint}` : ''}{o.mechanic_name ? ` · ${o.mechanic_name}` : ''}</small></span>
            <span className="r"><span className={`badge ${TONE[o.status]}`}>{ST[o.status]}</span>
              {o.total !== null && <small className={`num ${left > 0 ? 'error' : 'muted'}`}>{left > 0 ? `qoldi ${som(left)}` : som(o.total)}</small>}</span>
          </button>
        );
      })}</div>
      {adding && <NewOrder onClose={() => setAdding(false)} onDone={(id) => { setAdding(false); setOpen(id); }} />}
      {open && <OrderSheet id={open} desk={desk} manage={manage} onClose={() => setOpen(null)} />}
    </>
  );
}

function useMechanics(enabled: boolean) {
  return useQuery({ queryKey: ['as-mechanics'], enabled, queryFn: () => api<{ id: string; name: string }[]>('/v1/as/mechanics') });
}

function NewOrder({ onClose, onDone }: { onClose: () => void; onDone: (id: string) => void }) {
  const refresh = useRefresh();
  const mech = useMechanics(true);
  const [f, setF] = useState({ plate: '', model: '', owner_name: '', phone: '+998', mileage: '', complaint: '', mechanic_id: '' });
  const [error, setError] = useState('');
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const save = useMutation({
    mutationFn: () => post<{ id: string }>('/v1/as/orders', { plate: f.plate.trim(), model: f.model.trim(), owner_name: f.owner_name.trim(), ...(f.phone.length > 4 ? { phone: f.phone } : {}),
      ...(f.mileage ? { mileage: num(f.mileage) } : {}), complaint: f.complaint.trim(), ...(f.mechanic_id ? { mechanic_id: f.mechanic_id } : {}) }, crypto.randomUUID()),
    onSuccess: (r) => { refresh(); onDone(r.id); }, onError: (e) => setError(errText(e)),
  });
  return (
    <div className="sheet" onClick={onClose}>
      <form className="card" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); setError(''); save.mutate(); }}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>Mashina qabuli</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        <div className="field"><label htmlFor="ap">Davlat raqami</label><input id="ap" className="input num" autoFocus autoCapitalize="characters" placeholder="01A123BC" value={f.plate} onChange={set('plate')} />
          <small className="muted">Mashina bazada bo'lsa, kartasi o'zi topiladi — qolganini to'ldirmasa ham bo'ladi.</small></div>
        <div className="field"><label htmlFor="am">Modeli</label><input id="am" className="input" value={f.model} onChange={set('model')} /></div>
        <div className="field"><label htmlFor="ao">Egasi</label><input id="ao" className="input" value={f.owner_name} onChange={set('owner_name')} /></div>
        <div className="field"><label htmlFor="at">Telefon</label><input id="at" className="input num" inputMode="tel" value={f.phone} onChange={set('phone')} /></div>
        <div className="field"><label htmlFor="ak">Probeg (km)</label><input id="ak" className="input num" inputMode="numeric" value={f.mileage} onChange={set('mileage')} /></div>
        <div className="field"><label htmlFor="ac">Shikoyat</label><input id="ac" className="input" maxLength={1000} value={f.complaint} onChange={set('complaint')} /></div>
        <div className="field"><label htmlFor="ame">Mexanik</label><select id="ame" className="input" value={f.mechanic_id} onChange={set('mechanic_id')}><option value="">Keyin</option>{mech.data?.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></div>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn btn-primary" style={{ width: '100%' }} disabled={save.isPending || f.plate.trim().length < 4}>Qabul qilish</button>
      </form>
    </div>
  );
}

function OrderSheet({ id, desk, manage, onClose }: { id: string; desk: boolean; manage: boolean; onClose: () => void }) {
  const refresh = useRefresh();
  const q = useQuery({ queryKey: ['as-order', id], queryFn: () => api<Full>(`/v1/as/orders/${id}`) });
  const mech = useMechanics(desk);
  const o = q.data;
  const [work, setWork] = useState({ name: '', price: '' });
  const [search, setSearch] = useState('');
  const [partQty, setPartQty] = useState('1');
  const [pay, setPay] = useState({ amount: '', method: 'naqd' });
  const [next, setNext] = useState('');
  const [msg, setMsg] = useState('');
  const fail = (e: unknown) => setMsg(errText(e));
  const done = () => { setMsg(''); refresh(); };
  const found = useQuery({ queryKey: ['as-parts', search], enabled: search.trim().length >= 2, queryFn: () => api<{ items: Product[] }>(`/v1/products?sellable=1&limit=8&q=${encodeURIComponent(search.trim())}`) });
  const addLine = useMutation({ mutationFn: (b: Record<string, unknown>) => post(`/v1/as/orders/${id}/lines`, b), onSuccess: done, onError: fail });
  const rm = useMutation({ mutationFn: (lid: string) => api(`/v1/as/lines/${lid}`, { method: 'DELETE' }), onSuccess: done, onError: fail });
  const status = useMutation({ mutationFn: (b: Record<string, unknown>) => post(`/v1/as/orders/${id}/status`, b), onSuccess: done, onError: fail });
  const setMech = useMutation({ mutationFn: (mechanic_id: string) => post(`/v1/as/orders/${id}/mechanic`, { mechanic_id }), onSuccess: done, onError: fail });
  const payM = useMutation({ mutationFn: () => post(`/v1/as/orders/${id}/payments`, { amount: num(pay.amount), payment_type: pay.method }, crypto.randomUUID()), onSuccess: () => { setPay({ ...pay, amount: '' }); done(); }, onError: fail });
  const payC = useMutation({ mutationFn: (pid: string) => post(`/v1/as/payments/${pid}/cancel`, {}), onSuccess: done, onError: fail });
  if (!o) return <div className="sheet" onClick={onClose}><div className="card"><div className="skeleton" style={{ height: 160 }} /></div></div>;
  const editable = desk && ['received', 'repair', 'ready'].includes(o.status);
  const total = o.works_total + o.parts_total - o.discount;
  const paid = o.payments.filter((p) => !p.cancelled).reduce((s, p) => s + p.amount, 0);
  const left = total - paid;
  return (
    <div className="sheet" onClick={onClose}>
      <div className="card" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Ish buyurtmasi">
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}><span className="num">{o.plate}</span> · №{o.number}</h2>
          <button className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        <p className="muted" style={{ margin: '4px 0 8px' }}>{[o.model, o.owner_name].filter(Boolean).join(' · ')}{o.phone ? <> · <a href={`tel:${o.phone}`}>{phoneFmt(o.phone)}</a></> : null}{o.mileage ? ` · ${o.mileage.toLocaleString('ru-RU')} km` : ''}{o.complaint ? ` · ${o.complaint}` : ''}</p>
        <div className="row" style={{ marginBottom: 8 }}><span className={`badge ${TONE[o.status]}`}>{ST[o.status]}</span>
          {desk && editable ? <select className="input" style={{ width: 'auto', minHeight: 34 }} aria-label="Mexanik" value={o.mechanic_id ?? ''} onChange={(e) => e.target.value && setMech.mutate(e.target.value)}>
            <option value="">Mexanik…</option>{mech.data?.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select> : <small className="muted">{o.mechanic_name}</small>}</div>
        {msg && <p className="error" role="alert">{msg}</p>}
        <table className="table"><tbody>
          {o.lines.map((l) => <tr key={l.id}><td>{l.name}{l.kind === 'part' && <small className="muted"> · qism × {qty(l.qty)}</small>}</td>
            {desk && <td className="num">{som(Math.round(l.qty * l.price))}</td>}
            {editable && <td style={{ textAlign: 'right' }}><button className="btn btn-ghost btn-icon" aria-label={`O'chirish: ${l.name}`} onClick={() => rm.mutate(l.id)}><Trash2 size={15} /></button></td>}</tr>)}
          {o.lines.length === 0 && <tr><td className="muted">Hali ish yoki qism yozilmagan.</td></tr>}
        </tbody></table>
        {editable && (
          <>
            <form className="proj-add" style={{ marginTop: 8 }} onSubmit={(e) => { e.preventDefault(); if (work.name.trim()) { addLine.mutate({ name: work.name.trim(), price: num(work.price) }); setWork({ name: '', price: '' }); } }}>
              <input className="input" placeholder="Ish: moy almashtirish" aria-label="Ish nomi" value={work.name} onChange={(e) => setWork({ ...work, name: e.target.value })} />
              <input className="input num" inputMode="numeric" placeholder="Narx" aria-label="Ish narxi" value={work.price} onChange={(e) => setWork({ ...work, price: e.target.value })} />
              <button className="btn"><Plus size={16} aria-hidden />Ish</button>
            </form>
            <div className="proj-add" style={{ marginTop: 6 }}>
              <input className="input" placeholder="Ehtiyot qism qidirish (ombor)" aria-label="Ehtiyot qism qidirish" value={search} onChange={(e) => setSearch(e.target.value)} />
              <input className="input num" style={{ maxWidth: 70 }} inputMode="decimal" aria-label="Miqdor" value={partQty} onChange={(e) => setPartQty(e.target.value)} />
            </div>
            {search.trim().length >= 2 && <div className="mini-list" style={{ marginTop: 4 }}>{found.data?.items.map((p) => (
              <button key={p.id} className="btn btn-ghost" style={{ justifyContent: 'space-between', width: '100%' }} disabled={addLine.isPending} onClick={() => { addLine.mutate({ product_id: p.id, qty: Number(partQty.replace(',', '.')) || 1 }); setSearch(''); setPartQty('1'); }}>
                <span>{p.name}</span><small className="num">{som(p.sell_price)} · {qty(p.stock)} {p.unit}</small></button>
            ))}{found.data?.items.length === 0 && <small className="muted">Topilmadi</small>}</div>}
          </>
        )}
        {desk && <>
          <dl className="cart-sum"><dt>Ishlar</dt><dd className="num">{som(o.works_total)}</dd><dt>Qismlar</dt><dd className="num">{som(o.parts_total)}</dd>
            {o.discount > 0 && <><dt>Chegirma</dt><dd className="num">−{som(o.discount)}</dd></>}
            <dt><b>Jami</b></dt><dd className="num"><b>{som(total)}</b></dd><dt>To'landi</dt><dd className="num">{som(paid)}</dd>
            {left !== 0 && <><dt><b>Qoldi</b></dt><dd className={`num ${left > 0 ? 'error' : ''}`}><b>{som(left)}</b></dd></>}</dl>
          {o.status !== 'cancelled' && left > 0 && (
            <form className="proj-add" onSubmit={(e) => { e.preventDefault(); if (num(pay.amount) > 0) payM.mutate(); }}>
              <input className="input num" inputMode="numeric" placeholder={String(left)} aria-label="To'lov summasi" value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} />
              <select className="input" aria-label="To'lov turi" value={pay.method} onChange={(e) => setPay({ ...pay, method: e.target.value })}><option value="naqd">Naqd</option><option value="karta">Karta</option><option value="click_payme">Click / Payme</option></select>
              <button className="btn" disabled={payM.isPending}>To'lov</button>
              <button type="button" className="btn btn-ghost" onClick={() => setPay({ ...pay, amount: String(left) })}>Hammasi</button>
            </form>
          )}
          {o.payments.length > 0 && <table className="table"><tbody>{o.payments.map((p) => <tr key={p.id} className={p.cancelled ? 'muted' : undefined}><td className="num">{new Date(p.created_at).toLocaleDateString('ru-RU')}</td><td>{p.payment_type}{p.cancelled ? ' · bekor' : ''}</td><td className="num">{som(p.amount)}</td>
            <td style={{ textAlign: 'right' }}>{manage && !p.cancelled && <button className="btn btn-ghost" style={{ minHeight: 28, padding: '0 6px' }} onClick={() => { if (confirm("To'lov bekor qilinsinmi?")) payC.mutate(p.id); }}>Bekor</button>}</td></tr>)}</tbody></table>}
        </>}
        <div className="toolbar" style={{ marginTop: 10 }}>
          {o.status === 'received' && <button className="btn btn-primary" onClick={() => status.mutate({ status: 'repair' })}><Wrench size={16} aria-hidden />Ta'mirga olish</button>}
          {o.status === 'repair' && <button className="btn btn-primary" onClick={() => status.mutate({ status: 'ready' })}><CheckCircle2 size={16} aria-hidden />Tayyor</button>}
          {o.status === 'ready' && !desk && <small className="muted">Mashina tayyor, qabul topshiradi.</small>}
          {o.status === 'ready' && desk && <>
            <input type="date" className="input" style={{ width: 'auto' }} aria-label="Keyingi xizmat sanasi" value={next} onChange={(e) => setNext(e.target.value)} />
            <button className="btn btn-success" disabled={left > 0} onClick={() => status.mutate({ status: 'issued', ...(next ? { next_service_on: next } : {}) })}>Topshirish</button>
            {manage && left > 0 && <button className="btn" onClick={() => { if (confirm(`To'liq to'lanmagan (${som(left)}). Baribir topshirilsinmi?`)) status.mutate({ status: 'issued', force: true, ...(next ? { next_service_on: next } : {}) }); }}>Qarzga topshirish</button>}
          </>}
          {desk && editable && paid === 0 && <button className="btn btn-ghost" onClick={() => { if (confirm('Buyurtma bekor qilinsinmi? Qismlar omborga qaytadi.')) status.mutate({ status: 'cancelled' }); }}>Bekor qilish</button>}
        </div>
        {o.history.length > 0 && <details style={{ marginTop: 10 }}><summary className="muted">Bu mashinaning tarixi ({o.history.length})</summary>
          <ul className="doc-history" style={{ marginTop: 6 }}>{o.history.map((h) => <li key={h.id}><span className="muted num">{new Date(h.created_at).toLocaleDateString('ru-RU')}</span><span>№{h.number} · {h.complaint || '—'}{h.mileage ? ` · ${h.mileage.toLocaleString('ru-RU')} km` : ''} · {ST[h.status]}</span></li>)}</ul></details>}
      </div>
    </div>
  );
}

function DueList() {
  const q = useQuery({ queryKey: ['as-due'], queryFn: () => api<Due[]>('/v1/as/service-due') });
  return (
    <>
      <p className="muted">Keyingi xizmat sanasi yaqinlashgan yoki o'tgan mashinalar (topshirishda yoziladi). Egasiga qo'ng'iroq qiling.</p>
      {q.data?.length === 0 && <Empty icon={CarFront} title="Hozircha yo'q" />}
      <div className="list">{q.data?.map((c) => (
        <div key={c.id} className="card sale-row" style={{ cursor: 'default' }}>
          <span className="who"><b className="num">{c.plate}</b> {c.model}<small>{c.owner_name}{c.phone ? <> · <a href={`tel:${c.phone}`}>{phoneFmt(c.phone)}</a></> : null}</small></span>
          <span className="r"><span className={`badge ${c.days_left < 0 ? 'badge-bad' : 'badge-warn'}`}>{dmy(c.next_service_on)}</span></span>
        </div>
      ))}</div>
    </>
  );
}

function Report() {
  const today = new Date().toLocaleDateString('sv-SE');
  const [from, setFrom] = useState(`${today.slice(0, 8)}01`);
  const [to, setTo] = useState(today);
  const q = useQuery({ queryKey: ['as-report', from, to], queryFn: () => api<Rep[]>(`/v1/as/report?from=${from}&to=${to}`) });
  return (
    <>
      <div className="toolbar" style={{ marginBottom: 10 }}>
        <input type="date" className="input" style={{ width: 'auto' }} aria-label="Dan" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} />
        <input type="date" className="input" style={{ width: 'auto' }} aria-label="Gacha" value={to} max={today} onChange={(e) => e.target.value && setTo(e.target.value)} />
      </div>
      {q.data?.length === 0 && <Empty icon={Wrench} title="Topshirilgan buyurtma yo'q" />}
      {(q.data?.length ?? 0) > 0 && <div className="card" style={{ padding: 0, overflowX: 'auto' }}><table className="table">
        <thead><tr><th>Mexanik</th><th className="num">Buyurtma</th><th className="num">Ishlar</th><th className="num">Qismlar</th><th className="num">Ulushi</th></tr></thead>
        <tbody>{q.data!.map((r) => <tr key={r.id}><td>{r.name}</td><td className="num">{r.orders}</td><td className="num">{som(r.works)}</td><td className="num">{som(r.parts)}</td><td className="num"><b>{som(r.share)}</b></td></tr>)}</tbody>
      </table></div>}
    </>
  );
}
