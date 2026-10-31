import { useState } from 'react';
import { CalendarClock, Plus, Printer, Search, Trash2, Wrench, X } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { PaymentType, Product, SaleResult } from '@biznes/schemas';
import { ApiError, api, post } from '../../shared/api/client';
import { useAuth } from '../../shared/auth';
import { phoneFmt, qty, som } from '../../shared/format';
import { useTenant } from '../../shared/tenant';
import { Empty, Tabs } from '../../shared/ui/kit';
import { PAY_LABEL, ReceiptSheet, type ReceiptData } from '../shop/Sales';

// Xizmat ko'rsatish (016): navbat/bron (salon), ish buyurtmasi (ustaxona), ustalar va ularning daromadi.
type Status = 'booked' | 'in_progress' | 'ready' | 'done' | 'cancelled' | 'no_show';
interface Item { product_id: string; name: string; unit: string; qty: number; price: number; service: boolean; duration_min: number }
interface SvcOrder {
  id: string; number: number; kind: 'booking' | 'repair'; status: Status; start_at: string | null; end_at: string | null;
  item: string; problem: string; note: string; created_at: string; customer_id: string; customer_name: string;
  customer_phone: string | null; master_id: string | null; master_name: string | null; items: Item[];
}
interface Master { user_id: string; name: string; role: string; pct: number; active: boolean }

const LABEL: Record<Status, string> = {
  booked: 'Kutilmoqda', in_progress: 'Jarayonda', ready: 'Tayyor', done: "To'landi", cancelled: 'Bekor', no_show: 'Kelmadi',
};
const REPAIR_LABEL: Partial<Record<Status, string>> = { booked: 'Qabul qilindi', done: 'Topshirildi' };
const TONE: Record<Status, string> = {
  booked: 'badge-warn', in_progress: 'badge-warn', ready: 'badge-ok', done: '', cancelled: 'badge-bad', no_show: 'badge-bad',
};
// Vaqt — do'kon soat mintaqasida (qurilmanikida emas): navbat 10:00 hamma telefonda 10:00.
// Services() har chizishda do'kon sozlamasidan o'rnatadi.
let TZ = 'Asia/Tashkent';
const todayIso = () => new Date().toLocaleDateString('sv-SE', { timeZone: TZ });
const hm = (iso: string) => new Date(iso).toLocaleTimeString('uz-UZ', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: TZ });
const dayOf = (iso: string) => new Date(iso).toLocaleDateString('sv-SE', { timeZone: TZ });
// "2026-10-30" + "10:00" → "2026-10-30T10:00:00+05:00" (do'kon mintaqasining shu kundagi siljishi)
function toIso(date: string, time: string): string {
  const name = new Intl.DateTimeFormat('en-US', { timeZone: TZ, timeZoneName: 'longOffset' })
    .formatToParts(new Date(`${date}T12:00:00Z`)).find((p) => p.type === 'timeZoneName')?.value ?? 'GMT';
  const off = name === 'GMT' ? '+00:00' : name.replace('GMT', '');
  return `${date}T${time}:00${off}`;
}
const sumOf = (items: Item[]) => items.reduce((s, i) => s + Math.round(i.qty * i.price), 0);
const useMasters = () => useQuery({ queryKey: ['svc-masters'], queryFn: () => api<Master[]>('/v1/svc/masters') });

export function Services() {
  const can = useAuth((s) => s.can);
  TZ = useTenant().data?.timezone ?? 'Asia/Tashkent';
  const [tab, setTab] = useState<'booking' | 'repair' | 'masters'>(
    location.hash.includes('tab=repair') ? 'repair' : location.hash.includes('tab=masters') ? 'masters' : 'booking');
  return (
    <>
      <Tabs value={tab} onChange={setTab} items={[
        { id: 'booking', label: 'Navbat' }, { id: 'repair', label: 'Ish buyurtmalari' },
        ...(can('service.manage') ? [{ id: 'masters' as const, label: 'Ustalar' }] : []),
      ]} />
      <div style={{ marginTop: 12 }}>
        {tab === 'booking' ? <Bookings /> : tab === 'repair' ? <Repairs /> : <Masters />}
      </div>
    </>
  );
}

// ---- navbat: kun bo'yicha, usta ustunlari
function Bookings() {
  const [day, setDay] = useState(todayIso());
  const [edit, setEdit] = useState<SvcOrder | 'new' | null>(null);
  const masters = useMasters();
  const q = useQuery({ queryKey: ['svc', 'booking', day], queryFn: () => api<SvcOrder[]>(`/v1/svc/orders?kind=booking&day=${day}`), refetchInterval: 30_000 });
  const active = (masters.data ?? []).filter((m) => m.active);
  const cols = [...active.map((m) => ({ id: m.user_id as string | null, name: m.name })), { id: null, name: 'Usta tanlanmagan' }]
    .filter((c) => c.id !== null || (q.data ?? []).some((o) => !o.master_id));
  const live = (q.data ?? []).filter((o) => o.status !== 'cancelled' && o.status !== 'no_show');
  return (
    <>
      <div className="toolbar" style={{ marginBottom: 12 }}>
        <input type="date" className="input" aria-label="Kun" value={day} onChange={(e) => e.target.value && setDay(e.target.value)} style={{ maxWidth: 170 }} />
        <span className="muted" style={{ flex: 1 }}>{live.length} ta navbat · <b className="num">{som(live.reduce((s, o) => s + sumOf(o.items), 0))}</b></span>
        <button className="btn btn-primary" onClick={() => setEdit('new')}><Plus size={18} aria-hidden />Navbat</button>
      </div>
      {masters.data && active.length === 0 && <p className="banner">Ustalar yo'q: Ustalar yorlig'ida foydalanuvchini usta qiling (rol "Usta").</p>}
      {q.data && q.data.length === 0 && <Empty icon={CalendarClock} title="Bu kunga navbat yo'q">"Navbat" tugmasi bilan mijozni yozing.</Empty>}
      <div className="svc-cols">
        {cols.map((c) => {
          const list = (q.data ?? []).filter((o) => o.master_id === c.id);
          if (!list.length && c.id === null) return null;
          return (
            <section key={c.id ?? 'none'} className="svc-col">
              <h3>{c.name} <small className="muted">{list.filter((o) => o.status !== 'cancelled' && o.status !== 'no_show').length}</small></h3>
              {list.map((o) => <OrderCard key={o.id} o={o} onOpen={() => setEdit(o)} />)}
              {!list.length && <p className="muted" style={{ fontSize: 13 }}>Bo'sh</p>}
            </section>
          );
        })}
      </div>
      {edit && <OrderSheet kind="booking" order={edit === 'new' ? null : edit} day={day} onClose={() => setEdit(null)} />}
    </>
  );
}

// ---- ish buyurtmalari: holat bo'yicha ustunlar
function Repairs() {
  const [edit, setEdit] = useState<SvcOrder | 'new' | null>(null);
  const q = useQuery({ queryKey: ['svc', 'repair'], queryFn: () => api<SvcOrder[]>('/v1/svc/orders?kind=repair'), refetchInterval: 30_000 });
  const groups: [string, Status[]][] = [['Qabul qilindi', ['booked']], ['Jarayonda', ['in_progress']], ['Tayyor', ['ready']], ['Topshirildi (7 kun)', ['done', 'cancelled']]];
  return (
    <>
      <div className="toolbar" style={{ marginBottom: 12 }}>
        <span className="muted" style={{ flex: 1 }}>Ishda: <b className="num">{(q.data ?? []).filter((o) => ['booked', 'in_progress', 'ready'].includes(o.status)).length}</b></span>
        <button className="btn btn-primary" onClick={() => setEdit('new')}><Plus size={18} aria-hidden />Qabul qilish</button>
      </div>
      {q.data && q.data.length === 0 && <Empty icon={Wrench} title="Ish buyurtmasi yo'q">Mijoz narsasini olib kelsa, "Qabul qilish" ni bosing.</Empty>}
      <div className="svc-cols">
        {groups.map(([title, st]) => {
          const list = (q.data ?? []).filter((o) => st.includes(o.status));
          return (
            <section key={title} className="svc-col">
              <h3>{title} <small className="muted">{list.length}</small></h3>
              {list.map((o) => <OrderCard key={o.id} o={o} onOpen={() => setEdit(o)} />)}
            </section>
          );
        })}
      </div>
      {edit && <OrderSheet kind="repair" order={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
    </>
  );
}

function OrderCard({ o, onOpen }: { o: SvcOrder; onOpen: () => void }) {
  const label = (o.kind === 'repair' && REPAIR_LABEL[o.status]) || LABEL[o.status];
  return (
    <button className={`card svc-card s-${o.status}`} onClick={onOpen}>
      <span className="row">
        <b>{o.kind === 'booking' && o.start_at ? `${hm(o.start_at)}–${hm(o.end_at!)}` : `№${o.number} · ${o.item || 'Buyurtma'}`}</b>
        <span className={`badge ${TONE[o.status]}`}>{label}</span>
      </span>
      <span>{o.customer_name}{o.customer_phone ? <small className="muted num"> {phoneFmt(o.customer_phone)}</small> : null}</span>
      <small className="muted">{o.items.map((i) => i.name).join(', ') || o.problem || '—'}</small>
      {o.kind === 'repair' && o.master_name && <small className="muted">Usta: {o.master_name}</small>}
      {o.items.length > 0 && <b className="num">{som(sumOf(o.items))}</b>}
    </button>
  );
}

// ---- yaratish/tahrirlash, holat, to'lov
function OrderSheet({ kind, order, day, onClose }: { kind: 'booking' | 'repair'; order: SvcOrder | null; day?: string; onClose: () => void }) {
  const qc = useQueryClient();
  const masters = useMasters();
  const tenant = useTenant();
  const user = useAuth((s) => s.user);
  const closed = order ? ['done', 'cancelled', 'no_show'].includes(order.status) : false;
  const [name, setName] = useState(order?.customer_name ?? '');
  const [phone, setPhone] = useState(order?.customer_phone ?? '+998');
  const [master, setMaster] = useState(order?.master_id ?? '');
  const [date, setDate] = useState(order?.start_at ? dayOf(order.start_at) : day ?? todayIso());
  const [time, setTime] = useState(order?.start_at ? hm(order.start_at) : '10:00');
  const [itemName, setItemName] = useState(order?.item ?? '');
  const [problem, setProblem] = useState(order?.problem ?? '');
  const [items, setItems] = useState<Item[]>(order?.items ?? []);
  const [paying, setPaying] = useState(false);
  const [receipt, setReceipt] = useState<ReceiptData | null>(null);
  const [error, setError] = useState('');
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['svc'] }); };
  const fail = (e: unknown) => setError(e instanceof ApiError ? e.message : "Aloqa yo'q");
  const duration = Math.max(15, items.reduce((s, i) => s + i.duration_min * i.qty, 0));

  const save = useMutation({
    mutationFn: async () => {
      const body = {
        ...(order ? {} : { kind }),
        customer: order && order.customer_name === name.trim() ? { id: order.customer_id }
          : { name: name.trim(), ...(/^\+998\d{9}$/.test(phone.replace(/\s/g, '')) ? { phone: phone.replace(/\s/g, '') } : {}) },
        master_id: master || null,
        ...(kind === 'booking' ? { start_at: toIso(date, time) } : { item: itemName.trim(), problem: problem.trim() }),
        items: items.map((i) => ({ product_id: i.product_id, qty: i.qty })),
      };
      return order ? api(`/v1/svc/orders/${order.id}`, { method: 'PATCH', body: JSON.stringify(body) }) : post('/v1/svc/orders', body);
    },
    onSuccess: () => { refresh(); onClose(); }, onError: fail,
  });
  const status = useMutation({
    mutationFn: (s: Status) => post(`/v1/svc/orders/${order!.id}/status`, { status: s }),
    onSuccess: () => { refresh(); onClose(); }, onError: fail,
  });

  if (receipt) return <ReceiptSheet r={receipt} onClose={onClose} />;
  return (
    <div className="sheet" onClick={onClose}>
      <form className="card order-sheet" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>
          {order ? `${kind === 'booking' ? 'Navbat' : 'Ish buyurtmasi'} №${order.number}` : kind === 'booking' ? 'Yangi navbat' : 'Qabul qilish'}</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        <fieldset disabled={closed} style={{ border: 0, padding: 0, margin: 0 }}>
          <div className="svc-two">
            <div className="field"><label htmlFor="sn">Mijoz</label><input id="sn" className="input" required value={name} onChange={(e) => setName(e.target.value)} /></div>
            <div className="field"><label htmlFor="sp">Telefon</label><input id="sp" className="input" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} /></div>
          </div>
          {kind === 'repair' && (
            <>
              <div className="field"><label htmlFor="si">Nima qabul qilindi</label><input id="si" className="input" placeholder="masalan: Samsung A52, kumush" value={itemName} onChange={(e) => setItemName(e.target.value)} /></div>
              <div className="field"><label htmlFor="sr">Muammo</label><textarea id="sr" className="input" rows={2} value={problem} onChange={(e) => setProblem(e.target.value)} /></div>
            </>
          )}
          <div className="svc-two">
            <div className="field"><label htmlFor="sm">Usta</label>
              <select id="sm" className="input" value={master} onChange={(e) => setMaster(e.target.value)}>
                <option value="">— tanlanmagan —</option>
                {(masters.data ?? []).filter((m) => m.active || m.user_id === master).map((m) => <option key={m.user_id} value={m.user_id}>{m.name}</option>)}
              </select></div>
            {kind === 'booking' && (
              <div className="field"><label htmlFor="st">Vaqt <small className="muted">({duration} daq)</small></label>
                <span className="toolbar" style={{ margin: 0 }}>
                  <input type="date" className="input" aria-label="Sana" value={date} onChange={(e) => setDate(e.target.value)} />
                  <input id="st" type="time" className="input" step={300} value={time} onChange={(e) => setTime(e.target.value)} />
                </span></div>
            )}
          </div>
          <ItemsEditor items={items} onChange={setItems} />
        </fieldset>
        <div className="total"><span>Jami</span><span className="num">{som(sumOf(items))}</span></div>
        {error && <p className="error" role="alert">{error}</p>}
        {!closed && (
          <div className="toolbar">
            <button className="btn btn-primary" disabled={save.isPending || !name.trim()}>{save.isPending ? 'Saqlanmoqda…' : 'Saqlash'}</button>
            {order?.status === 'booked' && <button type="button" className="btn" onClick={() => status.mutate('in_progress')}>{kind === 'booking' ? 'Keldi' : 'Boshlash'}</button>}
            {order?.status === 'in_progress' && kind === 'repair' && <button type="button" className="btn" onClick={() => status.mutate('ready')}>Tayyor</button>}
            {order && items.length > 0 && <button type="button" className="btn btn-success" onClick={() => setPaying(true)}>{kind === 'repair' ? 'Topshirish' : "To'lov"}</button>}
            {order?.status === 'booked' && kind === 'booking' && <button type="button" className="btn btn-ghost" onClick={() => status.mutate('no_show')}>Kelmadi</button>}
            {order && <button type="button" className="btn btn-ghost" onClick={() => { if (confirm('Bekor qilinsinmi?')) status.mutate('cancelled'); }}>Bekor</button>}
            {order && kind === 'repair' && <button type="button" className="btn btn-ghost" onClick={() => window.print()}><Printer size={17} aria-hidden />Varaqa</button>}
          </div>
        )}
        {order && kind === 'repair' && (
          // Qabul varaqasi (chop etish uchun): mijozga beriladi
          <div className="receipt svc-slip" aria-hidden>
            <div className="receipt-head"><b>{tenant.data?.name}</b><span>Qabul varaqasi №{order.number}</span>
              <span>{new Date(order.created_at).toLocaleString('uz-UZ')}</span></div>
            <dl><dt>Mijoz</dt><dd>{order.customer_name} {order.customer_phone ? phoneFmt(order.customer_phone) : ''}</dd>
              <dt>Qabul qilindi</dt><dd>{order.item}</dd><dt>Muammo</dt><dd>{order.problem}</dd>
              {order.master_name && <><dt>Usta</dt><dd>{order.master_name}</dd></>}</dl>
          </div>
        )}
        {paying && order && <PaySheet order={order} total={sumOf(items)} onClose={() => setPaying(false)}
          onPaid={(r) => { refresh(); setPaying(false); setReceipt({ ...r, cashier_name: user?.name, tenant_name: tenant.data?.name ?? '',
            items: items.map((i) => ({ name: i.name, unit: i.unit, qty: i.qty, price: i.price, amount: Math.round(i.qty * i.price) })) }); }} />}
      </form>
    </div>
  );
}

// Xizmat va ehtiyot qismlar: qidirib qo'shish, miqdor
function ItemsEditor({ items, onChange }: { items: Item[]; onChange: (i: Item[]) => void }) {
  const [q, setQ] = useState('');
  const found = useQuery({ queryKey: ['products', 'svc', q], enabled: q.trim().length >= 1,
    queryFn: () => api<{ items: Product[] }>(`/v1/products?sellable=1&limit=10&q=${encodeURIComponent(q.trim())}`) });
  const add = (p: Product) => {
    if (!items.some((i) => i.product_id === p.id)) {
      onChange([...items, { product_id: p.id, name: p.name, unit: p.unit, qty: 1, price: p.sell_price,
        service: p.track_stock === false, duration_min: p.duration_min ?? 0 }]);
    }
    setQ('');
  };
  return (
    <div className="field">
      <span className="muted" style={{ fontSize: 13 }}>Xizmatlar va qismlar</span>
      {items.map((i, n) => (
        <div key={i.product_id} className="recipe-line" style={{ gridTemplateColumns: '1fr 70px auto auto' }}>
          <span>{i.name} <small className="muted num">{som(i.price)}{i.duration_min ? ` · ${i.duration_min} daq` : ''}{!i.service ? ' · qism' : ''}</small></span>
          <input className="input" inputMode="decimal" aria-label={`${i.name} soni`} value={qty(i.qty)}
            onChange={(e) => { const v = Number(e.target.value.replace(',', '.')); if (v > 0) onChange(items.map((x, j) => (j === n ? { ...x, qty: v } : x))); }} />
          <b className="num">{som(Math.round(i.qty * i.price))}</b>
          <button type="button" className="btn btn-ghost btn-icon" aria-label={`${i.name} ni olib tashlash`} onClick={() => onChange(items.filter((_, j) => j !== n))}><Trash2 size={16} /></button>
        </div>
      ))}
      <label className="search"><Search size={17} aria-hidden />
        <input className="input" placeholder="Xizmat yoki qism qo'shish" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Xizmat qidirish" /></label>
      {found.data && q.trim() && (
        <div className="cats" style={{ margin: '6px 0 0' }}>
          {found.data.items.map((p) => <button type="button" key={p.id} className="btn chip" onClick={() => add(p)}>{p.name} <small className="muted">{som(p.sell_price)}</small></button>)}
        </div>
      )}
    </div>
  );
}

const PAYS: PaymentType[] = ['naqd', 'karta', 'click_payme', 'nasiya'];
function PaySheet({ order, total, onClose, onPaid }: {
  order: SvcOrder; total: number; onClose: () => void; onPaid: (r: Omit<ReceiptData, 'items' | 'tenant_name'>) => void;
}) {
  const [pay, setPay] = useState<PaymentType>('naqd');
  const [discount, setDiscount] = useState('');
  const [error, setError] = useState('');
  const [key] = useState(() => crypto.randomUUID());
  const disc = Math.max(0, Math.round(Number(discount.replace(/\s/g, '')) || 0));
  const go = useMutation({
    mutationFn: () => post<SaleResult>(`/v1/svc/orders/${order.id}/pay`, { payment_type: pay, ...(disc ? { discount: disc } : {}) }, key),
    onSuccess: (r) => onPaid({ id: r.id, created_at: r.created_at, payment_type: pay, customer_name: order.customer_name,
      discount: r.discount ?? disc, total: r.total, due_date: r.due_date }),
    onError: (e) => setError(e instanceof ApiError ? e.message : "Aloqa yo'q: qayta bosing — ikki marta yozilmaydi"),
  });
  return (
    <div className="sheet" onClick={(e) => { e.stopPropagation(); onClose(); }}>
      <div className="card" onClick={(e) => e.stopPropagation()}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>To'lov — {order.customer_name}</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        <div className="pays" role="group" aria-label="To'lov turi">
          {PAYS.map((p) => <button type="button" key={p} className="btn chip" aria-pressed={pay === p} onClick={() => setPay(p)}>{PAY_LABEL[p]}</button>)}
        </div>
        <div className="field"><label htmlFor="sd">Chegirma (so'm)</label>
          <input id="sd" className="input" inputMode="numeric" placeholder="0" value={discount} onChange={(e) => setDiscount(e.target.value)} /></div>
        <div className="total"><span>To'lanadi</span><span className="num">{som(total - Math.min(disc, total))}</span></div>
        {pay === 'nasiya' && <p className="muted">Qarz mijoz nomiga yoziladi: {order.customer_name}.</p>}
        {error && <p className="error" role="alert">{error}</p>}
        <button type="button" className="btn btn-success sell" disabled={go.isPending} onClick={() => go.mutate()}>
          <span>{go.isPending ? 'Saqlanmoqda…' : "To'lov qabul qilindi"}</span><span className="num">{som(total - Math.min(disc, total))}</span></button>
      </div>
    </div>
  );
}

// ---- ustalar: kim usta, ulushi, oylik daromadi
function Masters() {
  const qc = useQueryClient();
  const masters = useMasters();
  const users = useQuery({ queryKey: ['users'], queryFn: () => api<{ id: string; name: string; role: string; status: string }[]>('/v1/users') });
  const month = todayIso().slice(0, 7);
  const from = `${month}-01`;
  const report = useQuery({ queryKey: ['svc-report', month], queryFn: () =>
    api<{ user_id: string; name: string; pct: number; orders: number; services: number; earning: number }[]>(`/v1/svc/masters/report?from=${from}&to=${todayIso()}`) });
  const [msg, setMsg] = useState('');
  const save = useMutation({
    mutationFn: (b: { user_id: string; pct?: number; active?: boolean }) => post('/v1/svc/masters', b),
    onSuccess: () => { setMsg(''); for (const k of ['svc-masters', 'svc-report']) void qc.invalidateQueries({ queryKey: [k] }); },
    onError: (e) => setMsg(e instanceof ApiError ? e.message : 'Xato'),
  });
  const isMaster = new Set((masters.data ?? []).map((m) => m.user_id));
  const candidates = (users.data ?? []).filter((u) => u.status === 'active' && !isMaster.has(u.id));
  return (
    <>
      <div className="card" style={{ marginBottom: 12 }}>
        <h2 className="h2" style={{ marginTop: 0 }}>Ustalar va ulushi</h2>
        {(masters.data ?? []).map((m) => (
          <div key={m.user_id} className="row" style={{ padding: '8px 0', borderBottom: '1px solid var(--line)', gap: 8 }}>
            <span style={{ flex: 1 }}><b>{m.name}</b>{!m.active && <small className="muted"> · faol emas</small>}</span>
            <label className="row" style={{ gap: 6 }}><small className="muted">Ulush %</small>
              <input className="input" type="number" min={0} max={100} defaultValue={m.pct} style={{ width: 80 }}
                onBlur={(e) => Number(e.target.value) !== m.pct && save.mutate({ user_id: m.user_id, pct: Number(e.target.value) })} /></label>
            <button className="btn btn-ghost" onClick={() => save.mutate({ user_id: m.user_id, active: !m.active })}>{m.active ? "O'chirish" : 'Yoqish'}</button>
          </div>
        ))}
        {candidates.length > 0 && (
          <div className="cats" style={{ marginTop: 10 }}>
            <span className="muted" style={{ alignSelf: 'center' }}>Usta qilish:</span>
            {candidates.map((u) => <button key={u.id} className="btn chip" onClick={() => save.mutate({ user_id: u.id, pct: 40 })}><Plus size={14} aria-hidden />{u.name}</button>)}
          </div>
        )}
        <p className="muted" style={{ fontSize: 13 }}>Yangi usta: Sozlamalar → Foydalanuvchilar → rol "Usta", keyin shu yerda ulushini belgilang.</p>
        {msg && <p className="error">{msg}</p>}
      </div>
      <div className="card">
        <h2 className="h2" style={{ marginTop: 0 }}>Shu oy daromadi</h2>
        {(report.data ?? []).length === 0 && <p className="muted">Hali yopilgan buyurtma yo'q.</p>}
        {report.data?.map((r) => (
          <div key={r.user_id} className="row" style={{ padding: '8px 0', borderBottom: '1px solid var(--line)' }}>
            <span style={{ flex: 1 }}><b>{r.name}</b><br /><small className="muted">{r.orders} ta buyurtma · xizmatlar {som(r.services)} · {r.pct}%</small></span>
            <b className="num">{som(r.earning)}</b>
          </div>
        ))}
      </div>
    </>
  );
}

