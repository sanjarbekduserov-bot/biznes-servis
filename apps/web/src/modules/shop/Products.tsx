import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ProductCreate, type Product } from '@biznes/schemas';
import { ApiError, api } from '../../shared/api/client';
import { ArrowLeftRight, CalendarClock, ClipboardCheck, Package, PackageOpen, Pencil, Plus, Search, TrendingUp, Warehouse } from 'lucide-react';
import { qty, som, somShort } from '../../shared/format';
import { Empty, Kpi, toneOf } from '../../shared/ui/kit';
import { useAuth } from '../../shared/auth';
import { CameraScanner } from '../../shared/CameraScanner';
import { useBranches } from '../../shared/branch';
import { TransferForm, useNeedBranch } from '../settings/Branches';
import { useTenant } from '../../shared/tenant';
import { RecipeEditor } from '../restaurant/Recipe';
import { ServiceInfo } from '../services/ServiceInfo';
import { DrugInfoEditor } from '../pharmacy/DrugInfo';
import { UsdPriceField, UsdRateButton, VariantsPanel } from './Variants';
import { DocActivity } from '../../shared/DocActivity';
import { ExportButton } from '../../shared/ui/ExportButton';

const UNITS = ['dona', 'kg', 'litr', 'metr', 'quti'] as const;
type Form = { code: string; name: string; category: string; unit: (typeof UNITS)[number]; buy_price: string;
  sell_price: string; min_stock: string; initial_stock: string; barcode: string;
  pack_unit: string; pack_size: string; pack_barcode: string };
const empty: Form = { code: '', name: '', category: '', unit: 'dona', buy_price: '', sell_price: '', min_stock: '0', initial_stock: '0', barcode: '',
  pack_unit: '', pack_size: '', pack_barcode: '' };
interface Expiring { product_id: string; name: string; unit: string; expiry_date: string; qty: number; days_left: number }

// Tovarlar (TZ 1.0, 6.1): ro'yxat, qidiruv, "Kam qolgan", qo'shish/tahrirlash, inventarizatsiya.
export function Products() {
  const qc = useQueryClient();
  const canWrite = useAuth((s) => s.can('product.write'));
  // Umumiy qidiruv va bildirishnomalardan: #/tovarlar?q=non yoki ?low=1
  const params = new URLSearchParams(location.hash.split('?')[1]);
  const [q, setQ] = useState(params.get('q') ?? '');
  const [low, setLow] = useState(params.get('low') === '1');
  const [out, setOut] = useState(false);   // qoldig'i tugagan (0 va kam)
  const [sort, setSort] = useState<'name' | 'stock' | 'price' | 'margin' | 'value'>('name');
  const [expiry, setExpiry] = useState(params.get('expiry') === '1');
  const exp = useQuery({ queryKey: ['expiring', 30], queryFn: () => api<Expiring[]>('/v1/products/expiring?days=30') });
  const [edit, setEdit] = useState<Product | 'new' | null>(null);
  const [adjust, setAdjust] = useState<Product | null>(null);
  const [transfer, setTransfer] = useState<Product | null>(null);
  const { multi } = useBranches();
  const needBranch = useNeedBranch();   // "Barcha filiallar" — qoldiq jami; sanoq va ko'chirish uchun filial tanlanadi

  const list = useQuery({
    queryKey: ['products-admin', q, low],
    queryFn: () => api<{ items: Product[] }>(`/v1/products?limit=100${q ? `&q=${encodeURIComponent(q)}` : ''}${low ? '&low=1' : ''}`),
  });
  // Umumiy ko'rsatkichlar uchun to'liq ro'yxat (filtrsiz)
  const all = useQuery({ queryKey: ['products-admin', '', false], queryFn: () => api<{ items: Product[] }>('/v1/products?limit=100') });
  const [cat, setCat] = useState('');
  const everything = all.data?.items ?? [];
  const cats = [...new Set(everything.map((p) => p.category).filter(Boolean))].sort();
  const lowN = everything.filter((p) => !p.has_variants && p.stock <= p.min_stock).length;
  const value = everything.reduce((s, p) => s + Math.max(0, p.stock) * p.buy_price, 0);
  const sellValue = everything.reduce((s, p) => s + Math.max(0, p.stock) * p.sell_price, 0);
  const margin = (p: Product) => (p.sell_price > 0 ? Math.round(((p.sell_price - p.buy_price) / p.sell_price) * 100) : 0);
  const SORTS = { name: (a: Product, b: Product) => a.name.localeCompare(b.name), stock: (a: Product, b: Product) => a.stock - b.stock,
    price: (a: Product, b: Product) => b.sell_price - a.sell_price, margin: (a: Product, b: Product) => margin(a) - margin(b),
    value: (a: Product, b: Product) => b.stock * b.buy_price - a.stock * a.buy_price };
  const pick = (p: Product) => (!cat || p.category === cat) && (!out || (!p.has_variants && p.stock <= 0));
  const items = (list.data?.items ?? []).filter(pick).sort(SORTS[sort]);
  // Excel: shu filtrdagi barcha tovarlar (100 tadan sahifalab, 5000 gacha)
  const exportRows = async () => {
    const all: Product[] = [];
    let cursor: string | null = null;
    do {
      type Page = { items: Product[]; next_cursor: string | null };
      const r: Page = await api<Page>(`/v1/products?limit=100${q ? `&q=${encodeURIComponent(q)}` : ''}${low ? '&low=1' : ''}${cursor ? `&cursor=${cursor}` : ''}`);
      all.push(...r.items); cursor = r.next_cursor;
    } while (cursor && all.length < 5000);
    return {
      cols: [{ title: 'Kod', width: 12 }, { title: 'Nomi', width: 34 }, { title: 'Kategoriya' }, { title: "O'lchov", width: 9 },
        { title: 'Kirim narxi', type: 'money' as const }, { title: 'Sotuv narxi', type: 'money' as const }, { title: 'Narx ($)', type: 'number' as const, width: 10 },
        { title: 'Marja %', type: 'number' as const, width: 9 }, { title: 'Qoldiq', type: 'number' as const, width: 10 }, { title: 'Min. qoldiq', type: 'number' as const, width: 11 },
        { title: 'Ombordagi summa', type: 'money' as const }, { title: 'Shtrix-kodlar', width: 30 }],
      rows: all.filter(pick).sort(SORTS[sort]).map((p) => [p.code, p.name, p.category, p.unit, p.buy_price, p.sell_price, p.usd_price ?? null,
        margin(p), p.has_variants ? null : p.stock, p.min_stock, p.has_variants ? null : Math.max(0, p.stock) * p.buy_price, p.barcodes.join(', ')]),
    };
  };

  return (
    <div>
      <div className="kpis2">
        <Kpi icon={Package} tone="info" label="Tovarlar" value={all.data ? everything.length : '—'} hint={`${cats.length} kategoriya`} />
        <Kpi icon={Warehouse} tone="violet" label="Ombor (kirim narxida)" value={all.data ? somShort(value) : '—'} hint={`sotuvda ${somShort(sellValue)}`} />
        <Kpi icon={TrendingUp} tone="ok" label="Kutilayotgan foyda" value={all.data ? somShort(sellValue - value) : '—'} hint="qoldiqdagi tovardan" />
        <Kpi icon={PackageOpen} tone={lowN ? 'warn' : 'ok'} label="Kam qolgan" value={all.data ? lowN : '—'} hint={lowN ? "to'ldirish kerak" : 'hammasi yetarli'} onClick={() => setLow(true)} />
      </div>
      <div className="toolbar">
        <label className="search"><Search size={18} aria-hidden />
          <input className="input" placeholder="Nomi, kodi yoki shtrix-kod" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Qidirish" /></label>
        <button className="btn chip" aria-pressed={low} onClick={() => setLow(!low)}><PackageOpen size={16} aria-hidden />Kam qolgan</button>
        <button className="btn chip" aria-pressed={out} onClick={() => setOut(!out)}>Tugagan</button>
        <select className="input" style={{ width: 'auto' }} aria-label="Saralash" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}>
          <option value="name">Nomi bo'yicha</option><option value="stock">Qoldiq (kamdan)</option><option value="price">Narx (qimmatdan)</option>
          <option value="margin">Marja (pastdan)</option><option value="value">Ombordagi summa</option>
        </select>
        <ExportButton file="tovarlar" sheet="Tovarlar" load={exportRows} />
        <button className="btn chip" aria-pressed={expiry} onClick={() => setExpiry(!expiry)}><CalendarClock size={16} aria-hidden />Muddati
          {(exp.data?.length ?? 0) > 0 && <span className="badge badge-warn">{exp.data!.length}</span>}</button>
        <UsdRateButton canWrite={canWrite} />
        {canWrite && <button className="btn btn-primary" onClick={() => setEdit('new')}><Plus size={18} aria-hidden />Tovar</button>}
      </div>
      {cats.length > 1 && (
        <div className="cats">
          <button className="btn chip" aria-pressed={!cat} onClick={() => setCat('')}>Hammasi</button>
          {cats.map((c) => <button key={c} className="btn chip" aria-pressed={cat === c} onClick={() => setCat(c)}>{c}</button>)}
        </div>
      )}
      {expiry && (
        <div className="card" style={{ marginBottom: 12 }}>
          <div className="card-title"><h2>Yaroqlilik muddati (30 kun ichida)</h2></div>
          {exp.data?.length === 0 && <p className="muted">Muddati yaqin tovar yo'q. Kirimda muddatni yozsangiz, shu yerda ko'rinadi.</p>}
          <div className="list">
            {exp.data?.map((e) => (
              <div key={`${e.product_id}-${e.expiry_date}`} className="sale-row" style={{ cursor: 'default', padding: '6px 0' }}>
                <span className="num muted">{e.expiry_date.slice(8)}.{e.expiry_date.slice(5, 7)}</span>
                <span className="who">{e.name}<small className="num">{qty(e.qty)} {e.unit}</small></span>
                <span className={`badge ${e.days_left < 0 ? 'badge-bad' : e.days_left <= 3 ? 'badge-warn' : 'badge-ok'}`}>
                  {e.days_left < 0 ? `${-e.days_left} kun o'tgan` : e.days_left === 0 ? 'bugun' : `${e.days_left} kun`}</span>
              </div>
            ))}
          </div>
        </div>
      )}
      {needBranch && <p className="banner">Qoldiq — barcha filiallar jami. Sanoq va ko'chirish uchun yuqorida filialni tanlang.</p>}
      {list.isError && <p className="error">Yuklanmadi.</p>}
      {list.data && items.length === 0 && (
        <Empty icon={Package} title={q || low || cat || out ? 'Topilmadi' : "Hali tovar yo'q"}>{q || low || cat || out ? "Filtrni o'zgartirib ko'ring." : "Birinchi tovarni qo'shing yoki Sozlamalar → Eski fayldan yuklang."}</Empty>
      )}

      <div className="list only-mobile">
        {items.map((p) => (
          <button key={p.id} className="card" onClick={() => canWrite && setEdit(p)}>
            <div className="who2">
              <span className={`ptile t-${toneOf(p.category || p.name)}`} aria-hidden>{(p.category || p.name).slice(0, 1).toUpperCase()}</span>
              <span style={{ flex: 1 }}><b>{p.name}</b><small>{p.code} · {som(p.sell_price)}{p.usd_price ? ` · $${p.usd_price}` : ''}</small></span>
              {p.has_variants ? <span className="pill plain">variantlar</span> : <StockPill p={p} />}
            </div>
          </button>
        ))}
      </div>
      {items.length > 0 && (
        <section className="card only-desktop-block">
          <table className="dtable">
            <thead><tr><th>Tovar</th><th>Kategoriya</th><th className="r">Kirim narxi</th><th className="r">Sotuv narxi</th><th className="r">Marja</th><th style={{ width: 190 }}>Qoldiq</th><th /></tr></thead>
            <tbody>
              {items.map((p) => (
                <tr key={p.id} className={canWrite ? 'click' : undefined} onClick={() => canWrite && setEdit(p)}>
                  <td><div className="who2">
                    <span className={`ptile t-${toneOf(p.category || p.name)}`} aria-hidden>{(p.category || p.name).slice(0, 1).toUpperCase()}</span>
                    <span><b>{p.name}</b>{p.has_variants && <span className="pill plain" style={{ marginLeft: 6 }}>variantlar</span>}<small>{p.code}{p.barcodes.length ? ` · ${p.barcodes[0]}` : ''}</small></span></div></td>
                  <td>{p.category ? <span className="pill plain">{p.category}</span> : <span className="muted">—</span>}</td>
                  <td className="r num">{som(p.buy_price)}</td>
                  <td className="r num"><b>{som(p.sell_price)}</b>{p.usd_price ? <small className="muted" style={{ display: 'block' }}>${p.usd_price}</small> : null}</td>
                  <td className="r num"><span className={margin(p) >= 15 ? 'delta-up' : 'delta-down'}>{margin(p)}%</span></td>
                  <td>{p.has_variants ? <span className="muted">variantlarda</span> : <StockBar p={p} />}</td>
                  <td className="r" onClick={(e) => e.stopPropagation()}>
                    {canWrite && <div className="icon-actions">
                      <button className="btn btn-ghost btn-icon" onClick={() => setEdit(p)} aria-label={`Tahrirlash: ${p.name}`} title="Tahrirlash"><Pencil size={17} /></button>
                      {!needBranch && <button className="btn btn-ghost btn-icon" onClick={() => setAdjust(p)} aria-label={`Sanoq: ${p.name}`} title="Qoldiqni sanash"><ClipboardCheck size={17} /></button>}
                      {multi && !needBranch && <button className="btn btn-ghost btn-icon" onClick={() => setTransfer(p)} aria-label={`Ko'chirish: ${p.name}`} title="Boshqa filialga ko'chirish"><ArrowLeftRight size={17} /></button>}
                    </div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {edit && <ProductForm product={edit === 'new' ? null : edit} onClose={() => setEdit(null)}
        onAdjust={needBranch ? undefined : (p) => { setEdit(null); setAdjust(p); }}
        onTransfer={multi && !needBranch ? (p) => { setEdit(null); setTransfer(p); } : undefined}
        onChanged={() => { void qc.invalidateQueries({ queryKey: ['products-admin'] }); void qc.invalidateQueries({ queryKey: ['products'] }); }}
        onSaved={() => { setEdit(null); void qc.invalidateQueries({ queryKey: ['products-admin'] }); void qc.invalidateQueries({ queryKey: ['products'] }); }} />}
      {transfer && <TransferForm product={transfer} onClose={() => setTransfer(null)} />}
      {adjust && <AdjustForm product={adjust} onClose={() => setAdjust(null)}
        onSaved={() => { setAdjust(null); void qc.invalidateQueries({ queryKey: ['products-admin'] }); }} />}
    </div>
  );
}

function StockPill({ p }: { p: Product }) {
  const low = p.stock <= p.min_stock;
  return <span className={`pill ${p.stock <= 0 ? 't-bad' : low ? 't-warn' : 't-ok'}`}>{qty(p.stock)} {p.unit}</span>;
}
// Qoldiq: minimal qoldiqqa nisbatan (3 baravar va undan ko'p — to'liq)
function StockBar({ p }: { p: Product }) {
  const low = p.stock <= p.min_stock;
  const full = Math.max(p.min_stock * 3, 1);
  const w = Math.max(3, Math.min(100, (p.stock / full) * 100));
  return (
    <div className="stockbar">
      <span className="num">{qty(p.stock)} {p.unit}{low && <small className="muted"> · min {qty(p.min_stock)}</small>}</span>
      <div className="track mini"><span className={p.stock <= 0 ? 't-bad' : low ? 't-warn' : 't-ok'} style={{ width: `${w}%` }} /></div>
    </div>
  );
}

function ProductForm({ product, onClose, onSaved, onChanged, onAdjust, onTransfer }: {
  product: Product | null; onClose: () => void; onSaved: () => void; onChanged: () => void; onAdjust?: (p: Product) => void; onTransfer?: (p: Product) => void;
}) {
  const [f, setF] = useState<Form>(product ? {
    code: product.code, name: product.name, category: product.category, unit: product.unit,
    buy_price: String(product.buy_price), sell_price: String(product.sell_price),
    min_stock: String(product.min_stock), initial_stock: '0', barcode: '',
    pack_unit: product.pack_unit ?? '', pack_size: product.pack_size ? String(product.pack_size) : '', pack_barcode: product.pack_barcode ?? '',
  } : empty);
  // Qadoq: nomi va hajmi birga; bo'sh bo'lsa — qadoq yo'q
  const pack = () => (num(f.pack_size) > 0 && f.pack_unit.trim()
    ? { pack_unit: f.pack_unit.trim(), pack_size: num(f.pack_size), pack_barcode: f.pack_barcode.trim() }
    : { pack_unit: '', pack_size: 0, pack_barcode: '' });
  const [error, setError] = useState('');
  const [camera, setCamera] = useState(false);
  const set = (k: keyof Form) => (e: { target: { value: string } }) => { setF({ ...f, [k]: e.target.value }); setLossOk(false); };
  const num = (s: string) => Number(s.replace(/\s/g, '').replace(',', '.'));
  // Sotuv narxi kirim narxidan past — zarar; ikkinchi bosishda saqlanadi (aksiya bo'lishi mumkin)
  const loss = num(f.sell_price) > 0 && num(f.sell_price) < num(f.buy_price);
  const [lossOk, setLossOk] = useState(false);
  const mods = useTenant().data?.modules ?? [];
  const restaurant = mods.includes('restaurant');
  const services = mods.includes('services');
  const pharmacy = mods.includes('pharmacy');

  const save = useMutation({
    mutationFn: async () => {
      if (product) {
        await api(`/v1/products/${product.id}`, { method: 'PATCH', body: JSON.stringify({
          name: f.name, category: f.category, unit: f.unit, buy_price: num(f.buy_price),
          sell_price: num(f.sell_price), min_stock: num(f.min_stock), ...pack() }) });
        if (f.barcode) await api(`/v1/products/${product.id}/barcodes`, { method: 'POST', body: JSON.stringify({ code: f.barcode }) });
        return;
      }
      const parsed = ProductCreate.safeParse({
        code: f.code, name: f.name, category: f.category, unit: f.unit, buy_price: num(f.buy_price),
        sell_price: num(f.sell_price), min_stock: num(f.min_stock), initial_stock: num(f.initial_stock),
        barcodes: f.barcode ? [f.barcode] : [], ...pack(),
      });
      if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? "Ma'lumot noto'g'ri");
      await api('/v1/products', { method: 'POST', body: JSON.stringify(parsed.data) });
    },
    onSuccess: onSaved,
    onError: (e) => setError(e instanceof Error ? e.message : 'Xato'),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault(); setError('');
    if (loss && !lossOk) {
      setLossOk(true);
      setError("Sotuv narxi kirim narxidan past — har sotuvda zarar. Rostdan shunday bo'lsa, «Saqlash»ni yana bosing.");
      return;
    }
    save.mutate();
  };

  return (
    <div className="sheet" onClick={onClose}>
      <form className="card" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <h2 style={{ marginTop: 0, fontSize: 18 }}>{product ? 'Tovarni tahrirlash' : 'Yangi tovar'}</h2>
        {!product && <div className="field"><label htmlFor="pc">Kod</label><input id="pc" className="input" value={f.code} onChange={set('code')} /></div>}
        <div className="field"><label htmlFor="pn">Nomi</label><input id="pn" className="input" value={f.name} onChange={set('name')} /></div>
        <div className="field"><label htmlFor="pk">Kategoriya</label><input id="pk" className="input" value={f.category} onChange={set('category')} /></div>
        <div className="field"><label htmlFor="pu">O'lchov</label>
          <select id="pu" className="input" value={f.unit} onChange={set('unit')}>{UNITS.map((u) => <option key={u}>{u}</option>)}</select></div>
        <div className="field"><label htmlFor="pb">{product ? "Tannarx — o'rtacha (so'm)" : "Kirim narxi (so'm)"}</label><input id="pb" className="input" inputMode="numeric" value={f.buy_price} onChange={set('buy_price')} />
          {product && product.last_buy_price ? <small className="muted">Oxirgi kirim: {som(product.last_buy_price)}. Tannarx har kirimda o'rtachalanadi.</small> : null}</div>
        <div className="field"><label htmlFor="ps">Sotuv narxi (so'm)</label><input id="ps" className="input" inputMode="numeric" value={f.sell_price} onChange={set('sell_price')} />
          {loss && <small className="error">Kirim narxidan past: har birida {som(num(f.buy_price) - num(f.sell_price))} zarar</small>}</div>
        {product && <UsdPriceField product={product} onChanged={onChanged} />}
        {product && <VariantsPanel product={product} onChanged={onChanged} />}
        {product && restaurant && <RecipeEditor product={product} />}
        {product && <DocActivity entity="product" id={product.id} />}
        {product && services && <ServiceInfo product={product} />}
        {product && pharmacy && <DrugInfoEditor product={product} />}
        <fieldset className="pack-fields">
          <legend className="muted">Qadoq (ixtiyoriy): kirim qutilab, sotuv donalab</legend>
          <div className="field"><label htmlFor="pq">Nomi</label><input id="pq" className="input" placeholder="quti, blok" value={f.pack_unit} onChange={set('pack_unit')} /></div>
          <div className="field"><label htmlFor="pz">Ichida ({f.unit})</label><input id="pz" className="input" inputMode="decimal" placeholder="12" value={f.pack_size} onChange={set('pack_size')} /></div>
          <div className="field"><label htmlFor="pqb">Qadoq shtrix-kodi</label><input id="pqb" className="input" value={f.pack_barcode} onChange={set('pack_barcode')} /></div>
        </fieldset>
        <div className="field"><label htmlFor="pm">Minimal qoldiq</label><input id="pm" className="input" inputMode="decimal" value={f.min_stock} onChange={set('min_stock')} /></div>
        {!product && <div className="field"><label htmlFor="pi">Boshlang'ich qoldiq</label><input id="pi" className="input" inputMode="decimal" value={f.initial_stock} onChange={set('initial_stock')} /></div>}
        <div className="field"><label htmlFor="pbc">Shtrix-kod {product?.barcodes.length ? `(bor: ${product.barcodes.join(', ')})` : ''}</label>
          <div className="toolbar" style={{ margin: 0 }}>
            <input id="pbc" className="input" value={f.barcode} onChange={set('barcode')} />
            <button type="button" className="btn" onClick={() => setCamera(true)}>Skaner</button>
          </div></div>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="toolbar">
          <button className="btn btn-primary" disabled={save.isPending}>{save.isPending ? 'Saqlanmoqda…' : 'Saqlash'}</button>
          {product && onAdjust && <button type="button" className="btn" onClick={() => onAdjust(product)}>Qoldiqni sanash</button>}
          {product && onTransfer && <button type="button" className="btn" onClick={() => onTransfer(product)}>Ko'chirish</button>}
          <button type="button" className="btn" onClick={onClose}>Bekor</button>
        </div>
        {camera && <CameraScanner continuous={false} onCode={(c) => setF((x) => ({ ...x, barcode: c }))} onClose={() => setCamera(false)} />}
      </form>
    </div>
  );
}

function AdjustForm({ product, onClose, onSaved }: { product: Product; onClose: () => void; onSaved: () => void }) {
  const [actual, setActual] = useState(String(product.stock));
  const [reason, setReason] = useState('Inventarizatsiya');
  const [error, setError] = useState('');
  const save = useMutation({
    mutationFn: () => api(`/v1/products/${product.id}/adjust`, { method: 'POST',
      body: JSON.stringify({ actual_stock: Number(actual.replace(',', '.')), reason }) }),
    onSuccess: onSaved,
    onError: (e) => setError(e instanceof ApiError ? e.message : 'Xato'),
  });
  return (
    <div className="sheet" onClick={onClose}>
      <form className="card" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <h2 style={{ marginTop: 0, fontSize: 18 }}>Qoldiqni sanash: {product.name}</h2>
        <p className="muted">Tizimda: {qty(product.stock)} {product.unit}</p>
        <div className="field"><label htmlFor="aa">Haqiqatda bor</label><input id="aa" className="input" inputMode="decimal" value={actual} onChange={(e) => setActual(e.target.value)} /></div>
        <div className="field"><label htmlFor="ar">Sabab</label><input id="ar" className="input" value={reason} onChange={(e) => setReason(e.target.value)} /></div>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="toolbar">
          <button className="btn btn-primary" disabled={save.isPending}>Saqlash</button>
          <button type="button" className="btn" onClick={onClose}>Bekor</button>
        </div>
      </form>
    </div>
  );
}
