import { useMemo, useState } from 'react';
import { Minus, Plus, Search, ShoppingBag, UtensilsCrossed, X } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { PaymentType, Product, SaleResult } from '@biznes/schemas';
import { ApiError, api, post } from '../../shared/api/client';
import { useAuth } from '../../shared/auth';
import { qty, som } from '../../shared/format';
import { useTenant } from '../../shared/tenant';
import { Empty } from '../../shared/ui/kit';
import { PAY_LABEL, ReceiptSheet, type ReceiptData } from '../shop/Sales';
import { STATUS_LABEL, minutesSince, type Hall as HallData, type Order } from './types';

// Menyu: barcha tovarlar (taomlar, ichimliklar). 100 tadan sahifalab, ko'pi bilan 1000.
async function loadMenu(): Promise<Product[]> {
  const out: Product[] = [];
  let cursor: string | null = null;
  do {
    type Page = { items: Product[]; next_cursor: string | null };
    const page: Page = await api<Page>(`/v1/products?limit=100${cursor ? `&cursor=${cursor}` : ''}`);
    out.push(...page.items);
    cursor = page.next_cursor;
  } while (cursor && out.length < 1000);
  return out;
}

// Zal: stollar (bo'sh / band), olib ketish buyurtmalari. Har 10 soniyada yangilanadi.
export function Hall() {
  const qc = useQueryClient();
  const hall = useQuery({ queryKey: ['rest-hall'], queryFn: () => api<HallData>('/v1/rest/hall'), refetchInterval: 10_000 });
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState('');
  const start = useMutation({
    mutationFn: (table_id?: string) => post<{ id: string }>('/v1/rest/orders', table_id ? { table_id } : {}),
    onSuccess: (r) => { setOpen(r.id); void qc.invalidateQueries({ queryKey: ['rest-hall'] }); },
    onError: (e) => setError(e instanceof ApiError ? e.message : "Aloqa yo'q"),
  });
  const byTable = new Map((hall.data?.orders ?? []).filter((o) => o.table_id).map((o) => [o.table_id!, o]));
  const takeaway = (hall.data?.orders ?? []).filter((o) => !o.table_id);
  const zones = [...new Set((hall.data?.tables ?? []).map((t) => t.zone || 'Zal'))];
  const busy = byTable.size;

  return (
    <>
      <div className="toolbar" style={{ marginBottom: 12 }}>
        <span className="muted" style={{ flex: 1 }}>Band: <b className="num">{busy}</b> / {hall.data?.tables.length ?? 0} stol</span>
        <button className="btn btn-primary" disabled={start.isPending} onClick={() => start.mutate(undefined)}>
          <ShoppingBag size={18} aria-hidden />Olib ketish</button>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {hall.isLoading && <div className="card"><div className="skeleton" style={{ height: 160 }} /></div>}
      {hall.data && hall.data.tables.length === 0 && (
        <Empty icon={UtensilsCrossed} title="Stollar yo'q">Sozlamalar → Restoran bo'limida stollarni qo'shing.</Empty>
      )}
      {zones.map((z) => (
        <section key={z} style={{ marginBottom: 16 }}>
          {zones.length > 1 && <h2 className="h2" style={{ margin: '0 0 8px' }}>{z}</h2>}
          <div className="tables">
            {hall.data!.tables.filter((t) => (t.zone || 'Zal') === z).map((t) => {
              const o = byTable.get(t.id);
              return (
                <button key={t.id} className={`btn r-table${o ? ' busy' : ''}${o?.ready ? ' ready' : ''}`}
                  disabled={start.isPending} onClick={() => (o ? setOpen(o.id) : start.mutate(t.id))}>
                  <b>{t.name}</b>
                  {o ? <>
                    <span className="num">{som(o.total)}</span>
                    <small className="num">{minutesSince(o.opened_at)} daq · {o.guests} kishi</small>
                    {o.ready > 0 && <span className="badge badge-ok">{o.ready} tayyor</span>}
                  </> : <small className="muted">bo'sh · {t.seats} o'rin</small>}
                </button>
              );
            })}
          </div>
        </section>
      ))}
      {takeaway.length > 0 && (
        <section>
          <h2 className="h2" style={{ margin: '0 0 8px' }}>Olib ketish</h2>
          <div className="tables">
            {takeaway.map((o) => (
              <button key={o.id} className={`btn r-table busy${o.ready ? ' ready' : ''}`} onClick={() => setOpen(o.id)}>
                <b>№{o.number}</b><span className="num">{som(o.total)}</span>
                <small className="num">{minutesSince(o.opened_at)} daq</small>
                {o.ready > 0 && <span className="badge badge-ok">{o.ready} tayyor</span>}
              </button>
            ))}
          </div>
        </section>
      )}
      {open && <OrderSheet id={open} onClose={() => { setOpen(null); void qc.invalidateQueries({ queryKey: ['rest-hall'] }); }} />}
    </>
  );
}

// Buyurtma: taomlar va holati, menyudan qo'shish, to'lov
function OrderSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const qc = useQueryClient();
  const can = useAuth((s) => s.can);
  const q = useQuery({ queryKey: ['rest-order', id], queryFn: () => api<Order>(`/v1/rest/orders/${id}`), refetchInterval: 5000 });
  const [picking, setPicking] = useState(false);
  const [paying, setPaying] = useState(false);
  const [receipt, setReceipt] = useState<ReceiptData | null>(null);
  const [error, setError] = useState('');
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['rest-order', id] }); void qc.invalidateQueries({ queryKey: ['rest-hall'] }); };
  const fail = (e: unknown) => setError(e instanceof ApiError ? e.message : "Aloqa yo'q");
  const setStatus = useMutation({
    mutationFn: ({ item, status }: { item: string; status: 'served' | 'cancelled' }) => post(`/v1/rest/items/${item}/status`, { status }),
    onSuccess: refresh, onError: fail,
  });
  const cancel = useMutation({
    mutationFn: (reason: string) => post(`/v1/rest/orders/${id}/cancel`, { reason }),
    onSuccess: () => { refresh(); onClose(); }, onError: fail,
  });

  if (receipt) return <ReceiptSheet r={receipt} onClose={onClose} />;
  const o = q.data;
  const live = (o?.items ?? []).filter((i) => i.status !== 'cancelled');
  const total = live.reduce((s, i) => s + Math.round(i.qty * i.price), 0);

  return (
    <div className="sheet" onClick={onClose}>
      <div className="card order-sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Buyurtma">
        <div className="row">
          <h2 style={{ margin: 0, fontSize: 18 }}>{o ? (o.table_name ? `Stol ${o.table_name}` : 'Olib ketish') : 'Buyurtma'}
            {o && <small className="muted" style={{ fontWeight: 400 }}> · №{o.number} · {o.waiter_name}</small>}</h2>
          <button className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button>
        </div>
        {q.isLoading && <div className="skeleton" style={{ height: 160 }} />}
        {o && o.status !== 'open' && <p className="banner">Buyurtma {o.status === 'paid' ? "to'langan" : 'bekor qilingan'}.</p>}
        {o && o.items.length === 0 && !picking && <p className="muted">Hali taom yo'q. "Taom qo'shish" ni bosing.</p>}
        <div className="o-items">
          {o?.items.map((i) => (
            <div key={i.id} className={`o-item s-${i.status}`}>
              <span><b className="num">{qty(i.qty)}×</b> {i.name}{i.note && <small className="k-note">{i.note}</small>}</span>
              <span className="num">{som(Math.round(i.qty * i.price))}</span>
              <span className={`badge ${i.status === 'ready' ? 'badge-ok' : i.status === 'cancelled' ? 'badge-bad' : i.status === 'served' ? '' : 'badge-warn'}`}>
                {STATUS_LABEL[i.status]}</span>
              {o.status === 'open' && i.status === 'ready' && (
                <button className="btn" disabled={setStatus.isPending} onClick={() => setStatus.mutate({ item: i.id, status: 'served' })}>Berildi</button>
              )}
              {o.status === 'open' && (i.status === 'new' || (can('sale.cancel') && i.status !== 'cancelled' && i.status !== 'served')) && (
                <button className="btn btn-ghost btn-icon" aria-label={`${i.name} ni bekor qilish`} disabled={setStatus.isPending}
                  onClick={() => setStatus.mutate({ item: i.id, status: 'cancelled' })}><X size={16} /></button>
              )}
            </div>
          ))}
        </div>
        {o?.status === 'open' && (picking
          ? <MenuPicker orderId={id} onDone={() => { setPicking(false); refresh(); }} onCancel={() => setPicking(false)} />
          : (
            <>
              <div className="total"><span>Jami{o.service_pct ? ` (+${o.service_pct}% xizmat to'lovda)` : ''}</span><span className="num">{som(total)}</span></div>
              {error && <p className="error" role="alert">{error}</p>}
              <div className="toolbar">
                <button className="btn" onClick={() => setPicking(true)}><Plus size={18} aria-hidden />Taom qo'shish</button>
                <button className="btn btn-success" style={{ flex: 1, minHeight: 48 }} disabled={live.length === 0} onClick={() => setPaying(true)}>To'lov</button>
                <button className="btn btn-ghost" disabled={cancel.isPending} onClick={() => {
                  const r = prompt('Buyurtma bekor qilinsinmi? Sababini yozing:');
                  if (r && r.trim().length >= 2) cancel.mutate(r.trim());
                }}>Bekor qilish</button>
              </div>
            </>
          ))}
        {paying && o && <PaySheet order={o} total={total} onClose={() => setPaying(false)}
          onPaid={(r) => { setPaying(false); refresh(); setReceipt(r); }} />}
      </div>
    </div>
  );
}

// Menyudan tanlash: kategoriya, qidiruv, tanlanganlar va izoh; "Oshxonaga yuborish"
function MenuPicker({ orderId, onDone, onCancel }: { orderId: string; onDone: () => void; onCancel: () => void }) {
  const menu = useQuery({ queryKey: ['products', 'menu'], queryFn: loadMenu, staleTime: 60_000 });
  const [cat, setCat] = useState('');
  const [search, setSearch] = useState('');
  const [draft, setDraft] = useState<{ product: Product; qty: number; note: string }[]>([]);
  const [error, setError] = useState('');
  const cats = useMemo(() => [...new Set((menu.data ?? []).map((p) => p.category).filter(Boolean))].sort(), [menu.data]);
  const s = search.toLowerCase();
  const shown = (menu.data ?? []).filter((p) => (!cat || p.category === cat) && (!s || p.name.toLowerCase().includes(s))).slice(0, 80);
  const bump = (p: Product, d: number) => setDraft((ls) => {
    const i = ls.findIndex((l) => l.product.id === p.id);
    if (i < 0) return d > 0 ? [...ls, { product: p, qty: d, note: '' }] : ls;
    const next = ls[i]!.qty + d;
    return next <= 0 ? ls.filter((_, j) => j !== i) : ls.map((l, j) => (j === i ? { ...l, qty: next } : l));
  });
  const send = useMutation({
    mutationFn: () => post(`/v1/rest/orders/${orderId}/items`, {
      items: draft.map((l) => ({ product_id: l.product.id, qty: l.qty, ...(l.note.trim() ? { note: l.note.trim() } : {}) })) }),
    onSuccess: onDone,
    onError: (e) => setError(e instanceof ApiError ? e.message : "Aloqa yo'q: qayta yuboring"),
  });
  const sum = draft.reduce((t, l) => t + Math.round(l.qty * l.product.sell_price), 0);
  return (
    <div className="menu-picker">
      <div className="toolbar" style={{ margin: '8px 0' }}>
        <label className="search" style={{ flex: 1 }}><Search size={18} aria-hidden />
          <input className="input" placeholder="Taom qidirish" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Taom qidirish" /></label>
      </div>
      {cats.length > 1 && (
        <div className="cats" role="group" aria-label="Kategoriya">
          <button className="btn chip" aria-pressed={!cat} onClick={() => setCat('')}>Hammasi</button>
          {cats.map((c) => <button key={c} className="btn chip" aria-pressed={cat === c} onClick={() => setCat(c)}>{c}</button>)}
        </div>
      )}
      <div className="grid">
        {shown.map((p) => {
          const n = draft.find((l) => l.product.id === p.id)?.qty ?? 0;
          return (
            <button key={p.id} className={`btn prod${n ? ' in-cart' : ''}`} onClick={() => bump(p, 1)}>
              <span>{p.name}</span><span className="num">{som(p.sell_price)}</span>
              {n > 0 && <span className="count num" aria-hidden>{n}</span>}
            </button>
          );
        })}
      </div>
      {draft.length > 0 && (
        <div className="o-draft">
          {draft.map((l) => (
            <div key={l.product.id} className="o-draft-line">
              <span className="qty">
                <button aria-label="Kamaytirish" onClick={() => bump(l.product, -1)}><Minus size={14} /></button>
                <span className="num">{l.qty}</span>
                <button aria-label="Ko'paytirish" onClick={() => bump(l.product, 1)}><Plus size={14} /></button>
              </span>
              <span style={{ flex: 1 }}>{l.product.name}</span>
              <input className="input" placeholder="izoh" aria-label={`${l.product.name}: izoh`} value={l.note} maxLength={200}
                onChange={(e) => setDraft((ls) => ls.map((x) => (x.product.id === l.product.id ? { ...x, note: e.target.value } : x)))} />
            </div>
          ))}
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="toolbar" style={{ marginTop: 10 }}>
        <button className="btn" onClick={onCancel}>Orqaga</button>
        <button className="btn btn-primary" style={{ flex: 1 }} disabled={draft.length === 0 || send.isPending} onClick={() => send.mutate()}>
          {send.isPending ? 'Yuborilmoqda…' : `Oshxonaga yuborish${draft.length ? ` · ${som(sum)}` : ''}`}</button>
      </div>
    </div>
  );
}

const PAYS: PaymentType[] = ['naqd', 'karta', 'click_payme', 'nasiya'];

// To'lov: to'lov turi, chegirma, xizmat haqi (sozlamadagi foiz, o'chirish mumkin)
function PaySheet({ order, total, onClose, onPaid }: { order: Order; total: number; onClose: () => void; onPaid: (r: ReceiptData) => void }) {
  const tenant = useTenant();
  const user = useAuth((s) => s.user);
  const [pay, setPay] = useState<PaymentType>('naqd');
  const [discount, setDiscount] = useState('');
  const [withService, setWithService] = useState(order.service_pct > 0);
  const [customer, setCustomer] = useState('');
  const [error, setError] = useState('');
  const [key] = useState(() => crypto.randomUUID());
  const disc = Math.max(0, Math.round(Number(discount.replace(/\s/g, '')) || 0));
  const service = withService ? Math.round((total * order.service_pct) / 100) : 0;
  const toPay = total - Math.min(disc, total) + service;
  const go = useMutation({
    mutationFn: () => post<SaleResult & { service: number; order_number: number }>(`/v1/rest/orders/${order.id}/pay`, {
      payment_type: pay, ...(disc ? { discount: disc } : {}), service,
      ...(pay === 'nasiya' ? { customer: { name: customer.trim() } } : {}) }, key),
    onSuccess: (r) => onPaid({
      id: r.id, tenant_name: tenant.data?.name ?? '', created_at: r.created_at, cashier_name: user?.name, payment_type: pay,
      customer_name: pay === 'nasiya' ? customer.trim() : null, discount: r.discount ?? disc, service: r.service, total: r.total,
      due_date: r.due_date,
      items: order.items.filter((i) => i.status !== 'cancelled').map((i) => ({ name: i.name, unit: i.unit, qty: i.qty, price: i.price, amount: Math.round(i.qty * i.price) })),
    }),
    onError: (e) => setError(e instanceof ApiError ? e.message : "Aloqa yo'q: qayta bosing — ikki marta yozilmaydi"),
  });
  return (
    <div className="sheet" onClick={onClose}>
      <form className="card" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); go.mutate(); }}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>To'lov</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        <div className="pays" role="group" aria-label="To'lov turi">
          {PAYS.map((p) => <button type="button" key={p} className="btn chip" aria-pressed={pay === p} onClick={() => setPay(p)}>{PAY_LABEL[p]}</button>)}
        </div>
        {pay === 'nasiya' && <div className="field"><label htmlFor="rc">Mijoz ismi</label>
          <input id="rc" className="input" required value={customer} onChange={(e) => setCustomer(e.target.value)} /></div>}
        <div className="field"><label htmlFor="rd">Chegirma (so'm)</label>
          <input id="rd" className="input" inputMode="numeric" placeholder="0" value={discount} onChange={(e) => setDiscount(e.target.value)} /></div>
        {order.service_pct > 0 && (
          <label className="row" style={{ justifyContent: 'flex-start', gap: 8, margin: '4px 0 8px' }}>
            <input type="checkbox" checked={withService} onChange={(e) => setWithService(e.target.checked)} />
            Xizmat haqi {order.service_pct}% — <span className="num">{som(Math.round((total * order.service_pct) / 100))}</span></label>
        )}
        <dl className="cart-sum"><dt>Taomlar</dt><dd className="num">{som(total)}</dd>
          {disc > 0 && <><dt>Chegirma</dt><dd className="num">−{som(Math.min(disc, total))}</dd></>}
          {service > 0 && <><dt>Xizmat haqi</dt><dd className="num">{som(service)}</dd></>}</dl>
        <div className="total"><span>To'lanadi</span><span className="num">{som(toPay)}</span></div>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn btn-success sell" disabled={go.isPending || (pay === 'nasiya' && !customer.trim())}>
          <span>{go.isPending ? 'Saqlanmoqda…' : "To'lov qabul qilindi"}</span><span className="num">{som(toPay)}</span></button>
      </form>
    </div>
  );
}
