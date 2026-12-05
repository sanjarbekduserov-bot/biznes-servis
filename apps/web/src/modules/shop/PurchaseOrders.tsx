import { useEffect, useState } from 'react';
import { Copy, PackagePlus, Plus, Printer, Search, Send, Truck, X } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { PaymentType, Product } from '@biznes/schemas';
import { ApiError, api, post } from '../../shared/api/client';
import { qty, som } from '../../shared/format';
import { Empty, Kpi, Tabs } from '../../shared/ui/kit';

// Ta'minotchiga buyurtma (026): tavsiya (kam qolganlar) → buyurtma → yuborish (Telegram, chop etish) → qabul (kirim).
type Status = 'draft' | 'sent' | 'partial' | 'received' | 'cancelled';
interface Suggest {
  product_id: string; name: string; unit: string; stock: number; min_stock: number; daily: number; on_order: number; suggest: number;
  pack_size: number; pack_unit: string; last_price: number; supplier_id: string | null; supplier_name: string | null;
}
interface OrderRow {
  id: string; number: number; status: Status; currency: 'UZS' | 'USD'; expected_on: string | null; created_at: string;
  supplier_id: string; supplier_name: string; supplier_phone: string | null; lines: number; total: number; received_pct: number;
}
interface Item { product_id: string; name: string; code: string; unit: string; stock: number; pack_size: number; pack_unit: string; qty: number; price: number; received_qty: number }
interface Order extends OrderRow {
  rate: number | null; note: string; created_by_name: string; text: string; items: Item[];
  receipts: { purchase_id: string; created_at: string; total: number; payment_type: string }[];
}
interface Supplier { id: string; name: string; phone: string | null }
type Line = { product_id: string; name: string; unit: string; qty: string; price: string };

const STATUS: Record<Status, string> = { draft: 'Qoralama', sent: 'Yuborildi', partial: 'Qisman keldi', received: 'Qabul qilindi', cancelled: 'Bekor' };
const BADGE: Record<Status, string> = { draft: 'badge-warn', sent: 'badge-warn', partial: 'badge-warn', received: 'badge-ok', cancelled: 'badge-bad' };
const PAYS: { id: PaymentType; label: string }[] = [{ id: 'naqd', label: 'Naqd' }, { id: 'karta', label: 'Karta' }, { id: 'click_payme', label: "O'tkazma" }, { id: 'nasiya', label: 'Nasiya (qarzga)' }];
const dmy = (d: string) => d.slice(0, 10).split('-').reverse().join('.');
const num = (s: string) => Number(s.replace(/\s/g, '').replace(',', '.'));
const errText = (e: unknown) => (e instanceof ApiError ? e.message : "Aloqa yo'q");
const money = (n: number, cur: 'UZS' | 'USD') => (cur === 'USD' ? `${n.toLocaleString('ru-RU', { maximumFractionDigits: 2 })} $` : som(n));
const useInvalidate = () => {
  const qc = useQueryClient();
  return () => { for (const k of ['po-list', 'po-one', 'po-suggest', 'products', 'payables']) void qc.invalidateQueries({ queryKey: [k] }); };
};

export function PurchaseOrders() {
  const [tab, setTab] = useState<'suggest' | 'orders'>('suggest');
  const [open, setOpen] = useState<string | null>(null);
  const [create, setCreate] = useState<{ supplier_id: string; lines: Line[] } | null>(null);
  const orders = useQuery({ queryKey: ['po-list', 'open'], queryFn: () => api<OrderRow[]>('/v1/po/orders?open=1') });
  const suggest = useQuery({ queryKey: ['po-suggest'], queryFn: () => api<Suggest[]>('/v1/po/suggest') });
  const waiting = (orders.data ?? []).filter((o) => o.status === 'sent' || o.status === 'partial');
  return (
    <>
      <div className="kpis2">
        <Kpi icon={PackagePlus} tone={suggest.data?.length ? 'bad' : 'ok'} label="Kam qolgan tovarlar" value={suggest.data?.length ?? '—'} hint="buyurtma berish kerak" />
        <Kpi icon={Truck} tone="info" label="Kutilayotgan buyurtmalar" value={orders.data ? waiting.length : '—'}
          hint={orders.data ? `${(orders.data ?? []).filter((o) => o.status === 'draft').length} ta qoralama` : undefined} />
      </div>
      <div className="toolbar" style={{ marginBottom: 12 }}>
        <Tabs value={tab} onChange={setTab} items={[{ id: 'suggest', label: `Tavsiya${suggest.data?.length ? ` ${suggest.data.length}` : ''}` }, { id: 'orders', label: 'Buyurtmalar' }]} />
        <span style={{ flex: 1 }} />
        <button className="btn btn-primary" onClick={() => setCreate({ supplier_id: '', lines: [] })}><Plus size={18} aria-hidden />Buyurtma</button>
      </div>
      {tab === 'suggest' && <SuggestView rows={suggest.data} onCreate={(supplier_id, lines) => setCreate({ supplier_id, lines })} />}
      {tab === 'orders' && <OrdersView onOpen={setOpen} />}
      {create && <EditSheet initial={create} onClose={() => setCreate(null)} onSaved={(id) => { setCreate(null); setOpen(id); setTab('orders'); }} />}
      {open && <OrderSheet id={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function SuggestView({ rows, onCreate }: { rows?: Suggest[]; onCreate: (supplier: string, lines: Line[]) => void }) {
  const [skip, setSkip] = useState<Set<string>>(new Set());
  if (!rows) return <div className="skeleton" style={{ height: 120 }} />;
  if (rows.length === 0) return <Empty icon={PackagePlus} title="Hamma tovar yetarli">Qoldig'i minimaldan yoki 7 kunlik sotuvdan kam tovar paydo bo'lsa, shu yerda chiqadi.</Empty>;
  const groups = [...new Map(rows.map((r) => [r.supplier_id ?? '', r.supplier_name ?? "Ta'minotchi belgilanmagan"])).entries()];
  return (
    <>
      {groups.map(([sid, sname]) => {
        const list = rows.filter((r) => (r.supplier_id ?? '') === sid);
        const chosen = list.filter((r) => !skip.has(r.product_id));
        return (
          <section key={sid} className="card bk-day">
            <h3>{sname} <small className="muted">{list.length} ta tovar</small>
              <span style={{ flex: 1 }} />
              <button className="btn btn-primary" style={{ minHeight: 34 }} disabled={chosen.length === 0}
                onClick={() => onCreate(sid, chosen.map((r) => ({ product_id: r.product_id, name: r.name, unit: r.unit, qty: String(r.suggest), price: String(r.last_price || '') })))}>
                Buyurtma tuzish ({chosen.length})</button></h3>
            {list.map((r) => (
              <label key={r.product_id} className="po-sg">
                <input type="checkbox" checked={!skip.has(r.product_id)}
                  onChange={() => { const n = new Set(skip); if (n.has(r.product_id)) n.delete(r.product_id); else n.add(r.product_id); setSkip(n); }} />
                <span className="who"><b>{r.name}</b>
                  <small className="muted">qoldiq {qty(r.stock)} {r.unit} · min {qty(r.min_stock)}{r.daily > 0 ? ` · kuniga ~${qty(r.daily)}` : ''}{r.on_order > 0 ? ` · buyurtmada ${qty(r.on_order)}` : ''}</small></span>
                <span className="num po-sg-q"><b>{qty(r.suggest)} {r.unit}</b>
                  {r.pack_size > 0 && r.pack_unit && <small className="muted">{qty(r.suggest / r.pack_size)} {r.pack_unit}</small>}</span>
              </label>
            ))}
          </section>
        );
      })}
      <small className="muted">Tavsiya: 14 kunga yetadigan miqdor (kamida minimal qoldiqning 2 baravari), qadoqqa yaxlitlanadi; ochiq buyurtmalardagi (qoralama ham) miqdor hisobga olingan.</small>
    </>
  );
}

function OrdersView({ onOpen }: { onOpen: (id: string) => void }) {
  const [all, setAll] = useState(false);
  const q = useQuery({ queryKey: ['po-list', all ? 'all' : 'open'], queryFn: () => api<OrderRow[]>(`/v1/po/orders${all ? '' : '?open=1'}`) });
  return (
    <>
      <div className="cats"><button className="btn chip" aria-pressed={!all} onClick={() => setAll(false)}>Ochiq</button>
        <button className="btn chip" aria-pressed={all} onClick={() => setAll(true)}>Hammasi</button></div>
      {q.data?.length === 0 && <Empty icon={Truck} title="Buyurtma yo'q">"Tavsiya"dan yoki "Buyurtma" tugmasi bilan tuzing.</Empty>}
      <div className="proj-grid">
        {q.data?.map((o) => (
          <button key={o.id} className="card proj-card" onClick={() => onOpen(o.id)}>
            <span className="row"><b>№{o.number} · {o.supplier_name}</b><span className={`badge ${BADGE[o.status]}`}>{STATUS[o.status]}</span></span>
            <small className="muted">{dmy(o.created_at)} · {o.lines} ta tovar{o.expected_on ? ` · kerak: ${dmy(o.expected_on)}` : ''}</small>
            <span className="row"><b className="num">{money(o.total, o.currency)}</b>
              {(o.status === 'partial' || o.status === 'received') && <small className="muted">keldi {o.received_pct}%</small>}</span>
          </button>
        ))}
      </div>
    </>
  );
}

function ProductPicker({ onPick, exclude }: { onPick: (p: Product) => void; exclude: string[] }) {
  const [q, setQ] = useState('');
  const found = useQuery({ queryKey: ['products', 'po', q], enabled: q.trim().length >= 2,
    queryFn: () => api<{ items: Product[] }>(`/v1/products?sellable=1&limit=8&q=${encodeURIComponent(q.trim())}`) });
  return (
    <>
      <label className="search"><Search size={17} aria-hidden />
        <input className="input" placeholder="Tovar qo'shish: nomi yoki kodi" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Tovar qidirish" /></label>
      {q.trim().length >= 2 && <div className="cats">{found.data?.items.filter((p) => !exclude.includes(p.id)).map((p) => (
        <button key={p.id} type="button" className="btn chip" onClick={() => { onPick(p); setQ(''); }}>{p.name} <small className="muted">{qty(p.stock)} {p.unit}</small></button>
      ))}</div>}
    </>
  );
}

function EditSheet({ initial, order, onClose, onSaved }: { initial?: { supplier_id: string; lines: Line[] }; order?: Order; onClose: () => void; onSaved: (id: string) => void }) {
  const refresh = useInvalidate();
  const suppliers = useQuery({ queryKey: ['suppliers'], queryFn: () => api<Supplier[]>('/v1/suppliers') });
  const [sup, setSup] = useState(order?.supplier_id ?? initial?.supplier_id ?? '');
  const [newSup, setNewSup] = useState({ name: '', phone: '' });
  const [cur, setCur] = useState<'UZS' | 'USD'>(order?.currency ?? 'UZS');
  const [rate, setRate] = useState(order?.rate ? String(order.rate) : '');
  const [expected, setExpected] = useState(order?.expected_on ?? '');
  const [note, setNote] = useState(order?.note ?? '');
  const [lines, setLines] = useState<Line[]>(order ? order.items.map((i) => ({ product_id: i.product_id, name: i.name, unit: i.unit, qty: String(i.qty), price: String(i.price) })) : initial?.lines ?? []);
  const [error, setError] = useState('');
  const save = useMutation({
    mutationFn: async () => {
      let sid = sup;
      if (sid === 'new') sid = (await post<Supplier>('/v1/suppliers', { name: newSup.name.trim(), ...(/^\+998\d{9}$/.test(newSup.phone) ? { phone: newSup.phone } : {}) })).id;
      const body = { supplier_id: sid, currency: cur, ...(cur === 'USD' ? { rate: num(rate) } : {}), expected_on: expected || null, note: note.trim(),
        items: lines.map((l) => ({ product_id: l.product_id, qty: num(l.qty), price: num(l.price) || 0 })) };
      return order ? api<{ id: string }>(`/v1/po/orders/${order.id}`, { method: 'PUT', body: JSON.stringify(body) }) : post<{ id: string }>('/v1/po/orders', body);
    },
    onSuccess: (r) => { refresh(); onSaved(r.id); }, onError: (e) => setError(errText(e)),
  });
  const set = (i: number, k: 'qty' | 'price', v: string) => setLines(lines.map((l, j) => (j === i ? { ...l, [k]: v } : l)));
  const total = lines.reduce((s, l) => s + (num(l.qty) || 0) * (num(l.price) || 0), 0);
  const valid = (sup && sup !== 'new' || newSup.name.trim()) && lines.length > 0 && lines.every((l) => num(l.qty) > 0) && (cur === 'UZS' || num(rate) > 0);
  return (
    <div className="sheet" onClick={onClose}>
      <form className="card order-sheet proj-sheet" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>{order ? `Buyurtma №${order.number}: tahrirlash` : 'Yangi buyurtma'}</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        <div className="svc-two">
          <div className="field"><label htmlFor="ps">Ta'minotchi</label>
            <select id="ps" className="input" value={sup} onChange={(e) => setSup(e.target.value)}>
              <option value="">— tanlang —</option>
              {(suppliers.data ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              <option value="new">+ Yangi ta'minotchi</option>
            </select></div>
          <div className="field"><label htmlFor="pe">Kerakli sana</label><input id="pe" type="date" className="input" value={expected} onChange={(e) => setExpected(e.target.value)} /></div>
        </div>
        {sup === 'new' && (
          <div className="svc-two">
            <div className="field"><label htmlFor="pn">Nomi</label><input id="pn" className="input" value={newSup.name} onChange={(e) => setNewSup({ ...newSup, name: e.target.value })} /></div>
            <div className="field"><label htmlFor="pp">Telefon</label><input id="pp" className="input num" inputMode="tel" placeholder="+998" value={newSup.phone} onChange={(e) => setNewSup({ ...newSup, phone: e.target.value })} /></div>
          </div>
        )}
        <div className="cats">
          <button type="button" className="btn chip" aria-pressed={cur === 'UZS'} onClick={() => setCur('UZS')}>So'm</button>
          <button type="button" className="btn chip" aria-pressed={cur === 'USD'} onClick={() => setCur('USD')}>Dollar ($)</button>
          {cur === 'USD' && <input className="input num" style={{ maxWidth: 160 }} inputMode="decimal" placeholder="Kurs: 1 $ = … so'm" value={rate} onChange={(e) => setRate(e.target.value)} aria-label="Dollar kursi" />}
        </div>
        <div className="po-lines">
          {lines.map((l, i) => (
            <div key={l.product_id} className="po-line">
              <span className="who"><b>{l.name}</b><small className="muted">{l.unit}</small></span>
              <input className="input num" inputMode="decimal" value={l.qty} onChange={(e) => set(i, 'qty', e.target.value)} aria-label={`${l.name} miqdori`} />
              <input className="input num" inputMode="decimal" placeholder={cur === 'USD' ? 'narx, $' : "narx, so'm"} value={l.price} onChange={(e) => set(i, 'price', e.target.value)} aria-label={`${l.name} narxi`} />
              <button type="button" className="btn btn-ghost btn-icon" aria-label={`${l.name} ni olib tashlash`} onClick={() => setLines(lines.filter((_, j) => j !== i))}><X size={16} /></button>
            </div>
          ))}
        </div>
        <ProductPicker exclude={lines.map((l) => l.product_id)} onPick={(p) => setLines([...lines, { product_id: p.id, name: p.name, unit: p.unit, qty: '', price: cur === 'UZS' ? String(p.buy_price || '') : '' }])} />
        <div className="field"><label htmlFor="pnote">Izoh (ta'minotchiga)</label><input id="pnote" className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Yetkazib berish: ertalab 9 gacha" /></div>
        <div className="row"><span className="muted">{lines.length} ta tovar</span><b className="num">{money(total, cur)}{cur === 'USD' && num(rate) > 0 ? ` ≈ ${som(total * num(rate))}` : ''}</b></div>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn btn-primary" style={{ width: '100%' }} disabled={save.isPending || !valid}>{save.isPending ? 'Saqlanmoqda…' : 'Saqlash (qoralama)'}</button>
      </form>
    </div>
  );
}

function OrderSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const refresh = useInvalidate();
  const q = useQuery({ queryKey: ['po-one', id], queryFn: () => api<Order>(`/v1/po/orders/${id}`) });
  const [edit, setEdit] = useState(false);
  const [receive, setReceive] = useState(false);
  const [msg, setMsg] = useState('');
  const status = useMutation({
    mutationFn: (s: 'sent' | 'cancelled' | 'received') => post(`/v1/po/orders/${id}/status`, { status: s }),
    onSuccess: () => { setMsg(''); refresh(); }, onError: (e) => setMsg(errText(e)),
  });
  const o = q.data;
  if (edit && o) return <EditSheet order={o} onClose={() => setEdit(false)} onSaved={() => setEdit(false)} />;
  if (receive && o) return <ReceiveSheet order={o} onClose={() => setReceive(false)} />;
  const share = (text: string) => window.open(`https://t.me/share/url?url=${encodeURIComponent(' ')}&text=${encodeURIComponent(text)}`, '_blank', 'noopener');
  const print = (text: string) => {
    const w = window.open('', '_blank', 'width=480,height=640');
    if (!w) return;
    w.document.title = `Buyurtma №${o?.number ?? ''}`;
    const pre = w.document.createElement('pre');
    pre.style.cssText = 'font: 14px/1.5 sans-serif; white-space: pre-wrap; margin: 16px';
    pre.textContent = text;
    w.document.body.appendChild(pre);
    w.print();
  };
  return (
    <div className="sheet" onClick={onClose}>
      <div className="card order-sheet proj-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>{o ? `Buyurtma №${o.number} · ${o.supplier_name}` : '…'}</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        {o && (
          <>
            <small className="muted">
              <span className={`badge ${BADGE[o.status]}`}>{STATUS[o.status]}</span> {dmy(o.created_at)} · {o.created_by_name}
              {o.supplier_phone && <> · <a href={`tel:${o.supplier_phone}`}>{o.supplier_phone}</a></>}
              {o.expected_on && ` · kerak: ${dmy(o.expected_on)}`}{o.currency === 'USD' && o.rate ? ` · kurs ${som(o.rate)}` : ''}
            </small>
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Tovar</th><th className="num">Buyurtma</th><th className="num">Narx</th><th className="num">Keldi</th><th className="num">Qoldiq</th></tr></thead>
                <tbody>{o.items.map((i) => (
                  <tr key={i.product_id}><td>{i.name}</td><td className="num">{qty(i.qty)} {i.unit}{i.pack_size > 0 && i.pack_unit && i.qty % i.pack_size === 0 ? <small className="muted"> ({qty(i.qty / i.pack_size)} {i.pack_unit})</small> : null}</td>
                    <td className="num">{i.price ? money(i.price, o.currency) : '—'}</td>
                    <td className={`num ${i.received_qty >= i.qty ? '' : 'muted'}`}>{qty(i.received_qty)}</td><td className="num muted">{qty(i.stock)}</td></tr>
                ))}</tbody>
              </table>
            </div>
            <div className="row"><span className="muted">{o.note}</span><b className="num">{money(o.items.reduce((s, i) => s + i.qty * i.price, 0), o.currency)}</b></div>
            {o.receipts.length > 0 && (
              <small className="muted">Kirimlar: {o.receipts.map((r, n) => (
                <span key={r.purchase_id}>{n ? '; ' : ''}{dmy(r.created_at)} — {som(r.total)} (<a href={`#/yorliqlar?purchase=${r.purchase_id}`}>yorliqlar</a>)</span>
              ))}</small>
            )}
            <div className="cats">
              {o.status === 'draft' && <button className="btn" onClick={() => setEdit(true)}>Tahrirlash</button>}
              {o.status === 'draft' && <button className="btn btn-primary" disabled={status.isPending}
                onClick={() => { status.mutate('sent'); share(o.text); }}><Send size={16} aria-hidden />Yuborish (Telegram)</button>}
              {o.status === 'draft' && <button className="btn" disabled={status.isPending} onClick={() => status.mutate('sent')}>Yuborildi deb belgilash</button>}
              {(o.status === 'sent' || o.status === 'partial') && <button className="btn btn-success" onClick={() => setReceive(true)}><Truck size={16} aria-hidden />Qabul qilish</button>}
              {o.status !== 'draft' && <button className="btn" onClick={() => share(o.text)}><Send size={16} aria-hidden />Telegram</button>}
              <button className="btn" onClick={() => { void navigator.clipboard?.writeText(o.text); setMsg('Matn nusxalandi'); }}><Copy size={16} aria-hidden />Nusxa</button>
              <button className="btn" onClick={() => print(o.text)}><Printer size={16} aria-hidden />Chop etish</button>
              {o.status === 'partial' && <button className="btn btn-ghost" onClick={() => { if (confirm('Qolgan tovarlar kutilmaydimi? Buyurtma yopiladi.')) status.mutate('received'); }}>Qolganini kutmaslik</button>}
              {['draft', 'sent', 'partial'].includes(o.status) && <button className="btn btn-ghost" onClick={() => { if (confirm('Buyurtma bekor qilinsinmi?')) status.mutate('cancelled'); }}>Bekor qilish</button>}
            </div>
            {msg && <small className={msg.includes('nusxa') ? 'muted' : 'error'}>{msg}</small>}
            <details><summary className="muted">Ta'minotchiga boradigan matn</summary><pre className="po-text">{o.text}</pre></details>
          </>
        )}
      </div>
    </div>
  );
}

function ReceiveSheet({ order, onClose }: { order: Order; onClose: () => void }) {
  const refresh = useInvalidate();
  const [rows, setRows] = useState(() => order.items.map((i) => ({ ...i, take: String(Math.max(i.qty - i.received_qty, 0)), cost: String(i.price), exp: '' })));
  const [pay, setPay] = useState<PaymentType>('nasiya');
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [error, setError] = useState('');
  useEffect(() => { setKey(crypto.randomUUID()); }, [rows, pay]);
  const chosen = rows.filter((r) => num(r.take) > 0);
  const rate = order.currency === 'USD' ? order.rate ?? 1 : 1;
  const total = chosen.reduce((s, r) => s + num(r.take) * Math.round((num(r.cost) || 0) * rate), 0);
  const save = useMutation({
    mutationFn: () => post(`/v1/po/orders/${order.id}/receive`, { payment_type: pay,
      items: chosen.map((r) => ({ product_id: r.product_id, qty: num(r.take), price: num(r.cost) || 0, ...(r.exp ? { expiry_date: r.exp } : {}) })) }, key),
    onSuccess: () => { refresh(); onClose(); }, onError: (e) => setError(errText(e)),
  });
  const set = (i: number, k: 'take' | 'cost' | 'exp', v: string) => setRows(rows.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  return (
    <div className="sheet" onClick={onClose}>
      <form className="card order-sheet proj-sheet" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>Qabul qilish: №{order.number} · {order.supplier_name}</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        <small className="muted">Haqiqatda kelgan miqdorni yozing. Kelmagani buyurtmada qoladi. Tovar omborga kirim bo'lib tushadi{order.currency === 'USD' ? `, narx kurs (${som(rate)}) bo'yicha so'mga o'giriladi` : ''}.</small>
        <div className="po-lines">
          {rows.map((r, i) => (
            <div key={r.product_id} className="po-line rcv">
              <span className="who"><b>{r.name}</b><small className="muted">buyurtma {qty(r.qty)} · keldi {qty(r.received_qty)} {r.unit}</small></span>
              <input className="input num" inputMode="decimal" value={r.take} onChange={(e) => set(i, 'take', e.target.value)} aria-label={`${r.name}: kelgan miqdor`} />
              <input className="input num" inputMode="decimal" value={r.cost} onChange={(e) => set(i, 'cost', e.target.value)} aria-label={`${r.name}: narx`} />
              <input className="input" type="date" value={r.exp} onChange={(e) => set(i, 'exp', e.target.value)} aria-label={`${r.name}: yaroqlilik muddati`} title="Yaroqlilik muddati (ixtiyoriy)" />
            </div>
          ))}
        </div>
        <div className="pays">{PAYS.map((p) => <button key={p.id} type="button" className="btn chip" aria-pressed={pay === p.id} onClick={() => setPay(p.id)}>{p.label}</button>)}</div>
        <div className="row"><span className="muted">{chosen.length} ta tovar</span><b className="num">{som(total)}</b></div>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn btn-success" style={{ width: '100%' }} disabled={save.isPending || chosen.length === 0}>{save.isPending ? 'Saqlanmoqda…' : `Omborga kirim: ${som(total)}`}</button>
      </form>
    </div>
  );
}
