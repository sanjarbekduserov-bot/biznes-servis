import { useQuery } from '@tanstack/react-query';
import type { Dashboard as D } from '@biznes/schemas';
import { api } from '../../shared/api/client';
import { som, somShort } from '../../shared/format';

const PAY_LABEL: Record<string, string> = { naqd: 'Naqd', karta: 'Karta', click_payme: 'Click/Payme', nasiya: 'Nasiya' };

// Bosh sahifa: egasi 3 soniyada "bugun qancha sotdim, qancha foyda" ni ko'radi (TZ 2.0, 5.1).
export function Dashboard() {
  const q = useQuery({ queryKey: ['dashboard'], queryFn: () => api<D>('/v1/dashboard'), refetchInterval: 60_000 });

  if (q.isError) return <p className="error">Ma'lumot yuklanmadi. <button className="btn" onClick={() => q.refetch()}>Qayta urinish</button></p>;
  const d = q.data;
  const kpi = (label: string, value: string | undefined) => (
    <div className="card kpi"><div className="label">{label}</div>
      {value === undefined ? <div className="skeleton" style={{ marginTop: 8 }} /> : <div className="value num">{value}</div>}
    </div>
  );
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className="kpis">
        {kpi('Savdo', d && somShort(d.revenue))}
        {kpi('Foyda', d && somShort(d.profit))}
        {kpi('Sotuvlar soni', d && String(d.sales_count))}
        {kpi('Kam qolgan tovar', d && String(d.low_stock))}
      </div>
      <div className="card">
        <h2 style={{ fontSize: 16, marginTop: 0 }}>To'lov turlari</h2>
        {!d ? <div className="skeleton" /> : Object.keys(d.by_payment).length === 0 ? (
          <p className="muted">Bugun hali sotuv yo'q.</p>
        ) : (
          <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: 8 }}>
            {(Object.entries(d.by_payment) as [string, number][]).map(([k, v]) => (
              <li key={k} style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>{PAY_LABEL[k] ?? k}</span><span className="num">{som(v)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
