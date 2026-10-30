import { useState } from 'react';
import { X } from 'lucide-react';
import type { Product } from '@biznes/schemas';
import { qty, som } from '../../shared/format';
import { SUB, chipLabel, fromSub, parseNum, qtyFromSum, sumOf, toSub } from './weight';

// Tarozi tovari uchun oyna: gramm (ml, sm) yoki summa — biri kiritilsa ikkinchisi hisoblanadi.
export function WeightSheet({ product, current, onDone, onRemove, onClose }: {
  product: Product; current: number; onDone: (qty: number) => void; onRemove?: () => void; onClose: () => void;
}) {
  const s = SUB[product.unit]!;
  const [sub, setSub] = useState(current > 0 ? String(toSub(product.unit, current)) : '');
  const [sum, setSum] = useState(current > 0 ? String(sumOf(current, product.sell_price)) : '');

  const fromSubInput = (v: string) => {
    setSub(v);
    const q = fromSub(product.unit, parseNum(v) || 0);
    setSum(q > 0 ? String(sumOf(q, product.sell_price)) : '');
  };
  const fromSumInput = (v: string) => {
    setSum(v);
    const q = qtyFromSum(parseNum(v) || 0, product.sell_price);
    setSub(q > 0 ? String(toSub(product.unit, q)) : '');
  };

  const q = fromSub(product.unit, parseNum(sub) || 0);
  const amount = sumOf(q, product.sell_price);
  const typedSum = parseNum(sum) || 0;
  const error = q > product.stock ? `Omborda faqat ${qty(product.stock)} ${product.unit}` : '';
  const ok = q > 0 && !error;

  return (
    <div className="sheet" onClick={onClose}>
      <form className="card weigh" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={`${product.name} miqdori`}
        onSubmit={(e) => { e.preventDefault(); if (ok) onDone(q); }}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>{product.name}</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        <p className="muted" style={{ margin: '4px 0 12px' }}>
          <span className="num">{som(product.sell_price)}</span> / {product.unit} · qoldiq <span className="num">{qty(product.stock)} {product.unit}</span></p>
        <div className="pays weigh-chips" role="group" aria-label="Tez tanlash">
          {s.chips.map((c) => (
            <button type="button" key={c} className="btn chip" aria-pressed={parseNum(sub) === c} onClick={() => fromSubInput(String(c))}>
              {chipLabel(product.unit, c)}</button>
          ))}
        </div>
        <div className="weigh-fields">
          <div className="field"><label htmlFor="w-sub">Miqdor ({s.label})</label>
            <input id="w-sub" className="input num" inputMode="numeric" autoFocus placeholder="0" value={sub}
              onChange={(e) => fromSubInput(e.target.value)} onFocus={(e) => e.target.select()} /></div>
          <div className="field"><label htmlFor="w-sum">Summa (so'm)</label>
            <input id="w-sum" className="input num" inputMode="numeric" placeholder="0" value={sum}
              onChange={(e) => fromSumInput(e.target.value)} onFocus={(e) => e.target.select()} /></div>
        </div>
        {q > 0 && (
          <p className="weigh-total" role="status">
            <span className="num">{qty(q)} {product.unit}</span> = <b className="num">{som(amount)}</b>
            {typedSum > 0 && typedSum !== amount && <small className="muted"> (gramm butun bo'lgani uchun {som(Math.abs(typedSum - amount))} farq)</small>}
          </p>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="toolbar">
          {onRemove && <button type="button" className="btn btn-danger" onClick={onRemove}>O'chirish</button>}
          <button className="btn btn-primary" style={{ flex: 1 }} disabled={!ok}>{current > 0 ? 'Saqlash' : "Savatchaga qo'shish"}</button>
        </div>
      </form>
    </div>
  );
}
