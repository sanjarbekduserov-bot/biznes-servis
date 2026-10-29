import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { PaymentType, Product, SaleCreate, SaleResult } from '@biznes/schemas';
import { ApiError, api, post } from '../../shared/api/client';
import { qty, som } from '../../shared/format';
import { useBarcodeScanner } from '../../shared/useBarcodeScanner';
import { CameraScanner } from '../../shared/CameraScanner';
import { all, put, clear } from '../../shared/offline/idb';
import { enqueueSale, isNetworkError, useOffline, dismissReview } from '../../shared/offline/sales';
import { useBranches } from '../../shared/branch';
import { useNeedBranch } from '../settings/Branches';

interface Line { product: Product; qty: number }
const PAYS: { id: PaymentType; label: string }[] = [
  { id: 'naqd', label: 'Naqd' }, { id: 'karta', label: 'Karta' },
  { id: 'click_payme', label: 'Click' }, { id: 'nasiya', label: 'Nasiya' },
];

// Tovarlar: onlayn — serverdan va IndexedDB'ga saqlanadi; oflayn — saqlanganidan (TZ 4.3).
async function loadProducts(search: string): Promise<Product[]> {
  try {
    const items: Product[] = [];
    let cursor: string | null = null;
    do {
      type Page = { items: Product[]; next_cursor: string | null };
      const res: Page = await api<Page>(
        `/v1/products?limit=100${search ? `&q=${encodeURIComponent(search)}` : ''}${cursor ? `&cursor=${cursor}` : ''}`);
      items.push(...res.items);
      cursor = search ? null : res.next_cursor;
    } while (cursor && items.length < 2000);
    if (!search) { await clear('products'); await Promise.all(items.map((p) => put('products', p.id, p))); }
    return items;
  } catch (e) {
    if (!isNetworkError(e)) throw e;
    const cached = await all<Product>('products');
    const s = search.toLowerCase();
    return s ? cached.filter((p) => p.name.toLowerCase().includes(s) || p.code === search || p.barcodes.includes(search)) : cached;
  }
}

// Kassa (TZ 1.0, 6.1 va 5.6): qidiruv, USB va kamera skaneri, savatcha, to'lov turi, "Sotish" pastda.
export function Kassa() {
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [cart, setCart] = useState<Line[]>([]);
  const [pay, setPay] = useState<PaymentType>('naqd');
  const [customer, setCustomer] = useState({ name: '', phone: '+998' });
  const [toast, setToast] = useState('');
  const [camera, setCamera] = useState(false);
  const { pending, review } = useOffline();
  const needBranch = useNeedBranch();
  const { currentName, multi } = useBranches();
  // Savatcha o'zgarsa — yangi kalit (bu yangi sotuv); o'zgarmasa, qayta bosish o'sha kalitni yuboradi.
  const [saleKey, setSaleKey] = useState(() => crypto.randomUUID());
  useEffect(() => { setSaleKey(crypto.randomUUID()); }, [cart, pay, customer]);

  const products = useQuery({ queryKey: ['products', search], queryFn: () => loadProducts(search), staleTime: 30_000 });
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

  async function byCode(code: string) {
    try {
      add(await api<Product>(`/v1/products/by-barcode/${encodeURIComponent(code)}`));
      setSearch('');
    } catch (e) {
      if (isNetworkError(e)) {
        const p = (await all<Product>('products')).find((x) => x.barcodes.includes(code));
        if (p) { add(p); return; }
      }
      flash(e instanceof ApiError && e.status === 404 ? `Bunday tovar yo'q: ${code}. Tovarlar bo'limida qo'shing.` : 'Skanerda xato');
    }
  }
  useBarcodeScanner((code) => void byCode(code), !camera);

  const total = useMemo(() => cart.reduce((s, l) => s + Math.round(l.qty * l.product.sell_price), 0), [cart]);
  const nasiyaOk = pay !== 'nasiya' || customer.name.trim().length > 0;

  const reset = () => { setCart([]); setPay('naqd'); setCustomer({ name: '', phone: '+998' }); };

  const sell = useMutation({
    mutationFn: async () => {
      const body: SaleCreate = {
        payment_type: pay,
        items: cart.map((l) => ({ product_id: l.product.id, qty: l.qty })),
        // Mijoz qurilmasidagi vaqt: oflayn navbatdan kech yuborilsa ham sotuv vaqti to'g'ri qoladi
        offline_created_at: new Date().toISOString(),
        ...(pay === 'nasiya' ? { customer: {
          name: customer.name.trim(),
          ...(/^\+998\d{9}$/.test(customer.phone) ? { phone: customer.phone } : {}),
        } } : {}),
      };
      try {
        return { online: true as const, res: await post<SaleResult>('/v1/sales', body, saleKey, 8_000) };
      } catch (e) {
        if (!isNetworkError(e)) throw e;
        await enqueueSale({ key: saleKey, body, created_at: body.offline_created_at!, total, label: cart.map((l) => l.product.name).join(', ') });
        return { online: false as const };
      }
    },
    onSuccess: (r) => {
      flash(r.online ? `Sotildi: ${som(r.res.total)}` : `Internet yo'q: sotuv saqlandi (${som(total)}), keyin yuboriladi`);
      reset();
      void qc.invalidateQueries({ queryKey: ['products'] });
      void qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (e) => {
      flash(e instanceof ApiError ? e.message : 'Xato');
      void qc.invalidateQueries({ queryKey: ['products'] });
    },
  });

  return (
    <div className="kassa">
      <section>
        {pending > 0 && <div className="banner" role="status">Yuborilishi kutilayotgan sotuvlar: {pending}</div>}
        {needBranch && <div className="banner" role="status">Filial tanlanmagan: sotuvlar «{currentName}» filialiga yoziladi. Yuqorida filialni tanlang.</div>}
        {multi && !needBranch && <p className="muted" style={{ margin: '0 0 8px' }}>Filial: <strong>{currentName}</strong></p>}
        {review.length > 0 && (
          <div className="card" style={{ marginBottom: 12, borderColor: 'var(--danger)' }}>
            <strong>Ko'rib chiqish kerak ({review.length})</strong>
            {review.map((r) => (
              <div key={r.key} className="row" style={{ marginTop: 8 }}>
                <span>{r.label} — {som(r.total)}<br /><small className="error">{r.error}</small></span>
                <button className="btn" onClick={() => void dismissReview(r.key)}>Tushunarli</button>
              </div>
            ))}
          </div>
        )}
        <div className="toolbar">
          <input className="input" placeholder="Tovar qidirish yoki shtrix-kod…" value={search}
            onChange={(e) => setSearch(e.target.value)} aria-label="Tovar qidirish" />
          <button className="btn" onClick={() => setCamera(true)}>Skaner</button>
        </div>
        {products.isLoading && <div className="grid">{Array.from({ length: 6 }, (_, i) => <div key={i} className="skeleton" style={{ height: 84 }} />)}</div>}
        {products.data && products.data.length === 0 && <p className="muted">Tovar topilmadi.</p>}
        <div className="grid">
          {products.data?.slice(0, 120).map((p) => (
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
      {camera && <CameraScanner onCode={(c) => void byCode(c)} onClose={() => setCamera(false)} />}
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}
