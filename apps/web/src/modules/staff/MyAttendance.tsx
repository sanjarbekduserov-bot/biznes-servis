import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api } from '../../shared/api/client';
import { markAttendance, startAttendanceSync, useAttendanceQueue } from '../../shared/offline/attendance';
import { isTemporaryError } from '../../shared/offline/sales';
import { time } from './format';
import { AlarmClock, CalendarCheck, Timer } from 'lucide-react';
import { Avatar, Kpi } from '../../shared/ui/kit';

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
  if (q.error && !isTemporaryError(q.error)) return <p className="error">{(q.error as ApiError).message}</p>;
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

  const days = me?.days ?? [];
  const lateN = days.filter((d) => d.late_min > 0).length;
  const minutes = days.reduce((s, d) => s + (d.check_out ? (new Date(d.check_out).getTime() - new Date(d.check_in).getTime()) / 60000 : 0), 0);
  const WD = ['Yakshanba', 'Dushanba', 'Seshanba', 'Chorshanba', 'Payshanba', 'Juma', 'Shanba'];

  return (
    <div className="me-att">
      {me?.employee && (
        <section className="card me-head">
          <Avatar name={me.employee.name} size={52} />
          <span style={{ flex: 1, minWidth: 0 }}><b>{me.employee.name}</b><small>{me.employee.position || 'Xodim'} · ish {me.employee.work_start} da boshlanadi</small></span>
          <Clock />
        </section>
      )}
      <section className={`card me-action ${action === 'in' ? 't-ok' : 't-info'}`}>
        <button className={`btn ${action === 'in' ? 'btn-success' : 'btn-primary'} big-action`} disabled={busy} onClick={() => void press()}>
          {action === 'in' ? 'Keldim' : 'Ketdim'}
        </button>
        {today ? (
          <p className="me-today">Bugun keldingiz <b className="num">{time(today.check_in)}</b>
            {today.late_min > 0 && <span className="pill t-warn">{today.late_min} daq kech</span>}
            {today.check_out && <> · ketdingiz <b className="num">{time(today.check_out)}</b></>}</p>
        ) : <p className="me-today muted">Ishga kelganingizda tugmani bosing. Internet bo'lmasa ham vaqt saqlanadi.</p>}
        {pending.length > 0 && <div className="banner" role="status">Yuborilishi kutilayotgan belgilar: {pending.length}</div>}
        {msg && <p role="status" className="me-msg">{msg}</p>}
      </section>
      <div className="kpis2" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', margin: 0 }}>
        <Kpi icon={CalendarCheck} tone="ok" label="Ishga keldi" value={days.length} hint="oxirgi 31 kun" />
        <Kpi icon={AlarmClock} tone={lateN ? 'warn' : 'ok'} label="Kechikdi" value={lateN} hint="marta" />
        <Kpi icon={Timer} tone="info" label="Ishladi" value={<>{Math.round(minutes / 60)}<small>soat</small></>} />
      </div>
      <section className="card">
        <div className="card-title"><h2>Oxirgi kunlar</h2></div>
        {days.length === 0 && <p className="muted" style={{ margin: 0 }}>Hali yozuv yo'q.</p>}
        <div className="mini-list">
          {days.map((d) => {
            const dt = new Date(`${d.day}T00:00:00`);
            return (
              <div key={d.day} className="me-day">
                <span className={`me-date t-${d.late_min > 0 ? 'warn' : 'ok'}`}><b>{dt.getDate()}</b><small>{WD[dt.getDay()]!.slice(0, 3)}</small></span>
                <span style={{ flex: 1 }}><b className="num">{time(d.check_in)} – {d.check_out ? time(d.check_out) : '…'}</b>
                  <small className="muted" style={{ display: 'block' }}>{WD[dt.getDay()]}</small></span>
                {d.late_min > 0 ? <span className="pill t-warn">{d.late_min} daq kech</span> : <span className="pill t-ok">O'z vaqtida</span>}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}

// Jonli soat (har 15 soniyada yangilanadi)
function Clock() {
  const [now, setNow] = useState(new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 15_000); return () => clearInterval(t); }, []);
  return <span className="me-clock num">{now.toLocaleTimeString('uz-UZ', { hour: '2-digit', minute: '2-digit', hour12: false })}</span>;
}
