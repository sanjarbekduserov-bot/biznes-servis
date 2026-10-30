import { useState } from 'react';
import { AlertTriangle, Factory, Plus, Search, Trash2, X } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Product } from '@biznes/schemas';
import { ApiError, api, post } from '../../shared/api/client';
import { qty, som } from '../../shared/format';
import { Empty, Tabs } from '../../shared/ui/kit';

// Ishlab chiqarish (019): buyurtmalar (reja → jarayonda → tayyor), texnologik kartalar, tannarx.
type Status = 'planned' | 'in_progress' | 'done' | 'cancelled';
interface Material { name: string; unit: string; need: number; stock: number; short: boolean }
interface ProdOrder {
  id: string; number: number; status: Status; qty: number; produced_qty: number | null; due_on: string | null; note: string;
  material_cost: number | null; extra_cost: number; unit_cost: number | null; product_id: string; product_name: string; unit: string;
  materials: Material[];
}
interface ProdProduct { id: string; name: string; unit: string; sell_price: number; buy_price: number; stock: number; bom_cost: number; materials: number }
interface BomLine { ingredient_id: string; name: string; unit: string; qty: number; buy_price: number; stock: number }

const LABEL: Record<Status, string> = { planned: 'Rejada', in_progress: 'Jarayonda', done: 'Tayyor', cancelled: 'Bekor' };
const dmy = (d: string) => d.split('-').reverse().join('.');
const num = (s: string) => Number(s.replace(/\s/g, '').replace(',', '.'));

export function Production() {
  const [tab, setTab] = useState<'orders' | 'bom'>(location.hash.includes('tab=bom') ? 'bom' : 'orders');
  return (
    <>
      <Tabs value={tab} onChange={setTab} items={[{ id: 'orders', label: 'Buyurtmalar' }, { id: 'bom', label: 'Texnologik kartalar' }]} />
      <div style={{ marginTop: 12 }}>{tab === 'orders' ? <Orders /> : <Boms />}</div>
    </>
  );
}

// ---- buyurtmalar
function Orders() {
  const [edit, setEdit] = useState<ProdOrder | 'new' | null>(null);
  const q = useQuery({ queryKey: ['prod-orders'], queryFn: () => api<ProdOrder[]>('/v1/prod/orders') });
  const groups: [string, Status[]][] = [['Rejada', ['planned']], ['Jarayonda', ['in_progress']], ['Tayyor (14 kun)', ['done', 'cancelled']]];
  return (
    <>
      <div className="toolbar" style={{ marginBottom: 12 }}>
        <span className="muted" style={{ flex: 1 }}>Ochiq: <b className="num">{(q.data ?? []).filter((o) => o.status === 'planned' || o.status === 'in_progress').length}</b></span>
        <button className="btn btn-primary" onClick={() => setEdit('new')}><Plus size={18} aria-hidden />Buyurtma</button>
      </div>
      {q.data?.length === 0 && <Empty icon={Factory} title="Ishlab chiqarish buyurtmasi yo'q">Avval "Texnologik kartalar"da mahsulot xom ashyosini yozing, keyin buyurtma bering.</Empty>}
      <div className="svc-cols">
        {groups.map(([title, st]) => {
          const list = (q.data ?? []).filter((o) => st.includes(o.status));
          return (
            <section key={title} className="svc-col">
              <h3>{title} <small className="muted">{list.length}</small></h3>
              {list.map((o) => {
                const short = o.materials.filter((m) => m.short);
                const open = o.status === 'planned' || o.status === 'in_progress';
                return (
                  <button key={o.id} className={`card svc-card s-${o.status === 'done' ? 'ready' : o.status}`} onClick={() => setEdit(o)}>
                    <span className="row"><b>№{o.number} · {o.product_name}</b><span className={`badge ${o.status === 'done' ? 'badge-ok' : o.status === 'cancelled' ? 'badge-bad' : 'badge-warn'}`}>{LABEL[o.status]}</span></span>
                    <span className="num">{o.status === 'done' ? `${qty(o.produced_qty!)} / ${qty(o.qty)}` : qty(o.qty)} {o.unit}{o.due_on ? <small className="muted"> · {dmy(o.due_on)} gacha</small> : null}</span>
                    {o.status === 'done' && o.unit_cost !== null && <small className="muted">tannarx: <b className="num">{som(o.unit_cost)}</b> / {o.unit}</small>}
                    {open && short.length > 0 && <small className="error"><AlertTriangle size={13} aria-hidden /> yetmaydi: {short.map((m) => m.name).join(', ')}</small>}
                  </button>
                );
              })}
            </section>
          );
        })}
      </div>
      {edit && <OrderSheet order={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
    </>
  );
}

function OrderSheet({ order, onClose }: { order: ProdOrder | null; onClose: () => void }) {
  const qc = useQueryClient();
  const products = useQuery({ queryKey: ['prod-products'], queryFn: () => api<ProdProduct[]>('/v1/prod/products') });
  const [productId, setProductId] = useState(order?.product_id ?? '');
  const [amount, setAmount] = useState(order ? String(order.qty) : '');
  const [due, setDue] = useState(order?.due_on ?? '');
  const [note, setNote] = useState(order?.note ?? '');
  const [done, setDone] = useState(false);
  const [produced, setProduced] = useState(order ? String(order.qty) : '');
  const [extra, setExtra] = useState('');
  const [result, setResult] = useState<{ produced_qty: number; material_cost: number; extra_cost: number; unit_cost: number } | null>(null);
  const [error, setError] = useState('');
  const bom = useQuery({ queryKey: ['prod-bom', productId], enabled: Boolean(productId), queryFn: () => api<BomLine[]>(`/v1/prod/bom/${productId}`) });
  const refresh = () => { for (const k of ['prod-orders', 'prod-products', 'products', 'products-admin']) void qc.invalidateQueries({ queryKey: [k] }); };
  const fail = (e: unknown) => setError(e instanceof ApiError ? e.message : "Aloqa yo'q");
  const save = useMutation({
    mutationFn: () => {
      const body = { product_id: productId, qty: num(amount), due_on: due || null, note: note.trim() };
      return order ? api(`/v1/prod/orders/${order.id}`, { method: 'PATCH', body: JSON.stringify(body) }) : post('/v1/prod/orders', body);
    },
    onSuccess: () => { refresh(); onClose(); }, onError: fail,
  });
  const status = useMutation({
    mutationFn: (s: 'in_progress' | 'cancelled') => post(`/v1/prod/orders/${order!.id}/status`, { status: s }),
    onSuccess: () => { refresh(); onClose(); }, onError: fail,
  });
  const complete = useMutation({
    mutationFn: () => post<{ produced_qty: number; material_cost: number; extra_cost: number; unit_cost: number }>(`/v1/prod/orders/${order!.id}/complete`,
      { produced_qty: num(produced), ...(num(extra) > 0 ? { extra_cost: Math.round(num(extra)) } : {}) }),
    onSuccess: (r) => { refresh(); setResult(r); }, onError: fail,
  });
  const closed = order ? order.status === 'done' || order.status === 'cancelled' : false;
  const n = num(done ? produced : amount) || 0;
  const unit = products.data?.find((p) => p.id === productId)?.unit ?? order?.unit ?? '';
  const matCost = (bom.data ?? []).reduce((s, b) => s + b.qty * n * b.buy_price, 0);

  return (
    <div className="sheet" onClick={onClose}>
      <form className="card order-sheet" onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => { e.preventDefault(); if (done) complete.mutate(); else save.mutate(); }}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>{order ? `Buyurtma №${order.number}` : 'Ishlab chiqarish buyurtmasi'}</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        {result ? (
          <div className="receipt">
            <div className="receipt-head"><b>{order?.product_name}</b><span>Bajarildi: {qty(result.produced_qty)} {unit}</span></div>
            <dl><dt>Xom ashyo</dt><dd className="num">{som(result.material_cost)}</dd><dt>Qo'shimcha xarajat</dt><dd className="num">{som(result.extra_cost)}</dd>
              <dt><b>1 {unit} tannarxi</b></dt><dd className="num"><b>{som(result.unit_cost)}</b></dd></dl>
            <p className="receipt-note">Xom ashyo ombordan ayirildi, mahsulot omborga qo'shildi.</p>
            <button type="button" className="btn btn-primary" onClick={onClose}>Tayyor</button>
          </div>
        ) : (
          <>
            <fieldset disabled={closed || done || (order?.status === 'in_progress')} style={{ border: 0, padding: 0, margin: 0 }}>
              <div className="field"><label htmlFor="pp">Mahsulot</label>
                <select id="pp" className="input" required value={productId} onChange={(e) => setProductId(e.target.value)}>
                  <option value="">— tanlang —</option>
                  {products.data?.map((p) => <option key={p.id} value={p.id}>{p.name} (omborda {qty(p.stock)})</option>)}
                </select>
                {products.data?.length === 0 && <small className="muted">Avval "Texnologik kartalar"da karta yarating.</small>}</div>
              <div className="svc-two">
                <div className="field"><label htmlFor="pq">Reja ({unit || 'miqdor'})</label><input id="pq" className="input num" inputMode="decimal" required value={amount} onChange={(e) => setAmount(e.target.value)} /></div>
                <div className="field"><label htmlFor="pd">Muddat</label><input id="pd" type="date" className="input" value={due} onChange={(e) => setDue(e.target.value)} /></div>
              </div>
              <div className="field"><label htmlFor="pn">Izoh</label><input id="pn" className="input" value={note} onChange={(e) => setNote(e.target.value)} /></div>
            </fieldset>
            {done && (
              <div className="svc-two">
                <div className="field"><label htmlFor="pr">Haqiqatda chiqdi ({unit})</label><input id="pr" className="input num" inputMode="decimal" autoFocus value={produced} onChange={(e) => setProduced(e.target.value)} /></div>
                <div className="field"><label htmlFor="pe">Qo'shimcha xarajat (ish haqi, svet), so'm</label><input id="pe" className="input num" inputMode="numeric" placeholder="0" value={extra} onChange={(e) => setExtra(e.target.value)} /></div>
              </div>
            )}
            {productId && n > 0 && (bom.data?.length ?? 0) > 0 && (
              <div className="field"><span className="muted" style={{ fontSize: 13 }}>Kerakli xom ashyo ({qty(n)} {unit} uchun)</span>
                {bom.data!.map((b) => {
                  const need = Math.round(b.qty * n * 1000) / 1000;
                  const short = need > b.stock;
                  return (
                    <div key={b.ingredient_id} className={`row prod-need${short ? ' short' : ''}`}>
                      <span style={{ flex: 1 }}>{b.name}</span>
                      <span className="num">{qty(need)} {b.unit}</span>
                      <small className="num muted">omborda {qty(b.stock)}</small>
                      {short && <span className="badge badge-bad">yetmaydi {qty(Math.round((need - b.stock) * 1000) / 1000)}</span>}
                    </div>
                  );
                })}
                <small className="muted">Xom ashyo: {som(Math.round(matCost))}{num(extra) > 0 ? ` + ${som(num(extra))}` : ''} → 1 {unit} ≈ <b className="num">{som(Math.round((matCost + (done ? num(extra) || 0 : 0)) / n))}</b></small>
              </div>
            )}
            {error && <p className="error" role="alert">{error}</p>}
            {!closed && (
              <div className="toolbar">
                {!done && order?.status !== 'in_progress' && <button className="btn btn-primary" disabled={save.isPending || !productId || !(num(amount) > 0)}>{save.isPending ? 'Saqlanmoqda…' : 'Saqlash'}</button>}
                {order?.status === 'planned' && !done && <button type="button" className="btn" onClick={() => status.mutate('in_progress')}>Boshlash</button>}
                {order && !done && <button type="button" className="btn btn-success" onClick={() => setDone(true)}>Bajarildi</button>}
                {done && <button className="btn btn-success" disabled={complete.isPending || !(num(produced) > 0)}>{complete.isPending ? 'Saqlanmoqda…' : 'Tasdiqlash: omborga'}</button>}
                {order && !done && <button type="button" className="btn btn-ghost" onClick={() => { if (confirm('Buyurtma bekor qilinsinmi?')) status.mutate('cancelled'); }}>Bekor</button>}
              </div>
            )}
            {order?.status === 'done' && <p className="muted">Chiqdi {qty(order.produced_qty!)} {order.unit}; xom ashyo {som(order.material_cost ?? 0)} + {som(order.extra_cost)}; 1 {order.unit} = {som(order.unit_cost ?? 0)}</p>}
          </>
        )}
      </form>
    </div>
  );
}

// ---- texnologik kartalar
function Boms() {
  const products = useQuery({ queryKey: ['prod-products'], queryFn: () => api<ProdProduct[]>('/v1/prod/products') });
  const [edit, setEdit] = useState<{ id: string; name: string; unit: string } | null>(null);
  const [q, setQ] = useState('');
  const found = useQuery({ queryKey: ['products', 'prod', q], enabled: q.trim().length >= 2,
    queryFn: () => api<{ items: Product[] }>(`/v1/products?limit=8&q=${encodeURIComponent(q.trim())}`) });
  return (
    <>
      <label className="search" style={{ marginBottom: 8 }}><Search size={17} aria-hidden />
        <input className="input" placeholder="Karta yaratish: mahsulot nomi (non, stol, ko'ylak…)" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Mahsulot qidirish" /></label>
      {q.trim().length >= 2 && (
        <div className="cats" style={{ marginBottom: 12 }}>
          {found.data?.items.map((p) => <button key={p.id} className="btn chip" onClick={() => { setEdit({ id: p.id, name: p.name, unit: p.unit }); setQ(''); }}>{p.name}</button>)}
          {found.data?.items.length === 0 && <small className="muted">Topilmadi: avval Tovarlar bo'limida mahsulotni yarating.</small>}
        </div>
      )}
      {products.data?.length === 0 && <Empty icon={Factory} title="Texnologik karta yo'q">Yuqorida mahsulotni tanlang va 1 dona uchun xom ashyoni yozing.</Empty>}
      <div className="list">
        {products.data?.map((p) => (
          <button key={p.id} className="card sale-row" onClick={() => setEdit(p)}>
            <Factory size={20} className="muted" aria-hidden />
            <span className="who">{p.name}<small>{p.materials} xil xom ashyo · omborda {qty(p.stock)} {p.unit}</small></span>
            <span className="r"><b className="num">{som(p.bom_cost)}</b><small className="muted">sotuv {som(p.sell_price)} · foyda {som(p.sell_price - p.bom_cost)}</small></span>
          </button>
        ))}
      </div>
      {edit && <BomSheet product={edit} onClose={() => setEdit(null)} />}
    </>
  );
}

function BomSheet({ product, onClose }: { product: { id: string; name: string; unit: string }; onClose: () => void }) {
  const qc = useQueryClient();
  const bom = useQuery({ queryKey: ['prod-bom', product.id], queryFn: () => api<BomLine[]>(`/v1/prod/bom/${product.id}`) });
  const [lines, setLines] = useState<(BomLine & { text: string })[] | null>(null);
  const [q, setQ] = useState('');
  const [error, setError] = useState('');
  const found = useQuery({ queryKey: ['products', 'prod-ing', q], enabled: q.trim().length >= 2,
    queryFn: () => api<{ items: Product[] }>(`/v1/products?limit=8&q=${encodeURIComponent(q.trim())}`) });
  const ls = lines ?? (bom.data ?? []).map((b) => ({ ...b, text: String(b.qty).replace('.', ',') }));
  const save = useMutation({
    mutationFn: () => api(`/v1/prod/bom/${product.id}`, { method: 'PUT', body: JSON.stringify({ items: ls.map((l) => ({ ingredient_id: l.ingredient_id, qty: num(l.text) })) }) }),
    onSuccess: () => { for (const k of ['prod-products', 'prod-bom', 'prod-orders']) void qc.invalidateQueries({ queryKey: [k] }); onClose(); },
    onError: (e) => setError(e instanceof ApiError ? e.message : 'Xato'),
  });
  const cost = ls.reduce((s, l) => s + (num(l.text) || 0) * l.buy_price, 0);
  return (
    <div className="sheet" onClick={onClose}>
      <form className="card" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>{product.name}: 1 {product.unit} uchun</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        {ls.map((l, i) => (
          <div key={l.ingredient_id} className="recipe-line" style={{ gridTemplateColumns: '1fr 90px auto auto' }}>
            <span>{l.name} <small className="muted num">{som(l.buy_price)} / {l.unit}</small></span>
            <input className="input" inputMode="decimal" aria-label={`${l.name} miqdori (${l.unit})`} value={l.text}
              onChange={(e) => setLines(ls.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))} />
            <small className="muted">{l.unit}</small>
            <button type="button" className="btn btn-ghost btn-icon" aria-label={`${l.name} ni olib tashlash`} onClick={() => setLines(ls.filter((_, j) => j !== i))}><Trash2 size={16} /></button>
          </div>
        ))}
        <label className="search"><Search size={17} aria-hidden />
          <input className="input" placeholder="Xom ashyo qo'shish: un, taxta, mato…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Xom ashyo qidirish" /></label>
        {found.data && q.trim().length >= 2 && (
          <div className="cats" style={{ margin: '6px 0' }}>
            {found.data.items.filter((p) => p.id !== product.id && !ls.some((l) => l.ingredient_id === p.id)).map((p) => (
              <button type="button" key={p.id} className="btn chip" onClick={() => {
                setLines([...ls, { ingredient_id: p.id, name: p.name, unit: p.unit, qty: 0, buy_price: p.buy_price, stock: p.stock, text: p.unit === 'kg' || p.unit === 'litr' || p.unit === 'metr' ? '0,1' : '1' }]);
                setQ('');
              }}>{p.name} <small className="muted">{qty(p.stock)} {p.unit}</small></button>
            ))}
          </div>
        )}
        <div className="total"><span>1 {product.unit} xom ashyosi</span><span className="num">{som(Math.round(cost))}</span></div>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn btn-primary" style={{ width: '100%' }} disabled={save.isPending}>{save.isPending ? 'Saqlanmoqda…' : 'Saqlash'}</button>
      </form>
    </div>
  );
}
