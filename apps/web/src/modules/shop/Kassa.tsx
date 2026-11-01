import { Fragment, useEffect, useMemo, useState } from 'react';
import { CloudOff, PackageSearch, ReceiptText, ScanBarcode, Search, ShoppingBasket, X } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { promoCalc, type PaymentType, type Product, type Promotion, type SaleCreate, type SaleResult } from '@biznes/schemas';
import { ApiError, api, post } from '../../shared/api/client';
import { qty, som } from '../../shared/format';
import { useBarcodeScanner } from '../../shared/useBarcodeScanner';
import { CameraScanner } from '../../shared/CameraScanner';
import { all, put, clear, get } from '../../shared/offline/idb';
import { enqueueSale, isTemporaryError, useOffline, dismissReview } from '../../shared/offline/sales';
import { useBranches } from '../../shared/branch';
import { useNeedBranch } from '../settings/Branches';
import { useAuth } from '../../shared/auth';
import { useTenant } from '../../shared/tenant';
import { ReceiptSheet, type ReceiptData } from './Sales';
import { WeightSheet } from './WeightSheet';
import { ShiftBar } from './Shift';
import { SUB, fromSub, isWeighed, parseNum, toSub } from './weight';
import { useUsdRate } from './Variants';
import { usdFull, usdNum, usdSplit } from '../../shared/usd';

interface Line { product: Product; qty: number }
// Qoldig'i yuritilmaydigan tovar (retseptli taom, xizmat): qoldiq tekshirilmaydi, masalliqlarni server tekshiradi
const untracked = (p: Product) => p.track_stock === false || p.has_recipe === true;
const WHOLE = new Set(['dona', 'quti']);   // donali tovar — faqat butun son
const toNum = (v: string) => Number(v.replace(/\s/g, '').replace(',', '.'));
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
        `/v1/products?sellable=1&limit=100${search ? `&q=${encodeURIComponent(search)}` : ''}${cursor ? `&cursor=${cursor}` : ''}`);
      items.push(...res.items);
      cursor = search ? null : res.next_cursor;
    } while (cursor && items.length < 2000);
    if (!search) { await clear('products'); await Promise.all(items.map((p) => put('products', p.id, p))); }
    return items;
  } catch (e) {
    if (!isTemporaryError(e)) throw e;
    const cached = (await all<Product>('products')).filter((p) => !p.has_variants);   // eski keshda shablon bo'lishi mumkin
    const s = search.toLowerCase();
    return s ? cached.filter((p) => p.name.toLowerCase().includes(s) || p.code === search || p.barcodes.includes(search)) : cached;
  }
}

// Miqdor maydoni: yozish paytida qoralama ("0," kabi oraliq qiymat tovarni o'chirmasin),
// maydondan chiqqanda yoki Enter bosilganda qo'llanadi; +/− bosilsa yangilanadi.
function QtyInput({ line, onCommit }: { line: Line; onCommit: (v: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => { if (draft !== null) onCommit(draft); setDraft(null); };
  return (
    <input className="num" inputMode={WHOLE.has(line.product.unit) ? 'numeric' : 'decimal'} aria-label={`${line.product.name} miqdori`}
      value={draft ?? qty(line.qty)} onChange={(e) => setDraft(e.target.value)} onFocus={(e) => e.target.select()}
      onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } }} />
  );
}

// Tarozi tovari miqdori savatchada: gramm (ml, sm) yoziladi — "350" → 350 g. Qoralama Enter yoki chiqishda qo'llanadi.
function WeighInput({ line, onCommit }: { line: Line; onCommit: (qty: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const u = line.product.unit;
  const commit = () => { if (draft !== null) onCommit(fromSub(u, parseNum(draft) || 0)); setDraft(null); };
  return (
    <label className="weigh-in">
      <input className="num" inputMode="numeric" aria-label={`${line.product.name} miqdori, ${SUB[u]!.label}`}
        value={draft ?? String(toSub(u, line.qty))} onChange={(e) => setDraft(e.target.value)} onFocus={(e) => e.target.select()}
        onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } }} />
      <small aria-hidden>{SUB[u]!.label === 'gramm' ? 'g' : SUB[u]!.label}</small>
    </label>
  );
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
  const [cat, setCat] = useState('');
  const [cartOpen, setCartOpen] = useState(false);
  const [discount, setDiscount] = useState('');
  const [rx, setRx] = useState({ number: '', doctor: '', patient: '' });   // retsept (dorixona)
  const [receipt, setReceipt] = useState<ReceiptData | null>(null);   // oxirgi sotuv cheki
  const [showReceipt, setShowReceipt] = useState(false);
  const [weigh, setWeigh] = useState<Product | null>(null);   // tarozi tovari oynasi
  const [bonus, setBonus] = useState({ phone: '+998', name: '', use: '' });   // bonus: mijoz telefoni, yangi mijoz ismi, ball bilan to'lov
  const [usd, setUsd] = useState('');   // naqd to'lovning dollar qismi (053)
  const usdRate = useUsdRate().data?.current ?? null;
  const user = useAuth((s) => s.user);
  const tenant = useTenant();
  // Narx turi (ulgurji moduli): tanlansa narxlar shu ro'yxatdan, server ham shu narx bilan yozadi
  const wholesale = tenant.data?.modules.includes('wholesale') ?? false;
  const [priceList, setPriceList] = useState('');
  const lists = useQuery({ queryKey: ['ws-lists'], enabled: wholesale, queryFn: () => api<{ id: string; name: string }[]>('/v1/ws/price-lists') });
  const listPrices = useQuery({
    queryKey: ['ws-prices', priceList], enabled: Boolean(priceList),
    queryFn: async () => new Map((await api<{ product_id: string; price: number | null }[]>(`/v1/ws/price-lists/${priceList}/prices`))
      .filter((x) => x.price !== null).map((x) => [x.product_id, x.price!])),
  });
  const price = (p: Product) => (priceList ? listPrices.data?.get(p.id) : undefined) ?? p.sell_price;
  // Aksiyalar (025): kassa oflaynda ham ko'rsatadi (IndexedDB'dagi nusxa), summani baribir server hisoblaydi
  const promos = useQuery({ queryKey: ['promotions'], staleTime: 60_000, retry: false, queryFn: async () => {
    try { const r = await api<Promotion[]>('/v1/promotions'); await put('kv', 'promotions', r); return r; }
    catch (e) { if (!isTemporaryError(e)) return []; return (await get<Promotion[]>('kv', 'promotions')) ?? []; }
  } });
  const bonusOn = (tenant.data?.settings.bonus_pct ?? 0) > 0;
  const bonusPhoneOk = /^\+998\d{9}$/.test(bonus.phone);
  const cust = useQuery({ queryKey: ['cust-lookup', bonus.phone], enabled: bonusOn && bonusPhoneOk && pay !== 'nasiya', retry: false,
    queryFn: () => api<{ id: string; name: string; bonus: number }>(`/v1/customers/lookup?phone=${encodeURIComponent(bonus.phone)}`)
      .catch((e) => { if (e instanceof ApiError && e.status === 404) return null; throw e; }) });
  const maxPct = user?.role === 'owner' || user?.role === 'manager' ? 100 : tenant.data?.settings.max_discount_pct ?? 10;
  const { pending, review } = useOffline();
  const needBranch = useNeedBranch();
  const { currentName, multi } = useBranches();
  // Savatcha o'zgarsa — yangi kalit (bu yangi sotuv); o'zgarmasa, qayta bosish o'sha kalitni yuboradi.
  const [saleKey, setSaleKey] = useState(() => crypto.randomUUID());
  useEffect(() => { setSaleKey(crypto.randomUUID()); }, [cart, pay, customer, discount, priceList, rx, bonus]);

  const products = useQuery({ queryKey: ['products', search], queryFn: () => loadProducts(search), staleTime: 30_000 });
  const flash = (m: string, ms = 3000) => { setToast(m); setTimeout(() => setToast(''), ms); };

  function add(p: Product, n = 1) {
    setCart((c) => {
      const i = c.findIndex((l) => l.product.id === p.id);
      const cur = i >= 0 ? c[i]!.qty : 0;
      const next = Math.round((cur + n) * 1000) / 1000;
      if (!untracked(p) && next > p.stock) { flash(`«${p.name}» omborda faqat ${qty(p.stock)}`); return c; }
      if (next <= 0) return c.filter((l) => l.product.id !== p.id);
      if (i < 0) return [...c, { product: p, qty: next }];
      return c.map((l, j) => (j === i ? { ...l, qty: next } : l));
    });
  }

  // Tovar tanlandi: tarozi tovari (kg, litr, metr) — gramm/summa oynasi; donali — darhol savatchaga
  const pick = (p: Product) => (isWeighed(p.unit) ? setWeigh(p) : add(p));
  // Tarozi oynasidan: aniq miqdor (savatchadagini almashtiradi)
  function putLine(p: Product, n: number) {
    setCart((c) => (c.some((l) => l.product.id === p.id)
      ? c.map((l) => (l.product.id === p.id ? { ...l, qty: n } : l)) : [...c, { product: p, qty: n }]));
  }

  // Miqdorni qo'lda kiritish (kg uchun 0,5 kabi); donali tovarda butun son
  function setQty(p: Product, raw: string) {
    let n = toNum(raw);
    if (!Number.isFinite(n) || n < 0) return;
    if (WHOLE.has(p.unit)) n = Math.round(n);
    n = Math.round(n * 1000) / 1000;
    if (!untracked(p) && n > p.stock) { flash(`«${p.name}» omborda faqat ${qty(p.stock)}`); n = p.stock; }
    setCart((c) => (n === 0 ? c.filter((l) => l.product.id !== p.id) : c.map((l) => (l.product.id === p.id ? { ...l, qty: n } : l))));
  }

  async function byCode(code: string) {
    try {
      const p = await api<Product>(`/v1/products/by-barcode/${encodeURIComponent(code)}`);
      // Qadoq (quti) shtrix-kodi — butun qadoq qo'shiladi
      if (p.scanned_pack && p.pack_size) add(p, p.pack_size); else pick(p);
      setSearch('');
    } catch (e) {
      if (isTemporaryError(e)) {
        const cached = await all<Product>('products');
        const box = cached.find((x) => x.pack_barcode === code && x.pack_size);
        if (box) { add(box, box.pack_size!); return; }
        const p = cached.find((x) => x.barcodes.includes(code));
        if (p) { pick(p); return; }
      }
      flash(e instanceof ApiError && e.status === 404 ? `Bunday tovar yo'q: ${code}. Tovarlar bo'limida qo'shing.` : 'Skanerda xato');
    }
  }
  useBarcodeScanner((code) => void byCode(code), !camera && !weigh);

  const gross = useMemo(() => cart.reduce((s, l) => s + Math.round(l.qty * price(l.product)), 0), [cart, priceList, listPrices.data]);
  const promo = useMemo(() => (priceList ? null : promoCalc(cart.map((l) => ({ product_id: l.product.id, qty: l.qty, price: l.product.sell_price,
    category: l.product.category })), promos.data ?? [], new Date().toLocaleDateString('sv-SE'))), [cart, priceList, promos.data]);
  const pd = promo?.discount ?? 0;
  const net = gross - pd;
  const disc = Math.max(0, Math.round(toNum(discount) || 0));
  const discMax = Math.floor((net * maxPct) / 100);
  const discErr = disc > discMax ? `Chegirma ko'pi bilan ${som(discMax)}${maxPct < 100 ? ` (${maxPct}%)` : ''}` : '';
  const discOk = Math.min(disc, net);
  const bonusCust = pay !== 'nasiya' && bonusOn && bonusPhoneOk ? cust.data : undefined;
  const bonusMax = bonusCust ? Math.min(bonusCust.bonus, Math.floor(((net - discOk) * (tenant.data?.settings.bonus_max_pct ?? 50)) / 100)) : 0;
  const bu = bonusCust ? Math.max(0, Math.round(toNum(bonus.use) || 0)) : 0;
  const bonusErr = bu > bonusMax ? `Bonus bilan ko'pi bilan ${som(bonusMax)}` : '';
  const total = net - discOk - (bonusErr ? 0 : bu);
  // Dorixona: savatchada retseptli dori bo'lsa — retsept raqami va shifokor majburiy (server ham tekshiradi)
  const needRx = (tenant.data?.modules.includes('pharmacy') ?? false) && cart.some((l) => l.product.rx);
  const rxOk = !needRx || (rx.number.trim().length > 0 && rx.doctor.trim().length >= 2);
  // Dollar: faqat naqd, kurs bo'lsa; qolgani so'mda, ortig'i — qaytim so'mda
  const usdN = pay === 'naqd' && usdRate ? usdNum(usd) : 0;
  const split = usdRate ? usdSplit(total, usdN, usdRate.rate) : null;
  const usdErr = split?.tooMuch ? "Dollar juda ko'p — qaytim 100 dollardan oshmasin" : '';
  const nasiyaOk = (pay !== 'nasiya' || customer.name.trim().length > 0) && !discErr && !bonusErr && rxOk && !usdErr;

  const reset = () => { setCart([]); setPay('naqd'); setCustomer({ name: '', phone: '+998' }); setDiscount(''); setRx({ number: '', doctor: '', patient: '' }); setBonus({ phone: '+998', name: '', use: '' }); setUsd(''); };

  const sell = useMutation({
    mutationFn: async () => {
      const body: SaleCreate = {
        payment_type: pay,
        items: cart.map((l) => ({ product_id: l.product.id, qty: l.qty })),
        // Mijoz qurilmasidagi vaqt: oflayn navbatdan kech yuborilsa ham sotuv vaqti to'g'ri qoladi
        offline_created_at: new Date().toISOString(),
        ...(disc > 0 ? { discount: disc } : {}),
        ...(priceList ? { price_list_id: priceList } : {}),
        ...(needRx ? { prescription: { number: rx.number.trim(), doctor: rx.doctor.trim(), issued_on: new Date().toLocaleDateString('sv-SE'),
          ...(rx.patient.trim() ? { patient: rx.patient.trim() } : {}) } } : {}),
        ...(pay === 'nasiya' ? { customer: {
          name: customer.name.trim(),
          ...(/^\+998\d{9}$/.test(customer.phone) ? { phone: customer.phone } : {}),
        } } : {}),
        // Bonus: tanilgan mijoz yoki yangi (ism bilan) — ball yig'iladi
        ...(pay !== 'nasiya' && bonusOn && bonusPhoneOk && (bonusCust || bonus.name.trim())
          ? { customer: bonusCust ? { id: bonusCust.id } : { name: bonus.name.trim(), phone: bonus.phone } } : {}),
        ...(bu > 0 && !bonusErr ? { bonus_use: bu } : {}),
        // Aksiya ekranda ko'rsatilgan bo'lsa (narx turi tanlanmagan) — server ham qo'llaydi
        ...(priceList ? {} : { promo: true }),
        ...(usdN > 0 && usdRate ? { usd: { cash: usdN, rate: usdRate.rate } } : {}),
      };
      try {
        return { online: true as const, res: await post<SaleResult>('/v1/sales', body, saleKey, 8_000) };
      } catch (e) {
        if (!isTemporaryError(e)) throw e;
        await enqueueSale({ key: saleKey, body, created_at: body.offline_created_at!, total, label: cart.map((l) => l.product.name).join(', ') });
        return { online: false as const };
      }
    },
    onSuccess: (r) => {
      // Chek savatchadagi ma'lumotdan: oflaynda ham chiqadi
      setReceipt({
        id: r.online ? r.res.id : undefined, tenant_name: tenant.data?.name ?? '', created_at: r.online ? r.res.created_at : new Date().toISOString(),
        cashier_name: user?.name, customer_name: pay === 'nasiya' ? customer.name.trim() : null, payment_type: pay,
        items: cart.map((l) => ({ name: l.product.name, unit: l.product.unit, qty: l.qty, price: price(l.product),
          amount: Math.round(l.qty * price(l.product)) })),
        discount: pd + discOk + (bonusErr ? 0 : bu), total: r.online ? r.res.total : total, due_date: r.online ? r.res.due_date : null, offline: !r.online,
        ...(usdN > 0 && usdRate ? { usd_cash: usdN, usd_rate: usdRate.rate } : {}),
      });
      flash(r.online ? `Sotildi: ${som(r.res.total)}${r.res.usd_change ? ` · qaytim ${som(r.res.usd_change)}` : ''}${r.res.bonus_earned ? ` · +${som(r.res.bonus_earned)} bonus` : ''}` : `Internet yo'q: sotuv saqlandi (${som(total)}), keyin yuboriladi`, 6000);
      reset();
      setCartOpen(false);
      void qc.invalidateQueries({ queryKey: ['products'] });
      void qc.invalidateQueries({ queryKey: ['dashboard'] });
      void qc.invalidateQueries({ queryKey: ['shift'] });
    },
    onError: (e) => {
      flash(e instanceof ApiError ? e.message : 'Xato');
      void qc.invalidateQueries({ queryKey: ['products'] });
    },
  });

  const inCart = new Map(cart.map((l) => [l.product.id, l.qty]));
  const cats = [...new Set((products.data ?? []).map((p) => p.category).filter(Boolean))].sort();
  const shown = (products.data ?? []).filter((p) => !cat || p.category === cat).slice(0, 120);
  const items = cart.reduce((n, l) => n + (Number.isInteger(l.qty) ? l.qty : 1), 0);
  const sellLabel = sell.isPending ? 'Saqlanmoqda…' : 'Sotish';

  return (
    <div className="kassa">
      <section>
        <ShiftBar />
        {pending > 0 && <div className="banner" role="status"><CloudOff size={18} aria-hidden />Yuborilishi kutilayotgan sotuvlar: {pending}</div>}
        {needBranch && <div className="banner" role="status">Filial tanlanmagan: sotuvlar «{currentName}» filialiga yoziladi. Yuqorida filialni tanlang.</div>}
        {multi && !needBranch && <p className="muted" style={{ margin: '0 0 10px' }}>Filial: <strong>{currentName}</strong></p>}
        {review.length > 0 && (
          <div className="card" style={{ marginBottom: 12, borderColor: 'var(--anor)' }}>
            <strong>Ko'rib chiqish kerak ({review.length})</strong>
            {review.map((r) => (
              <div key={r.key} className="row" style={{ marginTop: 8 }}>
                <span>{r.label}: {som(r.total)}<br /><small className="error">{r.error}</small></span>
                <button className="btn" onClick={() => void dismissReview(r.key)}>Tushunarli</button>
              </div>
            ))}
          </div>
        )}
        <div className="toolbar">
          <div className="search">
            <Search size={18} aria-hidden />
            <input className="input" placeholder="Tovar nomi, kodi yoki shtrix-kod" value={search}
              onChange={(e) => setSearch(e.target.value)} aria-label="Tovar qidirish" />
          </div>
          <button className="btn" onClick={() => setCamera(true)} aria-label="Skaner"><ScanBarcode size={20} aria-hidden /><span className="only-desktop-inline">Skaner</span></button>
          <a className="btn" href="#/sotuvlar" aria-label="Sotuvlar"><ReceiptText size={20} aria-hidden /><span className="only-desktop-inline">Sotuvlar</span></a>
        </div>
        {wholesale && (lists.data?.length ?? 0) > 0 && (
          <div className="cats" role="group" aria-label="Narx turi">
            <span className="muted" style={{ alignSelf: 'center', fontSize: 13 }}>Narx:</span>
            <button className="btn chip" aria-pressed={!priceList} onClick={() => setPriceList('')}>Chakana</button>
            {lists.data!.map((l) => <button key={l.id} className="btn chip" aria-pressed={priceList === l.id} onClick={() => setPriceList(l.id)}>{l.name}</button>)}
          </div>
        )}
        {cats.length > 1 && (
          <div className="cats" role="group" aria-label="Kategoriya">
            <button className="btn chip" aria-pressed={!cat} onClick={() => setCat('')}>Hammasi</button>
            {cats.map((c) => <button key={c} className="btn chip" aria-pressed={cat === c} onClick={() => setCat(c)}>{c}</button>)}
          </div>
        )}
        {products.isLoading && <div className="grid">{Array.from({ length: 8 }, (_, i) => <div key={i} className="skeleton" style={{ height: 104 }} />)}</div>}
        {products.data && shown.length === 0 && (
          <div className="empty"><PackageSearch size={40} aria-hidden /><span>Tovar topilmadi. Tovarlar bo'limida qo'shing.</span></div>
        )}
        <div className="grid">
          {shown.map((p) => (
            <button key={p.id} className={`btn prod${p.stock <= p.min_stock ? ' low' : ''}${inCart.has(p.id) ? ' in-cart' : ''}`}
              onClick={() => pick(p)} disabled={!untracked(p) && p.stock <= 0}>
              <span>{p.name}{p.rx && <span className="badge badge-warn rx-badge">Rx</span>}</span>
              <span className="num">{som(price(p))}</span>
              <span className="stock muted num">{untracked(p) ? (p.has_recipe ? 'Retsept bo\'yicha' : ' ') : `Qoldiq: ${qty(p.stock)} ${p.unit}`}</span>
              {inCart.has(p.id) && <span className="count num" aria-hidden>{qty(inCart.get(p.id)!)}</span>}
            </button>
          ))}
        </div>
      </section>

      {/* Telefon: pastda suzib turuvchi qator (tez sotish) — savatcha alohida ochiladi */}
      {cart.length > 0 && !cartOpen && (
        <div className="cartbar">
          <button className="btn btn-ghost info" style={{ color: 'inherit', justifyContent: 'flex-start', textAlign: 'left', padding: 0 }}
            onClick={() => setCartOpen(true)} aria-label="Savatchani ochish">
            <span>{items} ta tovar · {PAYS.find((x) => x.id === pay)!.label}<b className="num">{som(total)}</b></span>
          </button>
          <button className="btn btn-success" disabled={!nasiyaOk || sell.isPending} onClick={() => (nasiyaOk ? sell.mutate() : setCartOpen(true))}>{sellLabel}</button>
        </div>
      )}
      {cartOpen && <div className="cart-scrim" onClick={() => setCartOpen(false)} />}

      <aside className={`card cart${cartOpen ? ' open' : ''}`} aria-label="Savatcha">
        <div className="row"><h2>Savatcha</h2>
          <button className="btn btn-ghost btn-icon cart-close" aria-label="Yopish" onClick={() => setCartOpen(false)}><X size={20} /></button></div>
        {cart.length === 0 && (
          <div className="empty" style={{ padding: '20px 8px' }}><ShoppingBasket size={36} aria-hidden /><span>Tovar tanlang yoki shtrix-kodni skanerlang.</span></div>
        )}
        {cart.map((l) => (
          <div key={l.product.id} className="cart-line">
            <span>{l.product.name}<br /><small className="muted num">{som(price(l.product))} / {l.product.unit}</small>
              {/* Qadoqli tovar: bir bosishda butun quti */}
              {Boolean(l.product.pack_size) && (
                <button className="pack-add" onClick={() => add(l.product, l.product.pack_size!)}>
                  +1 {l.product.pack_unit} ({qty(l.product.pack_size!)})</button>
              )}</span>
            {/* Tarozi tovari: summani bosish — gramm/summa oynasi (summadan miqdor) */}
            {isWeighed(l.product.unit)
              ? <button className="sum-btn num" aria-label={`${l.product.name}: summani kiritish`} onClick={() => setWeigh(l.product)}>
                  {som(Math.round(l.qty * price(l.product)))}</button>
              : <span className="num">{som(Math.round(l.qty * price(l.product)))}</span>}
            <span className="qty">
              {/* Tarozi tovari: +/− 100 g (litr, metr — 0,5) yoki gramm (ml, sm) ni yozib kiritish */}
              <button aria-label="Kamaytirish" onClick={() => add(l.product, -(SUB[l.product.unit]?.step ?? 1))}>−</button>
              {isWeighed(l.product.unit)
                ? <WeighInput line={l} onCommit={(n) => (n > 0 ? putLine(l.product, Math.min(n, l.product.stock))
                    : setCart((c) => c.filter((x) => x.product.id !== l.product.id)))} />
                : <QtyInput line={l} onCommit={(v) => setQty(l.product, v)} />}
              <button aria-label="Ko'paytirish" onClick={() => add(l.product, SUB[l.product.unit]?.step ?? 1)}>+</button>
            </span>
          </div>
        ))}
        {needRx && (
          <fieldset className="pack-fields rx-fields">
            <legend className="muted">Retsept (Rx dori uchun majburiy)</legend>
            <div className="field"><label htmlFor="rx-n">Retsept raqami</label>
              <input id="rx-n" className="input" value={rx.number} onChange={(e) => setRx({ ...rx, number: e.target.value })} /></div>
            <div className="field"><label htmlFor="rx-d">Shifokor</label>
              <input id="rx-d" className="input" value={rx.doctor} onChange={(e) => setRx({ ...rx, doctor: e.target.value })} /></div>
            <div className="field" style={{ gridColumn: '1 / -1' }}><label htmlFor="rx-p">Bemor (ixtiyoriy)</label>
              <input id="rx-p" className="input" value={rx.patient} onChange={(e) => setRx({ ...rx, patient: e.target.value })} /></div>
          </fieldset>
        )}
        <div className="pays" role="group" aria-label="To'lov turi">
          {PAYS.map((p) => (
            <button key={p.id} className="btn chip" aria-pressed={pay === p.id} onClick={() => setPay(p.id)}>{p.label}</button>
          ))}
        </div>
        {pay === 'naqd' && usdRate && cart.length > 0 && (
          <div className="field"><label htmlFor="usd">Dollar bilan ($) · kurs {som(usdRate.rate)}</label>
            <div className="row" style={{ gap: 6 }}>
              <input id="usd" className="input num" inputMode="decimal" placeholder="0" value={usd} onChange={(e) => setUsd(e.target.value)} />
              <button type="button" className="btn" onClick={() => setUsd(String(usdFull(total, usdRate.rate)))}>Hammasi $</button>
            </div>
            {split && usdN > 0 && !usdErr && <small className="muted num">
              = {som(split.uzs)}{split.rest > 0 ? ` · so'mda yana ${som(split.rest)}` : ''}{split.change > 0 ? ` · qaytim ${som(split.change)}` : ''}</small>}
            {usdErr && <small className="error">{usdErr}</small>}</div>
        )}
        {pay === 'nasiya' && (
          <>
            <div className="field"><label htmlFor="cn">Mijoz ismi</label>
              <input id="cn" className="input" value={customer.name} onChange={(e) => setCustomer({ ...customer, name: e.target.value })} /></div>
            <div className="field"><label htmlFor="cp">Telefon</label>
              <input id="cp" className="input" inputMode="tel" value={customer.phone} onChange={(e) => setCustomer({ ...customer, phone: e.target.value })} /></div>
          </>
        )}
        {bonusOn && pay !== 'nasiya' && cart.length > 0 && (
          <div className="field"><label htmlFor="bph">Mijoz telefoni (bonus)</label>
            <input id="bph" className="input" inputMode="tel" value={bonus.phone} onChange={(e) => setBonus({ ...bonus, phone: e.target.value })} />
            {bonusCust && <small className="muted">{bonusCust.name} · bonus: <b className="num">{som(bonusCust.bonus)}</b></small>}
            {bonusPhoneOk && cust.data === null && (
              <input className="input" placeholder="Yangi mijoz ismi — ball yig'iladi" aria-label="Yangi mijoz ismi"
                value={bonus.name} onChange={(e) => setBonus({ ...bonus, name: e.target.value })} />
            )}
          </div>
        )}
        {bonusCust && bonusCust.bonus > 0 && (
          <div className="field"><label htmlFor="bu">Bonus bilan to'lash (ko'pi bilan {som(bonusMax)})</label>
            <div className="row" style={{ gap: 6 }}>
              <input id="bu" className="input" inputMode="numeric" placeholder="0" value={bonus.use} onChange={(e) => setBonus({ ...bonus, use: e.target.value })} />
              <button type="button" className="btn" disabled={bonusMax <= 0} onClick={() => setBonus({ ...bonus, use: String(bonusMax) })}>Hammasi</button>
            </div>
            {bonusErr && <small className="error">{bonusErr}</small>}</div>
        )}
        {cart.length > 0 && (
          <div className="field"><label htmlFor="cd">Chegirma (so'm)</label>
            <input id="cd" className="input" inputMode="numeric" placeholder="0" value={discount} onChange={(e) => setDiscount(e.target.value)} />
            {discErr && <small className="error">{discErr}</small>}</div>
        )}
        {(pd > 0 || (disc > 0 && !discErr) || (bu > 0 && !bonusErr)) && (
          <dl className="cart-sum"><dt>Summa</dt><dd className="num">{som(gross)}</dd>
            {promo?.lines.map((l) => <Fragment key={l.product_id}><dt>Aksiya: {l.name}</dt><dd className="num">−{som(l.discount)}</dd></Fragment>)}
            {promo?.threshold && <><dt>Aksiya: {promo.threshold.name}</dt><dd className="num">−{som(promo.threshold.discount)}</dd></>}
            {disc > 0 && !discErr && <><dt>Chegirma</dt><dd className="num">−{som(discOk)}</dd></>}
            {bu > 0 && !bonusErr && <><dt>Bonus</dt><dd className="num">−{som(bu)}</dd></>}
          </dl>
        )}
        <div className="total"><span>Jami</span><span className="num">{som(total)}</span></div>
        <button className="btn btn-success sell"
          disabled={cart.length === 0 || !nasiyaOk || sell.isPending} onClick={() => sell.mutate()}>
          <span>{sellLabel}</span>{cart.length > 0 && !sell.isPending && <span className="num">{som(total)}</span>}
        </button>
      </aside>
      {camera && <CameraScanner onCode={(c) => void byCode(c)} onClose={() => setCamera(false)} />}
      {receipt && showReceipt && <ReceiptSheet r={receipt} onClose={() => setShowReceipt(false)} />}
      {weigh && (
        <WeightSheet product={{ ...weigh, sell_price: price(weigh) }} current={cart.find((l) => l.product.id === weigh.id)?.qty ?? 0}
          onDone={(n) => { putLine(weigh, n); setWeigh(null); }}
          onRemove={cart.some((l) => l.product.id === weigh.id)
            ? () => { setCart((c) => c.filter((l) => l.product.id !== weigh.id)); setWeigh(null); } : undefined}
          onClose={() => setWeigh(null)} />
      )}
      {toast && (
        <div className="toast" role="status">{toast}
          {receipt && /^(Sotildi|Internet yo'q)/.test(toast) && (
            <button className="btn btn-ghost toast-act" onClick={() => { setShowReceipt(true); setToast(''); }}>
              <ReceiptText size={16} aria-hidden />Chek</button>
          )}
        </div>
      )}
    </div>
  );
}
