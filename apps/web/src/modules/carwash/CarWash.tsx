import { useEffect, useState } from 'react';
import { Car, Clock, Droplets, Plus, Wallet, X } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api, post } from '../../shared/api/client';
import { useAuth } from '../../shared/auth';
import { som, somShort } from '../../shared/format';
import { useTenant } from '../../shared/tenant';
import { Empty, Kpi, Tabs } from '../../shared/ui/kit';

// Avtoyuvish (047): ish taxtasi (navbat → yuvilmoqda → tayyor → to'langan), yangi mashina (raqam bo'yicha karta), bokslar,
// xizmatlar va yuvuvchilar hisoboti (boshqaruv).
type Status = 'queue' | 'washing' | 'done' | 'paid' | 'cancelled';
interface Order { id: string; number: number; status: Status; total: number; discount: number; payment_type: string | null; created_at: string; started_at: string | null; done_at: string | null;
  paid_at: string | null; note: string; box_id: string | null; box: string | null; washer_id: string | null; washer: string | null; washer_pct: number; plate: string; model: string;
  owner_name: string; phone: string | null; services: string; visits: number }
interface Box { id: string; name: string; archived: boolean; order_id: string | null; number: number | null; plate: string | null; started_at: string | null }
interface Service { id: string; name: string; price: number; duration_min: number; archived: boolean }
interface CarCard { id: string; plate: string; model: string; owner_name: string; phone: string | null; visits: number; last_visit: string | null }
interface Washer { id: string; name: string }
interface Stats { cars_today: number; revenue_today: number; queue: number; in_work: number }
interface ReportRow { washer: string; cars: number; revenue: number; share: number }

const STATUS: Record<Status, string> = { queue: 'Navbatda', washing: 'Yuvilmoqda', done: 'Tayyor', paid: "To'landi", cancelled: 'Bekor' };
const BADGE: Record<Status, string> = { queue: 'badge-warn', washing: 'badge-warn', done: 'badge-ok', paid: '', cancelled: 'badge-bad' };
const PAY: Record<string, string> = { naqd: 'Naqd', karta: 'Karta', click_payme: 'Click/Payme' };
const num = (s: string) => Number(s.replace(/\s/g, '').replace(',', '.'));
let TZ = 'Asia/Tashkent';
const todayIso = () => new Date().toLocaleDateString('sv-SE', { timeZone: TZ });
const hm = (d: string) => new Date(d).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', timeZone: TZ });
const mins = (d: string) => Math.max(0, Math.round((Date.now() - Date.parse(d)) / 60000));
const errText = (e: unknown) => (e instanceof ApiError ? e.message : "Aloqa yo'q");
const useInvalidate = () => {
  const qc = useQueryClient();
  return () => { for (const k of ['cw-stats', 'cw-orders', 'cw-boxes', 'cw-services', 'cw-report']) void qc.invalidateQueries({ queryKey: [k] }); };
};

export function CarWash() {
  TZ = useTenant().data?.timezone ?? 'Asia/Tashkent';
  const manage = useAuth((s) => s.can)('carwash.manage');
  const [tab, setTab] = useState<'board' | 'settings' | 'report'>('board');
  const s = useQuery({ queryKey: ['cw-stats'], queryFn: () => api<Stats>('/v1/cw/stats'), refetchInterval: 30_000 }).data;
  return (
    <>
      <div className="kpis2">
        <Kpi icon={Car} tone="info" label="Bugun mashinalar" value={s?.cars_today ?? '—'} />
        <Kpi icon={Wallet} tone="ok" label="Bugungi tushum" value={s ? somShort(s.revenue_today) : '—'} />
        <Kpi icon={Clock} tone={s?.queue ? 'bad' : 'ok'} label="Navbatda" value={s?.queue ?? '—'} />
        <Kpi icon={Droplets} tone="violet" label="Ishda" value={s?.in_work ?? '—'} hint="yuvilmoqda va tayyor" />
      </div>
      {manage && (
        <div className="toolbar" style={{ marginBottom: 12 }}>
          <Tabs value={tab} onChange={setTab} items={[{ id: 'board', label: 'Ish taxtasi' }, { id: 'settings', label: 'Xizmatlar va bokslar' }, { id: 'report', label: 'Yuvuvchilar' }]} />
        </div>
      )}
      {tab === 'board' && <Board manage={manage} />}
      {tab === 'settings' && <Settings />}
      {tab === 'report' && <Report />}
    </>
  );
}

function Board({ manage }: { manage: boolean }) {
  const boxes = useQuery({ queryKey: ['cw-boxes'], queryFn: () => api<Box[]>('/v1/cw/boxes'), refetchInterval: 30_000 });
  const orders = useQuery({ queryKey: ['cw-orders'], queryFn: () => api<Order[]>('/v1/cw/orders'), refetchInterval: 30_000 });
  const [open, setOpen] = useState<string | null>(null);
  const [create, setCreate] = useState(false);
  const cur = orders.data?.find((o) => o.id === open);
  const active = (boxes.data ?? []).filter((b) => !b.archived);
  return (
    <>
      <div className="toolbar" style={{ marginBottom: 8 }}>
        <div className="cats">{active.map((b) => (
          <span key={b.id} className={`badge ${b.order_id ? 'badge-warn' : 'badge-ok'}`}>{b.name}: {b.plate ? `${b.plate} · ${mins(b.started_at!)} daq` : "bo'sh"}</span>
        ))}</div>
        <span style={{ flex: 1 }} />
        <button className="btn btn-primary" onClick={() => setCreate(true)}><Plus size={18} aria-hidden />Mashina</button>
      </div>
      {orders.data?.length === 0 && <Empty icon={Car} title="Bugun mashina yo'q">"Mashina" tugmasi: davlat raqami, xizmatlar, boks.</Empty>}
      <div className="proj-grid">
        {orders.data?.map((o) => (
          <button key={o.id} className={`card proj-card${o.status === 'done' ? ' late' : ''}`} style={{ textAlign: 'left', font: 'inherit', cursor: 'pointer', opacity: o.status === 'paid' ? 0.6 : 1 }} onClick={() => setOpen(o.id)}>
            <span className="row"><b className="num">{o.plate}</b><span className={`badge ${BADGE[o.status]}`}>{STATUS[o.status]}</span></span>
            <small>{o.services}</small>
            <small className="muted">{o.model ? `${o.model} · ` : ''}{o.box ? `${o.box} · ` : ''}{o.washer ? `${o.washer} · ` : ''}
              {o.status === 'washing' && o.started_at ? `${mins(o.started_at)} daqiqa` : o.status === 'paid' && o.paid_at ? hm(o.paid_at) : hm(o.created_at)}</small>
            <b className="num">{som(o.total - o.discount)}</b>
          </button>
        ))}
      </div>
      {cur && <OrderSheet o={cur} boxes={active} manage={manage} onClose={() => setOpen(null)} />}
      {create && <OrderCreate boxes={active} onClose={() => setCreate(false)} />}
    </>
  );
}

function OrderSheet({ o, boxes, manage, onClose }: { o: Order; boxes: Box[]; manage: boolean; onClose: () => void }) {
  const refresh = useInvalidate();
  const [box, setBox] = useState(o.box_id ?? boxes.find((b) => !b.order_id)?.id ?? '');
  const [pay, setPay] = useState('naqd');
  const [discount, setDiscount] = useState('');
  const [msg, setMsg] = useState('');
  const status = useMutation({ mutationFn: (b: object) => post(`/v1/cw/orders/${o.id}/status`, b), onSuccess: () => { setMsg(''); refresh(); }, onError: (e) => setMsg(errText(e)) });
  const payM = useMutation({ mutationFn: () => post(`/v1/cw/orders/${o.id}/pay`, { payment_type: pay, ...(manage && num(discount) > 0 ? { discount: Math.round(num(discount)) } : {}) }),
    onSuccess: () => { refresh(); onClose(); }, onError: (e) => setMsg(errText(e)) });
  return (
    <div className="sheet" onClick={onClose}>
      <div className="card order-sheet proj-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="row"><h2 className="num" style={{ margin: 0, fontSize: 18 }}>{o.plate}</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        <small className="muted" style={{ display: 'block' }}>№{o.number} · {STATUS[o.status]}{o.model ? ` · ${o.model}` : ''}{o.owner_name ? ` · ${o.owner_name}` : ''}{o.phone && <> · <a href={`tel:${o.phone}`}>{o.phone}</a></>}</small>
        <small style={{ display: 'block' }}>{o.visits > 0 ? `${o.visits}-marta kelgan doimiy mijoz` : 'Birinchi tashrif'}</small>
        <div className="hd-comment"><small className="muted">Xizmatlar</small><span>{o.services}</span><b className="num">{som(o.total)}</b></div>
        {['queue', 'washing'].includes(o.status) && (
          <div className="proj-add">
            <select className="input" style={{ maxWidth: 200 }} value={box} onChange={(e) => setBox(e.target.value)} aria-label="Boks">
              <option value="">— boks —</option>{boxes.map((b) => <option key={b.id} value={b.id} disabled={Boolean(b.order_id) && b.order_id !== o.id}>{b.name}{b.order_id && b.order_id !== o.id ? ' (band)' : ''}</option>)}</select>
            {o.status === 'queue' && <button className="btn btn-primary" disabled={!box || status.isPending} onClick={() => status.mutate({ status: 'washing', box_id: box })}>Yuvishni boshlash</button>}
            {o.status === 'washing' && <button className="btn btn-success" disabled={status.isPending} onClick={() => status.mutate({ status: 'done' })}>Tayyor</button>}
          </div>
        )}
        {['washing', 'done'].includes(o.status) && (
          <form className="proj-costform" onSubmit={(e) => { e.preventDefault(); payM.mutate(); }}>
            <b><Wallet size={16} aria-hidden /> To'lov</b>
            <div className="pays">{Object.entries(PAY).map(([k, v]) => <button key={k} type="button" className="btn chip" aria-pressed={pay === k} onClick={() => setPay(k)}>{v}</button>)}</div>
            {manage && <input className="input num" inputMode="numeric" style={{ maxWidth: 160 }} placeholder="Chegirma" value={discount} onChange={(e) => setDiscount(e.target.value)} aria-label="Chegirma" />}
            <button className="btn btn-success" disabled={payM.isPending}>To'landi: {som(o.total - (manage ? Math.round(num(discount) || 0) : 0))}</button>
          </form>
        )}
        {['queue', 'washing'].includes(o.status) && <div className="cats"><button className="btn btn-ghost" onClick={() => { if (confirm('Buyurtma bekor qilinsinmi?')) status.mutate({ status: 'cancelled' }); }}>Bekor qilish</button></div>}
        {o.status === 'paid' && <small className="muted">To'landi: {som(o.total - o.discount)} · {o.payment_type ? PAY[o.payment_type] : ''}{o.discount ? ` · chegirma ${som(o.discount)}` : ''}</small>}
        {msg && <p className="error" role="alert">{msg}</p>}
      </div>
    </div>
  );
}

function OrderCreate({ boxes, onClose }: { boxes: Box[]; onClose: () => void }) {
  const refresh = useInvalidate();
  const services = useQuery({ queryKey: ['cw-services'], queryFn: () => api<Service[]>('/v1/cw/services') });
  const washers = useQuery({ queryKey: ['cw-washers'], queryFn: () => api<Washer[]>('/v1/cw/washers') });
  const [f, setF] = useState({ plate: '', model: '', owner_name: '', phone: '+998', box_id: boxes.find((b) => !b.order_id)?.id ?? '', washer_id: '' });
  const [sel, setSel] = useState<string[]>([]);
  const [key] = useState(() => crypto.randomUUID());
  const [error, setError] = useState('');
  const plateQ = f.plate.replace(/\s/g, '').toUpperCase();
  const cars = useQuery({ queryKey: ['cw-car', plateQ], enabled: plateQ.length >= 3, queryFn: () => api<CarCard[]>(`/v1/cw/cars?plate=${encodeURIComponent(plateQ)}`) });
  const known = cars.data?.find((c) => c.plate === plateQ);
  useEffect(() => { if (known) setF((x) => ({ ...x, model: x.model || known.model, owner_name: x.owner_name || known.owner_name, phone: x.phone.length > 4 ? x.phone : known.phone ?? x.phone })); }, [known?.id]);   // eslint-disable-line react-hooks/exhaustive-deps
  const total = (services.data ?? []).filter((s) => sel.includes(s.id)).reduce((a, s) => a + s.price, 0);
  const save = useMutation({
    mutationFn: () => post('/v1/cw/orders', { plate: plateQ, service_ids: sel, ...(f.model.trim() ? { model: f.model.trim() } : {}), ...(f.owner_name.trim() ? { owner_name: f.owner_name.trim() } : {}),
      ...(/^\+998\d{9}$/.test(f.phone) ? { phone: f.phone } : {}), ...(f.box_id ? { box_id: f.box_id } : {}), ...(f.washer_id ? { washer_id: f.washer_id } : {}) }, key),
    onSuccess: () => { refresh(); onClose(); }, onError: (e) => setError(errText(e)),
  });
  return (
    <div className="sheet" onClick={onClose}>
      <form className="card order-sheet" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>Yangi mashina</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        <div className="svc-two">
          <div className="field"><label htmlFor="cwp">Davlat raqami</label><input id="cwp" className="input num" autoFocus placeholder="01 A 777 AA" value={f.plate} onChange={(e) => setF({ ...f, plate: e.target.value })} /></div>
          <div className="field"><label htmlFor="cwm">Model</label><input id="cwm" className="input" placeholder="Cobalt" value={f.model} onChange={(e) => setF({ ...f, model: e.target.value })} /></div>
        </div>
        {known && <small className="muted">Doimiy mijoz: {known.visits} marta kelgan{known.owner_name ? ` · ${known.owner_name}` : ''}</small>}
        <div className="svc-two">
          <div className="field"><label htmlFor="cwo">Egasi</label><input id="cwo" className="input" value={f.owner_name} onChange={(e) => setF({ ...f, owner_name: e.target.value })} /></div>
          <div className="field"><label htmlFor="cwph">Telefon</label><input id="cwph" className="input num" inputMode="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></div>
        </div>
        <b>Xizmatlar</b>
        <div className="cats">{services.data?.filter((s) => !s.archived).map((s) => (
          <button key={s.id} type="button" className="btn chip" aria-pressed={sel.includes(s.id)} onClick={() => setSel(sel.includes(s.id) ? sel.filter((x) => x !== s.id) : [...sel, s.id])}>{s.name} · {somShort(s.price)}</button>
        ))}</div>
        <div className="svc-two">
          <div className="field"><label htmlFor="cwb">Boks (bo'sh bo'lsa darhol yuviladi)</label>
            <select id="cwb" className="input" value={f.box_id} onChange={(e) => setF({ ...f, box_id: e.target.value })}><option value="">— navbatga —</option>
              {boxes.map((b) => <option key={b.id} value={b.id} disabled={Boolean(b.order_id)}>{b.name}{b.order_id ? ' (band)' : ''}</option>)}</select></div>
          <div className="field"><label htmlFor="cww">Yuvuvchi</label>
            <select id="cww" className="input" value={f.washer_id} onChange={(e) => setF({ ...f, washer_id: e.target.value })}><option value="">—</option>
              {washers.data?.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select></div>
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn btn-primary" style={{ width: '100%' }} disabled={save.isPending || plateQ.length < 4 || sel.length === 0}>{save.isPending ? 'Saqlanmoqda…' : `Qabul qilish: ${som(total)}`}</button>
      </form>
    </div>
  );
}

function Settings() {
  const refresh = useInvalidate();
  const services = useQuery({ queryKey: ['cw-services'], queryFn: () => api<Service[]>('/v1/cw/services') });
  const boxes = useQuery({ queryKey: ['cw-boxes'], queryFn: () => api<Box[]>('/v1/cw/boxes') });
  const [s, setS] = useState({ name: '', price: '', duration_min: '20' });
  const [b, setB] = useState('');
  const [error, setError] = useState('');
  const addS = useMutation({ mutationFn: () => post('/v1/cw/services', { name: s.name.trim(), price: Math.round(num(s.price) || 0), duration_min: Math.round(num(s.duration_min) || 20) }),
    onSuccess: () => { setS({ name: '', price: '', duration_min: '20' }); setError(''); refresh(); }, onError: (e) => setError(errText(e)) });
  const addB = useMutation({ mutationFn: () => post('/v1/cw/boxes', { name: b.trim() }), onSuccess: () => { setB(''); setError(''); refresh(); }, onError: (e) => setError(errText(e)) });
  const arch = useMutation({ mutationFn: ({ url, archived }: { url: string; archived: boolean }) => api(url, { method: 'PATCH', body: JSON.stringify({ archived }) }), onSuccess: refresh });
  return (
    <>
      <h4 className="bk-h">Xizmatlar</h4>
      {services.data?.map((x) => (
        <div key={x.id} className={`row proj-line${x.archived ? ' off' : ''}`}><span><b>{x.name}</b> <small className="muted">{x.duration_min} daq</small></span>
          <span className="toolbar"><b className="num">{som(x.price)}</b><button className="btn btn-ghost" style={{ minHeight: 30 }} onClick={() => arch.mutate({ url: `/v1/cw/services/${x.id}`, archived: !x.archived })}>{x.archived ? 'Qaytarish' : 'Arxiv'}</button></span></div>
      ))}
      <form className="card acc-newacc" onSubmit={(e) => { e.preventDefault(); addS.mutate(); }}>
        <div className="proj-add">
          <input className="input" placeholder="Kuzov + salon" value={s.name} onChange={(e) => setS({ ...s, name: e.target.value })} aria-label="Xizmat nomi" />
          <input className="input num" style={{ maxWidth: 130 }} inputMode="numeric" placeholder="Narx" value={s.price} onChange={(e) => setS({ ...s, price: e.target.value })} aria-label="Narx" />
          <input className="input num" style={{ maxWidth: 90 }} inputMode="numeric" value={s.duration_min} onChange={(e) => setS({ ...s, duration_min: e.target.value })} aria-label="Daqiqa" />
          <button className="btn btn-primary" disabled={addS.isPending || !s.name.trim()}><Plus size={17} aria-hidden />Xizmat</button>
        </div>
      </form>
      <h4 className="bk-h">Bokslar</h4>
      {boxes.data?.map((x) => (
        <div key={x.id} className={`row proj-line${x.archived ? ' off' : ''}`}><b>{x.name}</b>
          <button className="btn btn-ghost" style={{ minHeight: 30 }} onClick={() => arch.mutate({ url: `/v1/cw/boxes/${x.id}`, archived: !x.archived })}>{x.archived ? 'Qaytarish' : 'Arxiv'}</button></div>
      ))}
      <form className="card acc-newacc proj-add" onSubmit={(e) => { e.preventDefault(); addB.mutate(); }}>
        <input className="input" style={{ maxWidth: 180 }} placeholder="3-boks" value={b} onChange={(e) => setB(e.target.value)} aria-label="Boks nomi" />
        <button className="btn btn-primary" disabled={addB.isPending || !b.trim()}><Plus size={17} aria-hidden />Boks</button>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
    </>
  );
}

function Report() {
  const [from, setFrom] = useState(() => `${todayIso().slice(0, 8)}01`);
  const [to, setTo] = useState(todayIso);
  const rep = useQuery({ queryKey: ['cw-report', from, to], queryFn: () => api<ReportRow[]>(`/v1/cw/report?from=${from}&to=${to}`) });
  const sum = (rep.data ?? []).reduce((a, r) => ({ cars: a.cars + r.cars, revenue: a.revenue + r.revenue, share: a.share + r.share }), { cars: 0, revenue: 0, share: 0 });
  return (
    <>
      <div className="toolbar" style={{ marginBottom: 8 }}>
        <input type="date" className="input" style={{ maxWidth: 170 }} value={from} onChange={(e) => setFrom(e.target.value)} aria-label="Dan" />
        <input type="date" className="input" style={{ maxWidth: 170 }} value={to} onChange={(e) => setTo(e.target.value)} aria-label="Gacha" />
      </div>
      {rep.data?.length === 0 && <Empty icon={Car} title="Bu davrda to'langan buyurtma yo'q" />}
      {rep.data?.map((r) => (
        <div key={r.washer} className="row proj-line"><span><b>{r.washer}</b> <small className="muted">{r.cars} mashina · tushum {som(r.revenue)}</small></span><b className="num">ulush {som(r.share)}</b></div>
      ))}
      {rep.data && rep.data.length > 0 && <div className="row proj-line"><b>Jami: {sum.cars} mashina · {som(sum.revenue)}</b><b className="num">{som(sum.share)}</b></div>}
    </>
  );
}
