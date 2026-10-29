import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { ApiError, api, post } from '../../shared/api/client';
import { Check, ShieldCheck } from 'lucide-react';
import { som, somShort } from '../../shared/format';
import { Ring } from '../../shared/ui/kit';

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
  const tone = b.status === 'readonly' || (days !== null && days < 0) ? 'bad' : days !== null && days <= 3 ? 'warn' : 'ok';
  const MOD: Record<string, string> = { shop: "Do'kon", staff: 'Xodimlar', crm: 'CRM' };

  return (
    <div className="billing">
      <section className={`card plan-hero t-${tone}`}>
        <Ring value={days === null ? 100 : Math.max(0, Math.min(100, (days / 30) * 100))} size={92} stroke={10} tone={tone}
          label={days === null ? '∞' : days >= 0 ? <>{days}<small> kun</small></> : '0'} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <span className="muted">Joriy tarif</span>
          <h2 className="plan-name">{PLAN_NAMES[b.plan] ?? b.plan}</h2>
          <p style={{ margin: 0 }}>{b.subscription_until
            ? days !== null && days >= 0 ? <>Faol: <b>{b.subscription_until.split('-').reverse().join('.')}</b> gacha</> : <>Muddati tugagan: {b.subscription_until}</>
            : 'Muddat cheklanmagan'}</p>
          <div className="mods">{b.modules.map((m) => <span key={m} className="pill plain">{MOD[m] ?? m}</span>)}</div>
        </div>
        {b.status === 'readonly' && <p className="banner banner-bad" style={{ width: '100%', margin: 0 }}>Obuna to'lanmagan: faqat ko'rish mumkin. Ma'lumotlaringiz saqlangan — to'lovdan keyin darhol ochiladi.</p>}
      </section>

      <div className="split">
        <div className="stack">
          <div className="plans">
            {b.plans.map((p) => (
              <button key={p.id} className="card plan" aria-pressed={plan === p.id} onClick={() => setPlan(p.id)}>
                <span className="plan-top"><strong style={{ fontSize: 18 }}>{p.name}</strong>
                  {p.id === 'biznes' ? <span className="pill t-info">Tavsiya</span> : null}
                  <span className="plan-check" aria-hidden>{plan === p.id && <Check size={16} />}</span></span>
                <span className="plan-price"><b className="num">{somShort(p.price)}</b> so'm / oy</span>
                <ul className="feat">{p.features.map((f) => <li key={f}><Check size={15} aria-hidden />{f}</li>)}</ul>
              </button>
            ))}
          </div>
          <section className="card">
            <div className="card-title"><h2>Muddat</h2></div>
            <div className="periods" role="group" aria-label="Muddat">
              {MONTHS.map((m) => (
                <button key={m} className="btn chip" aria-pressed={months === m} onClick={() => setMonths(m)}>
                  {m === 12 ? '1 yil' : `${m} oy`}{m === 12 && <span className="pill t-ok">2 oy bepul</span>}</button>
              ))}
            </div>
          </section>
        </div>
        <aside className="card side-panel">
          <h2 className="h2">To'lov</h2>
          <dl className="kv" style={{ marginTop: 0 }}>
            <dt>Tarif</dt><dd>{b.plans.find((p) => p.id === plan)!.name}</dd>
            <dt>Muddat</dt><dd>{months === 12 ? '12 oy' : `${months} oy`}</dd>
            {months === 12 && <><dt>Tejaldi</dt><dd className="delta-up num">{som(price * 2)}</dd></>}
          </dl>
          <div className="total" style={{ marginTop: 16 }}><span>Jami</span><span className="num">{som(total)}</span></div>
          {!b.providers.payme && !b.providers.click && <p className="banner">Onlayn to'lov hali ulanmagan. To'lov uchun administratorga yozing.</p>}
          {error && <p className="error" role="alert">{error}</p>}
          <div className="stack" style={{ gap: 8 }}>
            {b.providers.payme && <button className="btn btn-primary" disabled={pay.isPending} onClick={() => pay.mutate('payme')}>Payme orqali to'lash</button>}
            {b.providers.click && <button className="btn btn-primary" disabled={pay.isPending} onClick={() => pay.mutate('click')}>Click orqali to'lash</button>}
          </div>
          <p className="muted" style={{ fontSize: 13, margin: '12px 0 0' }}><ShieldCheck size={14} aria-hidden style={{ verticalAlign: -2 }} /> To'lov Payme / Click sahifasida xavfsiz amalga oshiriladi.</p>
        </aside>
      </div>

      {b.invoices.length > 0 && (
        <section className="card">
          <div className="card-title"><h2>To'lovlar tarixi</h2></div>
          <div className="dtable-wrap">
            <table className="dtable">
              <thead><tr><th>Hisob</th><th>Tarif</th><th>Sana</th><th>Usul</th><th>Holat</th><th className="r">Summa</th></tr></thead>
              <tbody>
                {b.invoices.map((i) => (
                  <tr key={i.id}>
                    <td className="num">№{i.number}</td>
                    <td>{PLAN_NAMES[i.plan]} · {i.months} oy</td>
                    <td className="num muted">{new Date(i.paid_at ?? i.created_at).toLocaleDateString('uz-UZ')}</td>
                    <td>{i.provider ? i.provider[0]!.toUpperCase() + i.provider.slice(1) : '—'}</td>
                    <td>{i.status === 'paid' ? <span className="pill t-ok">To'langan</span>
                      : i.status === 'pending' ? <span className="pill t-warn">Kutilmoqda</span> : <span className="pill plain">Bekor</span>}</td>
                    <td className="r num"><b>{som(i.amount)}</b></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
