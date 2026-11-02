import { useState } from 'react';
import { AlarmClock, Droplets, Plus, Truck, Users, Wallet, X } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api, post } from '../../shared/api/client';
import { useAuth } from '../../shared/auth';
import { phoneFmt, som, somShort } from '../../shared/format';
import { Empty, Kpi, Tabs } from '../../shared/ui/kit';

// Suv yetkazish (064): buyurtmalar va kuryer, mijozlar (qarz, idish), vaqti kelganlar, kuryer puli, narx.
interface Order { id: string; number: number; qty: number; price: number; amount: number; status: 'new' | 'way' | 'done' | 'cancelled'; delivered: number | null; bottles_back: number; note: string; created_at: string; done_at: string | null; courier_id: string | null; courier_name: string | null; client_id: string; client_name: string; phone: string; address: string; debt: number; bottles: number }
interface Client { id: string; name: string; phone: string; address: string; price: number | null; interval_days: number | null; debt: number; bottles: number; last_at: string | null; has_open: boolean; every: number }
interface Stats { open_orders: number; delivered_today: number; debt: number; bottles_out: number }
interface Courier { id: string; name: string; cash: number }

const num = (s: string) => Math.round(Number(s.replace(/\s/g, '').replace(',', '.')) || 0);
const errText = (e: unknown) => (e instanceof ApiError ? e.message : "Aloqa yo'q");
const ST = { new: 'Yangi', way: "Yo'lda", done: 'Yetkazildi', cancelled: 'Bekor' } as const;
const useRefresh = () => { const qc = useQueryClient(); return () => { for (const k of ['wd-stats', 'wd-orders', 'wd-clients', 'wd-couriers', 'wd-cash']) void qc.invalidateQueries({ queryKey: [k] }); }; };

export function Water() {
  const can = useAuth((s) => s.can);
  const desk = can('water.desk') || can('water.manage');
  const manage = can('water.manage');
  const [tab, setTab] = useState<'orders' | 'clients' | 'couriers'>('orders');
  const s = useQuery({ queryKey: ['wd-stats'], queryFn: () => api<Stats>('/v1/wd/stats'), enabled: desk }).data;
  const myCash = useQuery({ queryKey: ['wd-cash'], enabled: !desk, queryFn: () => api<{ cash: number }>('/v1/wd/my-cash') }).data;
  return (
    <>
      {desk ? <div className="kpis2">
        <Kpi icon={Truck} tone="info" label="Ochiq buyurtma" value={s?.open_orders ?? '—'} hint={s ? `bugun ${s.delivered_today} idish` : undefined} />
        <Kpi icon={AlarmClock} tone={s?.debt ? 'bad' : 'ok'} label="Mijozlar qarzi" value={s ? somShort(s.debt) : '—'} />
        <Kpi icon={Droplets} tone="violet" label="Mijozlardagi idish" value={s?.bottles_out ?? '—'} />
      </div> : <p className="banner" role="status">Sizdagi naqd: <b className="num">{som(myCash?.cash ?? 0)}</b> — ofisga topshiring.</p>}
      {desk && <div className="toolbar" style={{ marginBottom: 12 }}><Tabs value={tab} onChange={setTab} items={[{ id: 'orders', label: 'Buyurtmalar' }, { id: 'clients', label: 'Mijozlar' }, { id: 'couriers', label: 'Kuryerlar' }]} /></div>}
      {tab === 'orders' && <Orders desk={desk} />}
      {tab === 'clients' && desk && <Clients manage={manage} />}
      {tab === 'couriers' && desk && <Couriers manage={manage} />}
    </>
  );
}

function useCouriers(enabled: boolean) { return useQuery({ queryKey: ['wd-couriers'], enabled, queryFn: () => api<Courier[]>('/v1/wd/couriers') }); }

function Orders({ desk }: { desk: boolean }) {
  const refresh = useRefresh();
  const [view, setView] = useState<'open' | 'done'>('open');
  const list = useQuery({ queryKey: ['wd-orders', view], queryFn: () => api<Order[]>(`/v1/wd/orders?status=${view}`), refetchInterval: 60_000 });
  const couriers = useCouriers(desk);
  const [giving, setGiving] = useState<Order | null>(null);
  const [msg, setMsg] = useState('');
  const assign = useMutation({ mutationFn: ({ id, courier_id }: { id: string; courier_id: string }) => post(`/v1/wd/orders/${id}/assign`, { courier_id }), onSuccess: () => { setMsg(''); refresh(); }, onError: (e) => setMsg(errText(e)) });
  const cancel = useMutation({ mutationFn: (id: string) => post(`/v1/wd/orders/${id}/cancel`, {}), onSuccess: refresh, onError: (e) => setMsg(errText(e)) });
  return (
    <>
      <div className="toolbar" style={{ marginBottom: 10 }}>
        <button className="btn chip" aria-pressed={view === 'open'} onClick={() => setView('open')}>Ochiq</button>
        <button className="btn chip" aria-pressed={view === 'done'} onClick={() => setView('done')}>Tarix</button>
      </div>
      {msg && <p className="error" role="alert">{msg}</p>}
      {list.data?.length === 0 && <Empty icon={Droplets} title={view === 'open' ? "Ochiq buyurtma yo'q" : "Tarix bo'sh"}>{desk && view === 'open' ? 'Mijozlar bo\'limidan buyurtma qo\'shing.' : ''}</Empty>}
      <div className="list">{list.data?.map((o) => (
        <div key={o.id} className="card">
          <div className="row"><span><b>{o.client_name}</b> <small className="muted">№{o.number}</small></span><span className={`badge ${o.status === 'done' ? 'badge-ok' : o.status === 'cancelled' ? 'badge-bad' : 'badge-warn'}`}>{ST[o.status]}</span></div>
          <small className="muted" style={{ display: 'block' }}><a href={`tel:${o.phone}`}>{phoneFmt(o.phone)}</a>{o.address ? ` · ${o.address}` : ''}{o.note ? ` · ${o.note}` : ''}</small>
          <div className="row" style={{ marginTop: 6, flexWrap: 'wrap', gap: 6 }}>
            <span className="num"><b>{o.status === 'done' ? `${o.delivered} idish, ${o.bottles_back} qaytdi` : `${o.qty} idish · ${som(o.amount)}`}</b>{o.debt > 0 && <small className="error"> · qarzi {som(o.debt)}</small>}</span>
            {(o.status === 'new' || o.status === 'way') && <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {desk && <select className="input" style={{ width: 'auto', minHeight: 36 }} aria-label="Kuryer" value={o.courier_id ?? ''} onChange={(e) => e.target.value && assign.mutate({ id: o.id, courier_id: e.target.value })}><option value="">Kuryer…</option>{couriers.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>}
              <button className="btn btn-success" onClick={() => setGiving(o)}>Yetkazildi</button>
              {desk && <button className="btn btn-ghost" onClick={() => { if (confirm('Buyurtma bekor qilinsinmi?')) cancel.mutate(o.id); }}>Bekor</button>}
            </span>}
          </div>
        </div>
      ))}</div>
      {giving && <DeliverSheet o={giving} onClose={() => setGiving(null)} onDone={() => { setGiving(null); refresh(); }} />}
    </>
  );
}

function DeliverSheet({ o, onClose, onDone }: { o: Order; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ delivered: String(o.qty), back: String(Math.min(o.qty, o.bottles)), cash: String(o.amount + Math.max(o.debt, 0)), method: 'naqd' });
  const [error, setError] = useState('');
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const save = useMutation({ mutationFn: () => post(`/v1/wd/orders/${o.id}/deliver`, { delivered: num(f.delivered), bottles_back: num(f.back), cash: num(f.cash), payment_type: f.method }), onSuccess: onDone, onError: (e) => setError(errText(e)) });
  const amount = num(f.delivered) * o.price;
  return (
    <div className="sheet" onClick={onClose}>
      <form className="card" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>{o.client_name}</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        <p className="muted" style={{ margin: '4px 0 8px' }}>Mijozda hozir {o.bottles} ta idish.{o.debt > 0 ? ` Eski qarzi: ${som(o.debt)}.` : ''}</p>
        <div className="field"><label htmlFor="wq">Berildi (idish)</label><input id="wq" className="input num" inputMode="numeric" value={f.delivered} onChange={set('delivered')} /></div>
        <div className="field"><label htmlFor="wb">Bo'sh idish qaytdi</label><input id="wb" className="input num" inputMode="numeric" value={f.back} onChange={set('back')} /></div>
        <div className="field"><label htmlFor="wc">Olingan pul (so'm)</label><input id="wc" className="input num" inputMode="numeric" value={f.cash} onChange={set('cash')} />
          <small className="muted">Bu safargi summa: {som(amount)}</small></div>
        <div className="field"><label htmlFor="wm">To'lov turi</label><select id="wm" className="input" value={f.method} onChange={set('method')}><option value="naqd">Naqd</option><option value="karta">Karta</option><option value="click_payme">Click / Payme</option></select></div>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn btn-success" style={{ width: '100%' }} disabled={save.isPending}>Yetkazildi</button>
      </form>
    </div>
  );
}

function Clients({ manage }: { manage: boolean }) {
  const refresh = useRefresh();
  const [q, setQ] = useState('');
  const [mode, setMode] = useState<'' | 'due' | 'debt'>('');
  const couriers = useCouriers(true);
  const list = useQuery({ queryKey: ['wd-clients', q, mode], queryFn: () => api<Client[]>(`/v1/wd/clients?x=1${q.trim() ? `&q=${encodeURIComponent(q.trim())}` : ''}${mode ? `&${mode}=1` : ''}`) });
  const settings = useQuery({ queryKey: ['wd-settings'], queryFn: () => api<{ price: number; interval_days: number }>('/v1/wd/settings') });
  const [adding, setAdding] = useState(false);
  const [order, setOrder] = useState<Client | null>(null);
  const [paying, setPaying] = useState<Client | null>(null);
  return (
    <>
      <div className="toolbar" style={{ marginBottom: 10 }}>
        <input className="input" style={{ maxWidth: 240 }} placeholder="Ism, telefon, manzil" aria-label="Qidirish" value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="btn chip" aria-pressed={mode === 'due'} onClick={() => setMode(mode === 'due' ? '' : 'due')}>Vaqti kelgan</button>
        <button className="btn chip" aria-pressed={mode === 'debt'} onClick={() => setMode(mode === 'debt' ? '' : 'debt')}>Qarzdorlar</button>
        <button className="btn btn-primary" onClick={() => setAdding(true)}><Plus size={17} aria-hidden />Mijoz</button>
      </div>
      {manage && settings.data && <PriceBar s={settings.data} />}
      {list.data?.length === 0 && <Empty icon={Users} title={q || mode ? 'Topilmadi' : "Hali mijoz yo'q"} />}
      <div className="list">{list.data?.map((c) => (
        <div key={c.id} className="card">
          <div className="row"><b>{c.name}</b><span className="num">{c.bottles > 0 && <small className="muted">{c.bottles} idish · </small>}<b className={c.debt > 0 ? 'error' : ''}>{c.debt > 0 ? som(c.debt) : c.debt < 0 ? `+${som(-c.debt)}` : "qarz yo'q"}</b></span></div>
          <small className="muted" style={{ display: 'block' }}><a href={`tel:${c.phone}`}>{phoneFmt(c.phone)}</a>{c.address ? ` · ${c.address}` : ''}{c.last_at ? ` · oxirgi ${new Date(c.last_at).toLocaleDateString('ru-RU')}` : ''}{c.has_open ? ' · buyurtmasi bor' : ''}</small>
          <div className="toolbar" style={{ margin: '8px 0 0' }}>
            <button className="btn btn-primary" onClick={() => setOrder(c)}>Buyurtma</button>
            {c.debt > 0 && <button className="btn" onClick={() => setPaying(c)}>To'lov</button>}
          </div>
        </div>
      ))}</div>
      {adding && <ClientForm onClose={() => setAdding(false)} onSaved={() => { setAdding(false); refresh(); }} />}
      {order && <OrderForm c={order} couriers={couriers.data ?? []} onClose={() => setOrder(null)} onSaved={() => { setOrder(null); refresh(); }} />}
      {paying && <PayForm c={paying} onClose={() => setPaying(null)} onSaved={() => { setPaying(null); refresh(); }} />}
    </>
  );
}

function PriceBar({ s }: { s: { price: number; interval_days: number } }) {
  const qc = useQueryClient();
  const [msg, setMsg] = useState('');
  const save = useMutation({ mutationFn: (b: Record<string, number>) => api('/v1/wd/settings', { method: 'PUT', body: JSON.stringify(b) }), onSuccess: () => { setMsg('Saqlandi'); void qc.invalidateQueries({ queryKey: ['wd-settings'] }); }, onError: (e) => setMsg(errText(e)) });
  return (
    <form className="proj-add" style={{ marginBottom: 10 }} onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); save.mutate({ price: num(String(f.get('price'))), interval_days: num(String(f.get('every'))) || 7 }); }}>
      <label className="muted" htmlFor="wp">1 idish narxi</label><input id="wp" name="price" className="input num" inputMode="numeric" defaultValue={s.price} />
      <label className="muted" htmlFor="we">Har necha kunda</label><input id="we" name="every" className="input num" inputMode="numeric" defaultValue={s.interval_days} />
      <button className="btn">Saqlash</button>{msg && <small className="muted">{msg}</small>}
    </form>
  );
}

function ClientForm({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ name: '', phone: '+998', address: '', price: '', interval_days: '', bottles_start: '' });
  const [error, setError] = useState('');
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const save = useMutation({ mutationFn: () => post('/v1/wd/clients', { name: f.name.trim(), phone: f.phone, address: f.address.trim(), ...(f.price ? { price: num(f.price) } : {}), ...(f.interval_days ? { interval_days: num(f.interval_days) } : {}), ...(f.bottles_start ? { bottles_start: num(f.bottles_start) } : {}) }), onSuccess: onSaved, onError: (e) => setError(errText(e)) });
  return (
    <div className="sheet" onClick={onClose}>
      <form className="card" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); setError(''); save.mutate(); }}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>Yangi mijoz</h2><button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        <div className="field"><label htmlFor="cn">Nomi</label><input id="cn" className="input" autoFocus value={f.name} onChange={set('name')} /></div>
        <div className="field"><label htmlFor="cp">Telefon</label><input id="cp" className="input num" inputMode="tel" value={f.phone} onChange={set('phone')} /></div>
        <div className="field"><label htmlFor="ca">Manzil</label><input id="ca" className="input" value={f.address} onChange={set('address')} /></div>
        <div className="field"><label htmlFor="cr">Maxsus narx (ixtiyoriy)</label><input id="cr" className="input num" inputMode="numeric" value={f.price} onChange={set('price')} /></div>
        <div className="field"><label htmlFor="ci">Har necha kunda (ixtiyoriy)</label><input id="ci" className="input num" inputMode="numeric" value={f.interval_days} onChange={set('interval_days')} /></div>
        <div className="field"><label htmlFor="cb">Mijozda hozir bor idish (ixtiyoriy)</label><input id="cb" className="input num" inputMode="numeric" value={f.bottles_start} onChange={set('bottles_start')} /></div>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn btn-primary" style={{ width: '100%' }} disabled={save.isPending || !f.name.trim() || !/^\+998\d{9}$/.test(f.phone)}>Saqlash</button>
      </form>
    </div>
  );
}

function OrderForm({ c, couriers, onClose, onSaved }: { c: Client; couriers: Courier[]; onClose: () => void; onSaved: () => void }) {
  const [q, setQ] = useState('2');
  const [cour, setCour] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const save = useMutation({ mutationFn: () => post('/v1/wd/orders', { client_id: c.id, qty: num(q), ...(cour ? { courier_id: cour } : {}), ...(note.trim() ? { note: note.trim() } : {}) }, crypto.randomUUID()), onSuccess: onSaved, onError: (e) => setError(errText(e)) });
  return (
    <div className="sheet" onClick={onClose}>
      <form className="card" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); if (num(q) > 0) save.mutate(); }}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>Buyurtma: {c.name}</h2><button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        <div className="field"><label htmlFor="oq">Necha idish</label><input id="oq" className="input num" inputMode="numeric" autoFocus value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <div className="field"><label htmlFor="oc">Kuryer</label><select id="oc" className="input" value={cour} onChange={(e) => setCour(e.target.value)}><option value="">Keyin</option>{couriers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></div>
        <div className="field"><label htmlFor="on">Izoh</label><input id="on" className="input" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} /></div>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn btn-primary" style={{ width: '100%' }} disabled={save.isPending}>Saqlash</button>
      </form>
    </div>
  );
}

function PayForm({ c, onClose, onSaved }: { c: Client; onClose: () => void; onSaved: () => void }) {
  const [amount, setAmount] = useState(String(c.debt));
  const [method, setMethod] = useState('naqd');
  const [error, setError] = useState('');
  const save = useMutation({ mutationFn: () => post(`/v1/wd/clients/${c.id}/payments`, { amount: num(amount), payment_type: method }, crypto.randomUUID()), onSuccess: onSaved, onError: (e) => setError(errText(e)) });
  return (
    <div className="sheet" onClick={onClose}>
      <form className="card" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); if (num(amount) > 0) save.mutate(); }}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>To'lov: {c.name}</h2><button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        <div className="field"><label htmlFor="pa">Summa (qarz {som(c.debt)})</label><input id="pa" className="input num" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} /></div>
        <div className="field"><label htmlFor="pm">To'lov turi</label><select id="pm" className="input" value={method} onChange={(e) => setMethod(e.target.value)}><option value="naqd">Naqd</option><option value="karta">Karta</option><option value="click_payme">Click / Payme</option></select></div>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn btn-primary" style={{ width: '100%' }} disabled={save.isPending}>To'lash</button>
      </form>
    </div>
  );
}

function Couriers({ manage }: { manage: boolean }) {
  const refresh = useRefresh();
  const q = useCouriers(true);
  const [msg, setMsg] = useState('');
  const take = useMutation({ mutationFn: (c: Courier) => post('/v1/wd/handovers', { courier_id: c.id, amount: c.cash }), onSuccess: () => { setMsg(''); refresh(); }, onError: (e) => setMsg(errText(e)) });
  return (
    <>
      <p className="muted">Kuryer rolidagi xodimni Sozlamalar → Foydalanuvchilar bo'limida qo'shing. Kuryer faqat o'z buyurtmalarini ko'radi.</p>
      {msg && <p className="error" role="alert">{msg}</p>}
      {q.data?.length === 0 && <Empty icon={Truck} title="Kuryer yo'q" />}
      <div className="list">{q.data?.map((c) => (
        <div key={c.id} className="card row"><span><b>{c.name}</b><small className="muted" style={{ display: 'block' }}>Qo'lidagi naqd</small></span>
          <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}><b className="num"><Wallet size={15} aria-hidden /> {som(c.cash)}</b>
            {manage && c.cash > 0 && <button className="btn" disabled={take.isPending} onClick={() => { if (confirm(`${c.name}dan ${som(c.cash)} qabul qilindimi?`)) take.mutate(c); }}>Qabul qildim</button>}</span></div>
      ))}</div>
    </>
  );
}
