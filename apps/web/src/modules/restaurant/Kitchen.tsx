import { ChefHat } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, post } from '../../shared/api/client';
import { qty } from '../../shared/format';
import { Empty } from '../../shared/ui/kit';
import { STATUS_LABEL, minutesSince, type ItemStatus, type KitchenOrder } from './types';

// Oshxona ekrani: har 5 soniyada yangilanadi. Navbatda → Tayyorlanmoqda → Tayyor (ofitsiant olib ketadi).
export function Kitchen() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['rest-kitchen'], queryFn: () => api<KitchenOrder[]>('/v1/rest/kitchen'), refetchInterval: 5000 });
  const set = useMutation({
    mutationFn: ({ id, status }: { id: string; status: ItemStatus }) => post(`/v1/rest/items/${id}/status`, { status }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['rest-kitchen'] }),
  });
  const orders = q.data ?? [];
  const waiting = orders.reduce((n, o) => n + o.items.filter((i) => i.status !== 'ready').length, 0);
  return (
    <>
      <p className="muted" style={{ margin: '0 0 12px' }}>Tayyorlanishi kerak: <b className="num">{waiting}</b> ta taom · ekran o'zi yangilanadi</p>
      {q.isLoading && <div className="card"><div className="skeleton" style={{ height: 160 }} /></div>}
      {q.data && orders.length === 0 && <Empty icon={ChefHat} title="Buyurtma yo'q">Ofitsiant taom qo'shsa, shu yerda paydo bo'ladi.</Empty>}
      <div className="kitchen">
        {orders.map((o) => {
          const age = minutesSince(o.opened_at);
          return (
            <section key={o.id} className={`card k-order${age >= 20 ? ' late' : ''}`}>
              <header><b>№{o.number}</b><span>{o.table_name ? `Stol ${o.table_name}` : 'Olib ketish'}</span>
                <span className="num muted">{age} daq</span></header>
              {o.items.map((i) => (
                <div key={i.id} className={`k-item s-${i.status}`}>
                  <span className="k-name"><b className="num">{qty(i.qty)}×</b> {i.name}
                    {i.note && <small className="k-note">{i.note}</small>}</span>
                  {i.status === 'new' && <button className="btn" disabled={set.isPending} onClick={() => set.mutate({ id: i.id, status: 'cooking' })}>Boshlash</button>}
                  {i.status !== 'ready'
                    ? <button className="btn btn-primary" disabled={set.isPending} onClick={() => set.mutate({ id: i.id, status: 'ready' })}>Tayyor</button>
                    : <span className="badge badge-ok">{STATUS_LABEL.ready}</span>}
                </div>
              ))}
            </section>
          );
        })}
      </div>
    </>
  );
}
