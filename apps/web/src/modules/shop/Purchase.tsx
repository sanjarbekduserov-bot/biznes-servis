import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { PaymentType, Product } from '@biznes/schemas';
import { ApiError, api, post } from '../../shared/api/client';
import { Plus, ScanLine, Search, Trash2, Truck } from 'lucide-react';
import { qty, som, somShort } from '../../shared/format';
import { Avatar, Empty, toneOf } from '../../shared/ui/kit';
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

  const low = useQuery({ queryKey: ['products', 'low-dash'], queryFn: () => api<{ items: Product[] }>('/v1/products?low=1&limit=5') });
  const todayTotal = (today.data ?? []).reduce((s, p) => s + p.total, 0);
  const PAY_LABEL: Record<string, string> = { naqd: 'Naqd', karta: 'Karta', click_payme: 'Click', nasiya: 'Nasiya' };

  return (
    <div className="kassa">
      <section className="stack" style={{ minWidth: 0 }}>
        <div className="card">
          <div className="toolbar" style={{ marginBottom: found.data?.items.length ? 8 : 0 }}>
            <label className="search"><Search size={18} aria-hidden />
              <input className="input" placeholder="Tovar qidirish yoki shtrix-kodni skanerlang" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Tovar qidirish" /></label>
            <button className="btn" onClick={() => setCamera(true)}><ScanLine size={18} aria-hidden />Skaner</button>
          </div>
          {q.length >= 2 && found.data && (
            <div className="results">
              {found.data.items.length === 0 && <p className="muted" style={{ margin: '8px 4px' }}>Topilmadi.</p>}
              {found.data.items.map((p) => (
                <button key={p.id} className="palette-item" onClick={() => addProduct(p)}>
                  <span className={`ptile t-${toneOf(p.category || p.name)}`} aria-hidden>{(p.category || p.name).slice(0, 1).toUpperCase()}</span>
                  <span className="pi-text"><b>{p.name}</b><small>kirim narxi {som(p.buy_price)} · qoldiq {qty(p.stock)} {p.unit}</small></span>
                  <Plus size={18} className="muted" aria-hidden />
                </button>
              ))}
            </div>
          )}
          {!q && (low.data?.items.length ?? 0) > 0 && (
            <div className="suggest">
              <span className="muted">Kam qolgan:</span>
              {low.data!.items.map((p) => <button key={p.id} className="btn chip" onClick={() => addProduct(p)}><Plus size={15} aria-hidden />{p.name} <span className="muted num">{qty(p.stock)}</span></button>)}
            </div>
          )}
        </div>
        <div className="card">
          <div className="card-title"><h2>Kirim ro'yxati</h2>{lines.length > 0 && <small>{lines.length} xil tovar</small>}</div>
          {lines.length === 0 && <Empty icon={Truck} title="Hali tovar qo'shilmagan">Yuqoridan qidiring, skanerlang yoki kam qolgan tovarni bosing.</Empty>}
          {lines.length > 0 && (
            <div className="pl-list">
              <div className="pl-row pl-head" aria-hidden><span>Tovar</span><span>Miqdor</span><span>Kirim narxi</span><span className="r">Summa</span><span /></div>
              {lines.map((l, i) => (
                <div key={l.product.id} className="pl-row">
                  <span className="who2"><span className={`ptile t-${toneOf(l.product.category || l.product.name)}`} aria-hidden>{(l.product.category || l.product.name).slice(0, 1).toUpperCase()}</span>
                    <span><b>{l.product.name}</b><small>qoldiq {qty(l.product.stock)} {l.product.unit}</small></span></span>
                  <input className="input" aria-label="Miqdor" inputMode="decimal" value={l.qty}
                    onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x)))} />
                  <input className="input" aria-label="Kirim narxi" inputMode="numeric" value={l.price}
                    onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, price: e.target.value } : x)))} />
                  <b className="num r">{som(Math.round(n(l.qty) * n(l.price)) || 0)}</b>
                  <button className="btn btn-ghost btn-icon" aria-label="Olib tashlash" onClick={() => setLines(lines.filter((_, j) => j !== i))}><Trash2 size={17} /></button>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
      <aside className="card side-panel">
        <h2 className="h2" style={{ margin: 0 }}>Kirimni rasmiylashtirish</h2>
        <div className="field" style={{ marginTop: 8 }}><label htmlFor="sup">Yetkazib beruvchi</label>
          <input id="sup" className="input" list="sup-list" value={supplier} onChange={(e) => setSupplier(e.target.value)} placeholder="masalan: Ulgurji baza" />
          <datalist id="sup-list">{suppliers.data?.map((s) => <option key={s.id} value={s.name} />)}</datalist></div>
        <div className="pays" role="group" aria-label="To'lov turi">
          {(['naqd', 'karta', 'click_payme', 'nasiya'] as PaymentType[]).map((p) => (
            <button key={p} className="btn chip" aria-pressed={pay === p} onClick={() => setPay(p)}>{PAY_LABEL[p]}</button>
          ))}
        </div>
        {pay === 'nasiya' && !supplier.trim() && <p className="banner">Nasiya uchun yetkazib beruvchini yozing.</p>}
        <div className="total"><span>Jami</span><span className="num">{som(total)}</span></div>
        <button className="btn btn-success" style={{ width: '100%' }} disabled={!valid || save.isPending} onClick={() => save.mutate()}>
          {save.isPending ? 'Saqlanmoqda…' : 'Kirimni saqlash'}</button>
        {msg && <p role="status" className="banner" style={{ marginTop: 12 }}>{msg}</p>}
        <div className="card-title" style={{ marginTop: 22 }}><h2>Bugungi kirimlar</h2>{todayTotal > 0 && <small className="num">{somShort(todayTotal)}</small>}</div>
        {today.data?.length === 0 && <p className="muted" style={{ margin: 0 }}>Hali yo'q.</p>}
        <div className="mini-list">
          {today.data?.map((p) => (
            <div key={p.id} className="who2">
              <Avatar name={p.supplier || '?'} size={34} />
              <span style={{ flex: 1 }}><b>{p.supplier || 'Yetkazib beruvchisiz'}</b>
                <small>{new Date(p.created_at).toLocaleTimeString('uz-UZ', { hour: '2-digit', minute: '2-digit', hour12: false })} · {PAY_LABEL[p.payment_type] ?? p.payment_type}</small></span>
              <b className="num">{somShort(p.total)}</b>
            </div>
          ))}
        </div>
      </aside>
      {camera && <CameraScanner continuous={false} onCode={(c) => void byCode(c)} onClose={() => setCamera(false)} />}
    </div>
  );
}
