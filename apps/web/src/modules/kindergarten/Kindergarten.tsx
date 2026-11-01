import { useEffect, useState } from 'react';
import { AlarmClock, Baby, Check, Plus, UsersRound, Wallet, X } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api, post } from '../../shared/api/client';
import { useAuth } from '../../shared/auth';
import { phoneFmt, som, somShort } from '../../shared/format';
import { useTenant } from '../../shared/tenant';
import { Empty, Kpi, Tabs } from '../../shared/ui/kit';

// Bog'cha (061): davomat (tarbiyachi — o'z guruhi), bolalar va qarz, oylik hisob, guruhlar.
interface Group { id: string; name: string; teacher_id: string | null; teacher_name: string | null; price: number; meal_refund: number; capacity: number; archived: boolean; children: number }
interface Child { id: string; name: string; birth_date: string | null; parent_name: string; parent_phone: string; group_id: string; group_name: string; discount_pct: number; start_on: string; left_on: string | null; note: string; balance: number }
interface ChildFull extends Child { charges: { month: string; amount: number }[]; payments: { id: string; amount: number; payment_type: string; paid_on: string; note: string; cancelled: boolean }[]; absent: { day: string; refund: number }[] }
interface Stats { children: number; debtors: number; debt: number; paid_month: number; present_today: number }
interface Mark { id: string; name: string; parent_phone: string; present: boolean | null }

const MONTHS = ['Yanvar', 'Fevral', 'Mart', 'Aprel', 'May', 'Iyun', 'Iyul', 'Avgust', 'Sentabr', 'Oktabr', 'Noyabr', 'Dekabr'];
const month = (d: string) => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;
const num = (s: string) => Math.round(Number(s.replace(/\s/g, '').replace(',', '.')) || 0);
const dmy = (d: string) => d.slice(0, 10).split('-').reverse().join('.');
const errText = (e: unknown) => (e instanceof ApiError ? e.message : "Aloqa yo'q");
const PAY: Record<string, string> = { naqd: 'Naqd', karta: 'Karta', click_payme: 'Click/Payme' };
let TZ = 'Asia/Tashkent';
const todayIso = () => new Date().toLocaleDateString('sv-SE', { timeZone: TZ });
const useInvalidate = () => {
  const qc = useQueryClient();
  return () => { for (const k of ['kg-stats', 'kg-groups', 'kg-children', 'kg-child', 'kg-att']) void qc.invalidateQueries({ queryKey: [k] }); };
};

export function Kindergarten() {
  TZ = useTenant().data?.timezone ?? 'Asia/Tashkent';
  const can = useAuth((s) => s.can);
  const manage = can('kindergarten.manage');
  const money = manage || can('kindergarten.pay');
  const refresh = useInvalidate();
  const [tab, setTab] = useState<'att' | 'children' | 'groups'>(money ? 'children' : 'att');
  const [msg, setMsg] = useState('');
  const s = useQuery({ queryKey: ['kg-stats'], queryFn: () => api<Stats>('/v1/kg/stats'), enabled: money }).data;
  const gen = useMutation({ mutationFn: () => post<{ charges: number; sum: number }>('/v1/kg/generate', { month: `${todayIso().slice(0, 8)}01` }),
    onSuccess: (r) => { setMsg(r.charges ? `Shu oy uchun ${r.charges} ta bolaga ${som(r.sum)} hisoblandi` : 'Shu oy allaqachon hisoblangan'); refresh(); }, onError: (e) => setMsg(errText(e)) });
  return (
    <>
      {money && <div className="kpis2">
        <Kpi icon={Baby} tone="info" label="Bolalar" value={s?.children ?? '—'} hint={s ? `bugun keldi ${s.present_today}` : undefined} />
        <Kpi icon={AlarmClock} tone={s?.debt ? 'bad' : 'ok'} label="Qarzdorlar" value={s ? somShort(s.debt) : '—'} hint={s ? `${s.debtors} ta bola` : undefined} />
        <Kpi icon={Wallet} tone="ok" label="Shu oy to'landi" value={s ? somShort(s.paid_month) : '—'} />
      </div>}
      <div className="toolbar" style={{ marginBottom: 12 }}>
        <Tabs value={tab} onChange={setTab} items={[...(money ? [{ id: 'children' as const, label: 'Bolalar' }] : []), { id: 'att', label: 'Davomat' }, ...(manage ? [{ id: 'groups' as const, label: 'Guruhlar' }] : [])]} />
        <span style={{ flex: 1 }} />
        {manage && <button className="btn" disabled={gen.isPending} onClick={() => gen.mutate()}>Shu oy to'lovini hisoblash</button>}
      </div>
      {msg && <p className="muted" role="status">{msg}</p>}
      {tab === 'children' && money && <Children manage={manage} />}
      {tab === 'att' && <Attendance />}
      {tab === 'groups' && manage && <Groups />}
    </>
  );
}

function useGroups() { return useQuery({ queryKey: ['kg-groups'], queryFn: () => api<Group[]>('/v1/kg/groups') }); }

function Attendance() {
  const refresh = useInvalidate();
  const groups = useGroups();
  const active = (groups.data ?? []).filter((g) => !g.archived);
  const [gid, setGid] = useState('');
  const [day, setDay] = useState(todayIso());
  const [local, setLocal] = useState<Record<string, boolean>>({});
  const [msg, setMsg] = useState('');
  const g = gid || active[0]?.id || '';
  const q = useQuery({ queryKey: ['kg-att', g, day], enabled: !!g, queryFn: () => api<Mark[]>(`/v1/kg/attendance?group_id=${g}&day=${day}`) });
  useEffect(() => { setLocal({}); setMsg(''); }, [g, day]);
  const val = (m: Mark) => local[m.id] ?? m.present;
  const save = useMutation({
    mutationFn: () => post<{ marked: number }>('/v1/kg/attendance', { group_id: g, day, marks: (q.data ?? []).map((m) => ({ child_id: m.id, present: val(m) ?? true })) }),
    onSuccess: (r) => { setMsg(`Saqlandi: ${r.marked} ta bola`); setLocal({}); refresh(); }, onError: (e) => setMsg(errText(e)),
  });
  const rows = q.data ?? [];
  const absent = rows.filter((m) => val(m) === false).length;
  if (groups.data && active.length === 0) return <Empty icon={UsersRound} title="Guruh yo'q">Sizga biriktirilgan guruh yo'q.</Empty>;
  return (
    <>
      <div className="toolbar" style={{ marginBottom: 10 }}>
        <select className="input" style={{ width: 'auto' }} aria-label="Guruh" value={g} onChange={(e) => setGid(e.target.value)}>{active.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
        <input type="date" className="input" style={{ width: 'auto' }} aria-label="Kun" value={day} max={todayIso()} onChange={(e) => e.target.value && setDay(e.target.value)} />
        <span className="muted">{rows.length - absent} keldi · {absent} kelmadi</span>
      </div>
      {q.data && rows.length === 0 && <Empty icon={Baby} title="Bu guruhda bola yo'q" />}
      <div className="list">
        {rows.map((m) => {
          const v = val(m);
          return (
            <div key={m.id} className="card row" style={{ gap: 8 }}>
              <span style={{ flex: 1, minWidth: 0 }}><b>{m.name}</b><small className="muted" style={{ display: 'block' }}><a href={`tel:${m.parent_phone}`}>{phoneFmt(m.parent_phone)}</a></small></span>
              <button className="btn chip" aria-pressed={v === true} onClick={() => setLocal({ ...local, [m.id]: true })}><Check size={15} aria-hidden />Keldi</button>
              <button className="btn chip" aria-pressed={v === false} onClick={() => setLocal({ ...local, [m.id]: false })}>Kelmadi</button>
            </div>
          );
        })}
      </div>
      {rows.length > 0 && <button className="btn btn-primary" style={{ width: '100%', marginTop: 12 }} disabled={save.isPending} onClick={() => save.mutate()}>Saqlash (belgilanmagani — keldi)</button>}
      {msg && <p className={msg.startsWith('Saqlandi') ? 'muted' : 'error'} role="status">{msg}</p>}
    </>
  );
}

function Children({ manage }: { manage: boolean }) {
  const refresh = useInvalidate();
  const groups = useGroups();
  const [q, setQ] = useState('');
  const [debt, setDebt] = useState(false);
  const [gf, setGf] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const list = useQuery({ queryKey: ['kg-children', q, debt, gf], queryFn: () => api<Child[]>(`/v1/kg/children?x=1${q.trim() ? `&q=${encodeURIComponent(q.trim())}` : ''}${debt ? '&debt=1' : ''}${gf ? `&group_id=${gf}` : ''}`) });
  return (
    <>
      <div className="toolbar" style={{ marginBottom: 10 }}>
        <input className="input" style={{ maxWidth: 260 }} placeholder="Ism yoki telefon" aria-label="Qidirish" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="input" style={{ width: 'auto' }} aria-label="Guruh" value={gf} onChange={(e) => setGf(e.target.value)}><option value="">Barcha guruhlar</option>{groups.data?.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select>
        <button className="btn chip" aria-pressed={debt} onClick={() => setDebt(!debt)}>Qarzdorlar</button>
        {manage && <button className="btn btn-primary" onClick={() => setAdding(true)}><Plus size={17} aria-hidden />Bola</button>}
      </div>
      {list.data?.length === 0 && <Empty icon={Baby} title={q || debt ? 'Topilmadi' : "Hali bola yo'q"} />}
      <div className="list">{list.data?.map((c) => (
        <button key={c.id} className="card sale-row" onClick={() => setOpen(c.id)}>
          <span className="who"><b>{c.name}</b><small>{c.group_name} · {c.parent_name || phoneFmt(c.parent_phone)}{c.discount_pct ? ` · chegirma ${c.discount_pct}%` : ''}</small></span>
          <span className="r"><b className={`num ${c.balance > 0 ? 'error' : ''}`}>{c.balance > 0 ? som(c.balance) : c.balance < 0 ? `+${som(-c.balance)}` : "qarz yo'q"}</b></span>
        </button>
      ))}</div>
      {adding && <ChildForm groups={groups.data ?? []} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); refresh(); }} />}
      {open && <ChildSheet id={open} manage={manage} groups={groups.data ?? []} onClose={() => setOpen(null)} />}
    </>
  );
}

function ChildForm({ groups, child, onClose, onSaved }: { groups: Group[]; child?: Child; onClose: () => void; onSaved: () => void }) {
  const active = groups.filter((g) => !g.archived);
  const [f, setF] = useState({ name: child?.name ?? '', birth_date: child?.birth_date?.slice(0, 10) ?? '', parent_name: child?.parent_name ?? '', parent_phone: child?.parent_phone ?? '+998',
    group_id: child?.group_id ?? active[0]?.id ?? '', discount_pct: String(child?.discount_pct ?? 0), start_on: child?.start_on?.slice(0, 10) ?? todayIso(), note: child?.note ?? '' });
  const [error, setError] = useState('');
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const save = useMutation({
    mutationFn: () => {
      const body = { name: f.name.trim(), ...(f.birth_date ? { birth_date: f.birth_date } : {}), parent_name: f.parent_name.trim(), parent_phone: f.parent_phone, group_id: f.group_id, discount_pct: num(f.discount_pct), note: f.note.trim() };
      return child ? api(`/v1/kg/children/${child.id}`, { method: 'PATCH', body: JSON.stringify(body) }) : post('/v1/kg/children', { ...body, start_on: f.start_on });
    },
    onSuccess: onSaved, onError: (e) => setError(errText(e)),
  });
  return (
    <div className="sheet" onClick={onClose}>
      <form className="card" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); setError(''); save.mutate(); }}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>{child ? 'Bolani tahrirlash' : 'Yangi bola'}</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        <div className="field"><label htmlFor="kn">Ismi</label><input id="kn" className="input" value={f.name} onChange={set('name')} /></div>
        <div className="field"><label htmlFor="kb">Tug'ilgan kuni</label><input id="kb" type="date" className="input" max={todayIso()} value={f.birth_date} onChange={set('birth_date')} /></div>
        <div className="field"><label htmlFor="kg">Guruh</label><select id="kg" className="input" value={f.group_id} onChange={set('group_id')}>{active.map((g) => <option key={g.id} value={g.id}>{g.name} ({g.children}/{g.capacity})</option>)}</select></div>
        <div className="field"><label htmlFor="kp">Ota-ona ismi</label><input id="kp" className="input" value={f.parent_name} onChange={set('parent_name')} /></div>
        <div className="field"><label htmlFor="kt">Telefon</label><input id="kt" className="input num" inputMode="tel" value={f.parent_phone} onChange={set('parent_phone')} /></div>
        <div className="field"><label htmlFor="kd">Chegirma (%)</label><input id="kd" className="input num" inputMode="numeric" value={f.discount_pct} onChange={set('discount_pct')} /></div>
        {!child && <div className="field"><label htmlFor="ks">Kelgan kuni</label><input id="ks" type="date" className="input" value={f.start_on} onChange={set('start_on')} /></div>}
        <div className="field"><label htmlFor="kz">Izoh (allergiya va h.k.)</label><input id="kz" className="input" maxLength={500} value={f.note} onChange={set('note')} /></div>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn btn-primary" style={{ width: '100%' }} disabled={save.isPending || f.name.trim().length < 2 || !f.group_id}>Saqlash</button>
      </form>
    </div>
  );
}

function ChildSheet({ id, manage, groups, onClose }: { id: string; manage: boolean; groups: Group[]; onClose: () => void }) {
  const refresh = useInvalidate();
  const q = useQuery({ queryKey: ['kg-child', id], queryFn: () => api<ChildFull>(`/v1/kg/children/${id}`) });
  const c = q.data;
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('naqd');
  const [msg, setMsg] = useState('');
  const [edit, setEdit] = useState(false);
  const pay = useMutation({ mutationFn: () => post('/v1/kg/payments', { child_id: id, amount: num(amount), payment_type: method }, crypto.randomUUID()),
    onSuccess: () => { setAmount(''); setMsg('To\'lov qabul qilindi'); refresh(); }, onError: (e) => setMsg(errText(e)) });
  const cancel = useMutation({ mutationFn: (pid: string) => post(`/v1/kg/payments/${pid}/cancel`, {}), onSuccess: refresh, onError: (e) => setMsg(errText(e)) });
  const leave = useMutation({ mutationFn: (left_on: string | null) => api(`/v1/kg/children/${id}`, { method: 'PATCH', body: JSON.stringify({ left_on }) }), onSuccess: () => { refresh(); onClose(); }, onError: (e) => setMsg(errText(e)) });
  if (edit && c) return <ChildForm groups={groups} child={c} onClose={() => setEdit(false)} onSaved={() => { setEdit(false); refresh(); }} />;
  return (
    <div className="sheet" onClick={onClose}>
      <div className="card" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Bola kartasi">
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>{c?.name ?? '…'}</h2>
          <button className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        {c && <>
          <p className="muted" style={{ margin: '4px 0 8px' }}>{c.group_name} · {c.parent_name} · <a href={`tel:${c.parent_phone}`}>{phoneFmt(c.parent_phone)}</a>{c.note ? ` · ${c.note}` : ''}</p>
          <p style={{ margin: '0 0 10px', fontSize: 18 }}>{c.balance > 0 ? <>Qarz: <b className="num error">{som(c.balance)}</b></> : c.balance < 0 ? <>Oldindan to'langan: <b className="num">{som(-c.balance)}</b></> : "Qarz yo'q"}</p>
          <form className="proj-add" onSubmit={(e) => { e.preventDefault(); if (num(amount) > 0) pay.mutate(); }}>
            <input className="input num" inputMode="numeric" placeholder="To'lov summasi" aria-label="To'lov summasi" value={amount} onChange={(e) => setAmount(e.target.value)} />
            <select className="input" aria-label="To'lov turi" value={method} onChange={(e) => setMethod(e.target.value)}><option value="naqd">Naqd</option><option value="karta">Karta</option><option value="click_payme">Click / Payme</option></select>
            <button className="btn btn-primary" disabled={num(amount) <= 0 || pay.isPending}>To'lash</button>
          </form>
          {msg && <p className={msg.startsWith('To') ? 'muted' : 'error'} role="status">{msg}</p>}
          <h3 style={{ fontSize: 14, margin: '12px 0 4px' }}>Hisoblangan</h3>
          {c.charges.length === 0 && <small className="muted">Hali hisoblanmagan.</small>}
          <table className="table"><tbody>{c.charges.map((x) => <tr key={x.month}><td>{month(x.month)}</td><td className="num">{som(x.amount)}</td></tr>)}</tbody></table>
          {c.absent.some((a) => a.refund > 0) && <small className="muted">Kelmagan kunlar uchun qaytim: {som(c.absent.reduce((s, a) => s + a.refund, 0))} ({c.absent.length} kun, oxirgilari)</small>}
          <h3 style={{ fontSize: 14, margin: '12px 0 4px' }}>To'lovlar</h3>
          {c.payments.length === 0 && <small className="muted">Hali to'lov yo'q.</small>}
          <table className="table"><tbody>{c.payments.map((p) => <tr key={p.id} className={p.cancelled ? 'muted' : undefined}><td className="num">{dmy(p.paid_on)}</td><td>{PAY[p.payment_type] ?? p.payment_type}{p.cancelled ? ' · bekor' : ''}</td><td className="num">{som(p.amount)}</td>
            <td style={{ textAlign: 'right' }}>{manage && !p.cancelled && <button className="btn btn-ghost" style={{ minHeight: 28, padding: '0 6px' }} onClick={() => { if (confirm("To'lov bekor qilinsinmi?")) cancel.mutate(p.id); }}>Bekor</button>}</td></tr>)}</tbody></table>
          {manage && <div className="toolbar" style={{ marginTop: 12 }}>
            <button className="btn" onClick={() => setEdit(true)}>Tahrirlash</button>
            {c.left_on ? <button className="btn btn-ghost" onClick={() => leave.mutate(null)}>Qaytarish</button>
              : <button className="btn btn-ghost" onClick={() => { if (confirm("Bola bog'chadan ketdimi? Keyingi oylarga hisoblanmaydi.")) leave.mutate(todayIso()); }}>Ketdi</button>}
          </div>}
        </>}
      </div>
    </div>
  );
}

function Groups() {
  const refresh = useInvalidate();
  const groups = useGroups();
  const teachers = useQuery({ queryKey: ['kg-teachers'], queryFn: () => api<{ id: string; name: string }[]>('/v1/kg/teachers') });
  const blank = { name: '', teacher_id: '', price: '', meal_refund: '', capacity: '25' };
  const [f, setF] = useState(blank);
  const [msg, setMsg] = useState('');
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const add = useMutation({ mutationFn: () => post('/v1/kg/groups', { name: f.name.trim(), ...(f.teacher_id ? { teacher_id: f.teacher_id } : {}), price: num(f.price), meal_refund: num(f.meal_refund), capacity: num(f.capacity) || 25 }),
    onSuccess: () => { setF(blank); setMsg(''); refresh(); }, onError: (e) => setMsg(errText(e)) });
  const patch = useMutation({ mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) => api(`/v1/kg/groups/${id}`, { method: 'PATCH', body: JSON.stringify(body) }), onSuccess: refresh, onError: (e) => setMsg(errText(e)) });
  return (
    <>
      <form className="card acc-newacc" onSubmit={(e) => { e.preventDefault(); if (f.name.trim()) add.mutate(); }}>
        <b>Yangi guruh</b>
        <div className="proj-add">
          <input className="input" placeholder="Quyoncha" aria-label="Guruh nomi" value={f.name} onChange={set('name')} />
          <select className="input" aria-label="Tarbiyachi" value={f.teacher_id} onChange={set('teacher_id')}><option value="">Tarbiyachi…</option>{teachers.data?.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
          <input className="input num" inputMode="numeric" placeholder="Oylik narx" aria-label="Oylik narx" value={f.price} onChange={set('price')} />
          <input className="input num" inputMode="numeric" placeholder="Kelmagan kunga qaytim" aria-label="Kelmagan kunga qaytim" value={f.meal_refund} onChange={set('meal_refund')} />
          <input className="input num" inputMode="numeric" placeholder="Sig'imi" aria-label="Sig'imi" value={f.capacity} onChange={set('capacity')} />
          <button className="btn btn-primary"><Plus size={16} aria-hidden />Qo'shish</button>
        </div>
        {msg && <small className="error" role="alert">{msg}</small>}
      </form>
      {groups.data?.length === 0 && <Empty icon={UsersRound} title="Hali guruh yo'q" />}
      <div className="list">{groups.data?.map((g) => (
        <div key={g.id} className={`card row${g.archived ? ' muted' : ''}`} style={{ gap: 10, flexWrap: 'wrap' }}>
          <span style={{ flex: 1, minWidth: 160 }}><b>{g.name}</b><small className="muted" style={{ display: 'block' }}>{g.teacher_name ?? 'Tarbiyachisiz'} · {g.children}/{g.capacity} bola · {som(g.price)} / oy{g.meal_refund ? ` · qaytim ${som(g.meal_refund)}` : ''}</small></span>
          <select className="input" style={{ width: 'auto' }} aria-label={`${g.name} tarbiyachisi`} value={g.teacher_id ?? ''} onChange={(e) => patch.mutate({ id: g.id, body: { teacher_id: e.target.value } })}><option value="">Tarbiyachisiz</option>{teachers.data?.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
          <button className="btn btn-ghost" onClick={() => patch.mutate({ id: g.id, body: { archived: !g.archived } })}>{g.archived ? 'Qaytarish' : 'Arxiv'}</button>
        </div>
      ))}</div>
    </>
  );
}
