import { useState } from 'react';
import { X } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api, post } from '../../shared/api/client';
import { qty, som } from '../../shared/format';

// Kirim xarajati (058, ERPNext Landed Cost): yo'l haqi, bojxona, yuklash — tovarlarga taqsimlanib tannarxni oshiradi.
// Hisob serverda: oldin ko'rsatiladi (qaysi tovar qancha qimmatlashadi), keyin saqlanadi.
type Kind = 'transport' | 'bojxona' | 'yuklash' | 'boshqa';
interface Alloc { product_id: string; name: string; unit: string; qty: number; share: number; to_stock: number; to_cogs: number; prev_price: number; new_price: number; sell_price: number }
interface Landed { id: string; kind: Kind; amount: number; method: string; split: string; to_stock: number; to_cogs: number; note: string; created_at: string; cancelled_at: string | null; user_name: string | null }

const KINDS: Record<Kind, string> = { transport: "Yo'l haqi", bojxona: 'Bojxona', yuklash: 'Yuklash', boshqa: 'Boshqa' };
const num = (s: string) => Math.round(Number(s.replace(/\s/g, '').replace(',', '.')) || 0);
const errText = (e: unknown) => (e instanceof ApiError ? e.message : "Aloqa yo'q");

export function LandedSheet({ purchase, onClose }: { purchase: { id: string; supplier: string; total: number }; onClose: () => void }) {
  const qc = useQueryClient();
  const [kind, setKind] = useState<Kind>('transport');
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('naqd');
  const [split, setSplit] = useState<'amount' | 'qty'>('amount');
  const [note, setNote] = useState('');
  const [msg, setMsg] = useState('');
  const [key, setKey] = useState(() => crypto.randomUUID());
  const amt = num(amount);
  const base = `/v1/purchases/${purchase.id}/landed`;
  const list = useQuery({ queryKey: ['landed', purchase.id], queryFn: () => api<Landed[]>(base) });
  const preview = useQuery({ queryKey: ['landed-preview', purchase.id, amt, split], enabled: amt > 0,
    queryFn: () => api<Alloc[]>(`${base}/preview?amount=${amt}&split=${split}`), placeholderData: (p) => p });
  const refresh = () => {
    for (const k of ['landed', 'landed-preview', 'products', 'products-admin', 'purchases-day', 'shift', 'dashboard']) void qc.invalidateQueries({ queryKey: [k] });
  };
  const save = useMutation({
    mutationFn: () => post(base, { kind, amount: amt, method, split, ...(note.trim() ? { note: note.trim() } : {}) }, key),
    onSuccess: () => { setAmount(''); setNote(''); setKey(crypto.randomUUID()); setMsg('Saqlandi: tovar tannarxi yangilandi.'); refresh(); },
    onError: (e) => setMsg(errText(e)),
  });
  const cancel = useMutation({
    mutationFn: (id: string) => post(`/v1/landed/${id}/cancel`, {}),
    onSuccess: () => { setMsg('Bekor qilindi: eski tannarx qaytdi.'); refresh(); },
    onError: (e) => setMsg(errText(e)),
  });
  const rows = amt > 0 ? preview.data ?? [] : [];
  const cogs = rows.reduce((s, r) => s + r.to_cogs, 0);
  const active = (list.data ?? []).filter((l) => !l.cancelled_at);
  return (
    <div className="sheet" onClick={onClose}>
      <form className="card" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); if (amt > 0) save.mutate(); }}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>Kirim xarajati</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        <p className="muted" style={{ margin: '4px 0 10px' }}>{purchase.supplier || 'Yetkazib beruvchisiz'} · kirim {som(purchase.total)}. Xarajat tovarlarga bo'linib, tannarxga qo'shiladi.</p>
        <div className="cats" role="group" aria-label="Xarajat turi">
          {(Object.keys(KINDS) as Kind[]).map((k) => <button type="button" key={k} className="btn chip" aria-pressed={kind === k} onClick={() => setKind(k)}>{KINDS[k]}</button>)}
        </div>
        <div className="field"><label htmlFor="la">Summa (so'm)</label>
          <input id="la" className="input num" inputMode="numeric" placeholder="0" value={amount} onChange={(e) => { setAmount(e.target.value); setMsg(''); }} /></div>
        <div className="pack-fields" style={{ border: 0, padding: 0 }}>
          <div className="field"><label htmlFor="lm">Qanday to'landi</label>
            <select id="lm" className="input" value={method} onChange={(e) => setMethod(e.target.value)}>
              <option value="naqd">Naqd (kassadan)</option><option value="karta">Karta</option><option value="click_payme">Click / Payme</option></select></div>
          <div className="field"><label htmlFor="ls">Qanday bo'linadi</label>
            <select id="ls" className="input" value={split} onChange={(e) => setSplit(e.target.value as 'amount' | 'qty')}>
              <option value="amount">Summasiga qarab</option><option value="qty">Soniga qarab</option></select></div>
        </div>
        <div className="field"><label htmlFor="ln">Izoh</label><input id="ln" className="input" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} /></div>
        {rows.length > 0 && (
          <div style={{ overflowX: 'auto', marginBottom: 10 }}>
            <table className="table">
              <thead><tr><th>Tovar</th><th className="num">Ulushi</th><th className="num">Tannarx</th></tr></thead>
              <tbody>{rows.map((r) => (
                <tr key={r.product_id}>
                  <td>{r.name}<small className="muted"> · {qty(r.qty)} {r.unit}</small>
                    {r.new_price > r.sell_price && r.sell_price > 0 && <small className="error" style={{ display: 'block' }}>Sotuv narxi ({som(r.sell_price)}) tannarxdan past</small>}</td>
                  <td className="num">{som(r.share)}</td>
                  <td className="num">{som(r.prev_price)} → <b>{som(r.new_price)}</b></td>
                </tr>
              ))}</tbody>
            </table>
            {cogs > 0 && <small className="muted">Bu kirimdan sotilib ketgan tovar ulushi ({som(cogs)}) darhol xarajatga yoziladi.</small>}
          </div>
        )}
        {msg && <p className={msg.startsWith('Saqlandi') || msg.startsWith('Bekor') ? 'muted' : 'error'} role="status">{msg}</p>}
        <button className="btn btn-primary" style={{ width: '100%' }} disabled={amt <= 0 || save.isPending}>{save.isPending ? 'Saqlanmoqda…' : `Saqlash${amt > 0 ? `: ${som(amt)}` : ''}`}</button>
        {active.length > 0 && (
          <div style={{ marginTop: 14 }}>
            <b style={{ fontSize: 14 }}>Yozilgan xarajatlar</b>
            <div className="mini-list" style={{ marginTop: 6 }}>
              {active.map((l) => (
                <div key={l.id} className="row">
                  <span><b className="num">{som(l.amount)}</b> · {KINDS[l.kind]}<small className="muted" style={{ display: 'block' }}>{new Date(l.created_at).toLocaleDateString('ru-RU')}{l.user_name ? ` · ${l.user_name}` : ''}{l.note ? ` · ${l.note}` : ''}</small></span>
                  <button type="button" className="btn btn-ghost" disabled={cancel.isPending} onClick={() => { if (confirm("Xarajat bekor qilinsinmi? Eski tannarx qaytadi.")) cancel.mutate(l.id); }}>Bekor</button>
                </div>
              ))}
            </div>
          </div>
        )}
      </form>
    </div>
  );
}
