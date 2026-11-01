import { useEffect, useState } from 'react';
import {
  Calculator, CheckCircle2, ChevronLeft, ChevronRight, Clock, LogIn, LogOut, MinusCircle, Plus, Search, UserCheck, UserX, Users, Wallet,
} from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { PayrollRow } from '@biznes/schemas';
import { ApiError, api, post } from '../../shared/api/client';
import { phoneFmt, som, somShort } from '../../shared/format';
import { Avatar, Empty, Kpi, PageBar, Ring, Tabs } from '../../shared/ui/kit';
import { useAuth } from '../../shared/auth';
import { markAttendance } from '../../shared/offline/attendance';
import { SALARY_TYPES, monthLabel, monthStart, shiftMonth, time } from './format';
import { DocActivity } from '../../shared/DocActivity';
import { ExportButton } from '../../shared/ui/ExportButton';

interface Employee { id: string; name: string; phone: string | null; position: string; user_id: string | null;
  salary_type: 'monthly' | 'daily' | 'hourly'; salary_amount: number; work_start: string; status: 'active' | 'fired';
  check_in: string | null; check_out: string | null; late_min: number }
interface AppUser { id: string; name: string; phone: string; role: string }

interface Cell { day: string; in: string | null; out: string | null; late: number; min: number | null }
interface RangeRow { id: string; name: string; position: string; work_start: string; cells: Cell[] }

type Tab = 'today' | 'grid' | 'list' | 'payroll';

// Xodimlar (boshqaruvchi uchun): bugungi davomat, davomat xaritasi, ro'yxat, oylik hisob (TZ 2.0, 2.1).
export function Staff() {
  const canManage = useAuth((s) => s.can('staff.manage'));
  const [tab, setTab] = useState<Tab>(() => (new URLSearchParams(location.hash.split('?')[1]).get('tab') as Tab) || 'today');
  const [edit, setEdit] = useState<Employee | 'new' | null>(null);
  return (
    <div>
      <PageBar actions={canManage && <button className="btn btn-primary" onClick={() => setEdit('new')}><Plus size={18} aria-hidden />Xodim qo'shish</button>}>
        <Tabs value={tab} onChange={setTab} items={[
          { id: 'today', label: 'Bugun' }, { id: 'grid', label: 'Davomat' }, { id: 'list', label: 'Xodimlar' }, { id: 'payroll', label: 'Oylik' },
        ]} />
      </PageBar>
      {tab === 'today' && <Today />}
      {tab === 'grid' && <AttendanceGrid days={14} />}
      {tab === 'list' && <EmployeeList onEdit={canManage ? setEdit : undefined} />}
      {tab === 'payroll' && <Payroll />}
      {edit && <EmployeeForm employee={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
    </div>
  );
}

function useEmployees(all = false) {
  return useQuery({ queryKey: ['employees', all], queryFn: () => api<Employee[]>(`/v1/employees${all ? '?all=1' : ''}`) });
}
function useRange(days: number) {
  return useQuery({ queryKey: ['attendance-range', days], queryFn: () => api<RangeRow[]>(`/v1/attendance/range?days=${days}`) });
}

// Kun vaqt chizig'i: 07:00 – 21:00
const T0 = 7, T1 = 21;
const pos = (h: number) => `${(Math.min(T1, Math.max(T0, h)) - T0) / (T1 - T0) * 100}%`;
const hourOf = (iso: string) => { const d = new Date(iso); return d.getHours() + d.getMinutes() / 60; };
const hm = (t: string) => Number(t.slice(0, 2)) + Number(t.slice(3, 5)) / 60;
const dur = (min: number) => `${Math.floor(min / 60)} s ${min % 60} daq`;

function state(e: Employee): { tone: 'ok' | 'warn' | 'bad' | 'plain'; text: string } {
  if (!e.check_in) return { tone: 'bad', text: 'Kelmadi' };
  if (e.check_out) return { tone: 'plain', text: 'Ketdi' };
  return e.late_min > 0 ? { tone: 'warn', text: `Ishda · ${e.late_min} daq kech` } : { tone: 'ok', text: 'Ishda' };
}

function Today() {
  const qc = useQueryClient();
  const canManage = useAuth((s) => s.can('staff.manage'));
  const q = useEmployees();
  const range = useRange(14);
  const pay = useQuery({ queryKey: ['payroll', monthStart()], queryFn: () => api<PayrollRow[]>(`/v1/payroll?month=${monthStart()}`) });
  const [msg, setMsg] = useState('');
  const mark = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'in' | 'out' }) => markAttendance(action, id),
    onSuccess: (r) => {
      setMsg(r.queued ? "Internet yo'q: saqlandi, keyin yuboriladi" : '');
      void qc.invalidateQueries({ queryKey: ['employees'] }); void qc.invalidateQueries({ queryKey: ['attendance-range'] });
    },
    onError: (e) => setMsg(e instanceof ApiError ? e.message : 'Xato'),
  });
  const list = q.data ?? [];
  const came = list.filter((e) => e.check_in).length;
  const working = list.filter((e) => e.check_in && !e.check_out).length;
  const late = list.filter((e) => e.late_min > 0).length;
  const absent = list.length - came;
  const fund = (pay.data ?? []).reduce((s, r) => s + r.earned + r.bonus, 0);
  const now = new Date();
  const nowH = now.getHours() + now.getMinutes() / 60;

  // 14 kunda kim ko'p kechikdi
  const lateTop = (range.data ?? []).map((r) => ({
    name: r.name, n: r.cells.filter((c) => c.late > 0).length, min: r.cells.reduce((s, c) => s + c.late, 0),
  })).filter((x) => x.n > 0).sort((a, b) => b.min - a.min).slice(0, 4);
  const cells = (range.data ?? []).flatMap((r) => r.cells.slice(0, -1));
  const rate = cells.length ? Math.round((cells.filter((c) => c.in).length / cells.length) * 100) : 0;

  return (
    <div>
      <div className="kpis2">
        <Kpi icon={UserCheck} tone="ok" label="Ishda" value={<>{working}<small>/ {list.length}</small></>} hint={`${came} kishi keldi`} />
        <Kpi icon={Clock} tone="warn" label="Kechikdi" value={late} hint="bugun" />
        <Kpi icon={UserX} tone="bad" label="Kelmadi" value={absent} hint="bugun" />
        <Kpi icon={Wallet} tone="info" label="Shu oy hisoblandi" value={pay.data ? somShort(fund) : '—'} hint="oylik + bonus" />
      </div>
      {msg && <p role="status" className="banner">{msg}</p>}
      <div className="stack">
        <section className="card">
          <div className="card-title"><h2>Bugungi davomat</h2><small className="only-desktop-inline">07:00 – 21:00</small></div>
          {q.data?.length === 0 && <Empty icon={Users} title="Hali xodim yo'q">"Xodim qo'shish" tugmasi bilan qo'shing.</Empty>}
          {!q.data && <div className="skeleton" style={{ height: 180 }} />}
          <div className="tl-list">
            {list.map((e) => {
              const st = state(e);
              const a = e.check_in ? hourOf(e.check_in) : null;
              const b = e.check_out ? hourOf(e.check_out) : nowH;
              return (
                <div key={e.id} className="tl-row">
                  <div className="who2">
                    <Avatar name={e.name} />
                    <span><b>{e.name}</b><small>{e.position || 'Xodim'} · ish {e.work_start} da</small></span>
                  </div>
                  <div className="tl" aria-label={e.check_in ? `Keldi ${time(e.check_in)}${e.check_out ? `, ketdi ${time(e.check_out)}` : ''}` : 'Kelmadi'}>
                    <span className="tl-start" style={{ left: pos(hm(e.work_start)) }} title={`Ish boshlanishi ${e.work_start}`} />
                    {a !== null && (
                      <span className={`tl-seg ${e.late_min > 0 ? 't-warn' : 't-ok'}${e.check_out ? ' done' : ''}`}
                        style={{ left: pos(a), width: `calc(${pos(Math.max(b, a + 0.15))} - ${pos(a)})` }} />
                    )}
                    <span className="tl-now" style={{ left: pos(nowH) }} />
                  </div>
                  <div className="tl-meta">
                    <span className={`pill ${st.tone === 'plain' ? 'plain' : `t-${st.tone}`}`}>{st.text}</span>
                    <small className="muted num">{e.check_in ? `${time(e.check_in)}${e.check_out ? ` – ${time(e.check_out)}` : ''}` : '—'}</small>
                  </div>
                  <div className="tl-act">
                    {canManage && !e.check_out && (
                        <button className={`btn${e.check_in ? '' : ' btn-primary'}`} disabled={mark.isPending}
                          onClick={() => mark.mutate({ id: e.id, action: e.check_in ? 'out' : 'in' })}>
                          {e.check_in ? <><LogOut size={17} aria-hidden />Ketdi</> : <><LogIn size={17} aria-hidden />Keldi</>}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          {list.length > 0 && (
            <div className="tl-row tl-axis-row" aria-hidden>
              <span />
              <div className="tl-axis">{[7, 10, 13, 16, 19].map((h) => <span key={h} style={{ left: pos(h) }}>{String(h).padStart(2, '0')}:00</span>)}</div>
              <span /><span />
            </div>
          )}
        </section>
        <div className="duo">
          <section className="card">
            <div className="card-title"><h2>Davomat, 14 kun</h2></div>
            <div className="ring-row">
              <Ring value={rate} size={88} stroke={10} tone={rate >= 90 ? 'ok' : rate >= 75 ? 'warn' : 'bad'} />
              <dl className="kv" style={{ margin: 0, flex: 1 }}>
                <dt>Bugun keldi</dt><dd className="num">{came} / {list.length}</dd>
                <dt>Kechikkanlar</dt><dd className="num">{late}</dd>
                <dt>Hozir ishda</dt><dd className="num">{working}</dd>
              </dl>
            </div>
          </section>
          <section className="card">
            <div className="card-title"><h2>Ko'p kechikkanlar</h2><small>14 kun</small></div>
            {lateTop.length === 0 ? <p className="muted" style={{ margin: 0 }}>Kechikish yo'q.</p> : (
              <div className="mini-list">
                {lateTop.map((x) => (
                  <div key={x.name} className="who2">
                    <Avatar name={x.name} size={34} />
                    <span style={{ flex: 1 }}><b>{x.name}</b><small>{x.n} marta</small></span>
                    <span className="num" style={{ fontWeight: 600 }}>{x.min} daq</span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

const WD = ['Ya', 'Du', 'Se', 'Ch', 'Pa', 'Ju', 'Sh'];

// Davomat xaritasi: qator — xodim, ustun — kun
function AttendanceGrid({ days }: { days: number }) {
  const q = useRange(days);
  const rows = q.data ?? [];
  const dayList = rows[0]?.cells.map((c) => c.day) ?? [];
  const todayIso = new Date().toLocaleDateString('sv-SE');
  return (
    <section className="card">
      <div className="card-title">
        <h2>Davomat xaritasi, {days} kun</h2>
        <div className="legend-inline">
          <span><i className="hm t-ok" />O'z vaqtida</span><span><i className="hm t-warn" />Kechikdi</span><span><i className="hm off" />Kelmadi</span>
        </div>
      </div>
      {!q.data && <div className="skeleton" style={{ height: 200 }} />}
      {q.data?.length === 0 && <Empty icon={Users} title="Hali xodim yo'q" />}
      {rows.length > 0 && (
        <div className="dtable-wrap">
          <table className="heat">
            <thead>
              <tr>
                <th />
                {dayList.map((d) => {
                  const dt = new Date(`${d}T00:00:00`);
                  return <th key={d} className={d === todayIso ? 'today' : undefined}><span>{WD[dt.getDay()]}</span>{dt.getDate()}</th>;
                })}
                <th className="r">Keldi</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const n = r.cells.filter((c) => c.in).length;
                const hours = r.cells.reduce((s, c) => s + (c.min ?? 0), 0) / 60;
                return (
                  <tr key={r.id}>
                    <td><div className="who2"><Avatar name={r.name} size={32} /><span><b>{r.name}</b><small>{r.position}</small></span></div></td>
                    {r.cells.map((c) => (
                      <td key={c.day}>
                        <i className={`hm ${c.in ? (c.late > 0 ? 't-warn' : 't-ok') : 'off'}${c.day === todayIso ? ' today' : ''}`}
                          title={c.in ? `${c.day}: ${time(c.in)}${c.out ? ` – ${time(c.out)}` : ''}${c.late ? `, ${c.late} daq kech` : ''}` : `${c.day}: kelmadi`} />
                      </td>
                    ))}
                    <td className="r num"><b>{n}/{r.cells.length}</b><small className="muted" style={{ display: 'block' }}>{Math.round(hours)} soat</small></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function EmployeeList({ onEdit }: { onEdit?: (e: Employee) => void }) {
  const q = useEmployees(true);
  const range = useRange(14);
  const [search, setSearch] = useState('');
  const stat = new Map((range.data ?? []).map((r) => [r.id, r.cells.filter((c) => c.in).length / r.cells.length]));
  const list = (q.data ?? []).filter((e) => !search || `${e.name} ${e.position} ${e.phone ?? ''}`.toLowerCase().includes(search.toLowerCase()));
  return (
    <div>
      <div className="toolbar">
        <label className="search"><Search size={18} aria-hidden />
          <input className="input" placeholder="Ism, lavozim yoki telefon" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Xodim qidirish" /></label>
      </div>
      {q.data?.length === 0 && <Empty icon={Users} title="Hali xodim yo'q">"Xodim qo'shish" tugmasi bilan qo'shing.</Empty>}
      <div className="people">
        {list.map((e) => {
          const r = stat.get(e.id);
          const st = e.status === 'fired' ? { tone: 'plain', text: 'Ishdan ketgan' } : state(e);
          return (
            <button key={e.id} className="card person" disabled={!onEdit} onClick={() => onEdit?.(e)} style={{ opacity: e.status === 'fired' ? 0.6 : 1 }}>
              <div className="person-head">
                <Avatar name={e.name} size={48} />
                <span className={`pill ${st.tone === 'plain' ? 'plain' : `t-${st.tone}`}`}>{st.text}</span>
              </div>
              <b className="person-name">{e.name}</b>
              <span className="muted">{e.position || 'Xodim'}{e.user_id ? ' · ilovaga kiradi' : ''}</span>
              <dl className="person-kv">
                <dt>{SALARY_TYPES[e.salary_type]}</dt><dd className="num">{som(e.salary_amount)}</dd>
                <dt>Ish boshlanishi</dt><dd className="num">{e.work_start}</dd>
                <dt>Telefon</dt><dd className="num">{phoneFmt(e.phone)}</dd>
              </dl>
              {r !== undefined && e.status === 'active' && (
                <div className="person-rate">
                  <span className="muted">Davomat, 14 kun</span><b className="num">{Math.round(r * 100)}%</b>
                  <div className="track"><span className={r >= 0.9 ? 't-ok' : r >= 0.75 ? 't-warn' : 't-bad'} style={{ width: `${r * 100}%` }} /></div>
                </div>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function EmployeeForm({ employee, onClose }: { employee: Employee | null; onClose: () => void }) {
  const qc = useQueryClient();
  const users = useQuery({ queryKey: ['users'], queryFn: () => api<AppUser[]>('/v1/users') });
  const [error, setError] = useState('');
  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) => employee
      ? api(`/v1/employees/${employee.id}`, { method: 'PATCH', body: JSON.stringify(body) })
      : post('/v1/employees', body),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['employees'] }); onClose(); },
    onError: (e) => setError(e instanceof ApiError ? e.message : "Aloqa yo'q"),
  });
  return (
    <div className="sheet" onClick={onClose}>
      <form className="card" onClick={(e) => e.stopPropagation()} onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const phone = String(f.get('phone') ?? '').replace(/\s/g, '');
        const userId = String(f.get('user_id') ?? '');
        save.mutate({
          name: String(f.get('name')).trim(),
          position: String(f.get('position') ?? '').trim(),
          ...(phone.length > 4 ? { phone } : employee ? { phone: null } : {}),
          ...(userId ? { user_id: userId } : employee ? { user_id: null } : {}),
          salary_type: f.get('salary_type'),
          salary_amount: Math.round(Number(String(f.get('salary_amount')).replace(/\s/g, '')) || 0),
          work_start: f.get('work_start'),
          ...(employee ? { status: f.get('status') } : {}),
        });
      }}>
        <h2 style={{ marginTop: 0, fontSize: 18 }}>{employee ? employee.name : 'Yangi xodim'}</h2>
        <div className="field"><label htmlFor="en">Ism</label><input id="en" name="name" className="input" required defaultValue={employee?.name} /></div>
        <div className="field"><label htmlFor="ep">Lavozim</label><input id="ep" name="position" className="input" defaultValue={employee?.position} placeholder="masalan: sotuvchi" /></div>
        <div className="field"><label htmlFor="et">Telefon</label><input id="et" name="phone" className="input" inputMode="tel" defaultValue={employee?.phone ?? '+998'} /></div>
        <div className="field"><label htmlFor="eu">Ilovaga kirishi (o'zi "Keldim" bosadi)</label>
          <select id="eu" name="user_id" className="input" defaultValue={employee?.user_id ?? ''}>
            <option value="">— yo'q (boshqaruvchi belgilaydi)</option>
            {users.data?.map((u) => <option key={u.id} value={u.id}>{u.name} ({u.phone})</option>)}
          </select>
          <small className="muted">Avval Sozlamalar → Foydalanuvchilar bo'limida "Xodim" rolida qo'shing.</small></div>
        <div className="field"><label htmlFor="es">Maosh turi</label>
          <select id="es" name="salary_type" className="input" defaultValue={employee?.salary_type ?? 'monthly'}>
            <option value="monthly">Oylik (ishlagan kunga bo'lib)</option>
            <option value="daily">Kunlik</option>
            <option value="hourly">Soatbay</option>
          </select></div>
        <div className="field"><label htmlFor="ea">Maosh (so'm)</label><input id="ea" name="salary_amount" className="input" inputMode="numeric" defaultValue={employee?.salary_amount ?? ''} /></div>
        <div className="field"><label htmlFor="ew">Ish boshlanishi</label><input id="ew" name="work_start" type="time" className="input" defaultValue={employee?.work_start ?? '09:00'} /></div>
        {employee && (
          <div className="field"><label htmlFor="est">Holat</label>
            <select id="est" name="status" className="input" defaultValue={employee.status}>
              <option value="active">Ishlayapti</option><option value="fired">Ishdan ketgan</option>
            </select></div>
        )}
        {employee && <DocActivity entity="employee" id={employee.id} />}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="toolbar">
          <button className="btn btn-primary" disabled={save.isPending}>Saqlash</button>
          <button type="button" className="btn" onClick={onClose}>Bekor</button>
        </div>
      </form>
    </div>
  );
}

function Payroll() {
  const canManage = useAuth((s) => s.can('staff.manage'));
  const [month, setMonth] = useState(monthStart());
  const q = useQuery({ queryKey: ['payroll', month], queryFn: () => api<PayrollRow[]>(`/v1/payroll?month=${month}`) });
  const [action, setAction] = useState<{ row: PayrollRow; kind: 'advance' | 'fine' | 'bonus' | 'pay' } | null>(null);
  const rows = q.data ?? [];
  const sum = (f: (r: PayrollRow) => number) => rows.reduce((s, r) => s + f(r), 0);
  const totalToPay = sum((r) => Math.max(0, r.to_pay));
  const isCurrent = month === monthStart();
  return (
    <div>
      <div className="toolbar month-switch">
        <button className="btn btn-icon" aria-label="Oldingi oy" onClick={() => setMonth(shiftMonth(month, -1))}><ChevronLeft size={20} /></button>
        <strong>{monthLabel(month)}</strong>
        <button className="btn btn-icon" aria-label="Keyingi oy" disabled={isCurrent} onClick={() => setMonth(shiftMonth(month, 1))}><ChevronRight size={20} /></button>
        {rows.length > 0 && <ExportButton file={`oylik_${month.slice(0, 7)}`} sheet={`Oylik ${month.slice(0, 7)}`} load={() => ({
          cols: [{ title: 'Xodim', width: 26 }, { title: 'Lavozim', width: 18 }, { title: 'Kun', type: 'number' as const, width: 7 },
            { title: 'Soat', type: 'number' as const, width: 7 }, { title: 'Kechikkan kun', type: 'number' as const, width: 9 },
            { title: 'Hisoblandi', type: 'money' as const }, { title: 'Bonus', type: 'money' as const }, { title: 'Jarima', type: 'money' as const },
            { title: 'Avans', type: 'money' as const }, { title: 'Berildi', type: 'money' as const }, { title: 'Berilishi kerak', type: 'money' as const }],
          rows: rows.map((r) => [r.name, r.position, r.days, r.hours, r.late_days, r.earned, r.bonus || null, r.fine || null, r.advance || null, r.paid || null, r.to_pay]),
        })} />}
      </div>
      <div className="kpis2">
        <Kpi icon={Calculator} tone="info" label="Hisoblandi" value={somShort(sum((r) => r.earned + r.bonus))} hint={`bonus ${somShort(sum((r) => r.bonus))}`} />
        <Kpi icon={MinusCircle} tone="warn" label="Avans va jarima" value={somShort(sum((r) => r.advance + r.fine))} hint={`jarima ${somShort(sum((r) => r.fine))}`} />
        <Kpi icon={CheckCircle2} tone="ok" label="Berildi" value={somShort(sum((r) => r.paid))} />
        <Kpi icon={Wallet} tone="bad" label="Berilishi kerak" value={somShort(totalToPay)} hint={`${rows.filter((r) => r.to_pay > 0).length} kishiga`} />
      </div>
      {rows.length === 0 && !q.isLoading && <Empty icon={Wallet} title="Bu oy uchun ma'lumot yo'q" />}

      {/* Telefon: kartalar */}
      <div className="list only-mobile">
        {rows.map((r) => (
          <div key={r.employee_id} className="card">
            <div className="who2">
              <Avatar name={r.name} />
              <span style={{ flex: 1 }}><b>{r.name}</b><small>{r.days} kun{r.salary_type === 'hourly' ? ` · ${r.hours} soat` : ''}{r.late_days ? ` · ${r.late_days} marta kech` : ''}</small></span>
              <b className="num">{som(r.to_pay)}</b>
            </div>
            <PaidBar r={r} />
            <div className="payroll-lines">
              <span>Hisoblandi</span><span className="num">{som(r.earned)}</span>
              {r.bonus > 0 && <><span>Bonus</span><span className="num">+{som(r.bonus)}</span></>}
              {r.fine > 0 && <><span>Jarima</span><span className="num">−{som(r.fine)}</span></>}
              {r.advance > 0 && <><span>Avans</span><span className="num">−{som(r.advance)}</span></>}
              {r.paid > 0 && <><span>Berildi</span><span className="num">−{som(r.paid)}</span></>}
            </div>
            {canManage && <Actions onPick={(kind) => setAction({ row: r, kind })} canPay={r.to_pay > 0} />}
          </div>
        ))}
      </div>

      {/* Kompyuter: jadval */}
      {rows.length > 0 && (
        <section className="card only-desktop-block">
          <table className="dtable">
            <thead><tr><th>Xodim</th><th>Kun</th><th className="r">Hisoblandi</th><th className="r">Bonus</th><th className="r">Jarima</th><th className="r">Avans</th><th className="r">Berildi</th><th className="r">Qoldi</th>{canManage && <th />}</tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.employee_id}>
                  <td><div className="who2"><Avatar name={r.name} size={36} /><span><b>{r.name}</b><small>{SALARY_TYPES[r.salary_type]} {som(r.salary_amount)}</small></span></div></td>
                  <td className="num">{r.days}{r.salary_type === 'hourly' ? ` (${r.hours} s)` : ''}{r.late_days ? <small className="muted" style={{ display: 'block' }}>{r.late_days} marta kech</small> : null}</td>
                  <td className="r num">{som(r.earned)}</td>
                  <td className="r num">{r.bonus ? <span className="delta-up">+{somShort(r.bonus)}</span> : '—'}</td>
                  <td className="r num">{r.fine ? <span className="delta-down">−{somShort(r.fine)}</span> : '—'}</td>
                  <td className="r num">{r.advance ? somShort(r.advance) : '—'}</td>
                  <td className="r num">{r.paid ? somShort(r.paid) : '—'}</td>
                  <td className="r num" style={{ minWidth: 140 }}><b>{som(r.to_pay)}</b><PaidBar r={r} /></td>
                  {canManage && <td className="r"><Actions onPick={(kind) => setAction({ row: r, kind })} canPay={r.to_pay > 0} /></td>}
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      {action && <MoneyForm month={month} {...action} onClose={() => setAction(null)} />}
    </div>
  );
}

// Berilgan ulush (avans + to'lov) / hisoblangan
function PaidBar({ r }: { r: PayrollRow }) {
  const total = r.earned + r.bonus - r.fine;
  const given = r.advance + r.paid;
  const p = total > 0 ? Math.min(100, (given / total) * 100) : 0;
  return <div className="track mini" title={`Berildi ${Math.round(p)}%`}><span className="t-ok" style={{ width: `${p}%` }} /></div>;
}

function Actions({ onPick, canPay }: { onPick: (k: 'advance' | 'fine' | 'bonus' | 'pay') => void; canPay: boolean }) {
  return (
    <div className="row-actions">
      <button className="btn" onClick={() => onPick('advance')}>Avans</button>
      <button className="btn" onClick={() => onPick('fine')}>Jarima</button>
      <button className="btn" onClick={() => onPick('bonus')}>Bonus</button>
      {canPay && <button className="btn btn-primary" onClick={() => onPick('pay')}>To'lash</button>}
    </div>
  );
}

const KIND_TITLE = { advance: 'Avans', fine: 'Jarima', bonus: 'Bonus', pay: "Oylik to'lash" } as const;

function MoneyForm({ row, kind, month, onClose }: { row: PayrollRow; kind: keyof typeof KIND_TITLE; month: string; onClose: () => void }) {
  const qc = useQueryClient();
  const [amount, setAmount] = useState(kind === 'pay' ? String(Math.max(0, row.to_pay)) : '');
  const [note, setNote] = useState('');
  const [method, setMethod] = useState<'naqd' | 'karta' | 'click_payme'>('naqd');
  const [error, setError] = useState('');
  const [key, setKey] = useState(() => crypto.randomUUID());
  useEffect(() => { setKey(crypto.randomUUID()); }, [amount, note, method]);
  const save = useMutation({
    mutationFn: () => {
      const a = Math.round(Number(amount.replace(/\s/g, '')));
      // O'tgan oy uchun avans/jarima shu oyning oxirgi kuniga yoziladi
      const day = month === monthStart() ? undefined : shiftMonth(month, 1).slice(0, 8) + '01';
      return kind === 'pay'
        ? post('/v1/salary-payments', { employee_id: row.employee_id, month, amount: a, method }, key)
        : post('/v1/salary-adjustments', {
          employee_id: row.employee_id, kind, amount: a, note,
          ...(day ? { day: new Date(new Date(`${day}T00:00:00`).getTime() - 86_400_000).toLocaleDateString('sv-SE') } : {}),
        }, key);
    },
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['payroll'] }); onClose(); },
    onError: (e) => setError(e instanceof ApiError ? e.message : "Aloqa yo'q. Qayta bosing"),
  });
  return (
    <div className="sheet" onClick={onClose}>
      <form className="card" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <h2 style={{ marginTop: 0, fontSize: 18 }}>{KIND_TITLE[kind]}: {row.name}</h2>
        {kind === 'pay' && <p className="muted">Qoldi: {som(row.to_pay)}</p>}
        <div className="field"><label htmlFor="ma">Summa (so'm)</label>
          <input id="ma" className="input" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus /></div>
        {kind === 'pay' ? (
          <div className="pays">
            {(['naqd', 'karta', 'click_payme'] as const).map((m) => (
              <button type="button" key={m} className="btn chip" aria-pressed={method === m} onClick={() => setMethod(m)}>
                {{ naqd: 'Naqd', karta: 'Karta', click_payme: 'Click' }[m]}</button>
            ))}
          </div>
        ) : (
          <div className="field"><label htmlFor="mn">Izoh</label>
            <input id="mn" className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder={kind === 'fine' ? 'masalan: kechikish' : ''} /></div>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="toolbar">
          <button className="btn btn-primary" disabled={save.isPending || !amount}>Saqlash</button>
          <button type="button" className="btn" onClick={onClose}>Bekor</button>
        </div>
      </form>
    </div>
  );
}
