import { useEffect, useState } from 'react';
import { AlarmClock, Plane, Plus, Users, Wallet, X } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api, post } from '../../shared/api/client';
import { som, somShort } from '../../shared/format';
import { useTenant } from '../../shared/tenant';
import { Empty, Kpi } from '../../shared/ui/kit';

// Turizm (042): turlar (joylar, sotilgan, kutilgan foyda), turistlar broni (pasport), to'lov va qarz.
type TStatus = 'open' | 'closed' | 'cancelled';
interface Tour { id: string; name: string; destination: string; start_on: string; end_on: string; seats: number; price: number; cost: number; includes: string; status: TStatus; sold: number; revenue: number; paid: number }
interface Payment { id: string; amount: number; payment_type: string; paid_on: string; cancelled: boolean }
interface Booking { id: string; number: number; customer_name: string; phone: string; passport: string; persons: number; price: number; total: number; status: 'booked' | 'cancelled'; note: string; paid: number; payments: Payment[] }
interface TourFull extends Omit<Tour, 'revenue' | 'paid'> { bookings: Booking[] }
interface Stats { open_tours: number; tourists: number; paid_month: number; debt: number }

const TSTATUS: Record<TStatus, string> = { open: 'Sotuvda', closed: 'Sotuv yopiq', cancelled: 'Bekor' };
const PAY: Record<string, string> = { naqd: 'Naqd', karta: 'Karta', click_payme: 'Click/Payme', otkazma: "O'tkazma" };
const num = (s: string) => Number(s.replace(/\s/g, '').replace(',', '.'));
let TZ = 'Asia/Tashkent';
const todayIso = () => new Date().toLocaleDateString('sv-SE', { timeZone: TZ });
const dmy = (d: string) => d.slice(0, 10).split('-').reverse().join('.');
const errText = (e: unknown) => (e instanceof ApiError ? e.message : "Aloqa yo'q");
const useInvalidate = () => {
  const qc = useQueryClient();
  return () => { for (const k of ['tr-stats', 'tr-tours', 'tr-tour']) void qc.invalidateQueries({ queryKey: [k] }); };
};

export function Travel() {
  TZ = useTenant().data?.timezone ?? 'Asia/Tashkent';
  const [past, setPast] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [create, setCreate] = useState(false);
  const s = useQuery({ queryKey: ['tr-stats'], queryFn: () => api<Stats>('/v1/tr/stats') }).data;
  const tours = useQuery({ queryKey: ['tr-tours', past], queryFn: () => api<Tour[]>(`/v1/tr/tours${past ? '?past=1' : ''}`) });
  return (
    <>
      <div className="kpis2">
        <Kpi icon={Plane} tone="info" label="Sotuvdagi turlar" value={s?.open_tours ?? '—'} />
        <Kpi icon={Users} tone="violet" label="Turistlar" value={s?.tourists ?? '—'} hint="oldindagi turlarda" />
        <Kpi icon={Wallet} tone="ok" label="Shu oy tushdi" value={s ? somShort(s.paid_month) : '—'} />
        <Kpi icon={AlarmClock} tone={s?.debt ? 'bad' : 'ok'} label="Turistlar qarzi" value={s ? somShort(s.debt) : '—'} />
      </div>
      <div className="toolbar" style={{ marginBottom: 8 }}>
        <button className="btn chip" aria-pressed={!past} onClick={() => setPast(false)}>Oldindagi</button>
        <button className="btn chip" aria-pressed={past} onClick={() => setPast(true)}>O'tgan va bekor</button>
        <span style={{ flex: 1 }} />
        <button className="btn btn-primary" onClick={() => setCreate(true)}><Plus size={18} aria-hidden />Tur</button>
      </div>
      {tours.data?.length === 0 && <Empty icon={Plane} title="Tur yo'q">"Tur" tugmasi: yo'nalish, sanalar, joylar soni, narx.</Empty>}
      <div className="proj-grid">
        {tours.data?.map((t) => {
          const profit = t.revenue - t.sold * t.cost;
          const full = t.sold >= t.seats;
          return (
            <button key={t.id} className={`card proj-card${t.revenue > t.paid ? ' late' : ''}`} style={{ textAlign: 'left', font: 'inherit', cursor: 'pointer' }} onClick={() => setOpen(t.id)}>
              <span className="row"><b>{t.name}</b><span className={`badge ${t.status === 'cancelled' ? 'badge-bad' : full ? 'badge-warn' : 'badge-ok'}`}>{t.status !== 'open' ? TSTATUS[t.status] : full ? "Joy yo'q" : `${t.seats - t.sold} joy bor`}</span></span>
              <small className="muted">{t.destination} · {dmy(t.start_on)} — {dmy(t.end_on)} · {som(t.price)} / kishi</small>
              <div className="bar" aria-hidden><span style={{ width: `${Math.min(100, Math.round((t.sold / t.seats) * 100))}%` }} /></div>
              <small>{t.sold} / {t.seats} joy · sotildi {som(t.revenue)} · to'landi {som(t.paid)}</small>
              <small className="muted">kutilgan foyda {som(profit)}</small>
            </button>
          );
        })}
      </div>
      {open && <TourSheet id={open} onClose={() => setOpen(null)} />}
      {create && <TourCreate onClose={() => setCreate(false)} />}
    </>
  );
}

function TourSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const refresh = useInvalidate();
  const q = useQuery({ queryKey: ['tr-tour', id], queryFn: () => api<TourFull>(`/v1/tr/tours/${id}`) });
  const t = q.data;
  const [f, setF] = useState({ customer_name: '', phone: '+998', passport: '', persons: '1', price: '' });
  const [msg, setMsg] = useState('');
  const [payFor, setPayFor] = useState<string | null>(null);
  const book = useMutation({
    mutationFn: () => post('/v1/tr/bookings', { tour_id: id, customer_name: f.customer_name.trim(), phone: f.phone, persons: Math.round(num(f.persons)),
      ...(f.passport.trim() ? { passport: f.passport.trim().toUpperCase() } : {}), ...(f.price.trim() ? { price: Math.round(num(f.price)) } : {}) }),
    onSuccess: () => { setF({ customer_name: '', phone: '+998', passport: '', persons: '1', price: '' }); setMsg(''); refresh(); }, onError: (e) => setMsg(errText(e)),
  });
  const cancel = useMutation({ mutationFn: (bid: string) => post(`/v1/tr/bookings/${bid}/cancel`, {}), onSuccess: refresh, onError: (e) => setMsg(errText(e)) });
  const close = useMutation({ mutationFn: (status: TStatus) => api(`/v1/tr/tours/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) }), onSuccess: refresh, onError: (e) => setMsg(errText(e)) });
  const active = (t?.bookings ?? []).filter((b) => b.status === 'booked');
  const canBook = t && t.status === 'open' && t.start_on >= todayIso() && t.sold < t.seats;
  return (
    <div className="sheet" onClick={onClose}>
      <div className="card order-sheet proj-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>{t?.name ?? '…'}</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        {t && (
          <>
            <small className="muted" style={{ display: 'block' }}>{t.destination} · {dmy(t.start_on)} — {dmy(t.end_on)} · {TSTATUS[t.status]}</small>
            {t.includes && <small style={{ display: 'block' }}>Narxga kiradi: {t.includes}</small>}
            <div className="proj-sum">
              <div><small>Joylar</small><b className="num">{t.sold} / {t.seats}</b></div>
              <div><small>Narx / tannarx</small><b className="num">{somShort(t.price)} / {somShort(t.cost)}</b></div>
              <div><small>Kutilgan foyda</small><b className="num">{som(active.reduce((s, b) => s + b.total, 0) - t.sold * t.cost)}</b></div>
            </div>
            {canBook && (
              <form className="proj-costform" onSubmit={(e) => { e.preventDefault(); book.mutate(); }}>
                <b><Users size={16} aria-hidden /> Turist yozish</b>
                <div className="proj-add">
                  <input className="input" placeholder="F.I.Sh." value={f.customer_name} onChange={(e) => setF({ ...f, customer_name: e.target.value })} aria-label="Turist" />
                  <input className="input num" style={{ maxWidth: 160 }} inputMode="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} aria-label="Telefon" />
                </div>
                <div className="proj-add">
                  <input className="input num" style={{ maxWidth: 140 }} placeholder="AA1234567" value={f.passport} onChange={(e) => setF({ ...f, passport: e.target.value })} aria-label="Pasport" />
                  <input className="input num" style={{ maxWidth: 90 }} inputMode="numeric" value={f.persons} onChange={(e) => setF({ ...f, persons: e.target.value })} aria-label="Kishilar soni" />
                  <input className="input num" style={{ maxWidth: 160 }} inputMode="numeric" placeholder={`Narx: ${som(t.price)}`} value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} aria-label="Kishi boshiga narx" />
                  <button className="btn btn-primary" disabled={book.isPending || !f.customer_name.trim() || !/^\+998\d{9}$/.test(f.phone) || !(num(f.persons) > 0)}>Yozish</button>
                </div>
              </form>
            )}
            <div className="cats">
              {t.status === 'open' && <button className="btn btn-ghost" onClick={() => close.mutate('closed')}>Sotuvni yopish</button>}
              {t.status === 'closed' && <button className="btn btn-ghost" onClick={() => close.mutate('open')}>Sotuvni ochish</button>}
              {t.status !== 'cancelled' && active.length === 0 && <button className="btn btn-ghost" onClick={() => { if (confirm('Tur bekor qilinsinmi?')) close.mutate('cancelled'); }}>Turni bekor qilish</button>}
            </div>
            {msg && <p className="error" role="alert">{msg}</p>}
            <h4 className="bk-h">Turistlar</h4>
            {t.bookings.length === 0 && <small className="muted">Hali yo'q.</small>}
            {t.bookings.map((b) => (
              <div key={b.id} className={`hd-comment${b.status === 'cancelled' ? ' off' : ''}`}>
                <span className="row"><b>{b.customer_name} · {b.persons} kishi</b><b className={`num ${b.status === 'booked' && b.total > b.paid ? 'error' : ''}`}>{b.status === 'cancelled' ? 'bekor' : b.total > b.paid ? `qarz ${som(b.total - b.paid)}` : "to'langan"}</b></span>
                <small className="muted">№{b.number} · <a href={`tel:${b.phone}`}>{b.phone}</a>{b.passport ? ` · ${b.passport}` : ''} · {som(b.price)} × {b.persons} = {som(b.total)} · to'landi {som(b.paid)}</small>
                {b.status === 'booked' && (
                  <span className="toolbar">
                    {b.total > b.paid && <button className="btn" style={{ minHeight: 30 }} onClick={() => setPayFor(payFor === b.id ? null : b.id)}>To'lov</button>}
                    {b.paid === 0 && <button className="btn btn-ghost" style={{ minHeight: 30 }} onClick={() => { if (confirm('Bron bekor qilinsinmi?')) cancel.mutate(b.id); }}>Bekor</button>}
                  </span>
                )}
                {payFor === b.id && <PayForm bookingId={b.id} debt={b.total - b.paid} onDone={() => { setPayFor(null); refresh(); }} />}
                {b.payments.map((p) => <PayLine key={p.id} p={p} onDone={refresh} />)}
              </div>
            ))}
          </>
        )}
      </div>
    </div>
  );
}

function PayForm({ bookingId, debt, onDone }: { bookingId: string; debt: number; onDone: () => void }) {
  const [amount, setAmount] = useState(String(debt));
  const [pay, setPay] = useState('naqd');
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [msg, setMsg] = useState('');
  useEffect(() => { setKey(crypto.randomUUID()); }, [amount, pay]);
  const m = useMutation({ mutationFn: () => post(`/v1/tr/bookings/${bookingId}/payments`, { amount: Math.round(num(amount)), payment_type: pay }, key), onSuccess: onDone, onError: (e) => setMsg(errText(e)) });
  return (
    <form className="proj-costform" onSubmit={(e) => { e.preventDefault(); m.mutate(); }}>
      <div className="pays">{Object.entries(PAY).map(([k, v]) => <button key={k} type="button" className="btn chip" aria-pressed={pay === k} onClick={() => setPay(k)}>{v}</button>)}</div>
      <div className="proj-add">
        <input className="input num" inputMode="numeric" style={{ maxWidth: 180 }} value={amount} onChange={(e) => setAmount(e.target.value)} aria-label="To'lov summasi" />
        <button className="btn btn-success" disabled={m.isPending || !(num(amount) > 0)}>Qabul qilish</button>
      </div>
      {msg && <p className="error" role="alert">{msg}</p>}
    </form>
  );
}

function PayLine({ p, onDone }: { p: Payment; onDone: () => void }) {
  const cancel = useMutation({ mutationFn: () => post(`/v1/tr/payments/${p.id}/cancel`, {}), onSuccess: onDone });
  return (
    <div className={`row proj-line${p.cancelled ? ' off' : ''}`}><span>{PAY[p.payment_type]} <small className="muted">{dmy(p.paid_on)}{p.cancelled ? ' · bekor' : ''}</small></span>
      <span className="toolbar"><b className="num">{som(p.amount)}</b>{!p.cancelled && <button className="btn btn-ghost" style={{ minHeight: 30 }} onClick={() => { if (confirm("To'lov bekor qilinsinmi?")) cancel.mutate(); }}>Bekor</button>}</span></div>
  );
}

function TourCreate({ onClose }: { onClose: () => void }) {
  const refresh = useInvalidate();
  const [f, setF] = useState({ name: '', destination: '', start_on: '', end_on: '', seats: '', price: '', cost: '', includes: '' });
  const [error, setError] = useState('');
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const save = useMutation({
    mutationFn: () => post('/v1/tr/tours', { name: f.name.trim(), destination: f.destination.trim(), start_on: f.start_on, end_on: f.end_on, seats: Math.round(num(f.seats)),
      price: Math.round(num(f.price)), cost: Math.round(num(f.cost) || 0), ...(f.includes.trim() ? { includes: f.includes.trim() } : {}) }),
    onSuccess: () => { refresh(); onClose(); }, onError: (e) => setError(errText(e)),
  });
  return (
    <div className="sheet" onClick={onClose}>
      <form className="card order-sheet" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>Yangi tur</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        <div className="svc-two">
          <div className="field"><label htmlFor="trn">Nomi</label><input id="trn" className="input" placeholder="Istanbul 5 kun" value={f.name} onChange={set('name')} /></div>
          <div className="field"><label htmlFor="trd">Yo'nalish</label><input id="trd" className="input" placeholder="Turkiya" value={f.destination} onChange={set('destination')} /></div>
        </div>
        <div className="svc-two">
          <div className="field"><label htmlFor="trs">Boshlanishi</label><input id="trs" type="date" className="input" min={todayIso()} value={f.start_on} onChange={set('start_on')} /></div>
          <div className="field"><label htmlFor="tre">Tugashi</label><input id="tre" type="date" className="input" min={f.start_on || todayIso()} value={f.end_on} onChange={set('end_on')} /></div>
        </div>
        <div className="svc-two">
          <div className="field"><label htmlFor="trse">Joylar soni</label><input id="trse" className="input num" inputMode="numeric" value={f.seats} onChange={set('seats')} /></div>
          <div className="field"><label htmlFor="trp">Narx (kishi), so'm</label><input id="trp" className="input num" inputMode="numeric" value={f.price} onChange={set('price')} /></div>
        </div>
        <div className="field"><label htmlFor="trc">Tannarx (kishi): mehmonxona, chipta, transfer</label><input id="trc" className="input num" inputMode="numeric" value={f.cost} onChange={set('cost')} /></div>
        <div className="field"><label htmlFor="tri">Narxga nima kiradi</label><input id="tri" className="input" placeholder="Aviachipta, 4* mehmonxona, nonushta, transfer" value={f.includes} onChange={set('includes')} /></div>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn btn-primary" style={{ width: '100%' }} disabled={save.isPending || !f.name.trim() || !f.destination.trim() || !f.start_on || !f.end_on || !(num(f.seats) > 0) || f.price === ''}>
          {save.isPending ? 'Saqlanmoqda…' : 'Turni saqlash'}</button>
      </form>
    </div>
  );
}
