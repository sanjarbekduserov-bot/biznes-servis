import { useState } from 'react';
import { Target } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api } from '../../shared/api/client';
import { useAuth } from '../../shared/auth';
import { som, somShort } from '../../shared/format';
import { Kpi } from '../../shared/ui/kit';

// Byudjet (032): daromad va xarajat hisoblari bo'yicha oyma-oy reja; haqiqiy — provodkalardan. Xarajat rejadan oshsa
// yoki daromad rejadan kam bo'lsa — qizil.
interface Row { code: string; name: string; income: boolean; month: number; plan: number; actual: number }
interface Account { code: string; name: string; archived: boolean }
const MONTHS = ['Yan', 'Fev', 'Mar', 'Apr', 'May', 'Iyun', 'Iyul', 'Avg', 'Sen', 'Okt', 'Noy', 'Dek'];
const DEFAULT = ['9020', '9030', '9410', '9420', '9430'];
const num = (s: string) => Number(s.replace(/\s/g, '').replace(',', '.'));
const bad = (income: boolean, plan: number, actual: number) => plan > 0 && (income ? actual < plan : actual > plan);

export function AccBudget() {
  const write = useAuth((s) => s.can)('accounting.write');
  const qc = useQueryClient();
  const [year, setYear] = useState(new Date().getFullYear());
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState('');
  const rep = useQuery({ queryKey: ['acc-budget', year], queryFn: () => api<Row[]>(`/v1/acc/budget?year=${year}`) });
  const accounts = useQuery({ queryKey: ['acc-accounts'], queryFn: () => api<Account[]>('/v1/acc/accounts') });
  const [extra, setExtra] = useState('');
  const save = useMutation({
    mutationFn: () => api('/v1/acc/budget', { method: 'PUT', body: JSON.stringify({ year,
      items: Object.entries(edits).map(([k, v]) => { const [code, m] = k.split(':'); return { code, month: Number(m), amount: Math.round(num(v) || 0) }; }) }) }),
    onSuccess: () => { setEdits({}); setMsg('Saqlandi'); void qc.invalidateQueries({ queryKey: ['acc-budget'] }); },
    onError: (e) => setMsg(e instanceof ApiError ? e.message : "Aloqa yo'q"),
  });
  const rows = rep.data ?? [];
  const names = new Map((accounts.data ?? []).map((a) => [a.code, a.name]));
  const codes = [...new Set([...DEFAULT, ...rows.map((r) => r.code), ...(extra ? [extra] : [])])].sort((a, b) => {
    const ia = ['90', '93', '95'].includes(a.slice(0, 2)), ib = ['90', '93', '95'].includes(b.slice(0, 2));
    return ia === ib ? a.localeCompare(b) : ia ? -1 : 1;
  });
  const cell = (code: string, m: number) => rows.find((r) => r.code === code && r.month === m);
  const isIncome = (code: string) => ['90', '93', '95'].includes(code.slice(0, 2));
  const sum = (f: (r: Row) => number, pred: (r: Row) => boolean) => rows.filter(pred).reduce((s, r) => s + f(r), 0);
  const nowM = new Date().getFullYear() === year ? new Date().getMonth() + 1 : 12;
  // Ko'rsatkichlar faqat rejasi bor hisob-oylar bo'yicha (rejasiz tannarx va boshqalar solishtirilmaydi)
  const planned = new Set(rows.filter((r) => r.plan > 0).map((r) => `${r.code}:${r.month}`));
  const incPlan = sum((r) => r.plan, (r) => r.income && r.month <= nowM && planned.has(`${r.code}:${r.month}`)), incAct = sum((r) => r.actual, (r) => r.income && r.month <= nowM && planned.has(`${r.code}:${r.month}`));
  const expPlan = sum((r) => r.plan, (r) => !r.income && r.month <= nowM && planned.has(`${r.code}:${r.month}`)), expAct = sum((r) => r.actual, (r) => !r.income && r.month <= nowM && planned.has(`${r.code}:${r.month}`));
  return (
    <>
      <div className="kpis2">
        <Kpi icon={Target} tone={incPlan && incAct < incPlan ? 'bad' : 'ok'} label="Daromad: haqiqiy / reja" value={`${somShort(incAct)} / ${somShort(incPlan)}`} hint={`rejasi bor oylar, ${MONTHS[nowM - 1]} gacha`} />
        <Kpi icon={Target} tone={expPlan && expAct > expPlan ? 'bad' : 'ok'} label="Xarajat: haqiqiy / reja" value={`${somShort(expAct)} / ${somShort(expPlan)}`} hint="rejadan oshsa — qizil" />
      </div>
      <div className="toolbar" style={{ marginBottom: 12 }}>
        <button className="btn chip" onClick={() => setYear(year - 1)} aria-label="Oldingi yil">‹</button><b>{year}</b>
        <button className="btn chip" onClick={() => setYear(year + 1)} aria-label="Keyingi yil">›</button>
        {write && (
          <select className="input" style={{ maxWidth: 260 }} value="" onChange={(e) => setExtra(e.target.value)} aria-label="Hisob qo'shish">
            <option value="">+ hisob qo'shish</option>
            {(accounts.data ?? []).filter((a) => a.code.startsWith('9') && !a.archived && !codes.includes(a.code)).map((a) => <option key={a.code} value={a.code}>{a.code} · {a.name}</option>)}
          </select>
        )}
        <span style={{ flex: 1 }} />
        {msg && <small className={msg === 'Saqlandi' ? 'muted' : 'error'}>{msg}</small>}
        {write && <button className="btn btn-primary" disabled={save.isPending || Object.keys(edits).length === 0} onClick={() => save.mutate()}>Saqlash{Object.keys(edits).length ? ` (${Object.keys(edits).length})` : ''}</button>}
      </div>
      <div className="card table-wrap">
        <table className="table bud-table">
          <thead><tr><th>Hisob</th>{MONTHS.map((m) => <th key={m} className="num">{m}</th>)}<th className="num">Yil</th></tr></thead>
          <tbody>{codes.map((code) => {
            const inc = isIncome(code);
            const yearPlan = MONTHS.reduce((s, _, i) => s + (cell(code, i + 1)?.plan ?? 0), 0);
            const yearAct = MONTHS.reduce((s, _, i) => s + (cell(code, i + 1)?.actual ?? 0), 0);
            return (
              <tr key={code}>
                <td><b className="num">{code}</b> <small className="muted">{names.get(code) ?? ''}</small><br /><small className={inc ? 'muted' : 'muted'}>{inc ? 'daromad' : 'xarajat'}</small></td>
                {MONTHS.map((_, i) => {
                  const c = cell(code, i + 1);
                  const k = `${code}:${i + 1}`;
                  return (
                    <td key={k} className={`num ${c && bad(inc, c.plan, c.actual) && i + 1 <= nowM ? 'bud-bad' : ''}`}>
                      {write ? <input className="input num bud-in" inputMode="numeric" placeholder="reja" value={edits[k] ?? (c?.plan ? String(c.plan) : '')}
                        onChange={(e) => { setEdits({ ...edits, [k]: e.target.value }); setMsg(''); }} aria-label={`${code} ${MONTHS[i]} reja`} />
                        : <span>{c?.plan ? somShort(c.plan) : '—'}</span>}
                      <small className="muted">{c?.actual ? somShort(c.actual) : ''}</small>
                    </td>
                  );
                })}
                <td className={`num ${bad(inc, yearPlan, yearAct) ? 'bud-bad' : ''}`}><b>{som(yearAct)}</b><br /><small className="muted">reja {som(yearPlan)}</small></td>
              </tr>
            );
          })}</tbody>
        </table>
      </div>
      <small className="muted acc-note">Har katakda: yuqorida — reja (yozish mumkin), pastda — haqiqiy summa provodkalardan. Qizil — xarajat rejadan oshgan yoki daromad rejadan kam.</small>
    </>
  );
}
