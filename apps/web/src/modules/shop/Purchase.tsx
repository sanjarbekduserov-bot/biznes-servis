import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { PaymentType, Product } from '@biznes/schemas';
import { ApiError, api, post } from '../../shared/api/client';
import { qty, som } from '../../shared/format';
import { useBarcodeScanner } from '../../shared/useBarcodeScanner';
import { CameraScanner } from '../../shared/CameraScanner';

interface Line { product: Product; qty: string; price: string }

// Kirim (TZ 1.0, 6.1): tovar → miqdor → kirim narxi; yetkazib beruvchi; nasiya muddati.
export function Purchase() {
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const [supplier, setSupplier] = useState('');
  const [pay, setPay] = useState<PaymentType>('naqd');
  const [msg, setMsg] = useState('');
  const [camera, setCamera] = useState(false);
  const [key, setKey] = useState(() => crypto.randomUUID());
  useEffect(() => { setKey(crypto.randomUUID()); }, [lines, supplier, pay]);

  const found = useQuery({
    queryKey: ['purchase-search', q], enabled: q.length >= 2,
    queryFn: () => api<{ items: Product[] }>(`/v1/products?limit=10&q=${encodeURIComponent(q)}`),
  });
  const suppliers = useQuery({ queryKey: ['suppliers'], queryFn: () => api<{ id: string; name: string }[]>('/v1/suppliers') });
  const today = useQuery({ queryKey: ['purchases-today'], queryFn: () =>
    api<{ id: string; created_at: string; supplier: string; total: number; payment_type: string }[]>('/v1/purchases') });

  const addProduct = (p: Product) => {
    setLines((l) => (l.some((x) => x.product.id === p.id) ? l : [...l, { product: p, qty: '1', price: String(p.buy_price) }]));
    setQ('');
  };
  const byCode = async (code: string) => {
    try { addProduct(await api<Product>(`/v1/products/by-barcode/${encodeURIComponent(code)}`)); }
    catch { setMsg(`Bunday tovar yo'q: ${code}`); }
  };
  useBarcodeScanner((c) => void byCode(c), !camera);

  const n = (s: string) => Number(s.replace(/\s/g, '').replace(',', '.'));
  const total = useMemo(() => lines.reduce((s, l) => s + Math.round(n(l.qty) * n(l.price)), 0), [lines]);
  const valid = lines.length > 0 && lines.every((l) => n(l.qty) > 0 && n(l.price) >= 0) && (pay !== 'nasiya' || supplier.trim());

  const save = useMutation({
    mutationFn: () => post<{ total: number }>('/v1/purchases', {
      payment_type: pay, supplier: supplier.trim(),
      items: lines.map((l) => ({ product_id: l.product.id, qty: n(l.qty), buy_price: Math.round(n(l.price)) })),
    }, key),
    onSuccess: (r) => {
      setMsg(`Kirim saqlandi: ${som(r.total)}`);
      setLines([]); setSupplier(''); setPay('naqd');
      for (const k of ['products', 'products-admin', 'purchases-today', 'suppliers']) void qc.invalidateQueries({ queryKey: [k] });
    },
    onError: (e) => setMsg(e instanceof ApiError ? e.message : "Aloqa yo'q. Qayta bosing — kirim ikki marta yozilmaydi"),
  });

  return (
    <div className="kassa">
      <section className="card">
        <div className="toolbar">
          <input className="input" placeholder="Tovar qidirish yoki skanerlang" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Tovar qidirish" />
          <button className="btn" onClick={() => setCamera(true)}>Skaner</button>
        </div>
        {found.data?.items.map((p) => (
          <button key={p.id} className="btn row" style={{ width: '100%', marginBottom: 6 }} onClick={() => addProduct(p)}>
            <span>{p.name}</span><span className="muted num">qoldiq {qty(p.stock)}</span>
          </button>
        ))}
        {lines.length === 0 && <p className="muted">Kirim qilinadigan tovarlarni qo'shing.</p>}
        {lines.map((l, i) => (
          <div key={l.product.id} className="cart-line" style={{ gridTemplateColumns: '1fr 90px 120px auto' }}>
            <span>{l.product.name}</span>
            <input className="input" aria-label="Miqdor" inputMode="decimal" value={l.qty}
              onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x)))} />
            <input className="input" aria-label="Kirim narxi" inputMode="numeric" value={l.price}
              onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, price: e.target.value } : x)))} />
            <button className="btn" aria-label="Olib tashlash" onClick={() => setLines(lines.filter((_, j) => j !== i))}>×</button>
          </div>
        ))}
      </section>
      <aside className="card">
        <div className="field"><label htmlFor="sup">Yetkazib beruvchi</label>
          <input id="sup" className="input" list="sup-list" value={supplier} onChange={(e) => setSupplier(e.target.value)} />
          <datalist id="sup-list">{suppliers.data?.map((s) => <option key={s.id} value={s.name} />)}</datalist></div>
        <div className="pays" role="group" aria-label="To'lov turi">
          {(['naqd', 'karta', 'click_payme', 'nasiya'] as PaymentType[]).map((p) => (
            <button key={p} className="btn chip" aria-pressed={pay === p} onClick={() => setPay(p)}>
              {{ naqd: 'Naqd', karta: 'Karta', click_payme: 'Click', nasiya: 'Nasiya' }[p]}</button>
          ))}
        </div>
        {pay === 'nasiya' && !supplier.trim() && <p className="muted">Nasiya uchun yetkazib beruvchini yozing.</p>}
        <div className="total"><span>Jami</span><span className="num">{som(total)}</span></div>
        <button className="btn btn-success" style={{ width: '100%' }} disabled={!valid || save.isPending} onClick={() => save.mutate()}>
          {save.isPending ? 'Saqlanmoqda…' : 'Kirimni saqlash'}</button>
        {msg && <p role="status" style={{ marginTop: 12 }}>{msg}</p>}
        <h3 style={{ fontSize: 15 }}>Bugungi kirimlar</h3>
        {today.data?.length === 0 && <p className="muted">Hali yo'q.</p>}
        {today.data?.map((p) => (
          <div key={p.id} className="row"><span>{p.supplier || '—'} <small className="muted">{new Date(p.created_at).toLocaleTimeString('uz-UZ', { hour: '2-digit', minute: '2-digit' })}</small></span><span className="num">{som(p.total)}</span></div>
        ))}
      </aside>
      {camera && <CameraScanner continuous={false} onCode={(c) => void byCode(c)} onClose={() => setCamera(false)} />}
    </div>
  );
}
