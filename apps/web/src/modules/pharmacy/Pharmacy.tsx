import { useState } from 'react';
import { CalendarClock, FileText, Pill, Search } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Product } from '@biznes/schemas';
import { ApiError, api, post } from '../../shared/api/client';
import { useAuth } from '../../shared/auth';
import { qty, som } from '../../shared/format';
import { Empty, Tabs } from '../../shared/ui/kit';

// Dorixona (018): analoglar, muddati o'tgan/yaqin dorilar (hisobdan chiqarish), retseptlar jurnali.
interface Analog { inn: string; items: (Pick<Product, 'id' | 'name' | 'unit' | 'sell_price' | 'stock'> & { inn: string; manufacturer: string; dosage_form: string; rx: boolean })[] }
interface Expiring { product_id: string; name: string; unit: string; expiry_date: string; qty: number; days_left: number; stock: number }
interface Rx { sale_id: string; number: string; doctor: string; issued_on: string | null; patient: string; created_at: string; seller: string; status: string; total: number;
  items: { name: string; qty: number; rx: boolean }[] }
const dmy = (d: string) => d.split('-').reverse().join('.');
const today = () => new Date().toLocaleDateString('sv-SE');

export function Pharmacy() {
  const can = useAuth((s) => s.can);
  const [tab, setTab] = useState<'analogs' | 'expiry' | 'rx'>(location.hash.includes('tab=expiry') ? 'expiry' : location.hash.includes('tab=rx') ? 'rx' : 'analogs');
  return (
    <>
      <Tabs value={tab} onChange={setTab} items={[
        { id: 'analogs', label: 'Analoglar' }, { id: 'expiry', label: 'Muddati' },
        ...(can('report.read') ? [{ id: 'rx' as const, label: 'Retseptlar jurnali' }] : []),
      ]} />
      <div style={{ marginTop: 12 }}>{tab === 'analogs' ? <Analogs /> : tab === 'expiry' ? <Expiry /> : <Journal />}</div>
    </>
  );
}

// Analoglar: dori nomi yoki ta'sir qiluvchi modda → shu moddali barcha dorilar (arzonidan)
function Analogs() {
  const [q, setQ] = useState('');
  const r = useQuery({ queryKey: ['pharm-analogs', q], enabled: q.trim().length >= 2,
    queryFn: () => api<Analog[]>(`/v1/pharm/analogs?q=${encodeURIComponent(q.trim())}`) });
  return (
    <>
      <label className="search" style={{ marginBottom: 12 }}><Search size={18} aria-hidden />
        <input className="input" autoFocus placeholder="Dori nomi yoki ta'sir qiluvchi modda: Panadol, paracetamol…" value={q}
          onChange={(e) => setQ(e.target.value)} aria-label="Analog qidirish" /></label>
      {q.trim().length < 2 && <Empty icon={Pill} title="Analog qidirish">Dori tugagan bo'lsa, nomini yozing — shu moddali boshqa dorilar narxi va qoldig'i bilan chiqadi.
        Buning uchun Tovarlarda dorining xalqaro nomini (modda) yozing.</Empty>}
      {r.data?.length === 0 && <Empty icon={Search} title="Topilmadi">Dorining xalqaro nomi yozilmagan bo'lishi mumkin (Tovarlar → dori → "Dori ma'lumoti").</Empty>}
      {r.data?.map((g) => (
        <section key={g.inn} className="card" style={{ marginBottom: 12 }}>
          <h2 className="h2" style={{ marginTop: 0, textTransform: 'capitalize' }}>{g.inn} <small className="muted">{g.items.length} ta dori</small></h2>
          {g.items.map((i) => (
            <div key={i.id} className="row" style={{ padding: '8px 0', borderBottom: '1px solid var(--line)', gap: 10 }}>
              <span style={{ flex: 1 }}><b>{i.name}</b> {i.rx && <span className="badge badge-warn">Rx</span>}
                <br /><small className="muted">{[i.manufacturer, i.dosage_form].filter(Boolean).join(' · ')}</small></span>
              <span className={`pill ${i.stock <= 0 ? 't-bad' : 't-ok'}`}>{qty(i.stock)} {i.unit}</span>
              <b className="num">{som(i.sell_price)}</b>
            </div>
          ))}
        </section>
      ))}
    </>
  );
}

// Muddati: o'tganlar va 90 kun ichida o'tadiganlar; o'tganini hisobdan chiqarish (inventarizatsiya orqali, sabab bilan)
function Expiry() {
  const qc = useQueryClient();
  const can = useAuth((s) => s.can);
  const q = useQuery({ queryKey: ['expiring', 90], queryFn: () => api<Expiring[]>('/v1/products/expiring?days=90') });
  const [msg, setMsg] = useState('');
  const writeOff = useMutation({
    mutationFn: (e: Expiring) => post(`/v1/products/${e.product_id}/adjust`, {
      actual_stock: Math.max(0, Math.round((e.stock - e.qty) * 1000) / 1000), reason: `Muddati o'tgan (${dmy(e.expiry_date)}), ${qty(e.qty)} ${e.unit}` }),
    onSuccess: () => { setMsg('Hisobdan chiqarildi'); for (const k of ['expiring', 'products', 'products-admin']) void qc.invalidateQueries({ queryKey: [k] }); },
    onError: (e) => setMsg(e instanceof ApiError ? e.message : 'Xato'),
  });
  const expired = (q.data ?? []).filter((e) => e.days_left < 0);
  return (
    <>
      {expired.length > 0 && <p className="banner banner-bad" role="alert">Muddati o'tgan {expired.length} ta partiya: sotmang, hisobdan chiqaring.</p>}
      {msg && <p role="status">{msg}</p>}
      {q.data?.length === 0 && <Empty icon={CalendarClock} title="90 kun ichida muddati tugaydigan dori yo'q">Kirimda har dori uchun "Muddati" sanasini yozing.</Empty>}
      <div className="list">
        {q.data?.map((e) => (
          <div key={`${e.product_id}-${e.expiry_date}`} className="card row" style={{ gap: 10, padding: '10px 14px' }}>
            <span className="num muted" style={{ width: 80 }}>{dmy(e.expiry_date)}</span>
            <span style={{ flex: 1 }}><b>{e.name}</b><br /><small className="muted num">{qty(e.qty)} {e.unit} · omborda {qty(e.stock)}</small></span>
            <span className={`badge ${e.days_left < 0 ? 'badge-bad' : e.days_left <= 30 ? 'badge-warn' : 'badge-ok'}`}>
              {e.days_left < 0 ? `${-e.days_left} kun o'tgan` : e.days_left === 0 ? 'bugun' : `${e.days_left} kun`}</span>
            {e.days_left < 0 && can('product.write') && (
              <button className="btn btn-danger" disabled={writeOff.isPending}
                onClick={() => { if (confirm(`${e.name}: ${qty(e.qty)} ${e.unit} hisobdan chiqarilsinmi?`)) writeOff.mutate(e); }}>Hisobdan chiqarish</button>
            )}
          </div>
        ))}
      </div>
    </>
  );
}

// Retseptlar jurnali (oy bo'yicha)
function Journal() {
  const [month, setMonth] = useState(today().slice(0, 7));
  const from = `${month}-01`;
  const to = new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).toLocaleDateString('sv-SE');
  const q = useQuery({ queryKey: ['pharm-rx', month], queryFn: () => api<Rx[]>(`/v1/pharm/prescriptions?from=${from}&to=${to}`) });
  return (
    <>
      <div className="toolbar" style={{ marginBottom: 12 }}>
        <input type="month" className="input" aria-label="Oy" value={month} max={today().slice(0, 7)} onChange={(e) => e.target.value && setMonth(e.target.value)} style={{ maxWidth: 180 }} />
        <span className="muted">{q.data?.length ?? 0} ta retsept</span>
      </div>
      {q.data?.length === 0 && <Empty icon={FileText} title="Bu oyda retseptli sotuv yo'q" />}
      <div className="list">
        {q.data?.map((r) => (
          <div key={r.sale_id} className="card" style={{ padding: '10px 14px' }}>
            <div className="row"><b>№{r.number} · {r.doctor}</b>
              <span className="muted num">{new Date(r.created_at).toLocaleString('uz-UZ', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</span></div>
            <small className="muted">{[r.patient && `Bemor: ${r.patient}`, r.issued_on && `berilgan ${dmy(r.issued_on)}`, `sotdi: ${r.seller}`].filter(Boolean).join(' · ')}</small>
            <div style={{ marginTop: 4 }}>{r.items.map((i, n) => <span key={n} className="pill" style={{ marginRight: 6 }}>{i.rx ? 'Rx · ' : ''}{i.name} × {qty(i.qty)}</span>)}
              {r.status === 'cancelled' && <span className="badge badge-bad">Bekor</span>}</div>
          </div>
        ))}
      </div>
    </>
  );
}
