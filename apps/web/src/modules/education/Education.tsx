import { useEffect, useState } from 'react';
import { AlarmClock, BookOpen, GraduationCap, Phone, Plus, Search, Users, Wallet, X } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api, post } from '../../shared/api/client';
import { useAuth } from '../../shared/auth';
import { phoneFmt, som, somShort } from '../../shared/format';
import { Avatar, Empty, Kpi, Tabs } from '../../shared/ui/kit';

// O'quv markazi (020): guruhlar va davomat jurnali (o'qituvchi), o'quvchilar, oylik to'lov va qarzdorlar (kassir, boshqaruv).
interface Group {
  id: string; name: string; subject: string; teacher_id: string | null; teacher_name: string | null; fee: number; days: number[];
  start_time: string | null; room: string; archived: boolean; today: boolean; students: number;
}
type Mark = 'present' | 'absent' | 'late';
interface JournalRow { student_id: string; name: string; phone: string; parent_phone: string; discount_pct: number; status: Mark | null; balance: number | null; absent_30: number }
interface Student {
  id: string; name: string; phone: string; parent_name: string; parent_phone: string; note: string; archived: boolean; balance: number;
  groups: { id: string; name: string; discount_pct: number }[];
}
interface StudentFull extends Omit<Student, 'groups'> {
  charged: number;
  enrollments: { group_id: string; name: string; fee: number; discount_pct: number; joined_on: string; left_on: string | null; present: number; absent: number }[];
  payments: { id: string; month: string; amount: number; payment_type: string; note: string; created_at: string; cancelled: boolean; group_name: string | null }[];
}
interface Stats { students: number; groups: number; paid_month: number; paid_for_month: number; charged_month: number; debt: number; debtors: number }
interface PaymentRow { id: string; month: string; amount: number; payment_type: string; created_at: string; cancelled: boolean; student_id: string; student_name: string; group_name: string | null; user_name: string }

const DAYS = ['Du', 'Se', 'Ch', 'Pa', 'Ju', 'Sh', 'Ya'];
const MONTHS = ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'];
const PAY: Record<string, string> = { naqd: 'Naqd', karta: 'Karta', click_payme: 'Click/Payme' };
const MARK: Record<Mark, string> = { present: 'Keldi', late: 'Kechikdi', absent: 'Kelmadi' };
const dmy = (d: string) => d.slice(0, 10).split('-').reverse().join('.');
const monthName = (d: string) => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;
const num = (s: string) => Number(s.replace(/\s/g, '').replace(',', '.'));
const localDay = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
const errText = (e: unknown) => (e instanceof ApiError ? e.message : "Aloqa yo'q");
const useInvalidate = () => {
  const qc = useQueryClient();
  return () => { for (const k of ['edu-groups', 'edu-journal', 'edu-students', 'edu-student', 'edu-stats', 'edu-payments']) void qc.invalidateQueries({ queryKey: [k] }); };
};

// ================================================================ guruhlar va jurnal
export function EduGroups() {
  const can = useAuth((s) => s.can);
  const manage = can('education.manage');
  const [archived, setArchived] = useState(false);
  const [open, setOpen] = useState<Group | null>(null);
  const [edit, setEdit] = useState<Group | 'new' | null>(null);
  const q = useQuery({ queryKey: ['edu-groups', archived], queryFn: () => api<Group[]>(`/v1/edu/groups${archived ? '?archived=1' : ''}`) });
  const list = q.data ?? [];
  return (
    <>
      <div className="toolbar" style={{ marginBottom: 12 }}>
        <span className="muted" style={{ flex: 1 }}>Bugun dars: <b className="num">{list.filter((g) => g.today).length}</b> guruh</span>
        {manage && <button className={`btn chip`} aria-pressed={archived} onClick={() => setArchived(!archived)}>Arxiv</button>}
        {manage && <button className="btn btn-primary" onClick={() => setEdit('new')}><Plus size={18} aria-hidden />Guruh</button>}
      </div>
      {q.data && list.length === 0 && (
        <Empty icon={BookOpen} title={archived ? "Arxivda guruh yo'q" : "Guruh yo'q"}>
          {manage ? "\"Guruh\" tugmasi: nomi, o'qituvchi, dars kunlari va oylik narxini yozing." : "Sizga hali guruh biriktirilmagan."}
        </Empty>
      )}
      <div className="edu-groups">
        {list.map((g) => (
          <button key={g.id} className={`card edu-group${g.today ? ' today' : ''}`} onClick={() => setOpen(g)}>
            <span className="row"><b>{g.name}</b>{g.today && <span className="badge badge-ok">bugun dars</span>}</span>
            <small className="muted">{[g.subject, g.teacher_name].filter(Boolean).join(' · ') || "o'qituvchi tanlanmagan"}</small>
            <span className="edu-days">{DAYS.map((d, i) => <i key={d} className={g.days.includes(i + 1) ? 'on' : ''}>{d}</i>)}
              {g.start_time && <small className="num">{g.start_time}</small>}{g.room && <small className="muted">{g.room}</small>}</span>
            <span className="row"><span className="muted"><Users size={14} aria-hidden /> <b className="num">{g.students}</b> o'quvchi</span>
              {manage && <span className="num">{som(g.fee)} / oy</span>}</span>
          </button>
        ))}
      </div>
      {open && <Journal group={open} onClose={() => setOpen(null)} onEdit={manage ? () => { setEdit(open); setOpen(null); } : undefined} />}
      {edit && <GroupSheet group={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
    </>
  );
}

function Journal({ group, onClose, onEdit }: { group: Group; onClose: () => void; onEdit?: () => void }) {
  const can = useAuth((s) => s.can);
  const manage = can('education.manage');
  const refresh = useInvalidate();
  const [day, setDay] = useState(localDay());
  const [marks, setMarks] = useState<Record<string, Mark>>({});
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  const j = useQuery({ queryKey: ['edu-journal', group.id, day], queryFn: () => api<JournalRow[]>(`/v1/edu/groups/${group.id}/journal?day=${day}`) });
  useEffect(() => { setMarks({}); setMsg(''); }, [day]);
  const rows = j.data ?? [];
  const markOf = (r: JournalRow): Mark | null => marks[r.student_id] ?? r.status;
  const save = useMutation({
    mutationFn: () => post(`/v1/edu/groups/${group.id}/attendance`, {
      day, items: rows.map((r) => ({ student_id: r.student_id, status: markOf(r) ?? 'present' })),
    }),
    onSuccess: () => { refresh(); setMarks({}); setMsg('Saqlandi'); setError(''); }, onError: (e) => setError(errText(e)),
  });
  const unenroll = useMutation({
    mutationFn: (sid: string) => post(`/v1/edu/groups/${group.id}/unenroll`, { student_id: sid }),
    onSuccess: refresh, onError: (e) => setError(errText(e)),
  });
  const counts = rows.reduce((a, r) => { const m = markOf(r); if (m) a[m]++; return a; }, { present: 0, late: 0, absent: 0 } as Record<Mark, number>);
  const unmarked = rows.filter((r) => !markOf(r)).length;
  return (
    <div className="sheet" onClick={onClose}>
      <div className="card order-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>{group.name}</h2>
          <span className="toolbar">{onEdit && <button className="btn btn-ghost" onClick={onEdit}>Tahrirlash</button>}
            <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></span></div>
        <div className="row" style={{ gap: 8 }}>
          <input type="date" className="input" style={{ maxWidth: 180 }} value={day} max={localDay()} onChange={(e) => e.target.value && setDay(e.target.value)} aria-label="Dars kuni" />
          <small className="muted">Keldi {counts.present} · kechikdi {counts.late} · kelmadi {counts.absent}{unmarked ? ` · belgilanmagan ${unmarked}` : ''}</small>
        </div>
        {j.data && rows.length === 0 && <p className="muted">Bu kunda guruhda o'quvchi yo'q.</p>}
        <div className="edu-journal">
          {rows.map((r) => {
            const m = markOf(r);
            return (
              <div key={r.student_id} className="edu-jrow">
                <Avatar name={r.name} size={34} />
                <span className="who"><b>{r.name}</b>
                  <small className="muted">{r.absent_30 ? `30 kunda ${r.absent_30} marta kelmagan` : ''}
                    {r.balance !== null && r.balance > 0 ? <span className="error">{r.absent_30 ? ' · ' : ''}qarz {somShort(r.balance)}</span> : null}</small></span>
                <span className="seg" role="group" aria-label={`${r.name} davomati`}>
                  {(['present', 'late', 'absent'] as Mark[]).map((k) => (
                    <button key={k} type="button" className={`btn chip m-${k}`} aria-pressed={m === k}
                      onClick={() => { setMarks({ ...marks, [r.student_id]: k }); setMsg(''); }}>{MARK[k]}</button>
                  ))}
                </span>
                {manage && <button type="button" className="btn btn-ghost btn-icon" aria-label={`${r.name} ni guruhdan chiqarish`} title="Guruhdan chiqarish"
                  onClick={() => { if (confirm(`${r.name} guruhdan chiqarilsinmi? Keyingi oydan to'lov hisoblanmaydi.`)) unenroll.mutate(r.student_id); }}><X size={16} /></button>}
              </div>
            );
          })}
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        {msg && <p className="muted" role="status">{msg}</p>}
        <div className="toolbar">
          {rows.length > 0 && <button className="btn btn-primary" disabled={save.isPending} onClick={() => save.mutate()}>
            {save.isPending ? 'Saqlanmoqda…' : unmarked ? `Saqlash (belgilanmaganlar — "keldi")` : 'Saqlash'}</button>}
          {manage && <button className="btn" onClick={() => setAdding(true)}><Plus size={17} aria-hidden />O'quvchi</button>}
        </div>
        {adding && <AddStudent group={group} onClose={() => setAdding(false)} />}
      </div>
    </div>
  );
}

// Guruhga o'quvchi: mavjudidan qidirish yoki yangi
function AddStudent({ group, onClose }: { group: Group; onClose: () => void }) {
  const refresh = useInvalidate();
  const [q, setQ] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [parent, setParent] = useState('');
  const [disc, setDisc] = useState('');
  const [error, setError] = useState('');
  const found = useQuery({ queryKey: ['edu-students', 'find', q], enabled: q.trim().length >= 2,
    queryFn: () => api<Student[]>(`/v1/edu/students?q=${encodeURIComponent(q.trim())}`) });
  const discount = disc ? Math.min(100, Math.max(0, Math.round(num(disc)))) : undefined;
  const enroll = useMutation({
    mutationFn: (sid: string) => post(`/v1/edu/groups/${group.id}/enroll`, { student_id: sid, ...(discount !== undefined ? { discount_pct: discount } : {}) }),
    onSuccess: () => { refresh(); onClose(); }, onError: (e) => setError(errText(e)),
  });
  const create = useMutation({
    mutationFn: () => post('/v1/edu/students', { name: name.trim(), phone: phone.trim(), parent_phone: parent.trim(), group_id: group.id,
      ...(discount !== undefined ? { discount_pct: discount } : {}) }),
    onSuccess: () => { refresh(); onClose(); }, onError: (e) => setError(errText(e)),
  });
  return (
    <div className="edu-add">
      <div className="row"><b>{group.name}: o'quvchi qo'shish</b><button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={18} /></button></div>
      <div className="field"><label htmlFor="ed">Chegirma, % (ixtiyoriy)</label><input id="ed" className="input num" inputMode="numeric" placeholder="0" value={disc} onChange={(e) => setDisc(e.target.value)} /></div>
      <label className="search"><Search size={17} aria-hidden />
        <input className="input" placeholder="Mavjud o'quvchi: ism yoki telefon" value={q} onChange={(e) => setQ(e.target.value)} aria-label="O'quvchi qidirish" /></label>
      {q.trim().length >= 2 && (
        <div className="cats" style={{ margin: '6px 0' }}>
          {found.data?.filter((s) => !s.groups.some((g) => g.id === group.id)).map((s) => (
            <button key={s.id} type="button" className="btn chip" onClick={() => enroll.mutate(s.id)}>{s.name} <small className="muted">{phoneFmt(s.phone)}</small></button>
          ))}
          {found.data?.length === 0 && <small className="muted">Topilmadi — pastda yangi o'quvchi yozing.</small>}
        </div>
      )}
      <form onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
        <div className="svc-two">
          <div className="field"><label htmlFor="en">Yangi o'quvchi: ism familiya</label><input id="en" className="input" required value={name} onChange={(e) => setName(e.target.value)} /></div>
          <div className="field"><label htmlFor="ep">Telefon</label><input id="ep" className="input num" inputMode="tel" placeholder="+998" value={phone} onChange={(e) => setPhone(e.target.value)} /></div>
        </div>
        <div className="field"><label htmlFor="epp">Ota-ona telefoni</label><input id="epp" className="input num" inputMode="tel" placeholder="+998" value={parent} onChange={(e) => setParent(e.target.value)} /></div>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn btn-primary" disabled={create.isPending || !name.trim()}>{create.isPending ? 'Saqlanmoqda…' : 'Qo\'shish'}</button>
      </form>
    </div>
  );
}

function GroupSheet({ group, onClose }: { group: Group | null; onClose: () => void }) {
  const refresh = useInvalidate();
  const users = useQuery({ queryKey: ['users'], queryFn: () => api<{ id: string; name: string; role: string; status: string }[]>('/v1/users') });
  const [name, setName] = useState(group?.name ?? '');
  const [subject, setSubject] = useState(group?.subject ?? '');
  const [teacher, setTeacher] = useState(group?.teacher_id ?? '');
  const [fee, setFee] = useState(group ? String(group.fee) : '');
  const [days, setDays] = useState<number[]>(group?.days ?? []);
  const [time, setTime] = useState(group?.start_time ?? '');
  const [room, setRoom] = useState(group?.room ?? '');
  const [error, setError] = useState('');
  const save = useMutation({
    mutationFn: (extra: { archived?: boolean } = {}) => {
      const body = { name: name.trim(), subject: subject.trim(), teacher_id: teacher || null, fee: Math.round(num(fee) || 0), days,
        start_time: time || null, room: room.trim(), ...extra };
      return group ? api(`/v1/edu/groups/${group.id}`, { method: 'PATCH', body: JSON.stringify(body) }) : post('/v1/edu/groups', body);
    },
    onSuccess: () => { refresh(); onClose(); }, onError: (e) => setError(errText(e)),
  });
  const teachers = (users.data ?? []).filter((u) => u.status === 'active');
  return (
    <div className="sheet" onClick={onClose}>
      <form className="card order-sheet" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); save.mutate({}); }}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>{group ? 'Guruhni tahrirlash' : 'Yangi guruh'}</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        <div className="svc-two">
          <div className="field"><label htmlFor="gn">Guruh nomi</label><input id="gn" className="input" required placeholder="Ingliz tili A1 (tushdan keyin)" value={name} onChange={(e) => setName(e.target.value)} /></div>
          <div className="field"><label htmlFor="gs">Fan</label><input id="gs" className="input" placeholder="Ingliz tili" value={subject} onChange={(e) => setSubject(e.target.value)} /></div>
        </div>
        <div className="svc-two">
          <div className="field"><label htmlFor="gt">O'qituvchi</label>
            <select id="gt" className="input" value={teacher} onChange={(e) => setTeacher(e.target.value)}>
              <option value="">— tanlanmagan —</option>
              {teachers.map((u) => <option key={u.id} value={u.id}>{u.name}{u.role === 'teacher' ? '' : ` (${u.role})`}</option>)}
            </select>
            <small className="muted">O'qituvchini Sozlamalar → Foydalanuvchilar'da "O'qituvchi" roli bilan qo'shing.</small></div>
          <div className="field"><label htmlFor="gf">Oylik narx, so'm</label><input id="gf" className="input num" inputMode="numeric" required value={fee} onChange={(e) => setFee(e.target.value)} /></div>
        </div>
        <div className="field"><span className="muted" style={{ fontSize: 13 }}>Dars kunlari</span>
          <div className="cats">{DAYS.map((d, i) => (
            <button key={d} type="button" className="btn chip" aria-pressed={days.includes(i + 1)}
              onClick={() => setDays(days.includes(i + 1) ? days.filter((x) => x !== i + 1) : [...days, i + 1].sort())}>{d}</button>
          ))}</div></div>
        <div className="svc-two">
          <div className="field"><label htmlFor="gtm">Boshlanish vaqti</label><input id="gtm" type="time" className="input" value={time} onChange={(e) => setTime(e.target.value)} /></div>
          <div className="field"><label htmlFor="gr">Xona</label><input id="gr" className="input" placeholder="2-xona" value={room} onChange={(e) => setRoom(e.target.value)} /></div>
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="toolbar">
          <button className="btn btn-primary" disabled={save.isPending}>{save.isPending ? 'Saqlanmoqda…' : 'Saqlash'}</button>
          {group && <button type="button" className="btn btn-ghost" onClick={() => save.mutate({ archived: !group.archived })}>{group.archived ? 'Arxivdan qaytarish' : 'Arxivga'}</button>}
        </div>
      </form>
    </div>
  );
}

// ================================================================ o'quvchilar va to'lovlar
export function EduStudents() {
  const can = useAuth((s) => s.can);
  const manage = can('education.manage');
  const [tab, setTab] = useState<'all' | 'debt' | 'pays'>(location.hash.includes('debt=1') ? 'debt' : 'all');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [paying, setPaying] = useState<{ id: string; name: string; balance: number } | null>(null);
  const [adding, setAdding] = useState(false);
  const stats = useQuery({ queryKey: ['edu-stats'], enabled: manage, queryFn: () => api<Stats>('/v1/edu/stats') });
  const list = useQuery({ queryKey: ['edu-students', tab, q], enabled: tab !== 'pays',
    queryFn: () => api<Student[]>(`/v1/edu/students?${new URLSearchParams({ ...(tab === 'debt' ? { debt: '1' } : {}), ...(q.trim() ? { q: q.trim() } : {}) })}`) });
  const st = stats.data;
  return (
    <>
      {manage && (
        <div className="kpis2">
          <Kpi icon={GraduationCap} tone="info" label="O'quvchilar" value={st?.students ?? '—'} hint={st ? `${st.groups} ta guruh` : undefined} />
          <Kpi icon={Wallet} tone="ok" label="Shu oy to'landi" value={st ? somShort(st.paid_month) : '—'} hint="kassaga tushgan (har qanday oy uchun)" />
          <Kpi icon={AlarmClock} tone={st?.debt ? 'bad' : 'ok'} label="Qarz" value={st ? somShort(st.debt) : '—'} hint={st ? `${st.debtors} ta qarzdor` : undefined}
            onClick={() => setTab('debt')} />
          <Kpi icon={BookOpen} tone="violet" label="Yig'ilish" value={st && st.charged_month ? `${Math.min(100, Math.round((st.paid_for_month / st.charged_month) * 100))}%` : '—'} hint="shu oy uchun: to'langan / hisoblangan" />
        </div>
      )}
      <div className="toolbar" style={{ marginBottom: 10 }}>
        <Tabs value={tab} onChange={setTab} items={[{ id: 'all', label: "O'quvchilar" }, { id: 'debt', label: 'Qarzdorlar' }, { id: 'pays', label: "To'lovlar" }]} />
        {manage && <button className="btn btn-primary" onClick={() => setAdding(true)}><Plus size={18} aria-hidden />O'quvchi</button>}
      </div>
      {tab === 'pays' ? <Payments onOpen={setOpen} /> : (
        <>
          <label className="search" style={{ marginBottom: 10 }}><Search size={17} aria-hidden />
            <input className="input" placeholder="Ism yoki telefon" value={q} onChange={(e) => setQ(e.target.value)} aria-label="O'quvchi qidirish" /></label>
          {list.data?.length === 0 && <Empty icon={GraduationCap} title={tab === 'debt' ? "Qarzdor yo'q" : "O'quvchi yo'q"}>
            {tab === 'debt' ? "Hamma o'z vaqtida to'lagan." : "Guruhlar bo'limida guruhni ochib, o'quvchi qo'shing."}</Empty>}
          <div className="list">
            {list.data?.map((s) => (
              <div key={s.id} className="card sale-row edu-srow">
                <button className="who2 linklike" onClick={() => setOpen(s.id)}>
                  <Avatar name={s.name} size={36} />
                  <span><b>{s.name}</b><small>{s.groups.map((g) => g.name + (g.discount_pct ? ` (−${g.discount_pct}%)` : '')).join(', ') || 'guruhda emas'}</small></span>
                </button>
                <span className="r">
                  <b className={`num ${s.balance > 0 ? 'error' : ''}`}>{s.balance > 0 ? som(s.balance) : s.balance < 0 ? `+${som(-s.balance)}` : "to'langan"}</b>
                  <small className="muted">{s.balance > 0 ? 'qarz' : s.balance < 0 ? 'oldindan' : ''}</small>
                </span>
                <span className="icon-actions">
                  {(s.parent_phone || s.phone) && <a className="btn btn-ghost btn-icon" href={`tel:${s.parent_phone || s.phone}`} aria-label={`Qo'ng'iroq: ${s.name}`}><Phone size={17} /></a>}
                  <button className="btn btn-primary" style={{ minHeight: 38 }} onClick={() => setPaying(s)}>To'lov</button>
                </span>
              </div>
            ))}
          </div>
        </>
      )}
      {open && <StudentSheet id={open} onClose={() => setOpen(null)} onPay={(s) => setPaying(s)} />}
      {paying && <PaySheet student={paying} onClose={() => setPaying(null)} />}
      {adding && <NewStudent onClose={() => setAdding(false)} />}
    </>
  );
}

function Payments({ onOpen }: { onOpen: (id: string) => void }) {
  const q = useQuery({ queryKey: ['edu-payments'], queryFn: () => api<PaymentRow[]>('/v1/edu/payments') });
  if (q.data?.length === 0) return <Empty icon={Wallet} title="To'lov yo'q">O'quvchi qatoridagi "To'lov" tugmasi bilan qabul qiling.</Empty>;
  return (
    <div className="list">
      {q.data?.map((p) => (
        <button key={p.id} className={`card sale-row${p.cancelled ? ' cancelled' : ''}`} onClick={() => onOpen(p.student_id)}>
          <Wallet size={20} className="muted" aria-hidden />
          <span className="who">{p.student_name}<small>{monthName(p.month)}{p.group_name ? ` · ${p.group_name}` : ''} · {PAY[p.payment_type]} · {p.user_name}</small></span>
          <span className="r"><b className="num">{som(p.amount)}</b><small className="muted">{p.cancelled ? 'bekor qilingan' : dmy(p.created_at)}</small></span>
        </button>
      ))}
    </div>
  );
}

function PaySheet({ student, onClose }: { student: { id: string; name: string; balance: number }; onClose: () => void }) {
  const refresh = useInvalidate();
  const full = useQuery({ queryKey: ['edu-student', student.id], queryFn: () => api<StudentFull>(`/v1/edu/students/${student.id}`) });
  const [amount, setAmount] = useState(student.balance > 0 ? String(student.balance) : '');
  const [method, setMethod] = useState<'naqd' | 'karta' | 'click_payme'>('naqd');
  const [group, setGroup] = useState('');
  const [month, setMonth] = useState(localDay().slice(0, 7));
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [done, setDone] = useState<number | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { setKey(crypto.randomUUID()); }, [amount, method, group, month]);
  const active = (full.data?.enrollments ?? []).filter((e) => !e.left_on);
  useEffect(() => { if (!group && active.length === 1) setGroup(active[0]!.group_id); }, [active.length]);   // eslint-disable-line react-hooks/exhaustive-deps
  const pay = useMutation({
    mutationFn: () => post<{ balance: number }>('/v1/edu/payments', { student_id: student.id, amount: Math.round(num(amount)), payment_type: method,
      month: `${month}-01`, ...(group ? { group_id: group } : {}) }, key),
    onSuccess: (r) => { refresh(); setDone(r.balance); }, onError: (e) => setError(errText(e)),
  });
  return (
    <div className="sheet" onClick={onClose}>
      <form className="card order-sheet" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); pay.mutate(); }}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>To'lov: {student.name}</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        {done !== null ? (
          <div className="receipt">
            <div className="receipt-head"><b>{student.name}</b><span>{som(Math.round(num(amount)))} qabul qilindi · {monthName(`${month}-01`)}</span></div>
            <p className="receipt-note">{done > 0 ? `Qolgan qarz: ${som(done)}` : done < 0 ? `Oldindan to'langan: ${som(-done)}` : "Qarz yo'q"}</p>
            <button type="button" className="btn btn-primary" onClick={onClose}>Tayyor</button>
          </div>
        ) : (
          <>
            <p className="muted" style={{ margin: 0 }}>{student.balance > 0 ? <>Qarz: <b className="error num">{som(student.balance)}</b></> : student.balance < 0 ? `Oldindan to'langan: ${som(-student.balance)}` : "Qarz yo'q"}</p>
            <div className="svc-two">
              <div className="field"><label htmlFor="pa">Summa, so'm</label><input id="pa" className="input num" inputMode="numeric" required autoFocus value={amount} onChange={(e) => setAmount(e.target.value)} /></div>
              <div className="field"><label htmlFor="pm">Qaysi oy uchun</label><input id="pm" type="month" className="input" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} /></div>
            </div>
            {active.length > 1 && (
              <div className="field"><label htmlFor="pg">Guruh</label>
                <select id="pg" className="input" value={group} onChange={(e) => setGroup(e.target.value)}>
                  <option value="">— umumiy —</option>
                  {active.map((e) => <option key={e.group_id} value={e.group_id}>{e.name}</option>)}
                </select></div>
            )}
            <div className="pays">
              {(['naqd', 'karta', 'click_payme'] as const).map((m) => (
                <button key={m} type="button" className="btn chip" aria-pressed={method === m} onClick={() => setMethod(m)}>{PAY[m]}</button>
              ))}
            </div>
            {error && <p className="error" role="alert">{error}</p>}
            <button className="btn btn-success" style={{ width: '100%' }} disabled={pay.isPending || !(num(amount) > 0)}>
              {pay.isPending ? 'Saqlanmoqda…' : `Qabul qilish${num(amount) > 0 ? `: ${som(num(amount))}` : ''}`}</button>
          </>
        )}
      </form>
    </div>
  );
}

function NewStudent({ onClose }: { onClose: () => void }) {
  const refresh = useInvalidate();
  const groups = useQuery({ queryKey: ['edu-groups', false], queryFn: () => api<Group[]>('/v1/edu/groups') });
  const [f, setF] = useState({ name: '', phone: '', parent_name: '', parent_phone: '', group_id: '', disc: '' });
  const [error, setError] = useState('');
  const save = useMutation({
    mutationFn: () => post('/v1/edu/students', { name: f.name.trim(), phone: f.phone.trim(), parent_name: f.parent_name.trim(), parent_phone: f.parent_phone.trim(),
      ...(f.group_id ? { group_id: f.group_id } : {}), ...(f.group_id && f.disc ? { discount_pct: Math.min(100, Math.max(0, Math.round(num(f.disc)))) } : {}) }),
    onSuccess: () => { refresh(); onClose(); }, onError: (e) => setError(errText(e)),
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <div className="sheet" onClick={onClose}>
      <form className="card order-sheet" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>Yangi o'quvchi</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        <div className="svc-two">
          <div className="field"><label htmlFor="sn">Ism familiya</label><input id="sn" className="input" required value={f.name} onChange={set('name')} /></div>
          <div className="field"><label htmlFor="sp">Telefon</label><input id="sp" className="input num" inputMode="tel" placeholder="+998" value={f.phone} onChange={set('phone')} /></div>
        </div>
        <div className="svc-two">
          <div className="field"><label htmlFor="spn">Ota-ona ismi</label><input id="spn" className="input" value={f.parent_name} onChange={set('parent_name')} /></div>
          <div className="field"><label htmlFor="spp">Ota-ona telefoni</label><input id="spp" className="input num" inputMode="tel" placeholder="+998" value={f.parent_phone} onChange={set('parent_phone')} /></div>
        </div>
        <div className="svc-two">
          <div className="field"><label htmlFor="sg">Guruh</label>
            <select id="sg" className="input" value={f.group_id} onChange={set('group_id')}>
              <option value="">— keyin —</option>
              {groups.data?.map((g) => <option key={g.id} value={g.id}>{g.name} · {som(g.fee)}</option>)}
            </select></div>
          <div className="field"><label htmlFor="sd">Chegirma, %</label><input id="sd" className="input num" inputMode="numeric" placeholder="0" disabled={!f.group_id} value={f.disc} onChange={set('disc')} /></div>
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn btn-primary" style={{ width: '100%' }} disabled={save.isPending || !f.name.trim()}>{save.isPending ? 'Saqlanmoqda…' : 'Saqlash'}</button>
      </form>
    </div>
  );
}

function StudentSheet({ id, onClose, onPay }: { id: string; onClose: () => void; onPay: (s: { id: string; name: string; balance: number }) => void }) {
  const can = useAuth((s) => s.can);
  const manage = can('education.manage');
  const refresh = useInvalidate();
  const q = useQuery({ queryKey: ['edu-student', id], queryFn: () => api<StudentFull>(`/v1/edu/students/${id}`) });
  const [error, setError] = useState('');
  const cancel = useMutation({
    mutationFn: (pid: string) => post(`/v1/edu/payments/${pid}/cancel`, {}),
    onSuccess: refresh, onError: (e) => setError(errText(e)),
  });
  const archive = useMutation({
    mutationFn: (v: boolean) => api(`/v1/edu/students/${id}`, { method: 'PATCH', body: JSON.stringify({ archived: v }) }),
    onSuccess: () => { refresh(); onClose(); }, onError: (e) => setError(errText(e)),
  });
  const s = q.data;
  return (
    <div className="sheet" onClick={onClose}>
      <div className="card order-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>{s?.name ?? '…'}</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        {s && (
          <>
            <small className="muted">{[s.phone && phoneFmt(s.phone), s.parent_name && `ota-ona: ${s.parent_name}`, s.parent_phone && phoneFmt(s.parent_phone)].filter(Boolean).join(' · ')}</small>
            <div className="total"><span>{s.balance > 0 ? 'Qarz' : s.balance < 0 ? "Oldindan to'langan" : "Qarz yo'q"}</span>
              <span className={`num ${s.balance > 0 ? 'error' : ''}`}>{som(Math.abs(s.balance))}</span></div>
            <small className="muted">Jami hisoblangan: {som(s.charged)}</small>
            <h3 className="edu-h">Guruhlar</h3>
            {s.enrollments.length === 0 && <small className="muted">Guruhda emas</small>}
            {s.enrollments.map((e) => (
              <div key={e.group_id} className={`row edu-enr${e.left_on ? ' left' : ''}`}>
                <span><b>{e.name}</b><small className="muted"> {dmy(e.joined_on)} dan{e.left_on ? ` · ${dmy(e.left_on)} da chiqdi` : ''}</small></span>
                <small className="num">{som(Math.round(e.fee * (100 - e.discount_pct) / 100))}{e.discount_pct ? ` (−${e.discount_pct}%)` : ''} · keldi {e.present}, kelmadi {e.absent}</small>
              </div>
            ))}
            <h3 className="edu-h">To'lovlar</h3>
            {s.payments.length === 0 && <small className="muted">To'lov yo'q</small>}
            {s.payments.map((p) => (
              <div key={p.id} className={`row edu-enr${p.cancelled ? ' left' : ''}`}>
                <span><b className="num">{som(p.amount)}</b><small className="muted"> {monthName(p.month)} · {PAY[p.payment_type]} · {dmy(p.created_at)}{p.cancelled ? ' · bekor' : ''}</small></span>
                {manage && !p.cancelled && <button className="btn btn-ghost" style={{ minHeight: 32 }}
                  onClick={() => { if (confirm(`${som(p.amount)} to'lov bekor qilinsinmi?`)) cancel.mutate(p.id); }}>Bekor</button>}
              </div>
            ))}
            {error && <p className="error" role="alert">{error}</p>}
            <div className="toolbar">
              <button className="btn btn-primary" onClick={() => { onPay(s); onClose(); }}>To'lov qabul qilish</button>
              {manage && <button className="btn btn-ghost" onClick={() => { if (s.archived || confirm(`${s.name} arxivga olinsinmi? Barcha guruhlardan chiqadi.`)) archive.mutate(!s.archived); }}>
                {s.archived ? 'Arxivdan qaytarish' : 'Arxivga (o\'qishni tugatdi)'}</button>}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
