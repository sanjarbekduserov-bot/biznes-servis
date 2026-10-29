import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api } from '../../shared/api/client';
import { markAttendance, startAttendanceSync, useAttendanceQueue } from '../../shared/offline/attendance';
import { isNetworkError } from '../../shared/offline/sales';
import { time } from './format';

interface Day { day: string; check_in: string; check_out: string | null; late_min: number }
interface Me { employee: { id: string; name: string; position: string; work_start: string } | null; days: Day[] }

// Davomat (xodimning o'z telefonida): bitta katta tugma — "Keldim" yoki "Ketdim" (TZ 2.0, 2.1).
// Internet bo'lmasa ham bosiladi: vaqt saqlanadi va keyin yuboriladi.
export function MyAttendance() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['attendance-me'], queryFn: () => api<Me>('/v1/attendance/me') });
  const pending = useAttendanceQueue((s) => s.pending);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { startAttendanceSync(); }, []);

  if (q.isLoading) return <div className="card"><div className="skeleton" style={{ height: 120 }} /></div>;
  if (q.error && !isNetworkError(q.error)) return <p className="error">{(q.error as ApiError).message}</p>;
  const me = q.data;
  if (me && !me.employee) {
    return <div className="card"><p>Siz hali xodimlar ro'yxatiga qo'shilmagansiz. Boshqaruvchiga ayting: u sizni "Xodimlar" bo'limida qo'shib, telefoningizni bog'laydi.</p></div>;
  }

  const today = me?.days[0] && me.days[0].day === new Date().toLocaleDateString('sv-SE') ? me.days[0] : null;
  // Oflayn navbatdagi oxirgi belgi ham hisobga olinadi
  const lastQueued = pending.at(-1)?.body.action;
  const inside = lastQueued ? lastQueued === 'in' : Boolean(today && !today.check_out);
  const action: 'in' | 'out' = inside ? 'out' : 'in';

  async function press() {
    setBusy(true); setMsg('');
    try {
      const r = await markAttendance(action);
      setMsg(r.queued ? "Internet yo'q: vaqt saqlandi, keyin yuboriladi" : action === 'in' ? 'Xush kelibsiz!' : "Yaxshi dam oling!");
      if (navigator.vibrate) navigator.vibrate(60);
      void qc.invalidateQueries({ queryKey: ['attendance-me'] });
    } catch (e) {
      setMsg(e instanceof ApiError ? e.message : 'Xato');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ display: 'grid', gap: 16, maxWidth: 520 }}>
      {me?.employee && <p className="muted" style={{ margin: 0 }}>{me.employee.name}{me.employee.position ? ` · ${me.employee.position}` : ''} · ish {me.employee.work_start} da boshlanadi</p>}
      <button className={`btn ${action === 'in' ? 'btn-success' : 'btn-primary'} big-action`} disabled={busy} onClick={() => void press()}>
        {action === 'in' ? 'Keldim' : 'Ketdim'}
      </button>
      {today && (
        <p style={{ margin: 0 }}>Bugun: keldi <strong className="num">{time(today.check_in)}</strong>
          {today.late_min > 0 && <span className="badge badge-warn" style={{ marginLeft: 6 }}>{today.late_min} daq kechikdi</span>}
          {today.check_out && <> · ketdi <strong className="num">{time(today.check_out)}</strong></>}</p>
      )}
      {pending.length > 0 && <div className="banner" role="status">Yuborilishi kutilayotgan belgilar: {pending.length}</div>}
      {msg && <p role="status">{msg}</p>}
      <div className="card">
        <h2 style={{ marginTop: 0, fontSize: 16 }}>Oxirgi kunlar</h2>
        {me?.days.length === 0 && <p className="muted">Hali yozuv yo'q.</p>}
        {me?.days.map((d) => (
          <div key={d.day} className="row" style={{ padding: '6px 0', borderBottom: '1px solid var(--border)' }}>
            <span>{d.day}</span>
            <span className="num">{time(d.check_in)} – {d.check_out ? time(d.check_out) : '…'}
              {d.late_min > 0 && <small className="muted"> · {d.late_min} daq</small>}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
