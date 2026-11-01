import { useState } from 'react';
import { AlarmClock, Hourglass } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../shared/api/client';
import { som, somShort } from '../../shared/format';
import { Empty, Kpi } from '../../shared/ui/kit';
import { ExportButton } from '../../shared/ui/ExportButton';

// Qarzdorlik muddati (051, ERPNext Accounts Receivable / Payable Ageing): qarz necha kundan beri turibdi.
// To'lovlar eng eski qarzni birinchi yopadi. Mijozlar (bizga qarz) va ta'minotchilar (bizning qarz).
interface Row { id: string; name: string; phone: string | null; total: number; d0_30: number; d31_60: number; d61_90: number; d90: number; overdue: number; oldest: string | null }
interface Res { rows: Row[]; sum: Omit<Row, 'id' | 'name' | 'phone' | 'oldest'> }

export function Aging() {
  const [kind, setKind] = useState<'ar' | 'ap'>('ar');
  const q = useQuery({ queryKey: ['aging', kind], queryFn: () => api<Res>(`/v1/reports/aging?kind=${kind}`) });
  const s = q.data?.sum;
  const pct = (v: number) => (s && s.total ? Math.round((v / s.total) * 100) : 0);
  return (
    <>
      <div className="toolbar" style={{ marginBottom: 12 }}>
        <button className="btn chip" aria-pressed={kind === 'ar'} onClick={() => setKind('ar')}>Mijozlar qarzi (bizga)</button>
        <button className="btn chip" aria-pressed={kind === 'ap'} onClick={() => setKind('ap')}>Ta'minotchilarga qarzimiz</button>
        {q.data && q.data.rows.length > 0 && <ExportButton file={kind === 'ar' ? 'qarz_muddati_mijozlar' : 'qarz_muddati_taminotchilar'} sheet="Qarzdorlik muddati" load={() => ({
          cols: [{ title: kind === 'ar' ? 'Mijoz' : "Ta'minotchi", width: 30 }, { title: 'Telefon', width: 16 }, { title: 'Jami', type: 'money' as const },
            { title: '0–30 kun', type: 'money' as const }, { title: '31–60', type: 'money' as const }, { title: '61–90', type: 'money' as const },
            { title: '90+', type: 'money' as const }, { title: "Muddati o'tgan", type: 'money' as const }, { title: 'Eng eskisi', type: 'date' as const }],
          rows: q.data!.rows.map((r) => [r.name, r.phone, r.total, r.d0_30 || null, r.d31_60 || null, r.d61_90 || null, r.d90 || null, r.overdue || null, r.oldest]),
        })} />}
      </div>
      <div className="kpis2">
        <Kpi icon={Hourglass} tone="info" label="Jami qarz" value={s ? somShort(s.total) : '—'} hint={q.data ? `${q.data.rows.length} ta ${kind === 'ar' ? 'mijoz' : "ta'minotchi"}` : undefined} />
        <Kpi icon={AlarmClock} tone={s?.overdue ? 'bad' : 'ok'} label="Muddati o'tgan" value={s ? somShort(s.overdue) : '—'} />
        <Kpi icon={Hourglass} tone={s?.d61_90 ? 'bad' : 'ok'} label="61–90 kun" value={s ? somShort(s.d61_90) : '—'} hint={s ? `${pct(s.d61_90)}%` : undefined} />
        <Kpi icon={AlarmClock} tone={s?.d90 ? 'bad' : 'ok'} label="90 kundan ortiq" value={s ? somShort(s.d90) : '—'} hint={s ? `${pct(s.d90)}% — undirish qiyin` : undefined} />
      </div>
      {q.data?.rows.length === 0 && <Empty icon={Hourglass} title="Qarz yo'q" />}
      {q.data && q.data.rows.length > 0 && (
        <div className="card" style={{ padding: 0, overflowX: 'auto' }}>
          <table className="table">
            <thead><tr><th>{kind === 'ar' ? 'Mijoz' : "Ta'minotchi"}</th><th className="num">Jami</th><th className="num">0–30</th><th className="num">31–60</th><th className="num">61–90</th><th className="num">90+</th><th className="num">Muddati o'tgan</th></tr></thead>
            <tbody>
              {q.data.rows.map((r) => (
                <tr key={r.id}>
                  <td><b>{r.name}</b>{r.phone && <small className="muted"> · <a href={`tel:${r.phone}`}>{r.phone}</a></small>}{r.oldest && <small className="muted" style={{ display: 'block' }}>eng eskisi {new Date(r.oldest).toLocaleDateString('ru-RU')}</small>}</td>
                  <td className="num"><b>{som(r.total)}</b></td>
                  <td className="num">{r.d0_30 ? som(r.d0_30) : ''}</td>
                  <td className="num">{r.d31_60 ? som(r.d31_60) : ''}</td>
                  <td className={`num ${r.d61_90 ? 'error' : ''}`}>{r.d61_90 ? som(r.d61_90) : ''}</td>
                  <td className={`num ${r.d90 ? 'error' : ''}`}>{r.d90 ? som(r.d90) : ''}</td>
                  <td className={`num ${r.overdue ? 'error' : ''}`}>{r.overdue ? som(r.overdue) : ''}</td>
                </tr>
              ))}
              {s && <tr><td><b>Jami</b></td><td className="num"><b>{som(s.total)}</b></td><td className="num">{som(s.d0_30)}</td><td className="num">{som(s.d31_60)}</td>
                <td className="num">{som(s.d61_90)}</td><td className="num">{som(s.d90)}</td><td className="num">{som(s.overdue)}</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
