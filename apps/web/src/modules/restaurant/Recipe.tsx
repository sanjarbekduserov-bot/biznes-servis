import { useEffect, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Product } from '@biznes/schemas';
import { ApiError, api } from '../../shared/api/client';
import { qty, som } from '../../shared/format';

interface Line { ingredient_id: string; name: string; unit: string; qty: string; buy_price: number }
interface Recipe { track_stock: boolean; cost: number; items: (Omit<Line, 'qty'> & { qty: number })[] }

// Taom retsepti (015): masalliqlar va 1 porsiya uchun miqdori. Taom sotilganda masalliqlar ombordan ayiriladi.
export function RecipeEditor({ product }: { product: Product }) {
  const qc = useQueryClient();
  const r = useQuery({ queryKey: ['recipe', product.id], queryFn: () => api<Recipe>(`/v1/products/${product.id}/recipe`) });
  const [lines, setLines] = useState<Line[] | null>(null);
  const [track, setTrack] = useState(true);
  const [q, setQ] = useState('');
  const [msg, setMsg] = useState('');
  useEffect(() => {
    if (r.data && lines === null) {
      setLines(r.data.items.map((i) => ({ ...i, qty: String(i.qty) })));
      setTrack(r.data.track_stock);
    }
  }, [r.data, lines]);
  const found = useQuery({
    queryKey: ['products', 'ingredient', q], enabled: q.trim().length >= 2,
    queryFn: () => api<{ items: Product[] }>(`/v1/products?limit=8&q=${encodeURIComponent(q.trim())}`),
  });
  const num = (s: string) => Number(s.replace(/\s/g, '').replace(',', '.'));
  const save = useMutation({
    mutationFn: () => api<{ cost: number }>(`/v1/products/${product.id}/recipe`, { method: 'PUT', body: JSON.stringify({
      track_stock: (lines ?? []).length ? false : track,
      items: (lines ?? []).map((l) => ({ ingredient_id: l.ingredient_id, qty: num(l.qty) })) }) }),
    onSuccess: (x) => {
      setMsg(`Saqlandi. Tannarx: ${som(x.cost)}`);
      void qc.invalidateQueries({ queryKey: ['recipe', product.id] });
      for (const k of ['products', 'products-admin']) void qc.invalidateQueries({ queryKey: [k] });
    },
    onError: (e) => setMsg(e instanceof ApiError ? e.message : 'Xato'),
  });
  if (!lines) return null;
  const cost = lines.reduce((s, l) => s + l.buy_price * (num(l.qty) || 0), 0);
  return (
    <fieldset className="pack-fields recipe">
      <legend className="muted">Retsept (1 porsiya): sotilganda masalliqlar ombordan ayiriladi</legend>
      {lines.map((l, i) => (
        <div key={l.ingredient_id} className="recipe-line">
          <span>{l.name}</span>
          <input className="input" inputMode="decimal" aria-label={`${l.name} miqdori (${l.unit})`} value={l.qty}
            onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x)))} />
          <small className="muted">{l.unit}</small>
          <button type="button" className="btn btn-ghost btn-icon" aria-label={`${l.name} ni olib tashlash`}
            onClick={() => setLines(lines.filter((_, j) => j !== i))}><Trash2 size={16} /></button>
        </div>
      ))}
      <input className="input" placeholder="Masalliq qo'shish: guruch, go'sht…" aria-label="Masalliq qidirish" value={q} onChange={(e) => setQ(e.target.value)} />
      {found.data && q.trim().length >= 2 && (
        <div className="cats" style={{ margin: '6px 0' }}>
          {found.data.items.filter((p) => p.id !== product.id && !p.has_recipe && !lines.some((l) => l.ingredient_id === p.id)).map((p) => (
            <button type="button" key={p.id} className="btn chip" onClick={() => {
              setLines([...lines, { ingredient_id: p.id, name: p.name, unit: p.unit, qty: p.unit === 'kg' || p.unit === 'litr' ? '0,1' : '1', buy_price: p.buy_price }]);
              setQ('');
            }}>{p.name} <small className="muted">{qty(p.stock)} {p.unit}</small></button>
          ))}
        </div>
      )}
      {lines.length === 0 && (
        <label className="row" style={{ justifyContent: 'flex-start', gap: 8 }}>
          <input type="checkbox" checked={!track} onChange={(e) => setTrack(!e.target.checked)} />
          Qoldig'i yuritilmasin (retseptsiz taom, xizmat)</label>
      )}
      <div className="row">
        <small className="muted">Tannarx: <b className="num">{som(Math.round(cost))}</b>{product.sell_price ? ` · foyda ${som(product.sell_price - Math.round(cost))}` : ''}</small>
        <button type="button" className="btn" disabled={save.isPending} onClick={() => save.mutate()}>Retseptni saqlash</button>
      </div>
      {msg && <small role="status">{msg}</small>}
    </fieldset>
  );
}
