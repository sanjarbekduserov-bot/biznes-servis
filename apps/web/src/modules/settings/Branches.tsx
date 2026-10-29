import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { Product } from '@biznes/schemas';
import { ApiError, api, post } from '../../shared/api/client';
import { useBranch, useBranches } from '../../shared/branch';
import { qty } from '../../shared/format';

// Yuqori paneldagi filial tanlovi: faqat bir nechta filial bo'lsa va foydalanuvchi biriktirilmagan bo'lsa.
export function BranchPicker() {
  const qc = useQueryClient();
  const { multi, fixed, active, currentName } = useBranches();
  const { id, set } = useBranch();
  // Tanlangan filial arxivlangan yoki o'chirilgan bo'lsa — "barchasi"ga qaytamiz
  useEffect(() => {
    if (id && active.length && !active.some((b) => b.id === id)) set('');
  }, [id, active, set]);
  if (fixed) return currentName ? <span className="badge" title="Siz shu filialga biriktirilgansiz">{currentName}</span> : null;
  if (!multi) return null;
  return (
    <select className="input branch-picker" aria-label="Filial" value={id} onChange={(e) => {
      set(e.target.value);
      void qc.invalidateQueries();   // qoldiq, savdo va hisobotlar filialga qarab o'zgaradi
    }}>
      <option value="">Barcha filiallar</option>
      {active.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
    </select>
  );
}

// "Barcha filiallar" rejimida filialga bog'liq amal (sotuv, sanoq) uchun ogohlantirish
export function useNeedBranch() {
  const { multi, fixed } = useBranches();
  const id = useBranch((s) => s.id);
  return multi && !fixed && !id;
}

// Sozlamalar → Filiallar (egasi): qo'shish, nomini o'zgartirish, arxivlash
export function BranchesCard() {
  const qc = useQueryClient();
  const { data } = useBranches();
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [error, setError] = useState('');
  const done = () => { setError(''); void qc.invalidateQueries({ queryKey: ['branches'] }); };
  const fail = (e: unknown) => setError(e instanceof ApiError ? e.message : 'Xato');
  const add = useMutation({
    mutationFn: () => post('/v1/branches', { name, ...(address ? { address } : {}) }),
    onSuccess: () => { setName(''); setAddress(''); done(); }, onError: fail,
  });
  const patch = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) =>
      api(`/v1/branches/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
    onSuccess: done, onError: fail,
  });
  return (
    <div className="card">
      <h2 style={{ marginTop: 0, fontSize: 17 }}>Filiallar</h2>
      <p className="muted">Har filialning o'z qoldig'i, sotuvi va hisoboti bor. Kassirni filialga biriktirsangiz, u faqat o'sha filialda sotadi.</p>
      {data?.items.map((b) => (
        <div key={b.id} className="row" style={{ padding: '6px 0', borderBottom: '1px solid var(--border)', opacity: b.archived ? 0.6 : 1 }}>
          <span><strong>{b.name}</strong>{b.is_main && <span className="badge" style={{ marginLeft: 6 }}>asosiy</span>}
            {b.archived && <span className="badge" style={{ marginLeft: 6 }}>arxiv</span>}
            <br /><small className="muted">{b.address || '—'} · {b.users} xodim</small></span>
          <span style={{ display: 'flex', gap: 6 }}>
            <button className="btn" onClick={() => {
              const n = prompt('Yangi nom', b.name);
              if (n && n.trim() && n.trim() !== b.name) patch.mutate({ id: b.id, body: { name: n.trim() } });
            }}>Nomi</button>
            {!b.is_main && (
              <button className="btn" onClick={() => patch.mutate({ id: b.id, body: { archived: !b.archived } })}>
                {b.archived ? 'Qaytarish' : 'Arxivlash'}</button>
            )}
          </span>
        </div>
      ))}
      <form className="toolbar" style={{ marginTop: 12 }} onSubmit={(e) => { e.preventDefault(); if (name.trim()) add.mutate(); }}>
        <input className="input" placeholder="Yangi filial nomi" value={name} onChange={(e) => setName(e.target.value)} aria-label="Filial nomi" />
        <input className="input" placeholder="Manzil (ixtiyoriy)" value={address} onChange={(e) => setAddress(e.target.value)} aria-label="Manzil" />
        <button className="btn btn-primary" disabled={add.isPending || !name.trim()}>Qo'shish</button>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}

// Foydalanuvchini filialga biriktirish (Sozlamalar → Foydalanuvchilar ichida)
export function UserBranchSelect({ userId, value, disabled }: { userId: string; value: string | null; disabled?: boolean }) {
  const qc = useQueryClient();
  const { active, multi } = useBranches();
  const [error, setError] = useState('');
  const save = useMutation({
    mutationFn: (branch: string) => api(`/v1/users/${userId}/branch`, { method: 'PUT', body: JSON.stringify({ branch_id: branch || null }) }),
    onSuccess: () => { setError(''); void qc.invalidateQueries({ queryKey: ['users'] }); void qc.invalidateQueries({ queryKey: ['branches'] }); },
    onError: (e) => setError(e instanceof ApiError ? e.message : 'Xato'),
  });
  if (!multi) return null;
  return (
    <>
      <select className="input" style={{ minHeight: 36, padding: '4px 8px', width: 'auto' }} aria-label="Filial" value={value ?? ''}
        disabled={disabled || save.isPending} onChange={(e) => save.mutate(e.target.value)}>
        <option value="">Barcha filiallar</option>
        {active.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
      </select>
      {error && <small className="error">{error}</small>}
    </>
  );
}

// Tovarni boshqa filialga ko'chirish (Tovarlar ekranidan)
export function TransferForm({ product, onClose }: { product: Product; onClose: () => void }) {
  const qc = useQueryClient();
  const { active, data } = useBranches();
  const from = data?.current ?? '';
  const targets = active.filter((b) => b.id !== from);
  const [to, setTo] = useState(targets[0]?.id ?? '');
  const [amount, setAmount] = useState('');
  const [error, setError] = useState('');
  const [key] = useState(() => crypto.randomUUID());
  const save = useMutation({
    mutationFn: () => post('/v1/transfers', { from_branch: from, to_branch: to,
      items: [{ product_id: product.id, qty: Number(amount.replace(',', '.')) }] }, key),
    onSuccess: () => { void qc.invalidateQueries(); onClose(); },
    onError: (e) => setError(e instanceof ApiError ? e.message : "Aloqa yo'q"),
  });
  return (
    <div className="sheet" onClick={onClose}>
      <form className="card" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <h2 style={{ marginTop: 0, fontSize: 18 }}>Ko'chirish: {product.name}</h2>
        <p className="muted">{active.find((b) => b.id === from)?.name}: {qty(product.stock)} {product.unit}</p>
        <div className="field"><label htmlFor="tt">Qaysi filialga</label>
          <select id="tt" className="input" value={to} onChange={(e) => setTo(e.target.value)}>
            {targets.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select></div>
        <div className="field"><label htmlFor="tq">Miqdor ({product.unit})</label>
          <input id="tq" className="input" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus /></div>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="toolbar">
          <button className="btn btn-primary" disabled={save.isPending || !to || !(Number(amount.replace(',', '.')) > 0)}>Ko'chirish</button>
          <button type="button" className="btn" onClick={onClose}>Bekor</button>
        </div>
      </form>
    </div>
  );
}
