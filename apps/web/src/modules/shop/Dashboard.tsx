import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ArrowDownRight, ArrowUpRight, CalendarClock, PackageOpen, ShoppingBasket, Truck, UserX, Wallet } from 'lucide-react';
import type { Dashboard as D, Product } from '@biznes/schemas';
import { api } from '../../shared/api/client';
import { som, somShort, qty } from '../../shared/format';
import { useAuth } from '../../shared/auth';
import { useTenant } from '../../shared/tenant';
import { useBranch, useBranches } from '../../shared/branch';
import { DayChart, type Report } from './Reports';

const PAY: { id: string; label: string; color: string }[] = [
  { id: 'naqd', label: 'Naqd', color: 'var(--pay-naqd)' },
  { id: 'karta', label: 'Karta', color: 'var(--pay-karta)' },
  { id: 'click_payme', label: 'Click / Payme', color: 'var(--pay-click)' },
  { id: 'nasiya', label: 'Nasiya', color: 'var(--pay-nasiya)' },
];
const WEEKDAY = ['Ya', 'Du', 'Se', 'Ch', 'Pa', 'Ju', 'Sh'];
// Katta raqam: "1,25" + "mln so'm" (birlik kichikroq yoziladi)
function money(n: number): { value: string; unit: string } {
  if (Math.abs(n) >= 1_000_000) return { value: (n / 1_000_000).toFixed(2).replace('.', ',').replace(/,?0+$/, ''), unit: "mln so'm" };
  if (Math.abs(n) >= 10_000) return { value: String(Math.round(n / 1000)), unit: "ming so'm" };
  return { value: String(n), unit: "so'm" };
}
const iso = (d: Date) => d.toLocaleDateString('sv-SE');
const ago = (n: number) => { const d = new Date(); d.setDate(d.getDate() - n); return iso(d); };

interface Debt { balance: number; days_left: number | null }
interface Att { state: 'absent' | 'present' | 'left'; late_min: number }
interface CrmToday { tasks: { overdue: boolean }[]; orders: { overdue: boolean }[] }

// Bosh sahifa (TZ 2.0, 5.1): egasi 3 soniyada "bugun qancha sotdim" ni ko'radi, keyin — nimaga e'tibor berish kerak.
export function Dashboard() {
  const can = useAuth((s) => s.can);
  const modules = useTenant().data?.modules ?? [];
  const [period, setPeriod] = useState<7 | 30>(7);

  const today = useQuery({ queryKey: ['dashboard'], queryFn: () => api<D>('/v1/dashboard'), refetchInterval: 60_000 });
  const rep = useQuery({
    queryKey: ['report', ago(period - 1), iso(new Date())],
    queryFn: () => api<Report>(`/v1/reports?from=${ago(period - 1)}&to=${iso(new Date())}`),
  });
  const week = useQuery({
    queryKey: ['report', ago(6), iso(new Date())],
    queryFn: () => api<Report>(`/v1/reports?from=${ago(6)}&to=${iso(new Date())}`),
  });
  const low = useQuery({ queryKey: ['products', 'low-dash'], queryFn: () => api<{ items: Product[] }>('/v1/products?low=1&limit=5'), enabled: can('product.read') });
  // Yaroqlilik muddati 7 kun ichida (014)
  const exp = useQuery({ queryKey: ['expiring', 7], enabled: can('product.read'),
    queryFn: () => api<{ name: string; days_left: number }[]>('/v1/products/expiring?days=7') });
  const debts = useQuery({ queryKey: ['debts', 'in'], queryFn: () => api<Debt[]>('/v1/debts'), enabled: can('debt.read') });
  const att = useQuery({ queryKey: ['attendance-day'], queryFn: () => api<Att[]>('/v1/attendance'), enabled: can('staff.read') && modules.includes('staff') });
  const crm = useQuery({ queryKey: ['crm-today'], queryFn: () => api<CrmToday>('/v1/crm/today'), enabled: can('crm.read') && modules.includes('crm') });

  if (today.isError) return <p className="error">Ma'lumot yuklanmadi. <button className="btn" onClick={() => today.refetch()}>Qayta urinish</button></p>;
  const d = today.data;
  const days = week.data?.by_day ?? [];
  const yesterday = days.length > 1 ? days[days.length - 2]!.revenue : 0;
  const delta = d && yesterday ? Math.round(((d.revenue - yesterday) / yesterday) * 100) : null;
  const maxDay = Math.max(...days.map((x) => x.revenue), 1);

  const overdue = (debts.data ?? []).filter((x) => x.days_left !== null && x.days_left < 0);
  const debtTotal = (debts.data ?? []).reduce((s, x) => s + x.balance, 0);
  const absent = (att.data ?? []).filter((x) => x.state === 'absent').length;
  const late = (att.data ?? []).filter((x) => x.late_min > 0).length;
  const crmDue = crm.data ? crm.data.tasks.length + crm.data.orders.length : 0;

  return (
    <div className="dash">
      {/* Bugun — eng katta va birinchi */}
      <section className="hero wide" aria-label="Bugungi savdo">
        <div>
          <div className="k">Bugungi savdo</div>
          <p className="money num">{d ? money(d.revenue).value : '—'}<small>{d ? money(d.revenue).unit : ''}</small></p>
          <div className="sub" style={{ marginTop: 16 }}>
            <span><b className="num">{d ? somShort(d.profit) : '—'}</b>foyda</span>
            <span><b className="num">{d?.sales_count ?? '—'}</b>sotuv</span>
            <span><b className="num">{d && d.sales_count ? somShort(Math.round(d.revenue / d.sales_count)) : '—'}</b>o'rtacha chek</span>
            {delta !== null && (
              <span className="delta">{delta >= 0 ? <ArrowUpRight size={15} aria-hidden /> : <ArrowDownRight size={15} aria-hidden />}
                {Math.abs(delta)}% kechagidan</span>
            )}
          </div>
        </div>
        <div aria-label="Oxirgi 7 kun">
          <div className="bars">
            {days.map((x, i) => (
              <span key={x.day} className={i === days.length - 1 ? 'today' : undefined}
                style={{ height: `${Math.max(6, (x.revenue / maxDay) * 100)}%` }} title={`${x.day}: ${som(x.revenue)}`} />
            ))}
          </div>
          <div className="days" style={{ marginTop: 6 }}>
            {days.map((x) => <span key={x.day}>{WEEKDAY[new Date(`${x.day}T00:00:00`).getDay()]}</span>)}
          </div>
        </div>
      </section>

      <div className="two-thirds stack">
      {/* Grafik */}
      <section className="card">
        <div className="section-head">
          <h2>Savdo {period} kunda{rep.data ? `: ${somShort(rep.data.totals.revenue)}` : ''}</h2>
          <div className="tabs" role="tablist" style={{ margin: 0 }}>
            {([7, 30] as const).map((p) => (
              <button key={p} role="tab" className="btn chip" aria-pressed={period === p} onClick={() => setPeriod(p)}>{p} kun</button>
            ))}
          </div>
        </div>
        {rep.data ? <DayChartBare days={rep.data.by_day} /> : <div className="skeleton" style={{ height: 160 }} />}
        {rep.data && (
          <div className="stats">
            <div><small>Foyda</small><b className="num">{som(rep.data.totals.profit)}</b></div>
            <div><small>Marja</small><b className="num">{String(rep.data.totals.margin).replace('.', ',')}%</b></div>
            <div><small>Sotuvlar</small><b className="num">{rep.data.totals.sales_count}</b></div>
            <div><small>O'rtacha chek</small><b className="num">{som(rep.data.totals.avg_check)}</b></div>
          </div>
        )}
      </section>

      {/* Eng ko'p sotilgan */}
      <section className="card">
        <div className="section-head"><h2>Ko'p sotilgan ({period} kun)</h2><a href="#/hisobot">Hisobot</a></div>
        {!rep.data ? <div className="skeleton" style={{ height: 120 }} /> : rep.data.top_products.length === 0
          ? <p className="muted">Bu davrda sotuv yo'q.</p> : (
            <div className="rank">
              {rep.data.top_products.slice(0, 5).map((p) => (
                <div key={p.product_id} className="item">
                  <span>{p.name}</span><span className="num">{somShort(p.revenue)}</span>
                  <div className="bar"><span style={{ width: `${(p.revenue / rep.data!.top_products[0]!.revenue) * 100}%` }} /></div>
                </div>
              ))}
            </div>
          )}
      </section>

      </div>

      <div className="third stack">
      {/* To'lov turlari */}
      <section className="card">
        <h2 className="h2">Pul qayerdan keldi</h2>
        {!d ? <div className="skeleton" /> : d.revenue === 0 ? <p className="muted">Bugun hali sotuv yo'q.</p> : (
          <>
            <div className="paybar" role="img" aria-label="To'lov turlari ulushi">
              {PAY.filter((p) => d.by_payment[p.id]).map((p) => (
                <span key={p.id} style={{ width: `${(d.by_payment[p.id]! / d.revenue) * 100}%`, background: p.color }} />
              ))}
            </div>
            <div className="legend">
              {PAY.filter((p) => d.by_payment[p.id]).map((p) => (
                <div key={p.id} className="row">
                  <span><i className="dot" style={{ background: p.color }} />{p.label}</span>
                  <span className="num">{som(d.by_payment[p.id]!)} <small className="muted">{Math.round((d.by_payment[p.id]! / d.revenue) * 100)}%</small></span>
                </div>
              ))}
            </div>
          </>
        )}
      </section>

      {/* Diqqat talab qiladi */}
      <section className="card">
        <h2 className="h2">Diqqat talab qiladi</h2>
        <div className="attn">
          {can('product.read') && (
            <a href="#/tovarlar">
              <span className={`ic ${d?.low_stock ? 'warn' : 'ok'}`}><PackageOpen size={20} aria-hidden /></span>
              <span>Kam qolgan tovarlar<small>{low.data?.items.slice(0, 2).map((p) => `${p.name} (${qty(p.stock)})`).join(', ') || 'Hammasi yetarli'}</small></span>
              <span className="n num">{d?.low_stock ?? '—'}</span>
            </a>
          )}
          {can('product.read') && (exp.data?.length ?? 0) > 0 && (
            <a href="#/tovarlar?expiry=1">
              <span className={`ic ${exp.data!.some((e) => e.days_left < 0) ? 'bad' : 'warn'}`}><CalendarClock size={20} aria-hidden /></span>
              <span>Muddati yaqin tovarlar<small>{exp.data!.slice(0, 2).map((e) => `${e.name} (${e.days_left < 0 ? "o'tgan" : `${e.days_left} kun`})`).join(', ')}</small></span>
              <span className="n num">{exp.data!.length}</span>
            </a>
          )}
          {can('debt.read') && (
            <a href="#/qarzlar">
              <span className={`ic ${overdue.length ? 'bad' : 'ok'}`}><Wallet size={20} aria-hidden /></span>
              <span>Muddati o'tgan qarzlar<small>Jami qarz {somShort(debtTotal)}</small></span>
              <span className="n num">{debts.data ? overdue.length : '—'}</span>
            </a>
          )}
          {can('staff.read') && modules.includes('staff') && (
            <a href="#/xodimlar">
              <span className={`ic ${absent || late ? 'warn' : 'ok'}`}><UserX size={20} aria-hidden /></span>
              <span>Bugun kelmagan<small>{late ? `${late} kishi kechikdi` : 'Kechikkan yo\'q'}</small></span>
              <span className="n num">{att.data ? absent : '—'}</span>
            </a>
          )}
          {can('crm.read') && modules.includes('crm') && (
            <a href="#/crm">
              <span className={`ic ${crmDue ? 'info' : 'ok'}`}><CalendarClock size={20} aria-hidden /></span>
              <span>CRM: bugungi ishlar<small>{crm.data?.tasks.some((t) => t.overdue) ? "Muddati o'tganlari bor" : 'Vazifa va buyurtmalar'}</small></span>
              <span className="n num">{crm.data ? crmDue : '—'}</span>
            </a>
          )}
        </div>
      </section>

        <BranchCompare period={period} />

      {/* Tezkor amallar (telefonda qulay) */}
      <section className="quick">
        {can('sale.create') && <a className="btn btn-primary" href="#/kassa"><ShoppingBasket size={19} aria-hidden />Kassani ochish</a>}
        {can('purchase.create') && <a className="btn" href="#/kirim"><Truck size={19} aria-hidden />Kirim qilish</a>}
        {can('debt.read') && <a className="btn" href="#/qarzlar"><Wallet size={19} aria-hidden />Qarz to'lovi</a>}
      </section>
      </div>
    </div>
  );
}

// Grafik karta ichida (sarlavhasiz)
function DayChartBare({ days }: { days: Report['by_day'] }) {
  return <div className="chart-bare"><DayChart days={days} /></div>;
}

// Filiallar solishtiruvi: "Barcha filiallar" rejimida va filial bir nechta bo'lsa
function BranchCompare({ period }: { period: number }) {
  const { multi, fixed, active } = useBranches();
  const selected = useBranch((s) => s.id);
  const show = multi && !fixed && !selected;
  const q = useQuery({
    queryKey: ['branch-compare', period, active.map((b) => b.id).join()],
    enabled: show,
    queryFn: async () => Promise.all(active.map(async (b) => ({
      ...b,
      r: await api<Report>(`/v1/reports?from=${ago(period - 1)}&to=${iso(new Date())}`, { headers: { 'X-Branch-Id': b.id } }),
    }))),
  });
  if (!show) return null;
  const max = Math.max(...(q.data ?? []).map((b) => b.r.totals.revenue), 1);
  return (
    <section className="card">
      <h2 className="h2">Filiallar ({period} kun)</h2>
      {!q.data ? <div className="skeleton" style={{ height: 90 }} /> : (
        <div className="rank">
          {q.data.map((b) => (
            <div key={b.id} className="item">
              <span>{b.name}<br /><small className="muted">{b.r.totals.sales_count} sotuv, foyda {somShort(b.r.totals.profit)}</small></span>
              <span className="num">{somShort(b.r.totals.revenue)}</span>
              <div className="bar"><span style={{ width: `${(b.r.totals.revenue / max) * 100}%`, background: 'var(--feruza)' }} /></div>
            </div>
          ))}
        </div>
      )}
      {q.data && q.data.some((b) => b.r.totals.revenue === 0) && (
        <p className="muted" style={{ fontSize: 13.5, marginBottom: 0 }}><AlertTriangle size={14} aria-hidden /> Savdosi yo'q filial bor</p>
      )}
    </section>
  );
}
