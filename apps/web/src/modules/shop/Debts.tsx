import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api, post } from '../../shared/api/client';
import { AlertTriangle, BellRing, CalendarClock, Phone, Search, Users, Wallet } from 'lucide-react';
import { agoText } from '../../shared/reminder';
import { RemindSheet } from './Remind';
import { phoneFmt, som, somShort } from '../../shared/format';
import { Avatar, Empty, Kpi, PageBar, Tabs } from '../../shared/ui/kit';
import { useAuth } from '../../shared/auth';
import { ExportButton } from '../../shared/ui/ExportButton';

interface Debt { customer_id?: string; supplier_id?: string; name: string; phone: string | null;
  balance: number; due_date: string | null; days_left: number | null; total?: number; paid?: number;
  last_reminder_at?: string | null; last_reminder_channel?: string | null; reminders?: number }

function Status({ days }: { days: number | null }) {
  if (days === null) return <span className="pill plain">Muddatsiz</span>;
  if (days < 0) return <span className="pill t-bad">Muddati o'tdi · {-days} kun</span>;
  if (days <= 2) return <span className="pill t-warn">{days === 0 ? 'Bugun' : `${days} kun qoldi`}</span>;
  return <span className="pill t-ok">Muddatida · {days} kun</span>;
}

// Qarzlar (TZ 1.0, 6.1): "Bizga" va "Biz to'laymiz", muddat bo'yicha, qo'ng'iroq va to'lov.
export function Debts() {
  const canPayables = useAuth((s) => s.can('purchase.create'));
  const [tab, setTab] = useState<'in' | 'out'>('in');
  const [filter, setFilter] = useState<'all' | 'over' | 'soon' | 'quiet'>('all');
  const [reminding, setReminding] = useState<Debt | null>(null);
  const [search, setSearch] = useState('');
  const [paying, setPaying] = useState<Debt | null>(null);
  const q = useQuery({
    queryKey: ['debts', tab],
    queryFn: () => api<Debt[]>(tab === 'in' ? '/v1/debts' : '/v1/payables'),
  });
  const all = q.data ?? [];
  const total = all.reduce((s, d) => s + d.balance, 0);
  const over = all.filter((d) => d.days_left !== null && d.days_left < 0);
  const soon = all.filter((d) => d.days_left !== null && d.days_left >= 0 && d.days_left <= 2);
  // Eslatilmagan: muddati o'tgan yoki yaqin, 3 kundan beri eslatilmagan
  const quiet = [...over, ...soon].filter((d) => !d.last_reminder_at || Date.now() - new Date(d.last_reminder_at).getTime() > 3 * 86_400_000);
  const list = (filter === 'over' ? over : filter === 'soon' ? soon : filter === 'quiet' ? quiet : all)
    .filter((d) => !search || `${d.name} ${d.phone ?? ''}`.toLowerCase().includes(search.toLowerCase()))
    .sort((a, b) => (a.days_left ?? 9999) - (b.days_left ?? 9999));
  const who = tab === 'in' ? 'qarzdor' : 'yetkazib beruvchi';

  return (
    <div>
      <PageBar>
        <Tabs value={tab} onChange={(t) => { setTab(t); setFilter('all'); }} items={[
          { id: 'in', label: 'Bizga qarzdorlar' }, ...(canPayables ? [{ id: 'out' as const, label: "Biz to'laymiz" }] : []),
        ]} />
      </PageBar>
      <div className="kpis2">
        <Kpi icon={Wallet} tone="info" label={tab === 'in' ? 'Jami bizga qarz' : "Jami biz to'laymiz"} value={q.data ? somShort(total) : '—'} hint={`${all.length} ${who}`} />
        <Kpi icon={AlertTriangle} tone="bad" label="Muddati o'tgan" value={q.data ? somShort(over.reduce((s, d) => s + d.balance, 0)) : '—'} hint={`${over.length} ta`} onClick={() => setFilter('over')} />
        <Kpi icon={CalendarClock} tone="warn" label="2 kun ichida" value={q.data ? somShort(soon.reduce((s, d) => s + d.balance, 0)) : '—'} hint={`${soon.length} ta`} onClick={() => setFilter('soon')} />
        <Kpi icon={Users} tone="violet" label={tab === 'in' ? 'Eng katta qarz' : 'Eng katta'} value={all.length ? somShort(Math.max(...all.map((d) => d.balance))) : '—'}
          hint={all.length ? [...all].sort((a, b) => b.balance - a.balance)[0]!.name : undefined} />
      </div>
      <div className="toolbar">
        <label className="search"><Search size={18} aria-hidden />
          <input className="input" placeholder="Ism yoki telefon" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Qarzdor qidirish" /></label>
        {(['all', 'over', 'soon', ...(tab === 'in' ? ['quiet' as const] : [])] as const).map((f) => (
          <button key={f} className="btn chip" aria-pressed={filter === f} onClick={() => setFilter(f)}>
            {{ all: 'Hammasi', over: "Muddati o'tgan", soon: 'Yaqinlashgan', quiet: `Eslatilmagan${quiet.length ? ` (${quiet.length})` : ''}` }[f]}</button>
        ))}
        <ExportButton file={tab === 'in' ? 'qarzdorlar' : 'taminotchilarga_qarz'} sheet={tab === 'in' ? 'Qarzdorlar' : "Ta'minotchilarga qarz"} load={() => ({
          cols: [{ title: tab === 'in' ? 'Mijoz' : "Ta'minotchi", width: 30 }, { title: 'Telefon', width: 16 }, { title: 'Qarz', type: 'money' as const },
            { title: 'Muddat', type: 'date' as const }, { title: 'Holat', width: 22 }],
          rows: list.map((d) => [d.name, d.phone, d.balance, d.due_date,
            d.days_left === null ? 'Muddatsiz' : d.days_left < 0 ? `Muddati o'tdi · ${-d.days_left} kun` : `${d.days_left} kun qoldi`]),
        })} />
      </div>
      {q.data && list.length === 0 && <Empty icon={Wallet} title={all.length ? 'Bu filtrda qarz yo\'q' : "Qarz yo'q"}>{all.length ? '' : tab === 'in' ? "Nasiya sotuvlar shu yerda ko'rinadi." : "Nasiyaga olingan kirimlar shu yerda ko'rinadi."}</Empty>}

      <div className="list only-mobile">
        {list.map((d) => (
          <div key={d.customer_id ?? d.supplier_id} className="card">
            <div className="who2">
              <Avatar name={d.name} />
              <span style={{ flex: 1 }}><b>{d.name}</b><small className="num">{phoneFmt(d.phone)}</small></span>
              <b className="num">{som(d.balance)}</b>
            </div>
            <div className="row" style={{ marginTop: 10 }}>
              <span><Status days={d.days_left} />{d.last_reminder_at && <small className="muted" style={{ display: 'block' }}>eslatildi {agoText(d.last_reminder_at)}</small>}</span>
              <span style={{ display: 'flex', gap: 6 }}>
                {d.phone && <a className="btn btn-icon" href={`tel:${d.phone}`} aria-label={`Qo'ng'iroq: ${d.name}`}><Phone size={18} /></a>}
                {tab === 'in' && <button className="btn btn-icon" onClick={() => setReminding(d)} aria-label={`Eslatish: ${d.name}`}><BellRing size={18} /></button>}
                <button className="btn btn-primary" onClick={() => setPaying(d)}>To'lov</button>
              </span>
            </div>
          </div>
        ))}
      </div>
      {list.length > 0 && (
        <section className="card only-desktop-block">
          <table className="dtable">
            <thead><tr><th>{tab === 'in' ? 'Mijoz' : 'Yetkazib beruvchi'}</th><th>Holat</th><th>Muddat</th><th style={{ width: 200 }}>To'langan</th><th className="r">Qoldiq qarz</th><th /></tr></thead>
            <tbody>
              {list.map((d) => {
                const p = d.total ? Math.min(100, ((d.paid ?? 0) / d.total) * 100) : null;
                return (
                  <tr key={d.customer_id ?? d.supplier_id}>
                    <td><div className="who2"><Avatar name={d.name} size={36} /><span><b>{d.name}</b><small className="num">{phoneFmt(d.phone)}</small></span></div></td>
                    <td><Status days={d.days_left} />{d.last_reminder_at && <small className="muted" style={{ display: 'block' }}>eslatildi {agoText(d.last_reminder_at)}</small>}</td>
                    <td className="num muted">{d.due_date ? d.due_date.split('-').reverse().join('.') : '—'}</td>
                    <td>{p !== null ? <div className="stockbar"><small className="muted num">{somShort(d.paid ?? 0)} / {somShort(d.total!)}</small>
                      <div className="track mini"><span className="t-ok" style={{ width: `${p}%` }} /></div></div> : <span className="muted">—</span>}</td>
                    <td className="r num"><b>{som(d.balance)}</b></td>
                    <td className="r"><div className="icon-actions">
                      {d.phone && <a className="btn btn-ghost btn-icon" href={`tel:${d.phone}`} aria-label={`Qo'ng'iroq: ${d.name}`} title={d.phone}><Phone size={17} /></a>}
                      {tab === 'in' && <button className="btn btn-ghost btn-icon" onClick={() => setReminding(d)} aria-label={`Eslatish: ${d.name}`} title="Eslatish (SMS, Telegram, WhatsApp)"><BellRing size={17} /></button>}
                      <button className="btn btn-primary" style={{ minHeight: 38 }} onClick={() => setPaying(d)}>To'lov</button>
                    </div></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      )}
      {reminding && reminding.customer_id && <RemindSheet debt={{ ...reminding, customer_id: reminding.customer_id }} onClose={() => setReminding(null)} />}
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
