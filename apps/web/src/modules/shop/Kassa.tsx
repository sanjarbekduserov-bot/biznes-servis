import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { PaymentType, Product, SaleResult } from '@biznes/schemas';
import { ApiError, api, post } from '../../shared/api/client';
import { qty, som } from '../../shared/format';
import { useBarcodeScanner } from '../../shared/useBarcodeScanner';

interface Line { product: Product; qty: number }
const PAYS: { id: PaymentType; label: string }[] = [
  { id: 'naqd', label: 'Naqd' }, { id: 'karta', label: 'Karta' },
  { id: 'click_payme', label: 'Click' }, { id: 'nasiya', label: 'Nasiya' },
];

// Kassa (TZ 1.0, 6.1 va 5.6): qidiruv, skaner, savatcha, to'lov turi, "Sotish" pastda.
export function Kassa() {
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [cart, setCart] = useState<Line[]>([]);
  const [pay, setPay] = useState<PaymentType>('naqd');
  const [customer, setCustomer] = useState({ name: '', phone: '+998' });
  const [toast, setToast] = useState('');
  // Bitta savatcha — bitta Idempotency-Key: tarmoq uzilib qayta yuborilsa ham sotuv bir marta yoziladi.
  // Savatcha o'zgarsa — yangi kalit (bu yangi sotuv); o'zgarmasa, qayta bosish o'sha kalitni yuboradi.
  const [saleKey, setSaleKey] = useState(() => crypto.randomUUID());
  useEffect(() => { setSaleKey(crypto.randomUUID()); }, [cart, pay, customer]);

  const products = useQuery({
    queryKey: ['products', search],
    queryFn: () => api<{ items: Product[] }>(`/v1/products?limit=60${search ? `&q=${encodeURIComponent(search)}` : ''}`),
    staleTime: 30_000,
  });

  const flash = (m: string) => { setToast(m); setTimeout(() => setToast(''), 3000); };

  function add(p: Product, n = 1) {
    setCart((c) => {
      const i = c.findIndex((l) => l.product.id === p.id);
      const cur = i >= 0 ? c[i]!.qty : 0;
      if (cur + n > p.stock) { flash(`«${p.name}» omborda faqat ${qty(p.stock)}`); return c; }
      if (cur + n <= 0) return c.filter((l) => l.product.id !== p.id);
      if (i < 0) return [...c, { product: p, qty: n }];
      return c.map((l, j) => (j === i ? { ...l, qty: l.qty + n } : l));
    });
  }

  useBarcodeScanner(async (code) => {
    try {
      add(await api<Product>(`/v1/products/by-barcode/${encodeURIComponent(code)}`));
      setSearch('');
    } catch (e) {
      flash(e instanceof ApiError && e.status === 404 ? `Bunday tovar yo'q: ${code}` : 'Skanerda xato');
    }
  });

  const total = useMemo(() => cart.reduce((s, l) => s + Math.round(l.qty * l.product.sell_price), 0), [cart]);
  const nasiyaOk = pay !== 'nasiya' || customer.name.trim().length > 0;

  const sell = useMutation({
    mutationFn: () => post<SaleResult>('/v1/sales', {
      payment_type: pay,
      items: cart.map((l) => ({ product_id: l.product.id, qty: l.qty })),
      ...(pay === 'nasiya' ? { customer: {
        name: customer.name.trim(),
        ...(/^\+998\d{9}$/.test(customer.phone) ? { phone: customer.phone } : {}),
      } } : {}),
    }, saleKey),
    onSuccess: (r) => {
      flash(`Sotildi: ${som(r.total)}`);
      setCart([]); setPay('naqd'); setCustomer({ name: '', phone: '+998' });
      void qc.invalidateQueries({ queryKey: ['products'] });
      void qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (e) => {
      flash(e instanceof ApiError ? e.message : "Aloqa yo'q. Qayta bosing — sotuv ikki marta yozilmaydi");
      // Qoldiq yoki narx o'zgargan bo'lishi mumkin: ro'yxatni yangilaymiz, kalit esa saqlanadi
      void qc.invalidateQueries({ queryKey: ['products'] });
    },
  });

  return (
    <div className="kassa">
      <section>
        <input className="input" placeholder="Tovar qidirish yoki shtrix-kod…" value={search}
          onChange={(e) => setSearch(e.target.value)} aria-label="Tovar qidirish" style={{ marginBottom: 12 }} />
        {products.isLoading && <div className="grid">{Array.from({ length: 6 }, (_, i) => <div key={i} className="skeleton" style={{ height: 84 }} />)}</div>}
        {products.data && products.data.items.length === 0 && <p className="muted">Tovar topilmadi.</p>}
        <div className="grid">
          {products.data?.items.map((p) => (
            <button key={p.id} className={`btn prod${p.stock <= p.min_stock ? ' low' : ''}`}
              onClick={() => add(p)} disabled={p.stock <= 0}>
              <span>{p.name}</span>
              <span className="num">{som(p.sell_price)}</span>
              <span className="stock muted num">Qoldiq: {qty(p.stock)} {p.unit}</span>
            </button>
          ))}
        </div>
      </section>

      <aside className="card cart" aria-label="Savatcha">
        <h2 style={{ fontSize: 16, marginTop: 0 }}>Savatcha</h2>
        {cart.length === 0 && <p className="muted">Tovar tanlang yoki skanerlang.</p>}
        {cart.map((l) => (
          <div key={l.product.id} className="cart-line">
            <span>{l.product.name}</span>
            <span className="qty">
              <button className="btn" aria-label="Kamaytirish" onClick={() => add(l.product, -1)}>−</button>
              <span className="num">{qty(l.qty)}</span>
              <button className="btn" aria-label="Ko'paytirish" onClick={() => add(l.product, 1)}>+</button>
            </span>
            <span className="num">{som(Math.round(l.qty * l.product.sell_price))}</span>
          </div>
        ))}
        <div className="pays" role="group" aria-label="To'lov turi">
          {PAYS.map((p) => (
            <button key={p.id} className="btn chip" aria-pressed={pay === p.id} onClick={() => setPay(p.id)}>{p.label}</button>
          ))}
        </div>
        {pay === 'nasiya' && (
          <>
            <div className="field"><label htmlFor="cn">Mijoz ismi</label>
              <input id="cn" className="input" value={customer.name} onChange={(e) => setCustomer({ ...customer, name: e.target.value })} /></div>
            <div className="field"><label htmlFor="cp">Telefon</label>
              <input id="cp" className="input" inputMode="tel" value={customer.phone} onChange={(e) => setCustomer({ ...customer, phone: e.target.value })} /></div>
          </>
        )}
        <div className="total"><span>Jami</span><span className="num">{som(total)}</span></div>
        <button className="btn btn-success" style={{ width: '100%' }}
          disabled={cart.length === 0 || !nasiyaOk || sell.isPending} onClick={() => sell.mutate()}>
          {sell.isPending ? 'Saqlanmoqda…' : 'Sotish'}
        </button>
      </aside>
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}
