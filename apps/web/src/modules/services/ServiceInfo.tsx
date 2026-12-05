import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { Product } from '@biznes/schemas';
import { ApiError, api } from '../../shared/api/client';

// Tovar oynasida (xizmat ko'rsatish moduli): bu xizmatmi (qoldig'i yuritilmaydi) va davomiyligi (navbat uchun)
export function ServiceInfo({ product }: { product: Product }) {
  const qc = useQueryClient();
  const [service, setService] = useState(product.track_stock === false);
  const [minutes, setMinutes] = useState(String(product.duration_min ?? 0));
  const [msg, setMsg] = useState('');
  const save = useMutation({
    mutationFn: () => api(`/v1/products/${product.id}/service`, { method: 'PUT',
      body: JSON.stringify({ track_stock: !service, duration_min: Math.max(0, Math.round(Number(minutes) || 0)) }) }),
    onSuccess: () => { setMsg('Saqlandi'); for (const k of ['products', 'products-admin']) void qc.invalidateQueries({ queryKey: [k] }); },
    onError: (e) => setMsg(e instanceof ApiError ? e.message : 'Xato'),
  });
  return (
    <fieldset className="pack-fields">
      <legend className="muted">Xizmat (navbat va ish buyurtmalari uchun)</legend>
      <label className="row" style={{ justifyContent: 'flex-start', gap: 8, gridColumn: '1 / -1' }}>
        <input type="checkbox" checked={service} onChange={(e) => setService(e.target.checked)} />
        Bu xizmat — omborda qoldig'i yuritilmaydi</label>
      <div className="field"><label htmlFor="sv-min">Davomiyligi (daqiqa)</label>
        <input id="sv-min" className="input" type="number" min={0} max={1440} step={5} value={minutes} onChange={(e) => setMinutes(e.target.value)} /></div>
      <div className="field" style={{ alignSelf: 'end' }}>
        <button type="button" className="btn" disabled={save.isPending} onClick={() => save.mutate()}>Saqlash</button>
        {msg && <small role="status"> {msg}</small>}</div>
    </fieldset>
  );
}
