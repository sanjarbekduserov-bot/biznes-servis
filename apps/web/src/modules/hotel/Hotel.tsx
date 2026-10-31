import { Fragment, useEffect, useState } from 'react';
import { BedDouble, ChevronLeft, ChevronRight, DoorOpen, LogIn, LogOut, Plus, Sparkles, Wallet, X } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api, post } from '../../shared/api/client';
import { useTenant } from '../../shared/tenant';
import { useAuth } from '../../shared/auth';
import { som, somShort } from '../../shared/format';
import { Kpi, Tabs } from '../../shared/ui/kit';

// Mehmonxona (035): bandlik taxtasi (xonalar × kunlar), bronlar, joylashish/chiqish, to'lov, xonalar va tozalik.
type State = 'clean' | 'dirty' | 'repair';
type Status = 'booked' | 'checked_in' | 'checked_out' | 'cancelled';
interface Room { id: string; number: string; kind: string; beds: number; price: number; state: State; archived: boolean; guest: string | null }
interface Cell { id: string; number: number; room_id: string; guest_name: string; check_in: string; check_out: string; status: Status; total: number; paid: number }
interface Booking extends Cell {
  guest_phone: string; document: string; guests: number; nights: number; price: number; source: string; note: string; room: string; room_kind: string;
  payments: { id: string; amount: number; payment_type: string; created_at: string; cancelled: boolean }[];
}
interface Stats { rooms: number; occupied: number; arrivals: number; departures: number; dirty: number; revenue_month: number }

const STATE: Record<State, string> = { clean: 'Toza', dirty: 'Tozalash kerak', repair: "Ta'mirda" };
const STATUS: Record<Status, string> = { booked: 'Bron', checked_in: 'Yashayapti', checked_out: 'Chiqdi', cancelled: 'Bekor' };
const PAY: Record<string, string> = { naqd: 'Naqd', karta: 'Karta', click_payme: 'Click/Payme' };
// "Bugun" — mehmonxona soat mintaqasida (qurilmanikida emas).
let TZ = 'Asia/Tashkent';
const iso = (d: Date) => d.toLocaleDateString('sv-SE', { timeZone: TZ });
const add = (d: string, n: number) => iso(new Date(Date.parse(`${d}T12:00:00Z`) + n * 86400000));
const dm = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}`;
const num = (s: string) => Number(s.replace(/\s/g, '').replace(',', '.'));
const errText = (e: unknown) => (e instanceof ApiError ? e.message : "Aloqa yo'q");
const DAYS = 14;
const useInvalidate = () => {
  const qc = useQueryClient();
  return () => { for (const k of ['hb-stats', 'hb-rooms', 'hb-board', 'hb-one', 'hb-list']) void qc.invalidateQueries({ queryKey: [k] }); };
};

export function Hotel() {
  TZ = useTenant().data?.timezone ?? 'Asia/Tashkent';
  const [tab, setTab] = useState<'board' | 'list' | 'rooms'>('board');
  const stats = useQuery({ queryKey: ['hb-stats'], queryFn: () => api<Stats>('/v1/hb/stats') });
  const s = stats.data;
  return (
    <>
      <div className="kpis2">
        <Kpi icon={BedDouble} tone="info" label="Band xonalar" value={s ? `${s.occupied} / ${s.rooms}` : '—'} hint={s && s.rooms ? `${Math.round((s.occupied / s.rooms) * 100)}% bandlik` : undefined} />
        <Kpi icon={LogIn} tone="violet" label="Bugun keladi" value={s?.arrivals ?? '—'} hint={s ? `chiqadi: ${s.departures}` : undefined} />
        <Kpi icon={Sparkles} tone={s?.dirty ? 'bad' : 'ok'} label="Tozalash kerak" value={s?.dirty ?? '—'} hint="xonalar" />
        <Kpi icon={Wallet} tone="ok" label="Shu oy tushum" value={s ? somShort(s.revenue_month) : '—'} />
      </div>
      <Tabs value={tab} onChange={setTab} items={[{ id: 'board', label: 'Bandlik taxtasi' }, { id: 'list', label: 'Bronlar' }, { id: 'rooms', label: 'Xonalar' }]} />
      {tab === 'board' && <Board />}
      {tab === 'list' && <List />}
      {tab === 'rooms' && <Rooms />}
    </>
  );
}

function Board() {
  const [from, setFrom] = useState(() => add(iso(new Date()), -1));
  const [open, setOpen] = useState<string | null>(null);
  const [create, setCreate] = useState<{ room_id: string; day: string } | null>(null);
  const rooms = useQuery({ queryKey: ['hb-rooms'], queryFn: () => api<Room[]>('/v1/hb/rooms') });
  const board = useQuery({ queryKey: ['hb-board', from], queryFn: () => api<Cell[]>(`/v1/hb/board?from=${from}&days=${DAYS}`) });
  const days = Array.from({ length: DAYS }, (_, i) => add(from, i));
  const today = iso(new Date());
  const list = (rooms.data ?? []).filter((r) => !r.archived);
  return (
    <>
      <div className="toolbar" style={{ margin: '12px 0' }}>
        <button className="btn btn-ghost btn-icon" aria-label="Oldingi hafta" onClick={() => setFrom(add(from, -7))}><ChevronLeft size={20} /></button>
        <b>{dm(from)} — {dm(add(from, DAYS - 1))}</b>
        <button className="btn btn-ghost btn-icon" aria-label="Keyingi hafta" onClick={() => setFrom(add(from, 7))}><ChevronRight size={20} /></button>
        <button className="btn chip" onClick={() => setFrom(add(today, -1))}>Bugun</button>
        <span style={{ flex: 1 }} /><small className="muted">Bo'sh katakni bosing — yangi bron</small>
      </div>
      <div className="card table-wrap">
        <div className="hb-grid" style={{ gridTemplateColumns: `110px repeat(${DAYS}, minmax(44px, 1fr))` }}>
          <div className="hb-h" />
          {days.map((d) => <div key={d} className={`hb-h${d === today ? ' today' : ''}`}>{dm(d)}</div>)}
          {list.map((r) => {
            const bs = (board.data ?? []).filter((b) => b.room_id === r.id);
            return (
              <Fragment key={r.id}>
                <div className="hb-room"><b>{r.number}</b><small className={r.state === 'clean' ? 'muted' : 'error'}>{r.kind || STATE[r.state]}{r.state !== 'clean' ? ` · ${STATE[r.state]}` : ''}</small></div>
                {days.map((d, i) => {
                  const b = bs.find((x) => x.check_in <= d && x.check_out > d);
                  if (b && (b.check_in === d || i === 0)) {
                    const span = Math.min(DAYS - i, Math.round((Date.parse(b.check_out) - Date.parse(d > b.check_in ? d : b.check_in)) / 86400000));
                    return (
                      <button key={d} className={`hb-bk s-${b.status}${b.paid < b.total ? ' debt' : ''}`} style={{ gridColumn: `span ${span}` }} onClick={() => setOpen(b.id)}
                        title={`${b.guest_name} · ${som(b.total)}`}>{b.guest_name}</button>
                    );
                  }
                  if (b) return null;
                  return <button key={d} className="hb-free" aria-label={`${r.number}, ${dm(d)} — bron qilish`} onClick={() => setCreate({ room_id: r.id, day: d })} />;
                })}
              </Fragment>
            );
          })}
        </div>
        {list.length === 0 && <p className="muted" style={{ padding: 12 }}>Avval "Xonalar"da xona qo'shing.</p>}
      </div>
      {open && <BookingSheet id={open} onClose={() => setOpen(null)} />}
      {create && <BookSheet rooms={list} roomId={create.room_id} day={create.day} onClose={() => setCreate(null)} onSaved={(id) => { setCreate(null); setOpen(id); }} />}
    </>
  );
}

function List() {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [create, setCreate] = useState(false);
  const rooms = useQuery({ queryKey: ['hb-rooms'], queryFn: () => api<Room[]>('/v1/hb/rooms') });
  const list = useQuery({ queryKey: ['hb-list', q], queryFn: () => api<(Cell & { guest_phone: string; nights: number; room: string })[]>(`/v1/hb/bookings${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ''}`) });
  return (
    <>
      <div className="toolbar" style={{ margin: '12px 0' }}>
        <input className="input" style={{ flex: 1 }} placeholder="Mehmon ismi, telefon yoki bron raqami" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Bron qidirish" />
        <button className="btn btn-primary" onClick={() => setCreate(true)}><Plus size={18} aria-hidden />Bron</button>
      </div>
      {list.data?.map((b) => (
        <button key={b.id} className={`card hd-row${b.paid < b.total && b.status !== 'cancelled' ? ' late' : ''}`} onClick={() => setOpen(b.id)}>
          <span className="row"><b>№{b.number} · {b.guest_name}</b><span className="badge badge-ok">{STATUS[b.status]}</span></span>
          <small className="muted">Xona {b.room} · {dm(b.check_in)} — {dm(b.check_out)} ({b.nights} kecha) · {som(b.total)}{b.paid < b.total ? ` · qarz ${som(b.total - b.paid)}` : ''}</small>
        </button>
      ))}
      {open && <BookingSheet id={open} onClose={() => setOpen(null)} />}
      {create && <BookSheet rooms={(rooms.data ?? []).filter((r) => !r.archived)} day={iso(new Date())} onClose={() => setCreate(false)} onSaved={(id) => { setCreate(false); setOpen(id); }} />}
    </>
  );
}

function BookSheet({ rooms, roomId, day, onClose, onSaved }: { rooms: Room[]; roomId?: string; day: string; onClose: () => void; onSaved: (id: string) => void }) {
  const refresh = useInvalidate();
  const [f, setF] = useState({ room_id: roomId ?? rooms[0]?.id ?? '', guest_name: '', guest_phone: '+998', document: '', guests: '1', check_in: day, check_out: add(day, 1), source: 'qongiroq', note: '' });
  const [error, setError] = useState('');
  const room = rooms.find((r) => r.id === f.room_id);
  const nights = Math.max(0, Math.round((Date.parse(f.check_out) - Date.parse(f.check_in)) / 86400000));
  const save = useMutation({
    mutationFn: () => post<{ id: string }>('/v1/hb/bookings', { room_id: f.room_id, guest_name: f.guest_name.trim(), guest_phone: /^\+998\d{9}$/.test(f.guest_phone) ? f.guest_phone : '',
      document: f.document.trim(), guests: Math.max(1, Math.round(num(f.guests) || 1)), check_in: f.check_in, check_out: f.check_out, source: f.source, note: f.note.trim() }),
    onSuccess: (r) => { refresh(); onSaved(r.id); }, onError: (e) => setError(errText(e)),
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <div className="sheet" onClick={onClose}>
      <form className="card order-sheet" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>Yangi bron</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        <div className="field"><label htmlFor="br">Xona</label>
          <select id="br" className="input" value={f.room_id} onChange={set('room_id')}>{rooms.map((r) => <option key={r.id} value={r.id}>{r.number} · {r.kind} · {som(r.price)}</option>)}</select></div>
        <div className="svc-two">
          <div className="field"><label htmlFor="bi">Kelish</label><input id="bi" type="date" className="input" value={f.check_in} onChange={set('check_in')} /></div>
          <div className="field"><label htmlFor="bo">Ketish</label><input id="bo" type="date" className="input" min={add(f.check_in, 1)} value={f.check_out} onChange={set('check_out')} /></div>
        </div>
        <div className="svc-two">
          <div className="field"><label htmlFor="bg">Mehmon</label><input id="bg" className="input" required value={f.guest_name} onChange={set('guest_name')} /></div>
          <div className="field"><label htmlFor="bp">Telefon</label><input id="bp" className="input num" inputMode="tel" value={f.guest_phone} onChange={set('guest_phone')} /></div>
        </div>
        <div className="svc-two">
          <div className="field"><label htmlFor="bd">Pasport</label><input id="bd" className="input" value={f.document} onChange={set('document')} /></div>
          <div className="field"><label htmlFor="bn">Mehmonlar soni</label><input id="bn" className="input num" inputMode="numeric" value={f.guests} onChange={set('guests')} /></div>
        </div>
        <div className="cats">{Object.entries({ qongiroq: "Qo'ng'iroq", keldi: "O'zi keldi", booking: 'Booking.com', telegram: 'Telegram', boshqa: 'Boshqa' }).map(([k, v]) => (
          <button key={k} type="button" className="btn chip" aria-pressed={f.source === k} onClick={() => setF({ ...f, source: k })}>{v}</button>
        ))}</div>
        {room && nights > 0 && <b className="num">{nights} kecha × {som(room.price)} = {som(nights * room.price)}</b>}
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn btn-primary" style={{ width: '100%' }} disabled={save.isPending || !f.guest_name.trim() || nights < 1 || !f.room_id}>{save.isPending ? 'Saqlanmoqda…' : 'Bron qilish'}</button>
      </form>
    </div>
  );
}

function BookingSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const refresh = useInvalidate();
  const q = useQuery({ queryKey: ['hb-one', id], queryFn: () => api<Booking>(`/v1/hb/bookings/${id}`) });
  const [amount, setAmount] = useState('');
  const [pay, setPay] = useState('naqd');
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [msg, setMsg] = useState('');
  useEffect(() => { setKey(crypto.randomUUID()); }, [amount, pay]);
  const b = q.data;
  useEffect(() => { if (b) setAmount(String(Math.max(b.total - b.paid, 0) || '')); }, [b?.paid, b?.total]);   // eslint-disable-line react-hooks/exhaustive-deps
  const status = useMutation({ mutationFn: (s: { status: Status; force?: boolean }) => post(`/v1/hb/bookings/${id}/status`, s),
    onSuccess: () => { setMsg(''); refresh(); }, onError: (e) => setMsg(errText(e)) });
  const payM = useMutation({ mutationFn: () => post(`/v1/hb/bookings/${id}/payments`, { amount: Math.round(num(amount)), payment_type: pay }, key),
    onSuccess: () => { setMsg(''); refresh(); }, onError: (e) => setMsg(errText(e)) });
  return (
    <div className="sheet" onClick={onClose}>
      <div className="card order-sheet proj-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>{b ? `№${b.number} · ${b.guest_name}` : '…'}</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        {b && (
          <>
            <small className="muted">{STATUS[b.status]} · xona {b.room} ({b.room_kind}) · {dm(b.check_in)} — {dm(b.check_out)}, {b.nights} kecha · {b.guests} kishi
              {b.guest_phone && <> · <a href={`tel:${b.guest_phone}`}>{b.guest_phone}</a></>}{b.document ? ` · ${b.document}` : ''}</small>
            <div className="proj-sum">
              <div><small>Jami</small><b className="num">{som(b.total)}</b></div>
              <div><small>To'langan</small><b className="num">{som(b.paid)}</b></div>
              <div><small>Qarz</small><b className={`num ${b.total > b.paid ? 'error' : ''}`}>{som(Math.max(b.total - b.paid, 0))}</b></div>
            </div>
            <div className="cats">
              {b.status === 'booked' && <button className="btn btn-success" onClick={() => status.mutate({ status: 'checked_in' })}><DoorOpen size={16} aria-hidden />Joylashtirish</button>}
              {b.status === 'checked_in' && <button className="btn btn-primary" onClick={() => status.mutate({ status: 'checked_out' })}><LogOut size={16} aria-hidden />Chiqarish</button>}
              {b.status === 'checked_in' && b.total > b.paid && <button className="btn btn-ghost" onClick={() => { if (confirm('Qarz bilan chiqarilsinmi?')) status.mutate({ status: 'checked_out', force: true }); }}>Qarz bilan chiqarish</button>}
              {b.status === 'booked' && <button className="btn btn-ghost" onClick={() => { if (confirm('Bron bekor qilinsinmi?')) status.mutate({ status: 'cancelled' }); }}>Bekor qilish</button>}
            </div>
            {b.status !== 'cancelled' && (
              <form className="proj-costform" onSubmit={(e) => { e.preventDefault(); payM.mutate(); }}>
                <div className="pays">{Object.entries(PAY).map(([k, v]) => <button key={k} type="button" className="btn chip" aria-pressed={pay === k} onClick={() => setPay(k)}>{v}</button>)}</div>
                <div className="proj-add">
                  <input className="input num" inputMode="numeric" style={{ maxWidth: 180 }} placeholder="Summa" value={amount} onChange={(e) => setAmount(e.target.value)} aria-label="To'lov summasi" />
                  <button className="btn btn-success" disabled={payM.isPending || !(num(amount) > 0)}>To'lov qabul qilish</button>
                </div>
              </form>
            )}
            {msg && <p className="error" role="alert">{msg}</p>}
            {b.payments.map((p) => (
              <div key={p.id} className={`row proj-line${p.cancelled ? ' off' : ''}`}><span>{PAY[p.payment_type]} <small className="muted">{new Date(p.created_at).toLocaleString('ru-RU')}</small></span><b className="num">{som(p.amount)}</b></div>
            ))}
          </>
        )}
      </div>
    </div>
  );
}

function Rooms() {
  const manage = useAuth((s) => s.can)('hotel.manage');
  const refresh = useInvalidate();
  const rooms = useQuery({ queryKey: ['hb-rooms'], queryFn: () => api<Room[]>('/v1/hb/rooms') });
  const [f, setF] = useState({ number: '', kind: 'Standart', beds: '2', price: '' });
  const [error, setError] = useState('');
  const addRoom = useMutation({ mutationFn: () => post('/v1/hb/rooms', { number: f.number.trim(), kind: f.kind.trim(), beds: Math.round(num(f.beds) || 2), price: Math.round(num(f.price)) }),
    onSuccess: () => { setF({ ...f, number: '' }); setError(''); refresh(); }, onError: (e) => setError(errText(e)) });
  const state = useMutation({ mutationFn: ({ id, s }: { id: string; s: State }) => api(`/v1/hb/rooms/${id}`, { method: 'PATCH', body: JSON.stringify({ state: s }) }), onSuccess: refresh });
  return (
    <div style={{ marginTop: 12 }}>
      <div className="proj-grid">
        {rooms.data?.filter((r) => !r.archived).map((r) => (
          <div key={r.id} className={`card proj-card${r.state !== 'clean' ? ' late' : ''}`}>
            <span className="row"><b>Xona {r.number}</b><span className={`badge ${r.guest ? 'badge-warn' : 'badge-ok'}`}>{r.guest ? 'Band' : "Bo'sh"}</span></span>
            <small className="muted">{r.kind} · {r.beds} o'rin · {som(r.price)} / kecha{r.guest ? ` · ${r.guest}` : ''}</small>
            <div className="cats">{(Object.keys(STATE) as State[]).map((s) => (
              <button key={s} className="btn chip" aria-pressed={r.state === s} disabled={state.isPending} onClick={() => state.mutate({ id: r.id, s })}>{STATE[s]}</button>
            ))}</div>
          </div>
        ))}
      </div>
      {manage && (
        <form className="card acc-newacc" onSubmit={(e) => { e.preventDefault(); addRoom.mutate(); }}>
          <b>Yangi xona</b>
          <div className="proj-add">
            <input className="input" style={{ maxWidth: 100 }} placeholder="Raqam" value={f.number} onChange={(e) => setF({ ...f, number: e.target.value })} aria-label="Xona raqami" />
            <input className="input" placeholder="Turi: Standart, Lyuks" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })} aria-label="Turi" />
            <input className="input num" style={{ maxWidth: 80 }} inputMode="numeric" placeholder="O'rin" value={f.beds} onChange={(e) => setF({ ...f, beds: e.target.value })} aria-label="O'rinlar" />
            <input className="input num" style={{ maxWidth: 150 }} inputMode="numeric" placeholder="Kecha narxi" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} aria-label="Narx" />
            <button className="btn btn-primary" disabled={addRoom.isPending || !f.number.trim() || f.price === ''}><Plus size={17} aria-hidden />Qo'shish</button>
          </div>
          {error && <p className="error" role="alert">{error}</p>}
        </form>
      )}
    </div>
  );
}
