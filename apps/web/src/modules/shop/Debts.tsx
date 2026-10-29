import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api, post } from '../../shared/api/client';
import { som } from '../../shared/format';
import { useAuth } from '../../shared/auth';

interface Debt { customer_id?: string; supplier_id?: string; name: string; phone: string | null;
  balance: number; due_date: string | null; days_left: number | null }

function Status({ days }: { days: number | null }) {
  if (days === null) return null;
  if (days < 0) return <span className="badge badge-bad">Muddati o'tdi ({-days} kun)</span>;
  if (days <= 2) return <span className="badge badge-warn">Yaqinlashdi ({days} kun)</span>;
  return <span className="badge badge-ok">Muddatida</span>;
}

// Qarzlar (TZ 1.0, 6.1): "Bizga" va "Biz to'laymiz", muddat bo'yicha, qo'ng'iroq va to'lov.
export function Debts() {
  const canPayables = useAuth((s) => s.can('purchase.create'));
  const [tab, setTab] = useState<'in' | 'out'>('in');
  const [paying, setPaying] = useState<Debt | null>(null);
  const q = useQuery({
    queryKey: ['debts', tab],
    queryFn: () => api<Debt[]>(tab === 'in' ? '/v1/debts' : '/v1/payables'),
  });
  const total = (q.data ?? []).reduce((s, d) => s + d.balance, 0);

  return (
    <div>
      <div className="tabs" role="tablist">
        <button role="tab" className="btn chip" aria-pressed={tab === 'in'} onClick={() => setTab('in')}>Bizga qarzdorlar</button>
        {canPayables && <button role="tab" className="btn chip" aria-pressed={tab === 'out'} onClick={() => setTab('out')}>Biz to'laymiz</button>}
      </div>
      <p className="muted">Jami: <strong className="num">{som(total)}</strong></p>
      {q.data?.length === 0 && <p className="muted">Qarz yo'q.</p>}
      <div className="list">
        {q.data?.map((d) => (
          <div key={d.customer_id ?? d.supplier_id} className="card row">
            <span>
              <strong>{d.name}</strong> <Status days={d.days_left} /><br />
              <span className="num">{som(d.balance)}</span>
              {d.due_date && <small className="muted"> · muddat {d.due_date}</small>}
            </span>
            <span style={{ display: 'flex', gap: 6 }}>
              {d.phone && <a className="btn" href={`tel:${d.phone}`} aria-label={`Qo'ng'iroq: ${d.name}`}>Qo'ng'iroq</a>}
              <button className="btn btn-primary" onClick={() => setPaying(d)}>To'lov</button>
            </span>
          </div>
        ))}
      </div>
      {paying && <PayForm debt={paying} kind={tab} onClose={() => setPaying(null)} />}
    </div>
  );
}

function PayForm({ debt, kind, onClose }: { debt: Debt; kind: 'in' | 'out'; onClose: () => void }) {
  const qc = useQueryClient();
  const [amount, setAmount] = useState(String(debt.balance));
  const [method, setMethod] = useState<'naqd' | 'karta' | 'click_payme'>('naqd');
  const [error, setError] = useState('');
  const [key, setKey] = useState(() => crypto.randomUUID());
  useEffect(() => { setKey(crypto.randomUUID()); }, [amount, method]);
  const save = useMutation({
    mutationFn: () => {
      const a = Math.round(Number(amount.replace(/\s/g, '')));
      return kind === 'in'
        ? post('/v1/payments', { customer_id: debt.customer_id, amount: a, method }, key)
        : post('/v1/supplier-payments', { supplier_id: debt.supplier_id, amount: a, method }, key);
    },
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['debts'] }); void qc.invalidateQueries({ queryKey: ['dashboard'] }); onClose(); },
    onError: (e) => setError(e instanceof ApiError ? e.message : "Aloqa yo'q. Qayta bosing"),
  });
  return (
    <div className="sheet" onClick={onClose}>
      <form className="card" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <h2 style={{ marginTop: 0, fontSize: 18 }}>To'lov: {debt.name}</h2>
        <p className="muted">Qarz: {som(debt.balance)}</p>
        <div className="field"><label htmlFor="am">Summa (so'm)</label>
          <input id="am" className="input" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} /></div>
        <div className="pays">
          {(['naqd', 'karta', 'click_payme'] as const).map((m) => (
            <button type="button" key={m} className="btn chip" aria-pressed={method === m} onClick={() => setMethod(m)}>
              {{ naqd: 'Naqd', karta: 'Karta', click_payme: 'Click' }[m]}</button>
          ))}
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="toolbar">
          <button className="btn btn-primary" disabled={save.isPending}>Saqlash</button>
          <button type="button" className="btn" onClick={onClose}>Bekor</button>
        </div>
      </form>
    </div>
  );
}
