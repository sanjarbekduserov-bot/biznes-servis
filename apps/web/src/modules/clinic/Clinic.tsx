import { useEffect, useState } from 'react';
import { CalendarDays, ClipboardPlus, Plus, Search, Stethoscope, Users, Wallet, X } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api, post } from '../../shared/api/client';
import { useAuth } from '../../shared/auth';
import { som, somShort } from '../../shared/format';
import { useTenant } from '../../shared/tenant';
import { Empty, Kpi } from '../../shared/ui/kit';

// Klinika (036): kunlik navbat (shifokor bo'yicha), qabul yozuvi (shikoyat, tashxis, retsept), bemor kartasi va tarixi, to'lov.
type Status = 'scheduled' | 'arrived' | 'done' | 'no_show' | 'cancelled';
interface Appt { id: string; start_at: string; end_at: string; status: Status; price: number; paid: number; patient_id: string; patient: string; patient_number: number; phone: string | null; doctor_id: string; doctor: string; service: string }
interface Patient { id: string; number: number; name: string; phone: string | null; birth_date: string | null; gender: 'm' | 'f' | null; last_visit: string | null }
interface PatientFull extends Patient { note: string; visits: { id: string; start_at: string; status: Status; service: string; doctor: string; price: number; paid: number; complaint: string | null; diagnosis: string | null; prescription: string | null }[] }
interface Service { id: string; name: string; price: number; duration_min: number; archived: boolean }
interface Doctor { id: string; name: string; role: string }
interface Stats { today: number; waiting: number; patients: number; revenue_month: number }

const STATUS: Record<Status, string> = { scheduled: 'Kutilmoqda', arrived: 'Keldi', done: "Qabul bo'ldi", no_show: 'Kelmadi', cancelled: 'Bekor' };
const BADGE: Record<Status, string> = { scheduled: 'badge-warn', arrived: 'badge-warn', done: 'badge-ok', no_show: 'badge-bad', cancelled: 'badge-bad' };
const PAY: Record<string, string> = { naqd: 'Naqd', karta: 'Karta', click_payme: 'Click/Payme' };
// Vaqt — klinika soat mintaqasida (qurilmanikida emas). Sahifalar har chizishda sozlamadan o'rnatadi.
let TZ = 'Asia/Tashkent';
const hm = (d: string) => new Date(d).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', timeZone: TZ });
const dmy = (d: string) => new Date(d).toLocaleDateString('ru-RU', { timeZone: TZ });
const age = (b: string | null) => (b ? Math.floor((Date.now() - Date.parse(b)) / (365.25 * 86400000)) : null);
const iso = (d: Date) => d.toLocaleDateString('sv-SE', { timeZone: TZ });
// "2026-10-30" + "10:00" → "2026-10-30T10:00:00+05:00"
function toIso(date: string, time: string): string {
  const name = new Intl.DateTimeFormat('en-US', { timeZone: TZ, timeZoneName: 'longOffset' })
    .formatToParts(new Date(`${date}T12:00:00Z`)).find((p) => p.type === 'timeZoneName')?.value ?? 'GMT';
  return `${date}T${time}:00${name === 'GMT' ? '+00:00' : name.replace('GMT', '')}`;
}
const errText = (e: unknown) => (e instanceof ApiError ? e.message : "Aloqa yo'q");
const useInvalidate = () => {
  const qc = useQueryClient();
  return () => { for (const k of ['cl-stats', 'cl-appts', 'cl-patients', 'cl-patient']) void qc.invalidateQueries({ queryKey: [k] }); };
};

function StatsBar() {
  const s = useQuery({ queryKey: ['cl-stats'], queryFn: () => api<Stats>('/v1/cl/stats'), refetchInterval: 60_000 }).data;
  return (
    <div className="kpis2">
      <Kpi icon={CalendarDays} tone="info" label="Bugungi navbat" value={s?.today ?? '—'} />
      <Kpi icon={Stethoscope} tone={s?.waiting ? 'bad' : 'ok'} label="Kutish zalida" value={s?.waiting ?? '—'} hint="keldi, qabul kutmoqda" />
      <Kpi icon={Users} tone="violet" label="Bemorlar" value={s?.patients ?? '—'} />
      <Kpi icon={Wallet} tone="ok" label="Shu oy tushum" value={s ? somShort(s.revenue_month) : '—'} />
    </div>
  );
}

export function ClAppointments() {
  TZ = useTenant().data?.timezone ?? 'Asia/Tashkent';
  const can = useAuth((s) => s.can);
  const desk = can('clinic.desk') || can('clinic.manage');
  const [day, setDay] = useState(iso(new Date()));
  const [doc, setDoc] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [create, setCreate] = useState(false);
  const doctors = useQuery({ queryKey: ['cl-doctors'], queryFn: () => api<Doctor[]>('/v1/cl/doctors') });
  const list = useQuery({ queryKey: ['cl-appts', day, doc], queryFn: () => api<Appt[]>(`/v1/cl/appointments?day=${day}${doc ? `&doctor_id=${doc}` : ''}`), refetchInterval: 60_000 });
  const shift = (n: number) => setDay(iso(new Date(Date.parse(`${day}T12:00:00`) + n * 86400000)));
  return (
    <>
      <StatsBar />
      <div className="toolbar" style={{ marginBottom: 12 }}>
        <button className="btn chip" onClick={() => shift(-1)} aria-label="Oldingi kun">‹</button>
        <input type="date" className="input" style={{ maxWidth: 170 }} value={day} onChange={(e) => e.target.value && setDay(e.target.value)} aria-label="Kun" />
        <button className="btn chip" onClick={() => shift(1)} aria-label="Keyingi kun">›</button>
        {desk && <select className="input" style={{ maxWidth: 200 }} value={doc} onChange={(e) => setDoc(e.target.value)} aria-label="Shifokor">
          <option value="">Barcha shifokorlar</option>{doctors.data?.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>}
        <span style={{ flex: 1 }} />
        {desk && <button className="btn btn-primary" onClick={() => setCreate(true)}><Plus size={18} aria-hidden />Navbat</button>}
      </div>
      {list.data?.length === 0 && <Empty icon={CalendarDays} title="Bu kunga navbat yo'q">{desk ? '"Navbat" tugmasi: bemor, shifokor, xizmat va vaqt.' : 'Sizga bu kunga bemor yozilmagan.'}</Empty>}
      {list.data?.map((a) => (
        <button key={a.id} className={`card hd-row${a.status === 'arrived' ? ' late' : ''}`} onClick={() => setOpen(a.id)}>
          <span className="row"><b className="num">{hm(a.start_at)}</b><b style={{ flex: 1, marginLeft: 10 }}>{a.patient} <small className="muted">№{a.patient_number}</small></b>
            <span className={`badge ${BADGE[a.status]}`}>{STATUS[a.status]}</span></span>
          <small className="muted">{a.service} · {a.doctor} · {som(a.price)}{a.paid < a.price && a.status !== 'cancelled' && a.status !== 'no_show' ? ` · to'lanmagan ${som(a.price - a.paid)}` : ''}</small>
        </button>
      ))}
      {open && <ApptSheet id={open} list={list.data ?? []} onClose={() => setOpen(null)} />}
      {create && <BookSheet day={day} doctors={doctors.data ?? []} onClose={() => setCreate(false)} />}
    </>
  );
}

function ApptSheet({ id, list, onClose }: { id: string; list: Appt[]; onClose: () => void }) {
  const can = useAuth((s) => s.can);
  const me = useAuth((s) => s.user);
  const refresh = useInvalidate();
  const a = list.find((x) => x.id === id);
  const desk = can('clinic.desk') || can('clinic.manage');
  const writer = can('clinic.manage') || (can('clinic.doctor') && a?.doctor_id === me?.id);
  const patient = useQuery({ queryKey: ['cl-patient', a?.patient_id], enabled: Boolean(a), queryFn: () => api<PatientFull>(`/v1/cl/patients/${a!.patient_id}`) });
  const cur = patient.data?.visits.find((v) => v.id === id);
  const [rec, setRec] = useState({ complaint: '', diagnosis: '', prescription: '' });
  useEffect(() => { if (cur) setRec({ complaint: cur.complaint ?? '', diagnosis: cur.diagnosis ?? '', prescription: cur.prescription ?? '' }); }, [cur?.id]);   // eslint-disable-line react-hooks/exhaustive-deps
  const [pay, setPay] = useState('naqd');
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [msg, setMsg] = useState('');
  useEffect(() => { setKey(crypto.randomUUID()); }, [pay]);
  const status = useMutation({ mutationFn: (b: object) => post(`/v1/cl/appointments/${id}/status`, b), onSuccess: () => { setMsg(''); refresh(); }, onError: (e) => setMsg(errText(e)) });
  const payM = useMutation({ mutationFn: () => post(`/v1/cl/appointments/${id}/payments`, { payment_type: pay }, key), onSuccess: () => { setMsg(''); refresh(); }, onError: (e) => setMsg(errText(e)) });
  if (!a) return null;
  const p = patient.data;
  return (
    <div className="sheet" onClick={onClose}>
      <div className="card order-sheet proj-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>{hm(a.start_at)} · {a.patient}</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        <small className="muted">{STATUS[a.status]} · {a.service} · {a.doctor}{p ? ` · ${p.gender === 'f' ? 'ayol' : p.gender === 'm' ? 'erkak' : ''}${age(p.birth_date) !== null ? `, ${age(p.birth_date)} yosh` : ''}` : ''}
          {a.phone && <> · <a href={`tel:${a.phone}`}>{a.phone}</a></>}</small>
        {p?.note && <small className="error" style={{ display: 'block' }}>Diqqat: {p.note}</small>}
        <div className="cats">
          {desk && a.status === 'scheduled' && <button className="btn btn-success" onClick={() => status.mutate({ status: 'arrived' })}>Keldi</button>}
          {desk && a.status === 'scheduled' && <button className="btn btn-ghost" onClick={() => status.mutate({ status: 'no_show' })}>Kelmadi</button>}
          {(desk || writer) && ['scheduled', 'arrived'].includes(a.status) && <button className="btn btn-ghost" onClick={() => { if (confirm('Navbat bekor qilinsinmi?')) status.mutate({ status: 'cancelled' }); }}>Bekor</button>}
        </div>
        {writer && ['scheduled', 'arrived', 'done'].includes(a.status) && (
          <form className="proj-costform" onSubmit={(e) => { e.preventDefault(); status.mutate({ status: 'done', ...rec }); }}>
            <b><ClipboardPlus size={16} aria-hidden /> Qabul yozuvi</b>
            <textarea className="input" rows={2} placeholder="Shikoyat" value={rec.complaint} onChange={(e) => setRec({ ...rec, complaint: e.target.value })} aria-label="Shikoyat" />
            <textarea className="input" rows={2} placeholder="Tashxis" value={rec.diagnosis} onChange={(e) => setRec({ ...rec, diagnosis: e.target.value })} aria-label="Tashxis" />
            <textarea className="input" rows={3} placeholder="Tavsiya va retsept" value={rec.prescription} onChange={(e) => setRec({ ...rec, prescription: e.target.value })} aria-label="Retsept" />
            <button className="btn btn-primary" disabled={status.isPending}>{a.status === 'done' ? 'Yozuvni saqlash' : 'Qabulni yakunlash'}</button>
          </form>
        )}
        {desk && a.paid < a.price && !['cancelled', 'no_show'].includes(a.status) && (
          <div className="proj-costform">
            <div className="pays">{Object.entries(PAY).map(([k, v]) => <button key={k} type="button" className="btn chip" aria-pressed={pay === k} onClick={() => setPay(k)}>{v}</button>)}</div>
            <button className="btn btn-success" disabled={payM.isPending} onClick={() => payM.mutate()}>To'lov: {som(a.price - a.paid)}</button>
          </div>
        )}
        {a.price > 0 && a.paid >= a.price && <div className="row proj-line"><span>To'langan</span><b className="num">{som(a.paid)}</b></div>}
        {msg && <p className="error" role="alert">{msg}</p>}
        {p && p.visits.filter((v) => v.id !== id && v.status === 'done').length > 0 && (
          <details open={writer}><summary className="muted">Oldingi qabullar</summary>
            {p.visits.filter((v) => v.id !== id && v.status === 'done').map((v) => (
              <div key={v.id} className="hd-comment"><small className="muted">{dmy(v.start_at)} · {v.service} · {v.doctor}</small>
                {v.diagnosis !== null ? <span>{v.diagnosis || '—'}{v.prescription ? <small className="muted"> · {v.prescription}</small> : null}</span> : <small className="muted">tibbiy yozuv shifokorda</small>}</div>
            ))}
          </details>
        )}
      </div>
    </div>
  );
}

function BookSheet({ day, doctors, onClose }: { day: string; doctors: Doctor[]; onClose: () => void }) {
  const refresh = useInvalidate();
  const services = useQuery({ queryKey: ['cl-services'], queryFn: () => api<Service[]>('/v1/cl/services') });
  const [q, setQ] = useState('');
  const found = useQuery({ queryKey: ['cl-patients', q], enabled: q.trim().length >= 2, queryFn: () => api<Patient[]>(`/v1/cl/patients?q=${encodeURIComponent(q.trim())}`) });
  const [pt, setPt] = useState<{ id?: string; name: string; phone: string } | null>(null);
  const [f, setF] = useState({ doctor_id: doctors[0]?.id ?? '', service_id: '', time: '10:00' });
  const [error, setError] = useState('');
  const save = useMutation({
    mutationFn: async () => {
      const pid = pt!.id ?? (await post<{ id: string }>('/v1/cl/patients', { name: pt!.name.trim(), phone: /^\+998\d{9}$/.test(pt!.phone) ? pt!.phone : '' })).id;
      return post('/v1/cl/appointments', { patient_id: pid, doctor_id: f.doctor_id, service_id: f.service_id, start_at: toIso(day, f.time) });
    },
    onSuccess: () => { refresh(); onClose(); }, onError: (e) => setError(errText(e)),
  });
  const active = (services.data ?? []).filter((s) => !s.archived);
  return (
    <div className="sheet" onClick={onClose}>
      <form className="card order-sheet" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>Navbat · {new Date(`${day}T12:00:00`).toLocaleDateString('ru-RU')}</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        {!pt ? (
          <>
            <label className="search"><Search size={17} aria-hidden /><input className="input" placeholder="Bemor: ism, telefon yoki karta raqami" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Bemor qidirish" /></label>
            <div className="cats">{found.data?.map((p) => <button key={p.id} type="button" className="btn chip" onClick={() => setPt({ id: p.id, name: p.name, phone: p.phone ?? '' })}>{p.name} <small className="muted">№{p.number}</small></button>)}
              {q.trim().length >= 2 && <button type="button" className="btn chip" onClick={() => setPt({ name: q.trim(), phone: '+998' })}><Plus size={14} aria-hidden /> Yangi bemor: {q.trim()}</button>}</div>
          </>
        ) : (
          <div className="row"><span><b>{pt.name}</b>{!pt.id && <small className="muted"> · yangi bemor</small>}</span>
            {!pt.id && <input className="input num" style={{ maxWidth: 160 }} inputMode="tel" value={pt.phone} onChange={(e) => setPt({ ...pt, phone: e.target.value })} aria-label="Telefon" />}
            <button type="button" className="btn btn-ghost btn-icon" aria-label="Boshqa bemor" onClick={() => setPt(null)}><X size={16} /></button></div>
        )}
        <div className="svc-two">
          <div className="field"><label htmlFor="cd">Shifokor</label>
            <select id="cd" className="input" value={f.doctor_id} onChange={(e) => setF({ ...f, doctor_id: e.target.value })}>{doctors.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></div>
          <div className="field"><label htmlFor="ct">Vaqt</label><input id="ct" type="time" className="input" step={300} value={f.time} onChange={(e) => setF({ ...f, time: e.target.value })} /></div>
        </div>
        <div className="field"><span>Xizmat</span><div className="cats">{active.map((s) => (
          <button key={s.id} type="button" className="btn chip" aria-pressed={f.service_id === s.id} onClick={() => setF({ ...f, service_id: s.id })}>{s.name} · {som(s.price)} · {s.duration_min} daq</button>
        ))}</div>{active.length === 0 && <small className="muted">Avval "Bemorlar → Xizmatlar"da xizmat qo'shing.</small>}</div>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn btn-primary" style={{ width: '100%' }} disabled={save.isPending || !pt || !f.doctor_id || !f.service_id}>{save.isPending ? 'Saqlanmoqda…' : 'Yozish'}</button>
      </form>
    </div>
  );
}

export function ClPatients() {
  TZ = useTenant().data?.timezone ?? 'Asia/Tashkent';
  const manage = useAuth((s) => s.can)('clinic.manage');
  const refresh = useInvalidate();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const list = useQuery({ queryKey: ['cl-patients', q], queryFn: () => api<Patient[]>(`/v1/cl/patients${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ''}`) });
  const services = useQuery({ queryKey: ['cl-services'], queryFn: () => api<Service[]>('/v1/cl/services') });
  const [sf, setSf] = useState({ name: '', price: '', dur: '30' });
  const addSvc = useMutation({ mutationFn: () => post('/v1/cl/services', { name: sf.name.trim(), price: Math.round(Number(sf.price.replace(/\s/g, ''))), duration_min: Math.round(Number(sf.dur)) }),
    onSuccess: () => { setSf({ name: '', price: '', dur: '30' }); void services.refetch(); refresh(); } });
  return (
    <>
      <StatsBar />
      <label className="search" style={{ marginBottom: 12, display: 'flex' }}><Search size={17} aria-hidden />
        <input className="input" placeholder="Bemor: ism, telefon yoki karta raqami" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Bemor qidirish" /></label>
      {list.data?.length === 0 && <Empty icon={Users} title="Bemor topilmadi">Bemor navbatga yozilganda kartasi o'zi ochiladi.</Empty>}
      {list.data?.map((p) => (
        <button key={p.id} className="card hd-row" onClick={() => setOpen(p.id)}>
          <span className="row"><b>№{p.number} · {p.name}</b><small className="muted">{age(p.birth_date) !== null ? `${age(p.birth_date)} yosh` : ''}</small></span>
          <small className="muted">{[p.phone, p.last_visit && `oxirgi qabul ${dmy(p.last_visit)}`].filter(Boolean).join(' · ') || '—'}</small>
        </button>
      ))}
      <h4 className="bk-h">Xizmatlar va narxlar</h4>
      {services.data?.map((s) => <div key={s.id} className={`row proj-line${s.archived ? ' off' : ''}`}><span>{s.name} <small className="muted">{s.duration_min} daqiqa</small></span><b className="num">{som(s.price)}</b></div>)}
      {manage && (
        <form className="proj-add" style={{ marginTop: 8 }} onSubmit={(e) => { e.preventDefault(); addSvc.mutate(); }}>
          <input className="input" placeholder="Xizmat: Terapevt ko'rigi" value={sf.name} onChange={(e) => setSf({ ...sf, name: e.target.value })} aria-label="Xizmat nomi" />
          <input className="input num" style={{ maxWidth: 130 }} inputMode="numeric" placeholder="Narx" value={sf.price} onChange={(e) => setSf({ ...sf, price: e.target.value })} aria-label="Narx" />
          <input className="input num" style={{ maxWidth: 90 }} inputMode="numeric" placeholder="Daqiqa" value={sf.dur} onChange={(e) => setSf({ ...sf, dur: e.target.value })} aria-label="Davomiyligi" />
          <button className="btn btn-primary" disabled={addSvc.isPending || !sf.name.trim() || sf.price === ''}><Plus size={17} aria-hidden />Qo'shish</button>
        </form>
      )}
      {open && <PatientSheet id={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function PatientSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const refresh = useInvalidate();
  const q = useQuery({ queryKey: ['cl-patient', id], queryFn: () => api<PatientFull>(`/v1/cl/patients/${id}`) });
  const p = q.data;
  const [f, setF] = useState<{ phone: string; birth_date: string; gender: string; note: string } | null>(null);
  useEffect(() => { if (p) setF({ phone: p.phone ?? '+998', birth_date: p.birth_date ?? '', gender: p.gender ?? '', note: p.note }); }, [p?.id]);   // eslint-disable-line react-hooks/exhaustive-deps
  const save = useMutation({ mutationFn: () => api(`/v1/cl/patients/${id}`, { method: 'PATCH', body: JSON.stringify({
    phone: /^\+998\d{9}$/.test(f!.phone) ? f!.phone : '', birth_date: f!.birth_date || null, gender: f!.gender || null, note: f!.note.trim() }) }), onSuccess: refresh });
  return (
    <div className="sheet" onClick={onClose}>
      <div className="card order-sheet proj-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>{p ? `№${p.number} · ${p.name}` : '…'}</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        {p && f && (
          <>
            <form className="proj-costform" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
              <div className="proj-add">
                <input className="input num" style={{ maxWidth: 160 }} inputMode="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} aria-label="Telefon" />
                <input type="date" className="input" style={{ maxWidth: 170 }} value={f.birth_date} onChange={(e) => setF({ ...f, birth_date: e.target.value })} aria-label="Tug'ilgan sana" />
                <select className="input" style={{ maxWidth: 110 }} value={f.gender} onChange={(e) => setF({ ...f, gender: e.target.value })} aria-label="Jinsi"><option value="">Jinsi</option><option value="m">Erkak</option><option value="f">Ayol</option></select>
              </div>
              <input className="input" placeholder="Allergiya, surunkali kasalliklar" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} aria-label="Izoh" />
              <button className="btn" disabled={save.isPending}>Saqlash</button>
            </form>
            <h4 className="bk-h">Qabullar tarixi</h4>
            {p.visits.length === 0 && <small className="muted">Qabul yo'q.</small>}
            {p.visits.map((v) => (
              <div key={v.id} className="hd-comment">
                <small className="muted">{dmy(v.start_at)} {hm(v.start_at)} · {v.service} · {v.doctor} · {STATUS[v.status]} · {som(v.price)}{v.paid < v.price && v.status === 'done' ? ` · qarz ${som(v.price - v.paid)}` : ''}</small>
                {v.diagnosis !== null ? (v.diagnosis || v.complaint || v.prescription) && <span>{[v.complaint && `Shikoyat: ${v.complaint}`, v.diagnosis && `Tashxis: ${v.diagnosis}`, v.prescription && `Retsept: ${v.prescription}`].filter(Boolean).join(' · ')}</span>
                  : v.status === 'done' && <small className="muted">tibbiy yozuv shifokorda</small>}
              </div>
            ))}
          </>
        )}
      </div>
    </div>
  );
}
