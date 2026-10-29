import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ProductCreate, type Product } from '@biznes/schemas';
import { ApiError, api } from '../../shared/api/client';
import { qty, som } from '../../shared/format';
import { useAuth } from '../../shared/auth';
import { CameraScanner } from '../../shared/CameraScanner';
import { useBranches } from '../../shared/branch';
import { TransferForm, useNeedBranch } from '../settings/Branches';

const UNITS = ['dona', 'kg', 'litr', 'metr', 'quti'] as const;
type Form = { code: string; name: string; category: string; unit: (typeof UNITS)[number]; buy_price: string;
  sell_price: string; min_stock: string; initial_stock: string; barcode: string };
const empty: Form = { code: '', name: '', category: '', unit: 'dona', buy_price: '', sell_price: '', min_stock: '0', initial_stock: '0', barcode: '' };

// Tovarlar (TZ 1.0, 6.1): ro'yxat, qidiruv, "Kam qolgan", qo'shish/tahrirlash, inventarizatsiya.
export function Products() {
  const qc = useQueryClient();
  const canWrite = useAuth((s) => s.can('product.write'));
  // Umumiy qidiruv va bildirishnomalardan: #/tovarlar?q=non yoki ?low=1
  const params = new URLSearchParams(location.hash.split('?')[1]);
  const [q, setQ] = useState(params.get('q') ?? '');
  const [low, setLow] = useState(params.get('low') === '1');
  const [edit, setEdit] = useState<Product | 'new' | null>(null);
  const [adjust, setAdjust] = useState<Product | null>(null);
  const [transfer, setTransfer] = useState<Product | null>(null);
  const { multi } = useBranches();
  const needBranch = useNeedBranch();   // "Barcha filiallar" — qoldiq jami; sanoq va ko'chirish uchun filial tanlanadi

  const list = useQuery({
    queryKey: ['products-admin', q, low],
    queryFn: () => api<{ items: Product[] }>(`/v1/products?limit=100${q ? `&q=${encodeURIComponent(q)}` : ''}${low ? '&low=1' : ''}`),
  });

  return (
    <div>
      <div className="toolbar">
        <input className="input" placeholder="Nomi, kodi yoki shtrix-kod" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Qidirish" />
        <button className="btn chip" aria-pressed={low} onClick={() => setLow(!low)}>Kam qolgan</button>
        {canWrite && <button className="btn btn-primary" onClick={() => setEdit('new')}>+ Tovar</button>}
      </div>
      {needBranch && <p className="muted">Qoldiq — barcha filiallar jami. Sanoq va ko'chirish uchun yuqorida filialni tanlang.</p>}
      {list.isError && <p className="error">Yuklanmadi.</p>}
      {list.data?.items.length === 0 && <p className="muted">{q || low ? 'Topilmadi.' : "Hali tovar yo'q. Birinchi tovarni qo'shing."}</p>}

      <div className="list only-mobile">
        {list.data?.items.map((p) => (
          <button key={p.id} className="card row" style={{ textAlign: 'left' }} onClick={() => canWrite && setEdit(p)}>
            <span><strong>{p.name}</strong><br /><small className="muted">{p.code} · {som(p.sell_price)}</small></span>
            <span className={`num ${p.stock <= p.min_stock ? 'badge badge-warn' : ''}`}>{qty(p.stock)} {p.unit}</span>
          </button>
        ))}
      </div>
      <table className="table only-desktop card">
        <thead><tr><th>Kod</th><th>Nomi</th><th>Kategoriya</th><th>Kirim narxi</th><th>Sotuv narxi</th><th>Qoldiq</th><th /></tr></thead>
        <tbody>
          {list.data?.items.map((p) => (
            <tr key={p.id}>
              <td>{p.code}</td><td>{p.name}</td><td>{p.category}</td>
              <td className="num">{som(p.buy_price)}</td><td className="num">{som(p.sell_price)}</td>
              <td className="num">{p.stock <= p.min_stock ? <span className="badge badge-warn">{qty(p.stock)} {p.unit}</span> : `${qty(p.stock)} ${p.unit}`}</td>
              <td>{canWrite && <><button className="btn" onClick={() => setEdit(p)}>Tahrirlash</button>
                {!needBranch && <> <button className="btn" onClick={() => setAdjust(p)}>Sanoq</button></>}
                {multi && !needBranch && <> <button className="btn" onClick={() => setTransfer(p)}>Ko'chirish</button></>}</>}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {edit && <ProductForm product={edit === 'new' ? null : edit} onClose={() => setEdit(null)}
        onAdjust={needBranch ? undefined : (p) => { setEdit(null); setAdjust(p); }}
        onTransfer={multi && !needBranch ? (p) => { setEdit(null); setTransfer(p); } : undefined}
        onSaved={() => { setEdit(null); void qc.invalidateQueries({ queryKey: ['products-admin'] }); void qc.invalidateQueries({ queryKey: ['products'] }); }} />}
      {transfer && <TransferForm product={transfer} onClose={() => setTransfer(null)} />}
      {adjust && <AdjustForm product={adjust} onClose={() => setAdjust(null)}
        onSaved={() => { setAdjust(null); void qc.invalidateQueries({ queryKey: ['products-admin'] }); }} />}
    </div>
  );
}

function ProductForm({ product, onClose, onSaved, onAdjust, onTransfer }: {
  product: Product | null; onClose: () => void; onSaved: () => void; onAdjust?: (p: Product) => void; onTransfer?: (p: Product) => void;
}) {
  const [f, setF] = useState<Form>(product ? {
    code: product.code, name: product.name, category: product.category, unit: product.unit,
    buy_price: String(product.buy_price), sell_price: String(product.sell_price),
    min_stock: String(product.min_stock), initial_stock: '0', barcode: '',
  } : empty);
  const [error, setError] = useState('');
  const [camera, setCamera] = useState(false);
  const set = (k: keyof Form) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const num = (s: string) => Number(s.replace(/\s/g, '').replace(',', '.'));

  const save = useMutation({
    mutationFn: async () => {
      if (product) {
        await api(`/v1/products/${product.id}`, { method: 'PATCH', body: JSON.stringify({
          name: f.name, category: f.category, unit: f.unit, buy_price: num(f.buy_price),
          sell_price: num(f.sell_price), min_stock: num(f.min_stock) }) });
        if (f.barcode) await api(`/v1/products/${product.id}/barcodes`, { method: 'POST', body: JSON.stringify({ code: f.barcode }) });
        return;
      }
      const parsed = ProductCreate.safeParse({
        code: f.code, name: f.name, category: f.category, unit: f.unit, buy_price: num(f.buy_price),
        sell_price: num(f.sell_price), min_stock: num(f.min_stock), initial_stock: num(f.initial_stock),
        barcodes: f.barcode ? [f.barcode] : [],
      });
      if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? "Ma'lumot noto'g'ri");
      await api('/v1/products', { method: 'POST', body: JSON.stringify(parsed.data) });
    },
    onSuccess: onSaved,
    onError: (e) => setError(e instanceof Error ? e.message : 'Xato'),
  });

  const submit = (e: FormEvent) => { e.preventDefault(); setError(''); save.mutate(); };

  return (
    <div className="sheet" onClick={onClose}>
      <form className="card" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <h2 style={{ marginTop: 0, fontSize: 18 }}>{product ? 'Tovarni tahrirlash' : 'Yangi tovar'}</h2>
        {!product && <div className="field"><label htmlFor="pc">Kod</label><input id="pc" className="input" value={f.code} onChange={set('code')} /></div>}
        <div className="field"><label htmlFor="pn">Nomi</label><input id="pn" className="input" value={f.name} onChange={set('name')} /></div>
        <div className="field"><label htmlFor="pk">Kategoriya</label><input id="pk" className="input" value={f.category} onChange={set('category')} /></div>
        <div className="field"><label htmlFor="pu">O'lchov</label>
          <select id="pu" className="input" value={f.unit} onChange={set('unit')}>{UNITS.map((u) => <option key={u}>{u}</option>)}</select></div>
        <div className="field"><label htmlFor="pb">Kirim narxi (so'm)</label><input id="pb" className="input" inputMode="numeric" value={f.buy_price} onChange={set('buy_price')} /></div>
        <div className="field"><label htmlFor="ps">Sotuv narxi (so'm)</label><input id="ps" className="input" inputMode="numeric" value={f.sell_price} onChange={set('sell_price')} /></div>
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
