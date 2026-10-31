import { useEffect, useState } from 'react';
import { Plus, Search, Undo2, X } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Product } from '@biznes/schemas';
import { ApiError, api, post } from '../../shared/api/client';
import { som } from '../../shared/format';
import { Empty } from '../../shared/ui/kit';

// Ta'minotchiga qaytarish (051): nuqsonli yoki ortiqcha tovar qaytadi — ombordan chiqadi; ta'minotchi qarzimizdan ayiradi
// yoki pulni qaytaradi. Narx berilmasa — o'rtacha tannarx.
interface Ret { id: string; number: number; total: number; refund_method: string; reason: string; created_at: string; supplier: string; user_name: string; items: string }
interface Supplier { id: string; name: string; phone: string | null }

const REFUND: Record<string, string> = { nasiya: 'Qarzimizdan ayiriladi', naqd: 'Naqd qaytardi', karta: 'Kartaga qaytardi', click_payme: 'Click/Payme' };
const num = (s: string) => Number(s.replace(/\s/g, '').replace(',', '.'));
const errText = (e: unknown) => (e instanceof ApiError ? e.message : "Aloqa yo'q");

export function PurchaseReturns() {
  const list = useQuery({ queryKey: ['purchase-returns'], queryFn: () => api<Ret[]>('/v1/purchase-returns') });
  const [create, setCreate] = useState(false);
  return (
    <>
      <div className="toolbar" style={{ marginBottom: 8 }}>
        <small className="muted">Nuqsonli, muddati yaqin yoki ortiqcha tovarni ta'minotchiga qaytarish</small>
        <span style={{ flex: 1 }} />
        <button className="btn btn-primary" onClick={() => setCreate(true)}><Plus size={18} aria-hidden />Qaytarish</button>
      </div>
      {list.data?.length === 0 && <Empty icon={Undo2} title="Qaytarish yo'q" />}
      {list.data?.map((r) => (
        <div key={r.id} className="card hd-row" style={{ cursor: 'default' }}>
          <span className="row"><b>№{r.number} · {r.supplier}</b><b className="num">{som(r.total)}</b></span>
          <small>{r.items}</small>
          <small className="muted">{new Date(r.created_at).toLocaleDateString('ru-RU')} · {REFUND[r.refund_method]} · {r.reason} · {r.user_name}</small>
        </div>
      ))}
      {create && <ReturnCreate onClose={() => setCreate(false)} />}
    </>
  );
}

function ReturnCreate({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const suppliers = useQuery({ queryKey: ['suppliers'], queryFn: () => api<Supplier[]>('/v1/suppliers') });
  const [sup, setSup] = useState('');
  const [q, setQ] = useState('');
  const products = useQuery({ queryKey: ['pr-products', q.trim()], enabled: q.trim().length >= 2,
    queryFn: () => api<{ items: Product[] }>(`/v1/products?sellable=1&limit=8&q=${encodeURIComponent(q.trim())}`) });
  const [lines, setLines] = useState<{ p: Product; qty: string; price: string }[]>([]);
  const [refund, setRefund] = useState('nasiya');
  const [reason, setReason] = useState('');
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [error, setError] = useState('');
  useEffect(() => { setKey(crypto.randomUUID()); }, [sup, lines, refund, reason]);
  const total = lines.reduce((a, l) => a + Math.round((num(l.qty) || 0) * (num(l.price) || 0)), 0);
  const save = useMutation({
    mutationFn: () => post('/v1/purchase-returns', { supplier_id: sup, refund_method: refund, reason: reason.trim(),
      items: lines.map((l) => ({ product_id: l.p.id, qty: num(l.qty), price: Math.round(num(l.price) || 0) })) }, key),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['purchase-returns'] }); void qc.invalidateQueries({ queryKey: ['payables'] }); onClose(); },
    onError: (e) => setError(errText(e)),
  });
  return (
    <div className="sheet" onClick={onClose}>
      <form className="card order-sheet" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>Ta'minotchiga qaytarish</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        <div className="field"><label htmlFor="prs">Ta'minotchi</label>
          <select id="prs" className="input" value={sup} onChange={(e) => setSup(e.target.value)}><option value="">— tanlang —</option>
            {suppliers.data?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
        <label className="search" style={{ display: 'flex' }}><Search size={17} aria-hidden />
          <input className="input" placeholder="Tovar nomi yoki shtrix-kodi" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Tovar qidirish" /></label>
        <div className="cats">{products.data?.items.filter((p) => !lines.some((l) => l.p.id === p.id)).map((p) => (
          <button key={p.id} type="button" className="btn chip" onClick={() => { setLines([...lines, { p, qty: '1', price: String(p.buy_price) }]); setQ(''); }}>+ {p.name} <small className="muted">· {p.stock}</small></button>
        ))}</div>
        {lines.map((l, i) => (
          <div key={l.p.id} className="proj-add">
            <b style={{ minWidth: 110 }}>{l.p.name}</b>
            <input className="input num" inputMode="decimal" style={{ maxWidth: 90 }} value={l.qty} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x)))} aria-label={`${l.p.name} soni`} />
            <small className="muted">× </small>
            <input className="input num" inputMode="numeric" style={{ maxWidth: 130 }} value={l.price} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, price: e.target.value } : x)))} aria-label={`${l.p.name} narxi`} />
            <button type="button" className="btn btn-ghost btn-icon" aria-label="Olib tashlash" onClick={() => setLines(lines.filter((_, j) => j !== i))}><X size={16} /></button>
          </div>
        ))}
        <div className="pays">{Object.entries(REFUND).map(([k, v]) => <button key={k} type="button" className="btn chip" aria-pressed={refund === k} onClick={() => setRefund(k)}>{v}</button>)}</div>
        <div className="field"><label htmlFor="prr">Sabab</label><input id="prr" className="input" placeholder="Nuqsonli, qadoq yirtiq, muddati yaqin" value={reason} onChange={(e) => setReason(e.target.value)} /></div>
        <b className="num">Jami: {som(total)}</b>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn btn-primary" style={{ width: '100%' }} disabled={save.isPending || !sup || lines.length === 0 || reason.trim().length < 2 || lines.some((l) => !(num(l.qty) > 0))}>
          {save.isPending ? 'Saqlanmoqda…' : 'Qaytarishni saqlash'}</button>
      </form>
    </div>
  );
}
