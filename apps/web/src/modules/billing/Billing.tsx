import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { ApiError, api, post } from '../../shared/api/client';
import { som } from '../../shared/format';

interface Plan { id: 'start' | 'biznes'; name: string; price: number; features: string[] }
interface Invoice { id: string; number: number; plan: string; months: number; amount: number;
  status: 'pending' | 'paid' | 'cancelled'; provider: string | null; created_at: string; paid_at: string | null }
interface BillingInfo {
  plan: string; status: string; modules: string[]; subscription_until: string | null; days_left: number | null;
  plans: Plan[]; invoices: Invoice[]; providers: { payme: boolean; click: boolean };
}

const PLAN_NAMES: Record<string, string> = { pilot: 'Pilot (bepul sinov)', start: 'Start', biznes: 'Biznes', pro: 'Pro' };
const MONTHS = [1, 3, 6, 12] as const;

// Obuna (TZ 2.3): joriy tarif, muddat, Click / Payme orqali to'lash, to'lovlar tarixi.
export function Billing() {
  const q = useQuery({ queryKey: ['billing'], queryFn: () => api<BillingInfo>('/v1/billing') });
  const [plan, setPlan] = useState<'start' | 'biznes'>('biznes');
  const [months, setMonths] = useState<(typeof MONTHS)[number]>(1);
  const [error, setError] = useState('');
  const pay = useMutation({
    mutationFn: async (provider: 'payme' | 'click') => {
      const inv = await post<{ id: string }>('/v1/billing/invoices', { plan, months });
      return api<{ url: string }>(`/v1/billing/invoices/${inv.id}/pay?provider=${provider}`);
    },
    onSuccess: (r) => { window.location.href = r.url; },
    onError: (e) => setError(e instanceof ApiError ? e.message : "Aloqa yo'q"),
  });

  const b = q.data;
  if (!b) return <div className="card"><div className="skeleton" style={{ height: 120 }} /></div>;
  const price = b.plans.find((p) => p.id === plan)!.price;
  const total = price * (months === 12 ? 10 : months);
  const days = b.days_left;

  return (
    <div style={{ display: 'grid', gap: 16, maxWidth: 760 }}>
      <div className="card" style={{ borderColor: b.status === 'readonly' ? 'var(--danger)' : days !== null && days <= 3 ? 'var(--warning)' : undefined }}>
        <div className="label muted">Joriy tarif</div>
        <div style={{ fontSize: 22, fontWeight: 700 }}>{PLAN_NAMES[b.plan] ?? b.plan}</div>
        {b.subscription_until
          ? <p style={{ marginBottom: 0 }}>{days !== null && days >= 0 ? `${b.subscription_until} gacha (${days} kun qoldi)` : `Muddati tugagan: ${b.subscription_until}`}</p>
          : <p className="muted" style={{ marginBottom: 0 }}>Muddat cheklanmagan</p>}
        {b.status === 'readonly' && <p className="error">Obuna to'lanmagan: faqat ko'rish mumkin. Ma'lumotlaringiz saqlangan — to'lovdan keyin darhol ochiladi.</p>}
      </div>

      <div className="plans">
        {b.plans.map((p) => (
          <button key={p.id} className="card plan" aria-pressed={plan === p.id} onClick={() => setPlan(p.id)}>
            <strong style={{ fontSize: 18 }}>{p.name}</strong>
            <span className="num">{som(p.price)} / oy</span>
            <ul>{p.features.map((f) => <li key={f}>{f}</li>)}</ul>
          </button>
        ))}
      </div>

      <div className="card">
        <div className="pays" role="group" aria-label="Muddat">
          {MONTHS.map((m) => (
            <button key={m} className="btn chip" aria-pressed={months === m} onClick={() => setMonths(m)}>
              {m === 12 ? '1 yil (2 oy bepul)' : `${m} oy`}</button>
          ))}
        </div>
        <div className="total"><span>To'lov</span><span className="num">{som(total)}</span></div>
        {!b.providers.payme && !b.providers.click && <p className="muted">Onlayn to'lov hali ulanmagan. To'lov uchun administratorga yozing.</p>}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="toolbar">
          {b.providers.payme && <button className="btn btn-primary" disabled={pay.isPending} onClick={() => pay.mutate('payme')}>Payme orqali to'lash</button>}
          {b.providers.click && <button className="btn btn-primary" disabled={pay.isPending} onClick={() => pay.mutate('click')}>Click orqali to'lash</button>}
        </div>
      </div>

      {b.invoices.length > 0 && (
        <div className="card">
          <h2 style={{ marginTop: 0, fontSize: 16 }}>To'lovlar tarixi</h2>
          {b.invoices.map((i) => (
            <div key={i.id} className="row" style={{ padding: '6px 0', borderBottom: '1px solid var(--border)' }}>
              <span>№{i.number} · {PLAN_NAMES[i.plan]} · {i.months} oy<br />
                <small className="muted">{new Date(i.paid_at ?? i.created_at).toLocaleDateString('uz-UZ')}{i.provider ? ` · ${i.provider}` : ''}</small></span>
              <span style={{ textAlign: 'right' }}><span className="num">{som(i.amount)}</span><br />
                {i.status === 'paid' ? <span className="badge badge-ok">To'langan</span>
                  : i.status === 'pending' ? <span className="badge badge-warn">Kutilmoqda</span> : <span className="badge">Bekor</span>}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
