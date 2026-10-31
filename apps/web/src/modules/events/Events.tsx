import { useEffect, useState } from 'react';
import { AlarmClock, CalendarDays, PartyPopper, Plus, Wallet, X } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api, post } from '../../shared/api/client';
import { som, somShort } from '../../shared/format';
import { useTenant } from '../../shared/tenant';
import { Empty, Kpi, Tabs } from '../../shared/ui/kit';

// To'yxona (041): oylik kalendar (zal × kun, kunduzi / kechqurun), bron (mehmonlar, menyu, qo'shimcha), avans va to'lovlar, zallar va menyular.
type Status = 'reserved' | 'confirmed' | 'done' | 'cancelled';
type Shift = 'kunduzi' | 'kechqurun';
type Kind = 'toy' | 'nahor' | 'tugilgan_kun' | 'korporativ' | 'boshqa';
interface Hall { id: string; name: string; capacity: number; price: number; archived: boolean }
interface Menu { id: string; name: string; price: number; items: string; archived: boolean }
interface Booking { id: string; number: number; hall_id: string; hall: string; event_on: string; shift: Shift; kind: Kind; customer_name: string; phone: string; guests: number; total: number; status: Status; paid: number }
interface BookingFull extends Booking { capacity: number; menu_id: string | null; menu: string | null; menu_items: string | null; per_person: number; hall_price: number; extras: number; extras_note: string; note: string;
  payments: { id: string; amount: number; payment_type: string; paid_on: string; cancelled: boolean }[] }
interface Stats { upcoming: number; week: number; paid_month: number; debt: number }

const STATUS: Record<Status, string> = { reserved: 'Bron', confirmed: 'Tasdiqlangan', done: "O'tkazildi", cancelled: 'Bekor' };
const BADGE: Record<Status, string> = { reserved: 'badge-warn', confirmed: 'badge-ok', done: '', cancelled: 'badge-bad' };
const KIND: Record<Kind, string> = { toy: "To'y", nahor: 'Nahorgi osh', tugilgan_kun: "Tug'ilgan kun", korporativ: 'Korporativ', boshqa: 'Boshqa' };
const SHIFT: Record<Shift, string> = { kunduzi: 'Kunduzi', kechqurun: 'Kechqurun' };
const PAY: Record<string, string> = { naqd: 'Naqd', karta: 'Karta', click_payme: 'Click/Payme', otkazma: "O'tkazma" };
const MONTHS = ['Yanvar', 'Fevral', 'Mart', 'Aprel', 'May', 'Iyun', 'Iyul', 'Avgust', 'Sentabr', 'Oktabr', 'Noyabr', 'Dekabr'];
const WD = ['Du', 'Se', 'Ch', 'Pa', 'Ju', 'Sh', 'Ya'];
const num = (s: string) => Number(s.replace(/\s/g, '').replace(',', '.'));
let TZ = 'Asia/Tashkent';
const todayIso = () => new Date().toLocaleDateString('sv-SE', { timeZone: TZ });
const dmy = (d: string) => d.slice(0, 10).split('-').reverse().join('.');
const errText = (e: unknown) => (e instanceof ApiError ? e.message : "Aloqa yo'q");
const useInvalidate = () => {
  const qc = useQueryClient();
  return () => { for (const k of ['ev-stats', 'ev-bookings', 'ev-booking', 'ev-halls', 'ev-menus']) void qc.invalidateQueries({ queryKey: [k] }); };
};
const monthDays = (ym: string) => {
  const [y, m] = ym.split('-').map(Number) as [number, number];
  const n = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Array.from({ length: n }, (_, i) => `${ym}-${String(i + 1).padStart(2, '0')}`);
};
const weekday = (d: string) => WD[(new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7];

export function Events() {
  TZ = useTenant().data?.timezone ?? 'Asia/Tashkent';
  const [tab, setTab] = useState<'calendar' | 'list' | 'halls'>('calendar');
  const s = useQuery({ queryKey: ['ev-stats'], queryFn: () => api<Stats>('/v1/ev/stats') }).data;
  return (
    <>
      <div className="kpis2">
        <Kpi icon={PartyPopper} tone="info" label="Oldindagi tadbirlar" value={s?.upcoming ?? '—'} hint={s ? `${s.week} tasi shu hafta` : undefined} />
        <Kpi icon={CalendarDays} tone="violet" label="Shu hafta" value={s?.week ?? '—'} />
        <Kpi icon={Wallet} tone="ok" label="Shu oy tushdi" value={s ? somShort(s.paid_month) : '—'} />
        <Kpi icon={AlarmClock} tone={s?.debt ? 'bad' : 'ok'} label="Qolgan to'lovlar" value={s ? somShort(s.debt) : '—'} hint="tasdiqlangan bronlar" />
      </div>
      <div className="toolbar" style={{ marginBottom: 12 }}>
        <Tabs value={tab} onChange={setTab} items={[{ id: 'calendar', label: 'Kalendar' }, { id: 'list', label: 'Yaqin tadbirlar' }, { id: 'halls', label: 'Zallar va menyular' }]} />
      </div>
      {tab === 'calendar' && <Calendar />}
      {tab === 'list' && <Upcoming />}
      {tab === 'halls' && <HallsMenus />}
    </>
  );
}

function Calendar() {
  const [ym, setYm] = useState(() => todayIso().slice(0, 7));
  const [open, setOpen] = useState<string | null>(null);
  const [create, setCreate] = useState<{ hall_id: string; day: string; shift: Shift } | null>(null);
  const halls = useQuery({ queryKey: ['ev-halls'], queryFn: () => api<Hall[]>('/v1/ev/halls') });
  const days = monthDays(ym);
  const list = useQuery({ queryKey: ['ev-bookings', ym], queryFn: () => api<Booking[]>(`/v1/ev/bookings?from=${days[0]}&to=${days[days.length - 1]}`) });
  const shiftMonth = (n: number) => { const [y, m] = ym.split('-').map(Number) as [number, number]; const d = new Date(Date.UTC(y, m - 1 + n, 1)); setYm(d.toISOString().slice(0, 7)); };
  const active = (halls.data ?? []).filter((h) => !h.archived);
  const today = todayIso();
  const find = (h: string, d: string, s: Shift) => list.data?.find((b) => b.hall_id === h && b.event_on === d && b.shift === s);
  return (
    <>
      <div className="toolbar" style={{ marginBottom: 8 }}>
        <button className="btn chip" onClick={() => shiftMonth(-1)} aria-label="Oldingi oy">‹</button>
        <b style={{ minWidth: 130, textAlign: 'center' }}>{MONTHS[Number(ym.slice(5)) - 1]} {ym.slice(0, 4)}</b>
        <button className="btn chip" onClick={() => shiftMonth(1)} aria-label="Keyingi oy">›</button>
        <span style={{ flex: 1 }} /><small className="muted">Bo'sh katakni bosing — yangi bron</small>
      </div>
      {active.length === 0 && <Empty icon={PartyPopper} title="Zal yo'q">"Zallar va menyular" bo'limida zal qo'shing.</Empty>}
      {active.length > 0 && (
        <div className="card" style={{ overflowX: 'auto', padding: 0 }}>
          <table className="ev-cal">
            <thead><tr><th>Kun</th>{active.map((h) => <th key={h.id}>{h.name}<small className="muted"> · {h.capacity}</small></th>)}</tr></thead>
            <tbody>
              {days.map((d) => (
                <tr key={d} className={`${d === today ? 'today' : ''}${['Sh', 'Ya'].includes(weekday(d)!) ? ' wkend' : ''}`}>
                  <th><b className="num">{d.slice(8)}</b> <small className="muted">{weekday(d)}</small></th>
                  {active.map((h) => (
                    <td key={h.id}>
                      {(['kunduzi', 'kechqurun'] as Shift[]).map((s) => {
                        const b = find(h.id, d, s);
                        return b
                          ? <button key={s} className={`ev-slot s-${b.status}${b.total > b.paid && b.status !== 'reserved' ? ' debt' : ''}`} onClick={() => setOpen(b.id)} title={`${SHIFT[s]}: ${b.customer_name}`}>
                              {s === 'kunduzi' ? '☀' : '☾'} {b.customer_name} · {b.guests}</button>
                          : <button key={s} className="ev-slot free" disabled={d < today} onClick={() => setCreate({ hall_id: h.id, day: d, shift: s })} aria-label={`${h.name} ${d} ${SHIFT[s]} — bron`}>{s === 'kunduzi' ? '☀' : '☾'}</button>;
                      })}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {open && <BookingSheet id={open} onClose={() => setOpen(null)} />}
      {create && <BookCreate halls={active} init={create} onClose={() => setCreate(null)} onSaved={(id) => { setCreate(null); setOpen(id); }} />}
    </>
  );
}

function Upcoming() {
  const today = todayIso();
  const to = new Date(Date.parse(`${today}T12:00:00Z`) + 90 * 86400000).toISOString().slice(0, 10);
  const list = useQuery({ queryKey: ['ev-bookings', 'up'], queryFn: () => api<Booking[]>(`/v1/ev/bookings?from=${today}&to=${to}`) });
  const [open, setOpen] = useState<string | null>(null);
  return (
    <>
      {list.data?.length === 0 && <Empty icon={CalendarDays} title="Yaqin 90 kunda tadbir yo'q" />}
      {list.data?.map((b) => (
        <button key={b.id} className={`card hd-row${b.status === 'reserved' ? ' late' : ''}`} onClick={() => setOpen(b.id)}>
          <span className="row"><b>{dmy(b.event_on)} · {SHIFT[b.shift]} · {b.hall}</b><span className={`badge ${BADGE[b.status]}`}>{STATUS[b.status]}</span></span>
          <small>{KIND[b.kind]} · {b.customer_name} · {b.guests} kishi</small>
          <small className="muted">jami {som(b.total)} · to'langan {som(b.paid)}{b.total > b.paid ? ` · qoldi ${som(b.total - b.paid)}` : ''}</small>
        </button>
      ))}
      {open && <BookingSheet id={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function BookingSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const refresh = useInvalidate();
  const q = useQuery({ queryKey: ['ev-booking', id], queryFn: () => api<BookingFull>(`/v1/ev/bookings/${id}`) });
  const b = q.data;
  const [amount, setAmount] = useState('');
  const [pay, setPay] = useState('naqd');
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [guests, setGuests] = useState('');
  const [msg, setMsg] = useState('');
  useEffect(() => { setKey(crypto.randomUUID()); }, [amount, pay]);
  useEffect(() => { if (b) setGuests(String(b.guests)); }, [b?.guests]);   // eslint-disable-line react-hooks/exhaustive-deps
  const status = useMutation({ mutationFn: (s: Status) => post(`/v1/ev/bookings/${id}/status`, { status: s }), onSuccess: () => { setMsg(''); refresh(); }, onError: (e) => setMsg(errText(e)) });
  const payM = useMutation({ mutationFn: () => post(`/v1/ev/bookings/${id}/payments`, { amount: Math.round(num(amount)), payment_type: pay }, key),
    onSuccess: () => { setAmount(''); setMsg(''); refresh(); }, onError: (e) => setMsg(errText(e)) });
  const edit = useMutation({ mutationFn: () => api(`/v1/ev/bookings/${id}`, { method: 'PATCH', body: JSON.stringify({ guests: Math.round(num(guests)) }) }),
    onSuccess: () => { setMsg(''); refresh(); }, onError: (e) => setMsg(errText(e)) });
  const cancelPay = useMutation({ mutationFn: (pid: string) => post(`/v1/ev/payments/${pid}/cancel`, {}), onSuccess: refresh, onError: (e) => setMsg(errText(e)) });
  const debt = b ? b.total - b.paid : 0;
  const open = b && ['reserved', 'confirmed'].includes(b.status);
  return (
    <div className="sheet" onClick={onClose}>
      <div className="card order-sheet proj-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>{b ? `${KIND[b.kind]} · ${b.customer_name}` : '…'}</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        {b && (
          <>
            <small className="muted" style={{ display: 'block' }}>№{b.number} · {STATUS[b.status]} · {dmy(b.event_on)} · {SHIFT[b.shift]} · {b.hall} (sig'imi {b.capacity}) · <a href={`tel:${b.phone}`}>{b.phone}</a></small>
            <div className="proj-sum">
              <div><small>Jami</small><b className="num">{som(b.total)}</b></div>
              <div><small>To'langan</small><b className="num">{som(b.paid)}</b></div>
              <div><small>Qoldi</small><b className={`num ${debt > 0 && b.status !== 'reserved' ? 'error' : ''}`}>{som(Math.max(debt, 0))}</b></div>
            </div>
            <div className="hd-comment"><small className="muted">Hisob</small>
              <span>{b.guests} kishi × {som(b.per_person)}{b.menu ? ` (${b.menu})` : ''} + zal {som(b.hall_price)}{b.extras ? ` + qo'shimcha ${som(b.extras)}` : ''}</span>
              {b.menu_items && <small className="muted">Menyu: {b.menu_items}</small>}
              {b.extras_note && <small className="muted">Qo'shimcha: {b.extras_note}</small>}
              {b.note && <small className="muted">Izoh: {b.note}</small>}</div>
            {open && (
              <div className="proj-add">
                <input className="input num" inputMode="numeric" style={{ maxWidth: 110 }} value={guests} onChange={(e) => setGuests(e.target.value)} aria-label="Mehmonlar soni" />
                <button className="btn" disabled={edit.isPending || Math.round(num(guests)) === b.guests || !(num(guests) > 0)} onClick={() => edit.mutate()}>Mehmonlar sonini o'zgartirish</button>
              </div>
            )}
            <div className="cats">
              {b.status === 'reserved' && <button className="btn btn-primary" onClick={() => status.mutate('confirmed')}>Tasdiqlash (shartnoma)</button>}
              {b.status === 'confirmed' && b.event_on <= todayIso() && <button className="btn btn-success" onClick={() => status.mutate('done')}>Tadbir o'tkazildi</button>}
              {b.status === 'confirmed' && <button className="btn btn-ghost" onClick={() => status.mutate('reserved')}>Bronga qaytarish</button>}
              {open && <button className="btn btn-ghost" onClick={() => { if (confirm('Bron bekor qilinsinmi?')) status.mutate('cancelled'); }}>Bekor qilish</button>}
            </div>
            {b.status !== 'cancelled' && debt > 0 && (
              <form className="proj-costform" onSubmit={(e) => { e.preventDefault(); payM.mutate(); }}>
                <b><Wallet size={16} aria-hidden /> To'lov (avans yoki qolgani)</b>
                <div className="pays">{Object.entries(PAY).map(([k, v]) => <button key={k} type="button" className="btn chip" aria-pressed={pay === k} onClick={() => setPay(k)}>{v}</button>)}</div>
                <div className="proj-add">
                  <input className="input num" inputMode="numeric" style={{ maxWidth: 180 }} placeholder={`Qoldi: ${som(debt)}`} value={amount} onChange={(e) => setAmount(e.target.value)} aria-label="To'lov summasi" />
                  <button className="btn btn-success" disabled={payM.isPending || !(num(amount) > 0)}>Qabul qilish</button>
                </div>
              </form>
            )}
            {msg && <p className="error" role="alert">{msg}</p>}
            {b.payments.length > 0 && <h4 className="bk-h">To'lovlar</h4>}
            {b.payments.map((p) => (
              <div key={p.id} className={`row proj-line${p.cancelled ? ' off' : ''}`}><span>{PAY[p.payment_type]} <small className="muted">{dmy(p.paid_on)}{p.cancelled ? ' · bekor' : ''}</small></span>
                <span className="toolbar"><b className="num">{som(p.amount)}</b>{!p.cancelled && <button className="btn btn-ghost" style={{ minHeight: 30 }} onClick={() => { if (confirm("To'lov bekor qilinsinmi (pul qaytarildi)?")) cancelPay.mutate(p.id); }}>Bekor</button>}</span></div>
            ))}
          </>
        )}
      </div>
    </div>
  );
}

function BookCreate({ halls, init, onClose, onSaved }: { halls: Hall[]; init: { hall_id: string; day: string; shift: Shift }; onClose: () => void; onSaved: (id: string) => void }) {
  const refresh = useInvalidate();
  const menus = useQuery({ queryKey: ['ev-menus'], queryFn: () => api<Menu[]>('/v1/ev/menus') });
  const [f, setF] = useState({ kind: 'toy' as Kind, customer_name: '', phone: '+998', guests: '', menu_id: '', extras: '', extras_note: '', note: '' });
  const [error, setError] = useState('');
  const hall = halls.find((h) => h.id === init.hall_id);
  const menu = menus.data?.find((m) => m.id === f.menu_id);
  const total = (num(f.guests) || 0) * (menu?.price ?? 0) + (hall?.price ?? 0) + (num(f.extras) || 0);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const save = useMutation({
    mutationFn: () => post<{ id: string }>('/v1/ev/bookings', { hall_id: init.hall_id, event_on: init.day, shift: init.shift, kind: f.kind, customer_name: f.customer_name.trim(), phone: f.phone,
      guests: Math.round(num(f.guests)), ...(f.menu_id ? { menu_id: f.menu_id } : {}), extras: Math.round(num(f.extras) || 0),
      ...(f.extras_note.trim() ? { extras_note: f.extras_note.trim() } : {}), ...(f.note.trim() ? { note: f.note.trim() } : {}) }),
    onSuccess: (r) => { refresh(); onSaved(r.id); }, onError: (e) => setError(errText(e)),
  });
  return (
    <div className="sheet" onClick={onClose}>
      <form className="card order-sheet" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>Yangi bron · {dmy(init.day)}</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        <small className="muted">{hall?.name} (sig'imi {hall?.capacity}, zal {som(hall?.price ?? 0)}) · {SHIFT[init.shift]}</small>
        <div className="cats">{(Object.keys(KIND) as Kind[]).map((k) => <button key={k} type="button" className="btn chip" aria-pressed={f.kind === k} onClick={() => setF({ ...f, kind: k })}>{KIND[k]}</button>)}</div>
        <div className="svc-two">
          <div className="field"><label htmlFor="evn">Buyurtmachi</label><input id="evn" className="input" value={f.customer_name} onChange={set('customer_name')} /></div>
          <div className="field"><label htmlFor="evp">Telefon</label><input id="evp" className="input num" inputMode="tel" value={f.phone} onChange={set('phone')} /></div>
        </div>
        <div className="svc-two">
          <div className="field"><label htmlFor="evg">Mehmonlar soni</label><input id="evg" className="input num" inputMode="numeric" value={f.guests} onChange={set('guests')} /></div>
          <div className="field"><label htmlFor="evm">Menyu</label>
            <select id="evm" className="input" value={f.menu_id} onChange={set('menu_id')}><option value="">— menyusiz —</option>
              {menus.data?.filter((m) => !m.archived).map((m) => <option key={m.id} value={m.id}>{m.name} · {som(m.price)} / kishi</option>)}</select></div>
        </div>
        <div className="svc-two">
          <div className="field"><label htmlFor="eve">Qo'shimcha xizmatlar, so'm</label><input id="eve" className="input num" inputMode="numeric" value={f.extras} onChange={set('extras')} /></div>
          <div className="field"><label htmlFor="even">Nima</label><input id="even" className="input" placeholder="Karnay-surnay, bezak, foto" value={f.extras_note} onChange={set('extras_note')} /></div>
        </div>
        <div className="field"><label htmlFor="evnote">Izoh</label><input id="evnote" className="input" value={f.note} onChange={set('note')} /></div>
        <b className="num">Jami: {som(total)}</b>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn btn-primary" style={{ width: '100%' }} disabled={save.isPending || !f.customer_name.trim() || !/^\+998\d{9}$/.test(f.phone) || !(num(f.guests) > 0)}>
          {save.isPending ? 'Saqlanmoqda…' : 'Bron qilish'}</button>
      </form>
    </div>
  );
}

function HallsMenus() {
  const refresh = useInvalidate();
  const halls = useQuery({ queryKey: ['ev-halls'], queryFn: () => api<Hall[]>('/v1/ev/halls') });
  const menus = useQuery({ queryKey: ['ev-menus'], queryFn: () => api<Menu[]>('/v1/ev/menus') });
  const [h, setH] = useState({ name: '', capacity: '', price: '' });
  const [m, setM] = useState({ name: '', price: '', items: '' });
  const [error, setError] = useState('');
  const addH = useMutation({ mutationFn: () => post('/v1/ev/halls', { name: h.name.trim(), capacity: Math.round(num(h.capacity)), price: Math.round(num(h.price) || 0) }),
    onSuccess: () => { setH({ name: '', capacity: '', price: '' }); setError(''); refresh(); }, onError: (e) => setError(errText(e)) });
  const addM = useMutation({ mutationFn: () => post('/v1/ev/menus', { name: m.name.trim(), price: Math.round(num(m.price) || 0), items: m.items.trim() }),
    onSuccess: () => { setM({ name: '', price: '', items: '' }); setError(''); refresh(); }, onError: (e) => setError(errText(e)) });
  const arch = useMutation({ mutationFn: ({ url, archived }: { url: string; archived: boolean }) => api(url, { method: 'PATCH', body: JSON.stringify({ archived }) }), onSuccess: refresh });
  return (
    <>
      <h4 className="bk-h">Zallar</h4>
      {halls.data?.map((x) => (
        <div key={x.id} className={`row proj-line${x.archived ? ' off' : ''}`}><span><b>{x.name}</b> <small className="muted">{x.capacity} kishi</small></span>
          <span className="toolbar"><b className="num">{som(x.price)}</b><button className="btn btn-ghost" style={{ minHeight: 30 }} onClick={() => arch.mutate({ url: `/v1/ev/halls/${x.id}`, archived: !x.archived })}>{x.archived ? 'Qaytarish' : 'Arxiv'}</button></span></div>
      ))}
      <form className="card acc-newacc" onSubmit={(e) => { e.preventDefault(); addH.mutate(); }}>
        <b>Yangi zal</b>
        <div className="proj-add">
          <input className="input" placeholder="Katta zal" value={h.name} onChange={(e) => setH({ ...h, name: e.target.value })} aria-label="Zal nomi" />
          <input className="input num" style={{ maxWidth: 120 }} inputMode="numeric" placeholder="Sig'imi" value={h.capacity} onChange={(e) => setH({ ...h, capacity: e.target.value })} aria-label="Sig'imi" />
          <input className="input num" style={{ maxWidth: 160 }} inputMode="numeric" placeholder="Zal narxi" value={h.price} onChange={(e) => setH({ ...h, price: e.target.value })} aria-label="Zal narxi" />
          <button className="btn btn-primary" disabled={addH.isPending || !h.name.trim() || !(num(h.capacity) > 0)}><Plus size={17} aria-hidden />Qo'shish</button>
        </div>
      </form>
      <h4 className="bk-h">Menyular (kishi boshiga)</h4>
      {menus.data?.map((x) => (
        <div key={x.id} className={`row proj-line${x.archived ? ' off' : ''}`}><span><b>{x.name}</b> <small className="muted">{x.items}</small></span>
          <span className="toolbar"><b className="num">{som(x.price)}</b><button className="btn btn-ghost" style={{ minHeight: 30 }} onClick={() => arch.mutate({ url: `/v1/ev/menus/${x.id}`, archived: !x.archived })}>{x.archived ? 'Qaytarish' : 'Arxiv'}</button></span></div>
      ))}
      <form className="card acc-newacc" onSubmit={(e) => { e.preventDefault(); addM.mutate(); }}>
        <b>Yangi menyu</b>
        <div className="proj-add">
          <input className="input" style={{ maxWidth: 160 }} placeholder="Standart" value={m.name} onChange={(e) => setM({ ...m, name: e.target.value })} aria-label="Menyu nomi" />
          <input className="input num" style={{ maxWidth: 150 }} inputMode="numeric" placeholder="Kishi boshiga" value={m.price} onChange={(e) => setM({ ...m, price: e.target.value })} aria-label="Kishi boshiga narx" />
          <input className="input" placeholder="Osh, salatlar, ichimliklar" value={m.items} onChange={(e) => setM({ ...m, items: e.target.value })} aria-label="Tarkibi" />
          <button className="btn btn-primary" disabled={addM.isPending || !m.name.trim()}><Plus size={17} aria-hidden />Qo'shish</button>
        </div>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
    </>
  );
}
