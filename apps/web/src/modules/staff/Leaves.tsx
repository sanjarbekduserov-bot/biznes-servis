import { useState } from 'react';
import { CalendarOff, Plus, X } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api, post } from '../../shared/api/client';
import { useAuth } from '../../shared/auth';
import { useTenant } from '../../shared/tenant';
import { Empty } from '../../shared/ui/kit';

// Ta'tillar (031): yillik ta'til, kasallik, o'z hisobidan; ariza → tasdiqlash; yillik qoldiq.
type Kind = 'tatil' | 'kasal' | 'ozi';
type Status = 'pending' | 'approved' | 'rejected' | 'cancelled';
interface Leave { id: string; employee_id: string; employee_name: string; position: string; kind: Kind; from_on: string; to_on: string; days: number; status: Status; note: string; decided_by_name: string | null }
interface Balance { employee_id: string; name: string; position: string; balance: { entitled: number; used: number; pending: number; left: number } }

const KIND: Record<Kind, string> = { tatil: "Yillik ta'til", kasal: 'Kasallik', ozi: "O'z hisobidan" };
const STATUS: Record<Status, string> = { pending: 'Kutilmoqda', approved: 'Tasdiqlangan', rejected: 'Rad etilgan', cancelled: 'Bekor' };
const BADGE: Record<Status, string> = { pending: 'badge-warn', approved: 'badge-ok', rejected: 'badge-bad', cancelled: 'badge-bad' };
const dmy = (d: string) => d.slice(0, 10).split('-').reverse().join('.');
const errText = (e: unknown) => (e instanceof ApiError ? e.message : "Aloqa yo'q");

export function Leaves() {
  const can = useAuth((s) => s.can);
  const manage = can('staff.manage');
  const qc = useQueryClient();
  const tenant = useTenant();
  const [year, setYear] = useState(new Date().getFullYear());
  const [add, setAdd] = useState(false);
  const [msg, setMsg] = useState('');
  const refresh = () => { for (const k of ['leaves', 'leave-balance']) void qc.invalidateQueries({ queryKey: [k] }); };
  const leaves = useQuery({ queryKey: ['leaves', year], queryFn: () => api<Leave[]>(`/v1/leaves?year=${year}`) });
  const bal = useQuery({ queryKey: ['leave-balance', year], queryFn: () => api<Balance[]>(`/v1/leaves/balance?year=${year}`) });
  const decide = useMutation({ mutationFn: ({ id, status }: { id: string; status: Status }) => post(`/v1/leaves/${id}/decide`, { status }),
    onSuccess: () => { setMsg(''); refresh(); }, onError: (e) => setMsg(errText(e)) });
  const [days, setDays] = useState<string | null>(null);
  const saveDays = useMutation({ mutationFn: () => api('/v1/settings', { method: 'PATCH', body: JSON.stringify({ leave_days: Number(days) }) }),
    onSuccess: () => { setDays(null); void qc.invalidateQueries({ queryKey: ['settings'] }); refresh(); }, onError: (e) => setMsg(errText(e)) });
  const pending = (leaves.data ?? []).filter((l) => l.status === 'pending');
  const noEmployee = !manage && bal.data && bal.data.length === 0;
  return (
    <>
      <div className="toolbar" style={{ marginBottom: 12 }}>
        <button className="btn chip" onClick={() => setYear(year - 1)} aria-label="Oldingi yil">‹</button><b>{year}</b>
        <button className="btn chip" onClick={() => setYear(year + 1)} aria-label="Keyingi yil">›</button>
        <span style={{ flex: 1 }} />
        {can('tenant.manage') && (
          <label className="promo-num">Yillik me'yor
            <input className="input num" inputMode="numeric" value={days ?? String(tenant.data?.settings.leave_days ?? 21)} onChange={(e) => setDays(e.target.value)} aria-label="Yillik ta'til me'yori" /> kun
            {days !== null && <button className="btn btn-ghost" disabled={saveDays.isPending} onClick={() => saveDays.mutate()}>Saqlash</button>}</label>
        )}
        {!noEmployee && <button className="btn btn-primary" onClick={() => setAdd(true)}><Plus size={18} aria-hidden />Ariza</button>}
      </div>
      {noEmployee && <Empty icon={CalendarOff} title="Siz xodimlar ro'yxatiga bog'lanmagansiz">Do'kon egasidan Xodimlar bo'limida sizni foydalanuvchingizga bog'lashni so'rang.</Empty>}
      {msg && <p className="error" role="alert">{msg}</p>}
      {manage && pending.length > 0 && (
        <section className="card bk-day bk-late">
          <h3>Tasdiqlash kutilmoqda — {pending.length} ta</h3>
          {pending.map((l) => (
            <div key={l.id} className="row proj-line">
              <span><b>{l.employee_name}</b> · {KIND[l.kind]} · {dmy(l.from_on)} — {dmy(l.to_on)} ({l.days} kun){l.note ? <small className="muted"> · {l.note}</small> : null}</span>
              <span className="toolbar">
                <button className="btn btn-success" style={{ minHeight: 32 }} disabled={decide.isPending} onClick={() => decide.mutate({ id: l.id, status: 'approved' })}>Tasdiqlash</button>
                <button className="btn btn-ghost" style={{ minHeight: 32 }} disabled={decide.isPending} onClick={() => decide.mutate({ id: l.id, status: 'rejected' })}>Rad etish</button></span>
            </div>
          ))}
        </section>
      )}
      {(bal.data?.length ?? 0) > 0 && (
        <div className="card table-wrap" style={{ marginBottom: 12 }}>
          <table className="table">
            <thead><tr><th>Xodim</th><th className="num">Me'yor</th><th className="num">Ishlatilgan</th><th className="num">Kutilmoqda</th><th className="num">Qoldiq</th></tr></thead>
            <tbody>{bal.data!.map((b) => (
              <tr key={b.employee_id}><td><b>{b.name}</b> <small className="muted">{b.position}</small></td><td className="num">{b.balance.entitled}</td>
                <td className="num">{b.balance.used}</td><td className="num">{b.balance.pending || ''}</td>
                <td className={`num ${b.balance.left < 0 ? 'error' : ''}`}><b>{b.balance.left}</b></td></tr>
            ))}</tbody>
          </table>
        </div>
      )}
      {leaves.data?.length === 0 && !noEmployee && <Empty icon={CalendarOff} title={`${year} yilda ta'til yo'q`}>Yillik ta'til, kasallik varaqasi yoki o'z hisobidan dam olish — ariza bering.</Empty>}
      {(leaves.data ?? []).filter((l) => l.status !== 'pending' || !manage).map((l) => (
        <div key={l.id} className={`row proj-line${l.status === 'cancelled' || l.status === 'rejected' ? ' off' : ''}`}>
          <span><b>{l.employee_name}</b> · {KIND[l.kind]} · {dmy(l.from_on)} — {dmy(l.to_on)} ({l.days} kun)
            <small className="muted">{l.decided_by_name ? ` · ${l.decided_by_name}` : ''}{l.note ? ` · ${l.note}` : ''}</small></span>
          <span className="toolbar"><span className={`badge ${BADGE[l.status]}`}>{STATUS[l.status]}</span>
            {(manage ? ['pending', 'approved'] : ['pending']).includes(l.status) && <button className="btn btn-ghost" style={{ minHeight: 32 }}
              onClick={() => { if (confirm("Ta'til bekor qilinsinmi?")) decide.mutate({ id: l.id, status: 'cancelled' }); }}>Bekor</button>}</span>
        </div>
      ))}
      {add && <AddSheet manage={manage} employees={bal.data ?? []} onClose={() => setAdd(false)} onSaved={() => { setAdd(false); refresh(); }} />}
    </>
  );
}

function AddSheet({ manage, employees, onClose, onSaved }: { manage: boolean; employees: Balance[]; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ employee_id: employees.length === 1 ? employees[0]!.employee_id : '', kind: 'tatil' as Kind, from: '', to: '', note: '', approve: manage });
  const [error, setError] = useState('');
  const save = useMutation({
    mutationFn: () => post('/v1/leaves', { employee_id: f.employee_id, kind: f.kind, from_on: f.from, to_on: f.to, ...(f.note.trim() ? { note: f.note.trim() } : {}), approve: manage && f.approve }),
    onSuccess: onSaved, onError: (e) => setError(errText(e)),
  });
  const days = f.from && f.to && f.to >= f.from ? Math.round((Date.parse(f.to) - Date.parse(f.from)) / 86400000) + 1 : 0;
  const left = employees.find((e) => e.employee_id === f.employee_id)?.balance.left;
  return (
    <div className="sheet" onClick={onClose}>
      <form className="card order-sheet" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>Ta'til arizasi</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        {manage && (
          <div className="field"><label htmlFor="le">Xodim</label>
            <select id="le" className="input" value={f.employee_id} onChange={(e) => setF({ ...f, employee_id: e.target.value })}>
              <option value="">— tanlang —</option>{employees.map((e) => <option key={e.employee_id} value={e.employee_id}>{e.name}</option>)}</select></div>
        )}
        <div className="cats">{(Object.keys(KIND) as Kind[]).map((k) => (
          <button key={k} type="button" className="btn chip" aria-pressed={f.kind === k} onClick={() => setF({ ...f, kind: k })}>{KIND[k]}</button>
        ))}</div>
        <div className="svc-two">
          <div className="field"><label htmlFor="lf">Boshlanishi</label><input id="lf" type="date" className="input" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></div>
          <div className="field"><label htmlFor="lt">Tugashi</label><input id="lt" type="date" className="input" min={f.from || undefined} value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></div>
        </div>
        {days > 0 && <small className={f.kind === 'tatil' && left !== undefined && days > left ? 'error' : 'muted'}>{days} kalendar kun{f.kind === 'tatil' && left !== undefined ? ` · yillik qoldiq: ${left} kun` : ''}</small>}
        <div className="field"><label htmlFor="ln">Izoh</label><input id="ln" className="input" placeholder={f.kind === 'kasal' ? 'Kasallik varaqasi №' : ''} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></div>
        {manage && <label className="lbl-chk"><input type="checkbox" checked={f.approve} onChange={(e) => setF({ ...f, approve: e.target.checked })} /> Darhol tasdiqlash</label>}
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn btn-primary" style={{ width: '100%' }} disabled={save.isPending || !f.employee_id || days === 0}>{save.isPending ? 'Saqlanmoqda…' : 'Yuborish'}</button>
      </form>
    </div>
  );
}
