import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { PaymentType, Product } from '@biznes/schemas';
import { ApiError, api, post } from '../../shared/api/client';
import { Plus, ScanLine, Search, Trash2, Truck } from 'lucide-react';
import { qty, som, somShort } from '../../shared/format';
import { Avatar, Empty, toneOf } from '../../shared/ui/kit';
import { useBarcodeScanner } from '../../shared/useBarcodeScanner';
import { CameraScanner } from '../../shared/CameraScanner';
import { LandedSheet } from './Landed';

// pack — miqdor va narx qadoqda (quti) kiritiladi, saqlashda asosiy birlikka aylanadi; exp — yaroqlilik muddati
interface Line { product: Product; qty: string; price: string; pack: boolean; exp: string }

// Kirim (TZ 1.0, 6.1): tovar → miqdor → kirim narxi; yetkazib beruvchi; nasiya muddati.
export function Purchase() {
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const [supplier, setSupplier] = useState('');
  const [pay, setPay] = useState<PaymentType>('naqd');
  const [msg, setMsg] = useState('');
  const [lastId, setLastId] = useState<string | null>(null);   // oxirgi kirim — yorliq chop etish uchun
  const [camera, setCamera] = useState(false);
  const [key, setKey] = useState(() => crypto.randomUUID());
  useEffect(() => { setKey(crypto.randomUUID()); }, [lines, supplier, pay]);

  const found = useQuery({
    queryKey: ['purchase-search', q], enabled: q.length >= 2,
    queryFn: () => api<{ items: Product[] }>(`/v1/products?sellable=1&limit=10&q=${encodeURIComponent(q)}`),
  });
  const suppliers = useQuery({ queryKey: ['suppliers'], queryFn: () => api<{ id: string; name: string }[]>('/v1/suppliers') });
  // Kirimlar ro'yxati kun bo'yicha: xarajat ko'pincha kirimdan keyin ma'lum bo'ladi (058)
  const [day, setDay] = useState(() => new Date().toLocaleDateString('sv-SE'));
  const [landed, setLanded] = useState<{ id: string; supplier: string; total: number } | null>(null);
  const today = useQuery({ queryKey: ['purchases-day', day], queryFn: () =>
    api<{ id: string; created_at: string; supplier: string; total: number; payment_type: string; landed: number }[]>(`/v1/purchases?day=${day}`) });

  const addProduct = (p: Product) => {
    const pack = Boolean(p.scanned_pack && p.pack_size);
    const unitPrice = p.last_buy_price || p.buy_price;
    setLines((l) => (l.some((x) => x.product.id === p.id) ? l : [...l, {
      product: p, qty: '1', pack, exp: '', price: String(pack ? Math.round(unitPrice * p.pack_size!) : unitPrice) }]));
    setQ('');
  };
  const byCode = async (code: string) => {
    try { addProduct(await api<Product>(`/v1/products/by-barcode/${encodeURIComponent(code)}`)); }
    catch { setMsg(`Bunday tovar yo'q: ${code}`); }
  };
  useBarcodeScanner((c) => void byCode(c), !camera);

  const n = (s: string) => Number(s.replace(/\s/g, '').replace(',', '.'));
  // Qadoqdan asosiy birlikka: 2 quti × 12 = 24 dona, narx 96 000 / 12 = 8 000
  const size = (l: Line) => (l.pack && l.product.pack_size ? l.product.pack_size : 1);
  const setLine = (i: number, patch: Partial<Line>) => setLines((ls) => ls.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const togglePack = (i: number) => setLines((ls) => ls.map((x, j) => {
    if (j !== i || !x.product.pack_size) return x;
    const k = x.product.pack_size;
    return x.pack ? { ...x, pack: false, qty: String(n(x.qty) * k), price: String(Math.round(n(x.price) / k)) }
      : { ...x, pack: true, qty: String(Math.max(1, Math.round(n(x.qty) / k))), price: String(Math.round(n(x.price) * k)) };
  }));
  const total = useMemo(() => lines.reduce((s, l) => s + Math.round(n(l.qty) * n(l.price)), 0), [lines]);
  const valid = lines.length > 0 && lines.every((l) => n(l.qty) > 0 && n(l.price) >= 0) && (pay !== 'nasiya' || supplier.trim());

  const save = useMutation({
    mutationFn: () => post<{ id: string; total: number }>('/v1/purchases', {
      payment_type: pay, supplier: supplier.trim(),
      items: lines.map((l) => ({ product_id: l.product.id, qty: n(l.qty) * size(l), buy_price: Math.round(n(l.price) / size(l)),
        ...(l.exp ? { expiry_date: l.exp } : {}) })),
    }, key),
    onSuccess: (r) => {
      setMsg(`Kirim saqlandi: ${som(r.total)}`);
      setLastId(r.id);
      setLines([]); setSupplier(''); setPay('naqd');
      for (const k of ['products', 'products-admin', 'purchases-day', 'suppliers']) void qc.invalidateQueries({ queryKey: [k] });
    },
    onError: (e) => { setLastId(null); setMsg(e instanceof ApiError ? e.message : "Aloqa yo'q. Qayta bosing — kirim ikki marta yozilmaydi"); },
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
                  <input className="input" aria-label={l.pack ? `Miqdor (${l.product.pack_unit})` : 'Miqdor'} inputMode="decimal" value={l.qty}
                    onChange={(e) => setLine(i, { qty: e.target.value })} />
                  <input className="input" aria-label={l.pack ? `Kirim narxi (1 ${l.product.pack_unit})` : 'Kirim narxi'} inputMode="numeric" value={l.price}
                    onChange={(e) => setLine(i, { price: e.target.value })} />
                  <b className="num r">{som(Math.round(n(l.qty) * n(l.price)) || 0)}</b>
                  <button className="btn btn-ghost btn-icon" aria-label="Olib tashlash" onClick={() => setLines(lines.filter((_, j) => j !== i))}><Trash2 size={17} /></button>
                  <div className="pl-extra">
                    {Boolean(l.product.pack_size) && (
                      <button type="button" className="btn chip" aria-pressed={l.pack} onClick={() => togglePack(i)}>
                        {l.product.pack_unit} ({qty(l.product.pack_size!)} {l.product.unit}) bilan</button>
                    )}
                    {l.pack && n(l.qty) > 0 && <small className="muted num">= {qty(n(l.qty) * size(l))} {l.product.unit} × {som(Math.round(n(l.price) / size(l)))}</small>}
                    <label className="pl-exp"><small className="muted">Muddati</small>
                      <input type="date" className="input" aria-label={`${l.product.name}: yaroqlilik muddati`} value={l.exp}
                        onChange={(e) => setLine(i, { exp: e.target.value })} /></label>
                  </div>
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
        {msg && <p role="status" className="banner" style={{ marginTop: 12 }}>{msg}
          {lastId && msg.startsWith('Kirim saqlandi') && <a className="btn btn-ghost" href={`#/yorliqlar?purchase=${lastId}`}>Yorliq chop etish</a>}</p>}
        <div className="card-title" style={{ marginTop: 22 }}><h2>Kirimlar</h2>{todayTotal > 0 && <small className="num">{somShort(todayTotal)}</small>}</div>
        <input type="date" className="input" aria-label="Kun" style={{ marginBottom: 8 }} value={day} max={new Date().toLocaleDateString('sv-SE')} onChange={(e) => e.target.value && setDay(e.target.value)} />
        {today.data?.length === 0 && <p className="muted" style={{ margin: 0 }}>Bu kunda kirim yo'q.</p>}
        <div className="mini-list">
          {today.data?.map((p) => (
            <div key={p.id} className="who2">
              <Avatar name={p.supplier || '?'} size={34} />
              <span style={{ flex: 1 }}><b>{p.supplier || 'Yetkazib beruvchisiz'}</b>
                <small>{new Date(p.created_at).toLocaleTimeString('uz-UZ', { hour: '2-digit', minute: '2-digit', hour12: false })} · {PAY_LABEL[p.payment_type] ?? p.payment_type}</small></span>
              <span style={{ textAlign: 'right' }}><b className="num">{somShort(p.total)}</b>
                <button className="btn btn-ghost" style={{ display: 'block', minHeight: 30, padding: '2px 6px', fontSize: 13 }} onClick={() => setLanded(p)}>
                  {p.landed > 0 ? `+${somShort(p.landed)} xarajat` : '+ Xarajat'}</button></span>
            </div>
          ))}
        </div>
      </aside>
      {landed && <LandedSheet purchase={landed} onClose={() => setLanded(null)} />}
      {camera && <CameraScanner continuous={false} onCode={(c) => void byCode(c)} onClose={() => setCamera(false)} />}
    </div>
  );
}
