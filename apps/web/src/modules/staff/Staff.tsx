import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { PayrollRow } from '@biznes/schemas';
import { ApiError, api, post } from '../../shared/api/client';
import { som } from '../../shared/format';
import { useAuth } from '../../shared/auth';
import { markAttendance } from '../../shared/offline/attendance';
import { SALARY_TYPES, monthLabel, monthStart, shiftMonth, time } from './format';

interface Employee { id: string; name: string; phone: string | null; position: string; user_id: string | null;
  salary_type: 'monthly' | 'daily' | 'hourly'; salary_amount: number; work_start: string; status: 'active' | 'fired';
  check_in: string | null; check_out: string | null; late_min: number }
interface AppUser { id: string; name: string; phone: string; role: string }

// Xodimlar (boshqaruvchi uchun): bugungi davomat, ro'yxat, oylik hisob (TZ 2.0, 2.1).
export function Staff() {
  const [tab, setTab] = useState<'today' | 'list' | 'payroll'>('today');
  return (
    <div>
      <div className="tabs" role="tablist">
        <button role="tab" className="btn chip" aria-pressed={tab === 'today'} onClick={() => setTab('today')}>Bugun</button>
        <button role="tab" className="btn chip" aria-pressed={tab === 'list'} onClick={() => setTab('list')}>Xodimlar</button>
        <button role="tab" className="btn chip" aria-pressed={tab === 'payroll'} onClick={() => setTab('payroll')}>Oylik</button>
      </div>
      {tab === 'today' && <Today />}
      {tab === 'list' && <EmployeeList />}
      {tab === 'payroll' && <Payroll />}
    </div>
  );
}

function useEmployees(all = false) {
  return useQuery({ queryKey: ['employees', all], queryFn: () => api<Employee[]>(`/v1/employees${all ? '?all=1' : ''}`) });
}

function Today() {
  const qc = useQueryClient();
  const canManage = useAuth((s) => s.can('staff.manage'));
  const q = useEmployees();
  const [msg, setMsg] = useState('');
  const mark = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'in' | 'out' }) => markAttendance(action, id),
    onSuccess: (r) => { setMsg(r.queued ? "Internet yo'q: saqlandi, keyin yuboriladi" : ''); void qc.invalidateQueries({ queryKey: ['employees'] }); },
    onError: (e) => setMsg(e instanceof ApiError ? e.message : 'Xato'),
  });
  const list = q.data ?? [];
  const came = list.filter((e) => e.check_in).length;
  const late = list.filter((e) => e.late_min > 0).length;
  return (
    <div>
      <div className="kpis" style={{ marginBottom: 12 }}>
        <div className="card kpi"><div className="label">Keldi</div><div className="value num">{came} / {list.length}</div></div>
        <div className="card kpi"><div className="label">Kechikdi</div><div className="value num">{late}</div></div>
      </div>
      {msg && <p role="status">{msg}</p>}
      {q.data?.length === 0 && <p className="muted">Xodim yo'q. "Xodimlar" yorlig'ida qo'shing.</p>}
      <div className="list">
        {list.map((e) => (
          <div key={e.id} className="card row">
            <span>
              <strong>{e.name}</strong>{' '}
              {!e.check_in && <span className="badge badge-bad">Kelmadi</span>}
              {e.check_in && !e.check_out && <span className="badge badge-ok">Ishda</span>}
              {e.check_out && <span className="badge">Ketdi</span>}
              {e.late_min > 0 && <span className="badge badge-warn" style={{ marginLeft: 4 }}>{e.late_min} daq kech</span>}
              <br /><small className="muted num">
                {e.check_in ? `${time(e.check_in)}${e.check_out ? ` – ${time(e.check_out)}` : ''}` : `ish ${e.work_start} da`}
              </small>
            </span>
            {canManage && !e.check_out && (
              <button className="btn" disabled={mark.isPending}
                onClick={() => mark.mutate({ id: e.id, action: e.check_in ? 'out' : 'in' })}>
                {e.check_in ? 'Ketdi' : 'Keldi'}
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function EmployeeList() {
  const canManage = useAuth((s) => s.can('staff.manage'));
  const q = useEmployees(true);
  const [edit, setEdit] = useState<Employee | 'new' | null>(null);
  return (
    <div>
      {canManage && <div className="toolbar"><button className="btn btn-primary" onClick={() => setEdit('new')}>+ Xodim qo'shish</button></div>}
      <div className="list">
        {q.data?.map((e) => (
          <button key={e.id} className="card row" style={{ textAlign: 'left', opacity: e.status === 'fired' ? 0.6 : 1 }}
            onClick={() => canManage && setEdit(e)} disabled={!canManage}>
            <span><strong>{e.name}</strong>{e.position && <small className="muted"> · {e.position}</small>}
              {e.status === 'fired' && <span className="badge" style={{ marginLeft: 6 }}>Ishdan ketgan</span>}
              <br /><small className="muted">{SALARY_TYPES[e.salary_type]}: {som(e.salary_amount)}
                {e.user_id ? ' · ilovaga kiradi' : ''}</small></span>
            {e.phone && <span className="muted num">{e.phone}</span>}
          </button>
        ))}
      </div>
      {edit && <EmployeeForm employee={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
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
  const totalToPay = rows.reduce((s, r) => s + Math.max(0, r.to_pay), 0);
  const isCurrent = month === monthStart();
  return (
    <div>
      <div className="toolbar" style={{ alignItems: 'center' }}>
        <button className="btn" aria-label="Oldingi oy" onClick={() => setMonth(shiftMonth(month, -1))}>‹</button>
        <strong style={{ minWidth: 140, textAlign: 'center' }}>{monthLabel(month)}</strong>
        <button className="btn" aria-label="Keyingi oy" disabled={isCurrent} onClick={() => setMonth(shiftMonth(month, 1))}>›</button>
      </div>
      <p className="muted">Berilishi kerak: <strong className="num">{som(totalToPay)}</strong></p>
      {rows.length === 0 && !q.isLoading && <p className="muted">Bu oy uchun ma'lumot yo'q.</p>}

      {/* Telefon: kartalar */}
      <div className="list only-mobile">
        {rows.map((r) => (
          <div key={r.employee_id} className="card">
            <div className="row"><strong>{r.name}</strong><strong className="num">{som(r.to_pay)}</strong></div>
            <small className="muted">{r.days} kun{r.salary_type === 'hourly' ? ` · ${r.hours} soat` : ''}{r.late_days ? ` · ${r.late_days} marta kechikdi` : ''}</small>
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

      {/* Desktop: jadval */}
      <table className="table only-desktop">
        <thead><tr><th>Xodim</th><th>Kun</th><th>Hisoblandi</th><th>Bonus</th><th>Jarima</th><th>Avans</th><th>Berildi</th><th>Qoldi</th>{canManage && <th />}</tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.employee_id}>
              <td>{r.name}<br /><small className="muted">{SALARY_TYPES[r.salary_type]} {som(r.salary_amount)}</small></td>
              <td className="num">{r.days}{r.salary_type === 'hourly' ? ` (${r.hours} s)` : ''}{r.late_days ? <small className="muted"> · {r.late_days} kech</small> : null}</td>
              <td className="num">{som(r.earned)}</td><td className="num">{som(r.bonus)}</td><td className="num">{som(r.fine)}</td>
              <td className="num">{som(r.advance)}</td><td className="num">{som(r.paid)}</td><td className="num"><strong>{som(r.to_pay)}</strong></td>
              {canManage && <td><Actions onPick={(kind) => setAction({ row: r, kind })} canPay={r.to_pay > 0} /></td>}
            </tr>
          ))}
        </tbody>
      </table>
      {action && <MoneyForm month={month} {...action} onClose={() => setAction(null)} />}
    </div>
  );
}

function Actions({ onPick, canPay }: { onPick: (k: 'advance' | 'fine' | 'bonus' | 'pay') => void; canPay: boolean }) {
  return (
    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
      <button className="btn" onClick={() => onPick('advance')}>Avans</button>
      <button className="btn" onClick={() => onPick('fine')}>Jarima</button>
      <button className="btn" onClick={() => onPick('bonus')}>Bonus</button>
      {canPay && <button className="btn btn-success" onClick={() => onPick('pay')}>To'lash</button>}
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
