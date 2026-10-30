import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { Product } from '@biznes/schemas';
import { ApiError, api } from '../../shared/api/client';

// Tovar oynasida (dorixona moduli): ta'sir qiluvchi modda (analoglar uchun), ishlab chiqaruvchi, shakli, retsept bilan
export function DrugInfoEditor({ product }: { product: Product }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ inn: product.inn ?? '', manufacturer: product.manufacturer ?? '', dosage_form: product.dosage_form ?? '', rx: product.rx ?? false });
  const [msg, setMsg] = useState('');
  const save = useMutation({
    mutationFn: () => api(`/v1/products/${product.id}/drug`, { method: 'PUT', body: JSON.stringify(f) }),
    onSuccess: () => { setMsg('Saqlandi'); for (const k of ['products', 'products-admin', 'pharm-analogs']) void qc.invalidateQueries({ queryKey: [k] }); },
    onError: (e) => setMsg(e instanceof ApiError ? e.message : 'Xato'),
  });
  return (
    <fieldset className="pack-fields">
      <legend className="muted">Dori ma'lumoti</legend>
      <div className="field"><label htmlFor="d-inn">Ta'sir qiluvchi modda</label>
        <input id="d-inn" className="input" placeholder="masalan: paracetamol" value={f.inn} onChange={(e) => setF({ ...f, inn: e.target.value })} /></div>
      <div className="field"><label htmlFor="d-man">Ishlab chiqaruvchi</label>
        <input id="d-man" className="input" value={f.manufacturer} onChange={(e) => setF({ ...f, manufacturer: e.target.value })} /></div>
      <div className="field"><label htmlFor="d-form">Shakli, dozasi</label>
        <input id="d-form" className="input" placeholder="tabletka 500 mg" value={f.dosage_form} onChange={(e) => setF({ ...f, dosage_form: e.target.value })} /></div>
      <label className="row" style={{ justifyContent: 'flex-start', gap: 8, alignSelf: 'center' }}>
        <input type="checkbox" checked={f.rx} onChange={(e) => setF({ ...f, rx: e.target.checked })} /> Faqat retsept bilan (Rx)</label>
      <div className="field" style={{ gridColumn: '1 / -1' }}>
        <button type="button" className="btn" disabled={save.isPending} onClick={() => save.mutate()}>Saqlash</button>
        {msg && <small role="status"> {msg}</small>}</div>
    </fieldset>
  );
}
