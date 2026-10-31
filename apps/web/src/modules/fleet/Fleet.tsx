import { useEffect, useState } from 'react';
import { AlarmClock, Fuel, Plus, Route, Truck, Wallet, X } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api, post } from '../../shared/api/client';
import { useAuth } from '../../shared/auth';
import { som, somShort } from '../../shared/format';
import { useTenant } from '../../shared/tenant';
import { Empty, Kpi, Tabs } from '../../shared/ui/kit';

// Transport (040): reyslar (reja → yo'lda → bajarildi), mashinalar va oylik foydasi, xarajatlar (yoqilg'i, ta'mir...), mijoz to'lovlari.
// Haydovchi: o'z reyslari (holat, km), o'z mashinasi xarajati; pul ko'rsatkichlarini ko'rmaydi.
type TStatus = 'planned' | 'on_way' | 'done' | 'cancelled';
type Kind = 'yuk' | 'yengil' | 'avtobus' | 'maxsus';
type CostKind = 'yoqilgi' | 'tamir' | 'ehtiyot' | 'jarima' | 'yol' | 'boshqa';
interface Vehicle { id: string; plate: string; model: string; kind: Kind; capacity: number | null; driver_id: string | null; archived: boolean; driver: string | null; on_way_to: string | null; revenue_month?: number; costs_month?: number; trips_month: number }
interface Trip { id: string; number: number; vehicle_id: string; plate: string; driver_id: string | null; driver: string | null; customer_name: string; customer_phone: string | null; route_from: string; route_to: string; cargo: string; trip_on: string; km: number | null; status: TStatus; note: string; price: number | null; paid: number | null }
interface Cost { id: string; kind: CostKind; amount: number; liters: number | null; method: string; spent_on: string; note: string; cancelled: boolean; plate?: string; trip_number?: number | null; user_name?: string }
interface TripFull extends Trip { model: string; costs: Cost[]; payments: { id: string; amount: number; payment_type: string; paid_on: string; cancelled: boolean }[] }
interface Driver { id: string; name: string; phone: string }
interface Stats { vehicles: number; on_way: number; revenue_month: number; costs_month: number; debt: number }

const TSTATUS: Record<TStatus, string> = { planned: 'Reja', on_way: "Yo'lda", done: 'Bajarildi', cancelled: 'Bekor' };
const TBADGE: Record<TStatus, string> = { planned: 'badge-warn', on_way: 'badge-warn', done: 'badge-ok', cancelled: 'badge-bad' };
const KIND: Record<Kind, string> = { yuk: 'Yuk mashinasi', yengil: 'Yengil', avtobus: 'Avtobus', maxsus: 'Maxsus texnika' };
const COST: Record<CostKind, string> = { yoqilgi: "Yoqilg'i", tamir: "Ta'mir", ehtiyot: 'Ehtiyot qism', jarima: 'Jarima', yol: "Yo'l haqi", boshqa: 'Boshqa' };
const PAY: Record<string, string> = { naqd: 'Naqd', karta: 'Karta', click_payme: 'Click/Payme', otkazma: "O'tkazma" };
const num = (s: string) => Number(s.replace(/\s/g, '').replace(',', '.'));
let TZ = 'Asia/Tashkent';
const todayIso = () => new Date().toLocaleDateString('sv-SE', { timeZone: TZ });
const dmy = (d: string) => d.slice(0, 10).split('-').reverse().join('.');
const errText = (e: unknown) => (e instanceof ApiError ? e.message : "Aloqa yo'q");
const useInvalidate = () => {
  const qc = useQueryClient();
  return () => { for (const k of ['fl-stats', 'fl-vehicles', 'fl-trips', 'fl-trip', 'fl-costs']) void qc.invalidateQueries({ queryKey: [k] }); };
};

export function Fleet() {
  TZ = useTenant().data?.timezone ?? 'Asia/Tashkent';
  const manage = useAuth((s) => s.can)('fleet.manage');
  const [tab, setTab] = useState<'trips' | 'vehicles' | 'costs'>('trips');
  const s = useQuery({ queryKey: ['fl-stats'], enabled: manage, queryFn: () => api<Stats>('/v1/fl/stats') }).data;
  return (
    <>
      {manage && (
        <div className="kpis2">
          <Kpi icon={Truck} tone="info" label="Mashinalar" value={s ? `${s.on_way} / ${s.vehicles}` : '—'} hint="yo'lda / jami" />
          <Kpi icon={Route} tone="ok" label="Shu oy reyslar" value={s ? somShort(s.revenue_month) : '—'} hint={s ? `foyda ${somShort(s.revenue_month - s.costs_month)}` : undefined} />
          <Kpi icon={Fuel} tone="violet" label="Shu oy xarajat" value={s ? somShort(s.costs_month) : '—'} />
          <Kpi icon={AlarmClock} tone={s?.debt ? 'bad' : 'ok'} label="Mijozlar qarzi" value={s ? somShort(s.debt) : '—'} />
        </div>
      )}
      <div className="toolbar" style={{ marginBottom: 12 }}>
        <Tabs value={tab} onChange={setTab} items={[{ id: 'trips', label: manage ? 'Reyslar' : 'Mening reyslarim' }, { id: 'vehicles', label: manage ? 'Mashinalar' : 'Mashinam' },
          ...(manage ? [{ id: 'costs' as const, label: 'Xarajatlar' }] : [])]} />
      </div>
      {tab === 'trips' && <Trips manage={manage} />}
      {tab === 'vehicles' && <Vehicles manage={manage} />}
      {tab === 'costs' && <Costs />}
    </>
  );
}

function Trips({ manage }: { manage: boolean }) {
  const [status, setStatus] = useState<'open' | 'done' | 'cancelled'>('open');
  const [open, setOpen] = useState<string | null>(null);
  const [create, setCreate] = useState(false);
  const list = useQuery({ queryKey: ['fl-trips', status], queryFn: () => api<Trip[]>(`/v1/fl/trips?status=${status}`) });
  return (
    <>
      <div className="toolbar" style={{ marginBottom: 8 }}>
        {(['open', 'done', 'cancelled'] as const).map((s) => <button key={s} className="btn chip" aria-pressed={status === s} onClick={() => setStatus(s)}>{s === 'open' ? 'Reja va yo\'lda' : s === 'done' ? 'Bajarilgan' : 'Bekor'}</button>)}
        <span style={{ flex: 1 }} />
        {manage && <button className="btn btn-primary" onClick={() => setCreate(true)}><Plus size={18} aria-hidden />Reys</button>}
      </div>
      {list.data?.length === 0 && <Empty icon={Route} title="Reys yo'q">{manage ? 'Mijoz buyurtma bersa — "Reys" tugmasi: qayerdan, qayerga, narx.' : 'Rahbar reys bersa, shu yerda chiqadi.'}</Empty>}
      {list.data?.map((t) => {
        const debt = t.price !== null && t.paid !== null && t.status === 'done' ? t.price - t.paid : 0;
        return (
          <button key={t.id} className={`card hd-row${debt > 0 ? ' late' : ''}`} onClick={() => setOpen(t.id)}>
            <span className="row"><b>{t.route_from} → {t.route_to}</b><span className={`badge ${TBADGE[t.status]}`}>{TSTATUS[t.status]}</span></span>
            <small>{t.customer_name}{t.cargo ? <span className="muted"> · {t.cargo}</span> : null}</small>
            <small className="muted">№{t.number} · {dmy(t.trip_on)} · {t.plate}{t.driver ? ` · ${t.driver}` : ''}{t.km ? ` · ${t.km} km` : ''}
              {t.price !== null ? ` · ${som(t.price)}` : ''}{debt > 0 ? ` · qarz ${som(debt)}` : ''}</small>
          </button>
        );
      })}
      {open && <TripSheet id={open} manage={manage} onClose={() => setOpen(null)} />}
      {create && <TripCreate onClose={() => setCreate(false)} onSaved={(id) => { setCreate(false); setOpen(id); }} />}
    </>
  );
}

function TripSheet({ id, manage, onClose }: { id: string; manage: boolean; onClose: () => void }) {
  const refresh = useInvalidate();
  const q = useQuery({ queryKey: ['fl-trip', id], queryFn: () => api<TripFull>(`/v1/fl/trips/${id}`) });
  const t = q.data;
  const [km, setKm] = useState('');
  const [amount, setAmount] = useState('');
  const [pay, setPay] = useState('otkazma');
  const [payKey, setPayKey] = useState(() => crypto.randomUUID());
  const [msg, setMsg] = useState('');
  useEffect(() => { setPayKey(crypto.randomUUID()); }, [amount, pay]);
  useEffect(() => { if (t?.km) setKm(String(t.km)); }, [t?.km]);
  const debt = t && t.price !== null && t.paid !== null ? t.price - t.paid : 0;
  useEffect(() => { if (debt > 0) setAmount(String(debt)); }, [debt]);
  const status = useMutation({ mutationFn: (b: object) => post(`/v1/fl/trips/${id}/status`, b), onSuccess: () => { setMsg(''); refresh(); }, onError: (e) => setMsg(errText(e)) });
  const payM = useMutation({ mutationFn: () => post(`/v1/fl/trips/${id}/payments`, { amount: Math.round(num(amount)), payment_type: pay }, payKey),
    onSuccess: () => { setAmount(''); setMsg(''); refresh(); }, onError: (e) => setMsg(errText(e)) });
  const cancelPay = useMutation({ mutationFn: (pid: string) => post(`/v1/fl/payments/${pid}/cancel`, {}), onSuccess: refresh, onError: (e) => setMsg(errText(e)) });
  const cancelCost = useMutation({ mutationFn: (cid: string) => post(`/v1/fl/costs/${cid}/cancel`, {}), onSuccess: refresh, onError: (e) => setMsg(errText(e)) });
  const kmNum = km.trim() ? Math.round(num(km)) : undefined;
  return (
    <div className="sheet" onClick={onClose}>
      <div className="card order-sheet proj-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>{t ? `${t.route_from} → ${t.route_to}` : '…'}</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        {t && (
          <>
            <small className="muted">Reys №{t.number} · {TSTATUS[t.status]} · {dmy(t.trip_on)} · {t.plate} {t.model}{t.driver ? ` · ${t.driver}` : ''}</small>
            <small style={{ display: 'block' }}>{t.customer_name}{t.customer_phone && <> · <a href={`tel:${t.customer_phone}`}>{t.customer_phone}</a></>}{t.cargo ? <span className="muted"> · {t.cargo}</span> : null}</small>
            {t.note && <small className="muted">Izoh: {t.note}</small>}
            {manage && t.price !== null && (
              <div className="proj-sum">
                <div><small>Narx</small><b className="num">{som(t.price)}</b></div>
                <div><small>To'langan</small><b className="num">{som(t.paid ?? 0)}</b></div>
                <div><small>Qarz</small><b className={`num ${debt > 0 ? 'error' : ''}`}>{som(Math.max(debt, 0))}</b></div>
              </div>
            )}
            {['planned', 'on_way'].includes(t.status) && (
              <div className="proj-add">
                {t.status === 'on_way' && <input className="input num" inputMode="numeric" style={{ maxWidth: 140 }} placeholder="Masofa, km" value={km} onChange={(e) => setKm(e.target.value)} aria-label="Masofa km" />}
                {t.status === 'planned' && <button className="btn btn-primary" onClick={() => status.mutate({ status: 'on_way' })}>Yo'lga chiqdi</button>}
                {t.status === 'on_way' && <button className="btn btn-success" onClick={() => status.mutate({ status: 'done', ...(kmNum !== undefined ? { km: kmNum } : {}) })}>Yetib bordi — bajarildi</button>}
                {t.status === 'on_way' && <button className="btn btn-ghost" onClick={() => status.mutate({ status: 'planned' })}>Rejaga qaytarish</button>}
                {manage && t.status === 'planned' && <button className="btn btn-ghost" onClick={() => { if (confirm('Reys bekor qilinsinmi?')) status.mutate({ status: 'cancelled' }); }}>Bekor qilish</button>}
              </div>
            )}
            {manage && t.status !== 'cancelled' && debt > 0 && (
              <form className="proj-costform" onSubmit={(e) => { e.preventDefault(); payM.mutate(); }}>
                <b><Wallet size={16} aria-hidden /> Mijozdan to'lov</b>
                <div className="pays">{Object.entries(PAY).map(([k, v]) => <button key={k} type="button" className="btn chip" aria-pressed={pay === k} onClick={() => setPay(k)}>{v}</button>)}</div>
                <div className="proj-add">
                  <input className="input num" inputMode="numeric" style={{ maxWidth: 180 }} value={amount} onChange={(e) => setAmount(e.target.value)} aria-label="To'lov summasi" />
                  <button className="btn btn-success" disabled={payM.isPending || !(num(amount) > 0)}>Qabul qilish</button>
                </div>
              </form>
            )}
            {t.status !== 'cancelled' && <CostForm vehicleId={t.vehicle_id} tripId={t.id} onDone={refresh} />}
            {msg && <p className="error" role="alert">{msg}</p>}
            {t.costs.length > 0 && <h4 className="bk-h">Xarajatlar</h4>}
            {t.costs.map((c) => (
              <div key={c.id} className={`row proj-line${c.cancelled ? ' off' : ''}`}><span>{COST[c.kind]} <small className="muted">{dmy(c.spent_on)}{c.liters ? ` · ${c.liters} l` : ''}{c.note ? ` · ${c.note}` : ''}{c.cancelled ? ' · bekor' : ''}</small></span>
                <span className="toolbar"><b className="num">{som(c.amount)}</b>{manage && !c.cancelled && <button className="btn btn-ghost" style={{ minHeight: 30 }} onClick={() => { if (confirm('Xarajat bekor qilinsinmi?')) cancelCost.mutate(c.id); }}>Bekor</button>}</span></div>
            ))}
            {t.payments.length > 0 && <h4 className="bk-h">To'lovlar</h4>}
            {t.payments.map((p) => (
              <div key={p.id} className={`row proj-line${p.cancelled ? ' off' : ''}`}><span>{PAY[p.payment_type]} <small className="muted">{dmy(p.paid_on)}{p.cancelled ? ' · bekor' : ''}</small></span>
                <span className="toolbar"><b className="num">{som(p.amount)}</b>{!p.cancelled && <button className="btn btn-ghost" style={{ minHeight: 30 }} onClick={() => { if (confirm("To'lov bekor qilinsinmi?")) cancelPay.mutate(p.id); }}>Bekor</button>}</span></div>
            ))}
          </>
        )}
      </div>
    </div>
  );
}

function CostForm({ vehicleId, tripId, vehicles, onDone }: { vehicleId?: string; tripId?: string; vehicles?: Vehicle[]; onDone: () => void }) {
  const [f, setF] = useState({ vehicle_id: vehicleId ?? '', kind: 'yoqilgi' as CostKind, amount: '', liters: '', method: 'naqd', note: '' });
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [error, setError] = useState('');
  useEffect(() => { setKey(crypto.randomUUID()); }, [f]);
  const add = useMutation({
    mutationFn: () => post('/v1/fl/costs', { vehicle_id: f.vehicle_id, ...(tripId ? { trip_id: tripId } : {}), kind: f.kind, amount: Math.round(num(f.amount)), method: f.method,
      ...(f.kind === 'yoqilgi' && num(f.liters) > 0 ? { liters: num(f.liters) } : {}), ...(f.note.trim() ? { note: f.note.trim() } : {}) }, key),
    onSuccess: () => { setF({ ...f, amount: '', liters: '', note: '' }); setError(''); onDone(); }, onError: (e) => setError(errText(e)),
  });
  return (
    <form className="proj-costform" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
      <b><Fuel size={16} aria-hidden /> Xarajat yozish</b>
      {vehicles && (
        <select className="input" value={f.vehicle_id} onChange={(e) => setF({ ...f, vehicle_id: e.target.value })} aria-label="Mashina">
          <option value="">— mashina —</option>{vehicles.filter((v) => !v.archived).map((v) => <option key={v.id} value={v.id}>{v.plate} {v.model}</option>)}</select>
      )}
      <div className="cats">{(Object.keys(COST) as CostKind[]).map((k) => <button key={k} type="button" className="btn chip" aria-pressed={f.kind === k} onClick={() => setF({ ...f, kind: k })}>{COST[k]}</button>)}</div>
      <div className="proj-add">
        <input className="input num" inputMode="numeric" style={{ maxWidth: 150 }} placeholder="Summa" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} aria-label="Xarajat summasi" />
        {f.kind === 'yoqilgi' && <input className="input num" inputMode="decimal" style={{ maxWidth: 100 }} placeholder="Litr" value={f.liters} onChange={(e) => setF({ ...f, liters: e.target.value })} aria-label="Litr" />}
        <input className="input" placeholder="Izoh" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} aria-label="Izoh" />
      </div>
      <div className="pays">{Object.entries(PAY).map(([k, v]) => <button key={k} type="button" className="btn chip" aria-pressed={f.method === k} onClick={() => setF({ ...f, method: k })}>{v}</button>)}</div>
      <button className="btn" disabled={add.isPending || !f.vehicle_id || !(num(f.amount) > 0)}>Yozish</button>
      {error && <p className="error" role="alert">{error}</p>}
    </form>
  );
}

function TripCreate({ onClose, onSaved }: { onClose: () => void; onSaved: (id: string) => void }) {
  const refresh = useInvalidate();
  const vehicles = useQuery({ queryKey: ['fl-vehicles'], queryFn: () => api<Vehicle[]>('/v1/fl/vehicles') });
  const [f, setF] = useState({ vehicle_id: '', customer_name: '', customer_phone: '+998', route_from: '', route_to: '', cargo: '', trip_on: todayIso(), price: '', note: '' });
  const [error, setError] = useState('');
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const save = useMutation({
    mutationFn: () => post<{ id: string }>('/v1/fl/trips', { vehicle_id: f.vehicle_id, customer_name: f.customer_name.trim(), route_from: f.route_from.trim(), route_to: f.route_to.trim(),
      trip_on: f.trip_on, price: Math.round(num(f.price) || 0), ...(/^\+998\d{9}$/.test(f.customer_phone) ? { customer_phone: f.customer_phone } : {}),
      ...(f.cargo.trim() ? { cargo: f.cargo.trim() } : {}), ...(f.note.trim() ? { note: f.note.trim() } : {}) }),
    onSuccess: (r) => { refresh(); onSaved(r.id); }, onError: (e) => setError(errText(e)),
  });
  return (
    <div className="sheet" onClick={onClose}>
      <form className="card order-sheet" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>Yangi reys</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        <div className="field"><label htmlFor="fv">Mashina</label>
          <select id="fv" className="input" value={f.vehicle_id} onChange={set('vehicle_id')}><option value="">— tanlang —</option>
            {vehicles.data?.filter((v) => !v.archived).map((v) => <option key={v.id} value={v.id}>{v.plate} · {v.model}{v.driver ? ` · ${v.driver}` : ''}{v.on_way_to ? ` · yo'lda (${v.on_way_to})` : ''}</option>)}</select></div>
        <div className="svc-two">
          <div className="field"><label htmlFor="ff">Qayerdan</label><input id="ff" className="input" value={f.route_from} onChange={set('route_from')} /></div>
          <div className="field"><label htmlFor="ft">Qayerga</label><input id="ft" className="input" value={f.route_to} onChange={set('route_to')} /></div>
        </div>
        <div className="svc-two">
          <div className="field"><label htmlFor="fc">Mijoz</label><input id="fc" className="input" value={f.customer_name} onChange={set('customer_name')} /></div>
          <div className="field"><label htmlFor="fp">Telefon</label><input id="fp" className="input num" inputMode="tel" value={f.customer_phone} onChange={set('customer_phone')} /></div>
        </div>
        <div className="field"><label htmlFor="fcg">Yuk</label><input id="fcg" className="input" placeholder="Sement, 20 t" value={f.cargo} onChange={set('cargo')} /></div>
        <div className="svc-two">
          <div className="field"><label htmlFor="fd">Sana</label><input id="fd" type="date" className="input" value={f.trip_on} onChange={set('trip_on')} /></div>
          <div className="field"><label htmlFor="fpr">Narx, so'm</label><input id="fpr" className="input num" inputMode="numeric" value={f.price} onChange={set('price')} /></div>
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn btn-primary" style={{ width: '100%' }} disabled={save.isPending || !f.vehicle_id || !f.customer_name.trim() || !f.route_from.trim() || !f.route_to.trim() || f.price === ''}>
          {save.isPending ? 'Saqlanmoqda…' : 'Reysni saqlash'}</button>
      </form>
    </div>
  );
}

function Vehicles({ manage }: { manage: boolean }) {
  const refresh = useInvalidate();
  const vehicles = useQuery({ queryKey: ['fl-vehicles'], queryFn: () => api<Vehicle[]>('/v1/fl/vehicles') });
  const drivers = useQuery({ queryKey: ['fl-drivers'], enabled: manage, queryFn: () => api<Driver[]>('/v1/fl/drivers') });
  const [f, setF] = useState({ plate: '', model: '', kind: 'yuk' as Kind, capacity: '', driver_id: '' });
  const [error, setError] = useState('');
  const add = useMutation({ mutationFn: () => post('/v1/fl/vehicles', { plate: f.plate.trim(), model: f.model.trim(), kind: f.kind, capacity: num(f.capacity) > 0 ? num(f.capacity) : null, driver_id: f.driver_id || null }),
    onSuccess: () => { setF({ ...f, plate: '', model: '', capacity: '' }); setError(''); refresh(); }, onError: (e) => setError(errText(e)) });
  const patch = useMutation({ mutationFn: ({ id, body }: { id: string; body: object }) => api(`/v1/fl/vehicles/${id}`, { method: 'PATCH', body: JSON.stringify(body) }), onSuccess: refresh, onError: (e) => setError(errText(e)) });
  return (
    <>
      {vehicles.data?.length === 0 && <Empty icon={Truck} title="Mashina yo'q">{manage ? 'Pastda mashinani qo\'shing: davlat raqami, modeli, haydovchisi.' : 'Sizga mashina biriktirilmagan.'}</Empty>}
      <div className="proj-grid">
        {vehicles.data?.filter((v) => !v.archived).map((v) => (
          <div key={v.id} className="card proj-card">
            <span className="row"><b className="num">{v.plate}</b><span className={`badge ${v.on_way_to ? 'badge-warn' : 'badge-ok'}`}>{v.on_way_to ? `Yo'lda → ${v.on_way_to}` : "Bo'sh"}</span></span>
            <small className="muted">{v.model || KIND[v.kind]}{v.capacity ? ` · ${v.capacity} t` : ''} · shu oy {v.trips_month} reys</small>
            {manage && v.revenue_month !== undefined && v.costs_month !== undefined && (
              <small>tushum {som(v.revenue_month)} · xarajat {som(v.costs_month)} · <b className={v.revenue_month - v.costs_month < 0 ? 'error' : ''}>foyda {som(v.revenue_month - v.costs_month)}</b></small>
            )}
            {manage ? (
              <span className="toolbar">
                <select className="input" style={{ maxWidth: 200 }} value={v.driver_id ?? ''} onChange={(e) => patch.mutate({ id: v.id, body: { driver_id: e.target.value || null } })} aria-label="Haydovchi">
                  <option value="">— haydovchisiz —</option>{drivers.data?.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>
                <button className="btn btn-ghost" style={{ minHeight: 30 }} onClick={() => { if (confirm('Mashina arxivga olinsinmi?')) patch.mutate({ id: v.id, body: { archived: true } }); }}>Arxiv</button>
              </span>
            ) : v.driver && <small className="muted">Haydovchi: {v.driver}</small>}
          </div>
        ))}
      </div>
      {!manage && vehicles.data && vehicles.data.length > 0 && <CostForm vehicles={vehicles.data} onDone={refresh} />}
      {manage && (
        <form className="card acc-newacc" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
          <b>Yangi mashina</b>
          <div className="cats">{(Object.keys(KIND) as Kind[]).map((k) => <button key={k} type="button" className="btn chip" aria-pressed={f.kind === k} onClick={() => setF({ ...f, kind: k })}>{KIND[k]}</button>)}</div>
          <div className="proj-add">
            <input className="input num" style={{ maxWidth: 150 }} placeholder="01 A 777 AA" value={f.plate} onChange={(e) => setF({ ...f, plate: e.target.value })} aria-label="Davlat raqami" />
            <input className="input" style={{ maxWidth: 180 }} placeholder="Isuzu NPR" value={f.model} onChange={(e) => setF({ ...f, model: e.target.value })} aria-label="Model" />
            <input className="input num" style={{ maxWidth: 110 }} inputMode="decimal" placeholder="Sig'imi, t" value={f.capacity} onChange={(e) => setF({ ...f, capacity: e.target.value })} aria-label="Sig'imi" />
            <select className="input" style={{ maxWidth: 200 }} value={f.driver_id} onChange={(e) => setF({ ...f, driver_id: e.target.value })} aria-label="Haydovchi">
              <option value="">— haydovchi —</option>{drivers.data?.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>
            <button className="btn btn-primary" disabled={add.isPending || f.plate.trim().length < 4}><Plus size={17} aria-hidden />Qo'shish</button>
          </div>
          {error && <p className="error" role="alert">{error}</p>}
        </form>
      )}
    </>
  );
}

function Costs() {
  const refresh = useInvalidate();
  const [vehicle, setVehicle] = useState('');
  const vehicles = useQuery({ queryKey: ['fl-vehicles'], queryFn: () => api<Vehicle[]>('/v1/fl/vehicles') });
  const costs = useQuery({ queryKey: ['fl-costs', vehicle], queryFn: () => api<Cost[]>(`/v1/fl/costs${vehicle ? `?vehicle_id=${vehicle}` : ''}`) });
  const cancel = useMutation({ mutationFn: (id: string) => post(`/v1/fl/costs/${id}/cancel`, {}), onSuccess: refresh });
  const total = (costs.data ?? []).filter((c) => !c.cancelled).reduce((s, c) => s + c.amount, 0);
  return (
    <>
      <div className="toolbar" style={{ marginBottom: 8 }}>
        <select className="input" style={{ maxWidth: 220 }} value={vehicle} onChange={(e) => setVehicle(e.target.value)} aria-label="Mashina">
          <option value="">Barcha mashinalar</option>{vehicles.data?.map((v) => <option key={v.id} value={v.id}>{v.plate} {v.model}</option>)}</select>
        <span style={{ flex: 1 }} /><b className="num">Jami: {som(total)}</b>
      </div>
      <CostForm vehicles={vehicles.data ?? []} onDone={refresh} />
      {costs.data?.length === 0 && <Empty icon={Fuel} title="Xarajat yo'q" />}
      {costs.data?.map((c) => (
        <div key={c.id} className={`row proj-line${c.cancelled ? ' off' : ''}`}>
          <span><b>{COST[c.kind]}</b> <small className="muted">{c.plate} · {dmy(c.spent_on)}{c.trip_number ? ` · reys №${c.trip_number}` : ''}{c.liters ? ` · ${c.liters} l` : ''} · {PAY[c.method]}{c.note ? ` · ${c.note}` : ''} · {c.user_name}{c.cancelled ? ' · bekor' : ''}</small></span>
          <span className="toolbar"><b className="num">{som(c.amount)}</b>{!c.cancelled && <button className="btn btn-ghost" style={{ minHeight: 30 }} onClick={() => { if (confirm('Xarajat bekor qilinsinmi?')) cancel.mutate(c.id); }}>Bekor</button>}</span>
        </div>
      ))}
    </>
  );
}
