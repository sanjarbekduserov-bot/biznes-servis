import { useMemo, useState } from 'react';
import { AlertTriangle, PackageCheck, Plus, Printer, Search, Trash2, X } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { PaymentType, Product, SaleResult } from '@biznes/schemas';
import { ApiError, api, post } from '../../shared/api/client';
import { useAuth } from '../../shared/auth';
import { phoneFmt, qty, som } from '../../shared/format';
import { useTenant } from '../../shared/tenant';
import { Empty, Tabs } from '../../shared/ui/kit';
import { PAY_LABEL, ReceiptSheet, type ReceiptData } from '../shop/Sales';

// Ulgurji savdo (017): buyurtmalar (agent → yig'ish → yetkazish), mijozlar (narx turi, qarz limiti), narx turlari.
type Status = 'new' | 'packing' | 'delivered' | 'cancelled';
interface Line { product_id: string; name: string; unit: string; qty: number; price: number; stock?: number }
interface WsOrder {
  id: string; number: number; status: Status; deliver_on: string | null; address: string; note: string; created_at: string;
  customer_id: string; customer_name: string; customer_phone: string | null; price_list_name: string | null;
  credit_limit: number | null; balance: number; agent_name: string; total: number; items: Line[];
}
interface Customer { id: string; name: string; phone: string | null; price_list_id: string | null; price_list_name: string | null; credit_limit: number | null; balance: number }
interface PriceList { id: string; name: string; items: number; customers: number }

const LABEL: Record<Status, string> = { new: 'Yangi', packing: "Yig'ilmoqda", delivered: 'Yetkazildi', cancelled: 'Bekor' };
const sumOf = (l: Line[]) => l.reduce((s, i) => s + Math.round(i.qty * i.price), 0);
const dmy = (d: string) => d.split('-').reverse().join('.');
const overLimit = (o: { credit_limit: number | null; balance: number }, add: number) => o.credit_limit !== null && o.balance + add > o.credit_limit;

export function Wholesale() {
  const can = useAuth((s) => s.can);
  const [tab, setTab] = useState<'orders' | 'customers' | 'lists'>(
    location.hash.includes('tab=customers') ? 'customers' : location.hash.includes('tab=lists') ? 'lists' : 'orders');
  return (
    <>
      <Tabs value={tab} onChange={setTab} items={[
        { id: 'orders', label: 'Buyurtmalar' }, { id: 'customers', label: 'Mijozlar' },
        ...(can('wholesale.manage') ? [{ id: 'lists' as const, label: 'Narx turlari' }] : []),
      ]} />
      <div style={{ marginTop: 12 }}>{tab === 'orders' ? <Orders /> : tab === 'customers' ? <Customers /> : <PriceLists />}</div>
    </>
  );
}

// ---- buyurtmalar
function Orders() {
  const [edit, setEdit] = useState<WsOrder | 'new' | null>(null);
  const q = useQuery({ queryKey: ['ws-orders'], queryFn: () => api<WsOrder[]>('/v1/ws/orders'), refetchInterval: 30_000 });
  const groups: [string, Status[]][] = [['Yangi', ['new']], ["Yig'ilmoqda", ['packing']], ['Yetkazildi (7 kun)', ['delivered', 'cancelled']]];
  const open = (q.data ?? []).filter((o) => o.status === 'new' || o.status === 'packing');
  return (
    <>
      <div className="toolbar" style={{ marginBottom: 12 }}>
        <span className="muted" style={{ flex: 1 }}>Ochiq: <b className="num">{open.length}</b> · <b className="num">{som(open.reduce((s, o) => s + o.total, 0))}</b></span>
        <button className="btn btn-primary" onClick={() => setEdit('new')}><Plus size={18} aria-hidden />Buyurtma</button>
      </div>
      {q.data && q.data.length === 0 && <Empty icon={PackageCheck} title="Buyurtma yo'q">Agent yoki siz "Buyurtma" bilan mijoz buyurtmasini yozasiz.</Empty>}
      <div className="svc-cols">
        {groups.map(([title, st]) => {
          const list = (q.data ?? []).filter((o) => st.includes(o.status));
          return (
            <section key={title} className="svc-col">
              <h3>{title} <small className="muted">{list.length}</small></h3>
              {list.map((o) => (
                <button key={o.id} className={`card svc-card s-${o.status === 'packing' ? 'in_progress' : o.status}`} onClick={() => setEdit(o)}>
                  <span className="row"><b>№{o.number} · {o.customer_name}</b><span className={`badge ${o.status === 'delivered' ? 'badge-ok' : o.status === 'cancelled' ? 'badge-bad' : 'badge-warn'}`}>{LABEL[o.status]}</span></span>
                  <small className="muted">{[o.deliver_on && `yetkazish ${dmy(o.deliver_on)}`, o.address, o.agent_name].filter(Boolean).join(' · ')}</small>
                  <small className="muted">{o.items.length} xil tovar{o.price_list_name ? ` · ${o.price_list_name}` : ''}</small>
                  <span className="row"><b className="num">{som(o.total)}</b>
                    {(o.status === 'new' || o.status === 'packing') && overLimit(o, o.total) && <small className="error"><AlertTriangle size={13} aria-hidden /> limit</small>}</span>
                </button>
              ))}
            </section>
          );
        })}
      </div>
      {edit && <OrderSheet order={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
    </>
  );
}

function OrderSheet({ order, onClose }: { order: WsOrder | null; onClose: () => void }) {
  const qc = useQueryClient();
  const can = useAuth((s) => s.can);
  const tenant = useTenant();
  const user = useAuth((s) => s.user);
  const closed = order ? order.status === 'delivered' || order.status === 'cancelled' : false;
  const [cust, setCust] = useState<{ id?: string; name: string; phone?: string; price_list_id?: string | null } | null>(
    order ? { id: order.customer_id, name: order.customer_name } : null);
  const [deliverOn, setDeliverOn] = useState(order?.deliver_on ?? '');
  const [address, setAddress] = useState(order?.address ?? '');
  const [note, setNote] = useState(order?.note ?? '');
  const [lines, setLines] = useState<Line[]>(order?.items ?? []);
  const [paying, setPaying] = useState(false);
  const [receipt, setReceipt] = useState<ReceiptData | null>(null);
  const [error, setError] = useState('');
  // Yangi mijoz narx turi: narxlarni ko'rsatish uchun (saqlashda server o'zi qo'yadi)
  const listPrices = useQuery({
    queryKey: ['ws-prices', cust?.price_list_id ?? ''], enabled: Boolean(cust?.price_list_id),
    queryFn: async () => new Map((await api<{ product_id: string; price: number | null }[]>(`/v1/ws/price-lists/${cust!.price_list_id}/prices`))
      .filter((x) => x.price !== null).map((x) => [x.product_id, x.price!])),
  });
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['ws-orders'] }); void qc.invalidateQueries({ queryKey: ['ws-customers'] }); };
  const fail = (e: unknown) => setError(e instanceof ApiError ? e.message : "Aloqa yo'q");
  const save = useMutation({
    mutationFn: () => {
      const body = {
        customer: cust!.id ? { id: cust!.id } : { name: cust!.name.trim(), ...(cust!.phone ? { phone: cust!.phone } : {}) },
        deliver_on: deliverOn || null, address: address.trim(), note: note.trim(),
        items: lines.map((l) => ({ product_id: l.product_id, qty: l.qty })),
      };
      return order ? api(`/v1/ws/orders/${order.id}`, { method: 'PATCH', body: JSON.stringify(body) }) : post('/v1/ws/orders', body);
    },
    onSuccess: () => { refresh(); onClose(); }, onError: fail,
  });
  const status = useMutation({
    mutationFn: (s: 'packing' | 'cancelled') => post(`/v1/ws/orders/${order!.id}/status`, { status: s }),
    onSuccess: () => { refresh(); onClose(); }, onError: fail,
  });

  if (receipt) return <ReceiptSheet r={receipt} onClose={onClose} />;
  const total = sumOf(lines);
  const short = lines.filter((l) => l.stock !== undefined && l.qty > l.stock);
  return (
    <div className="sheet" onClick={onClose}>
      <form className="card order-sheet" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); if (cust) save.mutate(); }}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>{order ? `Buyurtma №${order.number}` : 'Yangi buyurtma'}
          {order && <small className="muted" style={{ fontWeight: 400 }}> · {order.agent_name}</small>}</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        <fieldset disabled={closed} style={{ border: 0, padding: 0, margin: 0 }}>
          <CustomerPicker value={cust} onChange={setCust} />
          {order && <p className="muted" style={{ margin: '4px 0 8px', fontSize: 13 }}>
            {order.price_list_name ? `Narx turi: ${order.price_list_name}` : 'Chakana narx'} · qarzi {som(order.balance)}
            {order.credit_limit !== null ? ` · limit ${som(order.credit_limit)}` : ''}</p>}
          <div className="svc-two">
            <div className="field"><label htmlFor="wd">Yetkazish sanasi</label><input id="wd" type="date" className="input" value={deliverOn} onChange={(e) => setDeliverOn(e.target.value)} /></div>
            <div className="field"><label htmlFor="wa">Manzil</label><input id="wa" className="input" value={address} onChange={(e) => setAddress(e.target.value)} /></div>
          </div>
          <LinesEditor lines={lines} onChange={setLines} priceOf={(p) => listPrices.data?.get(p.id) ?? p.sell_price} />
          <div className="field"><label htmlFor="wn">Izoh</label><input id="wn" className="input" value={note} onChange={(e) => setNote(e.target.value)} /></div>
        </fieldset>
        <div className="total"><span>Jami</span><span className="num">{som(total)}</span></div>
        {short.length > 0 && !closed && <p className="banner">Omborda yetmaydi: {short.map((l) => `${l.name} (${qty(l.stock!)})`).join(', ')}</p>}
        {order && !closed && overLimit(order, total) && <p className="banner">Nasiyaga berilsa qarz limitdan oshadi: faqat naqd/karta.</p>}
        {error && <p className="error" role="alert">{error}</p>}
        {!closed && (
          <div className="toolbar">
            <button className="btn btn-primary" disabled={save.isPending || !cust || lines.length === 0}>{save.isPending ? 'Saqlanmoqda…' : 'Saqlash'}</button>
            {order?.status === 'new' && <button type="button" className="btn" onClick={() => status.mutate('packing')}>Yig'ishga</button>}
            {order && can('sale.create') && <button type="button" className="btn btn-success" onClick={() => setPaying(true)}>Yetkazildi</button>}
            {order && <button type="button" className="btn btn-ghost" onClick={() => window.print()}><Printer size={17} aria-hidden />Yuk xati</button>}
            {order && <button type="button" className="btn btn-ghost" onClick={() => { if (confirm('Buyurtma bekor qilinsinmi?')) status.mutate('cancelled'); }}>Bekor</button>}
          </div>
        )}
        {order && (
          // Yuk xati (chop etish uchun): yetkazib beruvchi va mijoz imzosi bilan
          <div className="receipt svc-slip" aria-hidden>
            <div className="receipt-head"><b>{tenant.data?.name}</b><span>Yuk xati №{order.number}</span>
              <span>{order.deliver_on ? dmy(order.deliver_on) : new Date().toLocaleDateString('uz-UZ')}</span></div>
            <dl><dt>Mijoz</dt><dd>{order.customer_name} {order.customer_phone ? phoneFmt(order.customer_phone) : ''}</dd>
              {order.address && <><dt>Manzil</dt><dd>{order.address}</dd></>}</dl>
            <table><tbody>{order.items.map((i) => <tr key={i.product_id}><td>{i.name}<br /><small>{qty(i.qty)} {i.unit} × {som(i.price)}</small></td>
              <td className="r num">{som(Math.round(i.qty * i.price))}</td></tr>)}</tbody></table>
            <dl><dt><b>Jami</b></dt><dd className="num"><b>{som(order.total)}</b></dd></dl>
            <p className="receipt-note">Topshirdi: ____________ Qabul qildi: ____________</p>
          </div>
        )}
        {paying && order && <DeliverSheet order={{ ...order, total }} onClose={() => setPaying(false)}
          onDone={(r) => { refresh(); setPaying(false); setReceipt({ ...r, tenant_name: tenant.data?.name ?? '', cashier_name: user?.name,
            items: lines.map((l) => ({ name: l.name, unit: l.unit, qty: l.qty, price: l.price, amount: Math.round(l.qty * l.price) })) }); }} />}
      </form>
    </div>
  );
}

// Mijoz: mavjudlardan qidirish yoki yangi ism
function CustomerPicker({ value, onChange }: {
  value: { id?: string; name: string; price_list_id?: string | null } | null;
  onChange: (c: { id?: string; name: string; phone?: string; price_list_id?: string | null } | null) => void;
}) {
  const [q, setQ] = useState('');
  const found = useQuery({ queryKey: ['ws-customers', q], enabled: q.trim().length >= 2,
    queryFn: () => api<Customer[]>(`/v1/ws/customers?q=${encodeURIComponent(q.trim())}`) });
  if (value) {
    return (
      <div className="field"><span className="muted" style={{ fontSize: 13 }}>Mijoz</span>
        <span className="row" style={{ justifyContent: 'flex-start', gap: 8 }}><b>{value.name}</b>
          <button type="button" className="btn btn-ghost" onClick={() => onChange(null)}>O'zgartirish</button></span></div>
    );
  }
  return (
    <div className="field"><label htmlFor="wc">Mijoz</label>
      <label className="search"><Search size={17} aria-hidden /><input id="wc" className="input" placeholder="Ism yoki telefon" value={q} onChange={(e) => setQ(e.target.value)} /></label>
      {q.trim().length >= 2 && (
        <div className="cats" style={{ margin: '6px 0 0' }}>
          {found.data?.map((c) => <button type="button" key={c.id} className="btn chip" onClick={() => onChange({ id: c.id, name: c.name, price_list_id: c.price_list_id })}>
            {c.name} {c.price_list_name && <small className="muted">· {c.price_list_name}</small>}</button>)}
          <button type="button" className="btn chip" onClick={() => onChange({ name: q.trim() })}><Plus size={14} aria-hidden />Yangi: {q.trim()}</button>
        </div>
      )}
    </div>
  );
}

function LinesEditor({ lines, onChange, priceOf }: { lines: Line[]; onChange: (l: Line[]) => void; priceOf: (p: Product) => number }) {
  const [q, setQ] = useState('');
  const found = useQuery({ queryKey: ['products', 'ws', q], enabled: q.trim().length >= 1,
    queryFn: () => api<{ items: Product[] }>(`/v1/products?sellable=1&limit=10&q=${encodeURIComponent(q.trim())}`) });
  return (
    <div className="field">
      <span className="muted" style={{ fontSize: 13 }}>Tovarlar</span>
      {lines.map((l, n) => (
        <div key={l.product_id} className="recipe-line" style={{ gridTemplateColumns: '1fr 80px auto auto' }}>
          <span>{l.name} <small className="muted num">{som(l.price)} / {l.unit}{l.stock !== undefined ? ` · omborda ${qty(l.stock)}` : ''}</small></span>
          <input className="input" inputMode="decimal" aria-label={`${l.name} miqdori`} defaultValue={qty(l.qty)}
            onChange={(e) => { const v = Number(e.target.value.replace(',', '.')); if (v > 0) onChange(lines.map((x, j) => (j === n ? { ...x, qty: v } : x))); }} />
          <b className="num">{som(Math.round(l.qty * l.price))}</b>
          <button type="button" className="btn btn-ghost btn-icon" aria-label={`${l.name} ni olib tashlash`} onClick={() => onChange(lines.filter((_, j) => j !== n))}><Trash2 size={16} /></button>
        </div>
      ))}
      <label className="search"><Search size={17} aria-hidden />
        <input className="input" placeholder="Tovar qo'shish" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Tovar qidirish" /></label>
      {found.data && q.trim() && (
        <div className="cats" style={{ margin: '6px 0 0' }}>
          {found.data.items.filter((p) => !lines.some((l) => l.product_id === p.id)).map((p) => (
            <button type="button" key={p.id} className="btn chip" onClick={() => {
              onChange([...lines, { product_id: p.id, name: p.name, unit: p.unit, qty: 1, price: priceOf(p), stock: p.stock }]); setQ('');
            }}>{p.name} <small className="muted">{som(priceOf(p))} · {qty(p.stock)}</small></button>
          ))}
        </div>
      )}
    </div>
  );
}

const PAYS: PaymentType[] = ['naqd', 'karta', 'click_payme', 'nasiya'];
function DeliverSheet({ order, onClose, onDone }: { order: WsOrder; onClose: () => void; onDone: (r: Omit<ReceiptData, 'items' | 'tenant_name'>) => void }) {
  const [pay, setPay] = useState<PaymentType>(overLimit(order, order.total) ? 'naqd' : 'nasiya');
  const [error, setError] = useState('');
  const [key] = useState(() => crypto.randomUUID());
  const go = useMutation({
    mutationFn: () => post<SaleResult>(`/v1/ws/orders/${order.id}/deliver`, { payment_type: pay }, key),
    onSuccess: (r) => onDone({ id: r.id, created_at: r.created_at, payment_type: pay, customer_name: order.customer_name,
      discount: r.discount ?? 0, total: r.total, due_date: r.due_date }),
    onError: (e) => setError(e instanceof ApiError ? e.message : "Aloqa yo'q: qayta bosing — ikki marta yozilmaydi"),
  });
  return (
    <div className="sheet" onClick={(e) => { e.stopPropagation(); onClose(); }}>
      <div className="card" onClick={(e) => e.stopPropagation()}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>Yetkazildi — {order.customer_name}</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        <p className="muted">Tovar ombordan chiqadi va sotuv yoziladi. Narx — mijozning narx turi bo'yicha.</p>
        <div className="pays" role="group" aria-label="To'lov turi">
          {PAYS.map((p) => <button type="button" key={p} className="btn chip" aria-pressed={pay === p} onClick={() => setPay(p)}>{PAY_LABEL[p]}</button>)}
        </div>
        {pay === 'nasiya' && overLimit(order, order.total) && <p className="error">Qarz limitdan oshadi ({som(order.credit_limit!)}).</p>}
        <div className="total"><span>Summa</span><span className="num">{som(order.total)}</span></div>
        {error && <p className="error" role="alert">{error}</p>}
        <button type="button" className="btn btn-success sell" disabled={go.isPending} onClick={() => go.mutate()}>
          <span>{go.isPending ? 'Saqlanmoqda…' : 'Tasdiqlash'}</span><span className="num">{som(order.total)}</span></button>
      </div>
    </div>
  );
}

// ---- mijozlar: narx turi, qarz limiti, qarzi
function Customers() {
  const qc = useQueryClient();
  const can = useAuth((s) => s.can);
  const [q, setQ] = useState('');
  const list = useQuery({ queryKey: ['ws-customers', 'all', q], queryFn: () => api<Customer[]>(`/v1/ws/customers${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ''}`) });
  const lists = useQuery({ queryKey: ['ws-lists'], queryFn: () => api<PriceList[]>('/v1/ws/price-lists') });
  const [msg, setMsg] = useState('');
  const save = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) => api(`/v1/ws/customers/${id}/terms`, { method: 'PUT', body: JSON.stringify(body) }),
    onSuccess: () => { setMsg(''); void qc.invalidateQueries({ queryKey: ['ws-customers'] }); },
    onError: (e) => setMsg(e instanceof ApiError ? e.message : 'Xato'),
  });
  return (
    <>
      <label className="search" style={{ marginBottom: 12 }}><Search size={17} aria-hidden />
        <input className="input" placeholder="Mijoz qidirish" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Mijoz qidirish" /></label>
      {msg && <p className="error">{msg}</p>}
      <div className="list">
        {list.data?.map((c) => (
          <div key={c.id} className="card ws-cust">
            <span><b>{c.name}</b><br /><small className="muted num">{c.phone ? phoneFmt(c.phone) : '—'}</small></span>
            <span className="num">{som(c.balance)}<small className="muted">qarz</small></span>
            {can('wholesale.manage') ? (
              <>
                <select className="input" aria-label={`${c.name}: narx turi`} value={c.price_list_id ?? ''}
                  onChange={(e) => save.mutate({ id: c.id, body: { price_list_id: e.target.value || null } })}>
                  <option value="">Chakana</option>
                  {lists.data?.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                </select>
                <input className="input" inputMode="numeric" aria-label={`${c.name}: qarz limiti`} placeholder="Limitsiz" defaultValue={c.credit_limit ?? ''}
                  onBlur={(e) => {
                    const v = e.target.value.replace(/\s/g, '');
                    const next = v === '' ? null : Number(v);
                    if (next !== c.credit_limit && (next === null || next >= 0)) save.mutate({ id: c.id, body: { credit_limit: next } });
                  }} />
              </>
            ) : <span className="muted">{c.price_list_name ?? 'Chakana'} · {c.credit_limit !== null ? `limit ${som(c.credit_limit)}` : 'limitsiz'}</span>}
            {c.credit_limit !== null && c.balance > c.credit_limit && <span className="badge badge-bad">limitdan oshgan</span>}
          </div>
        ))}
      </div>
      {list.data && list.data.length === 0 && <Empty icon={Search} title="Mijoz topilmadi" />}
    </>
  );
}

// ---- narx turlari: tovar narxlarini kiritish, chakanadan foiz bilan to'ldirish
function PriceLists() {
  const qc = useQueryClient();
  const lists = useQuery({ queryKey: ['ws-lists'], queryFn: () => api<PriceList[]>('/v1/ws/price-lists') });
  const [sel, setSel] = useState('');
  const [name, setName] = useState('');
  const [msg, setMsg] = useState('');
  const create = useMutation({
    mutationFn: () => post<{ id: string }>('/v1/ws/price-lists', { name: name.trim() }),
    onSuccess: (r) => { setName(''); setSel(r.id); void qc.invalidateQueries({ queryKey: ['ws-lists'] }); },
    onError: (e) => setMsg(e instanceof ApiError ? e.message : 'Xato'),
  });
  const current = sel || lists.data?.[0]?.id || '';
  return (
    <>
      <div className="toolbar" style={{ marginBottom: 12 }}>
        <div className="cats" style={{ margin: 0, flex: 1 }}>
          {lists.data?.map((l) => <button key={l.id} className="btn chip" aria-pressed={current === l.id} onClick={() => setSel(l.id)}>
            {l.name} <small className="muted">{l.items} tovar · {l.customers} mijoz</small></button>)}
        </div>
        <form className="toolbar" style={{ margin: 0 }} onSubmit={(e) => { e.preventDefault(); if (name.trim()) create.mutate(); }}>
          <input className="input" placeholder="Yangi: Ulgurji, VIP…" aria-label="Narx turi nomi" value={name} onChange={(e) => setName(e.target.value)} />
          <button className="btn" disabled={!name.trim() || create.isPending}><Plus size={17} aria-hidden />Qo'shish</button>
        </form>
      </div>
      {msg && <p className="error">{msg}</p>}
      {lists.data?.length === 0 && <Empty icon={PackageCheck} title="Narx turi yo'q">Masalan "Ulgurji" qo'shing, tovarlarga narx yozing va mijozlarga biriktiring.</Empty>}
      {current && <PricesEditor key={current} listId={current} />}
    </>
  );
}

function PricesEditor({ listId }: { listId: string }) {
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const rows = useQuery({ queryKey: ['ws-prices-edit', listId, q],
    queryFn: () => api<{ product_id: string; code: string; name: string; unit: string; buy_price: number; sell_price: number; price: number | null }[]>(
      `/v1/ws/price-lists/${listId}/prices${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ''}`) });
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [pct, setPct] = useState('10');
  const [msg, setMsg] = useState('');
  const changed = useMemo(() => Object.entries(draft), [draft]);
  const save = useMutation({
    mutationFn: () => api(`/v1/ws/price-lists/${listId}/prices`, { method: 'PUT', body: JSON.stringify({
      items: changed.map(([product_id, v]) => ({ product_id, price: v.trim() === '' ? null : Math.round(Number(v.replace(/\s/g, ''))) })) }) }),
    onSuccess: () => { setDraft({}); setMsg('Saqlandi'); for (const k of ['ws-prices-edit', 'ws-lists', 'ws-prices']) void qc.invalidateQueries({ queryKey: [k] }); },
    onError: (e) => setMsg(e instanceof ApiError ? e.message : 'Xato'),
  });
  // Chakana narxdan N% arzon — bo'sh qatorlarga (ko'rinayotgan)
  const fill = () => {
    const k = 1 - (Number(pct) || 0) / 100;
    const next = { ...draft };
    for (const r of rows.data ?? []) if (r.price === null && next[r.product_id] === undefined) next[r.product_id] = String(Math.round((r.sell_price * k) / 100) * 100);
    setDraft(next);
  };
  return (
    <div className="card">
      <div className="toolbar">
        <label className="search" style={{ flex: 1 }}><Search size={17} aria-hidden />
          <input className="input" placeholder="Tovar qidirish" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Tovar qidirish" /></label>
        <span className="row" style={{ gap: 6 }}><small className="muted">Bo'shlarini chakanadan</small>
          <input className="input" type="number" min={0} max={90} value={pct} onChange={(e) => setPct(e.target.value)} style={{ width: 70 }} aria-label="Foiz" />
          <small className="muted">% arzon</small><button type="button" className="btn" onClick={fill}>To'ldirish</button></span>
      </div>
      <div className="ws-prices">
        <div className="ws-row ws-head" aria-hidden><span>Tovar</span><span className="r">Kirim</span><span className="r">Chakana</span><span className="r">Narx turi</span></div>
        {rows.data?.map((r) => {
          const v = draft[r.product_id] ?? (r.price === null ? '' : String(r.price));
          const low = v !== '' && Number(v) < r.buy_price;
          return (
            <div key={r.product_id} className="ws-row">
              <span>{r.name} <small className="muted">{r.code}</small></span>
              <span className="r num muted">{som(r.buy_price)}</span>
              <span className="r num">{som(r.sell_price)}</span>
              <input className={`input num${low ? ' bad' : ''}`} inputMode="numeric" placeholder="chakana" aria-label={`${r.name}: narx`} value={v}
                onChange={(e) => setDraft({ ...draft, [r.product_id]: e.target.value })} />
            </div>
          );
        })}
      </div>
      <div className="toolbar" style={{ marginTop: 10 }}>
        <button className="btn btn-primary" disabled={changed.length === 0 || save.isPending} onClick={() => save.mutate()}>
          {save.isPending ? 'Saqlanmoqda…' : `Saqlash${changed.length ? ` (${changed.length})` : ''}`}</button>
        {msg && <small role="status">{msg}</small>}
        <small className="muted">Bo'sh — chakana narx. Qizil — kirim narxidan past.</small>
      </div>
    </div>
  );
}
