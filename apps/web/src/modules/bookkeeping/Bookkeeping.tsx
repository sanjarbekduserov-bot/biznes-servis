import { useEffect, useState } from 'react';
import { AlarmClock, Building2, CalendarCheck, Check, ChevronLeft, ChevronRight, Phone, Plus, Search, Settings2, Trash2, Wallet, X } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api, post } from '../../shared/api/client';
import { useAuth } from '../../shared/auth';
import { phoneFmt, som, somShort } from '../../shared/format';
import { Empty, Kpi, Tabs } from '../../shared/ui/kit';

// Buxgalteriya firmasi (022): hisobot kalendari (muddatlar), mijoz korxonalar, buxgalterlar, abonent to'lovi.
type Regime = 'umumiy' | 'aylanma' | 'yatt';
type TaskStatus = 'todo' | 'doing' | 'done';
type Period = 'month' | 'quarter' | 'year';
interface Balance { charged: number; paid: number; debt: number }
interface Client {
  id: string; number: number; name: string; inn: string; regime: Regime; has_staff: boolean; director: string; phone: string;
  accountant_id: string | null; accountant_name: string | null; status: 'active' | 'paused' | 'closed';
  fee?: number; balance?: Balance; open_tasks: number; overdue_tasks: number; next_due: string | null;
}
interface Task {
  id: string; client_id: string; client_name: string; client_number: number; rule_code: string | null; title: string; period: string | null;
  due_on: string; status: TaskStatus; assignee_id: string | null; assignee_name: string | null; note: string; done_at: string | null;
  done_by_name: string | null; overdue: boolean;
}
interface Payment { id: string; amount: number; payment_type: string; note: string; paid_on: string; cancelled: boolean }
interface ClientFull extends Omit<Client, 'open_tasks' | 'overdue_tasks' | 'next_due'> {
  start_on: string; note: string; tasks: Task[]; charges: { month: string; amount: number }[]; payments: Payment[];
}
interface Rule { id: string; code: string; title: string; regimes: Regime[]; staff_only: boolean; period: Period; due_offset: number; due_day: number; active: boolean }
interface Stats { clients: number; fee_month: number; overdue: number; due_week: number; debt: number; debtors: number; paid_month: number }
interface User { id: string; name: string; role: string; status: string }

const REGIME: Record<Regime, string> = { umumiy: 'Umumiy (QQS)', aylanma: 'Aylanmadan soliq', yatt: 'YaTT' };
const PERIOD: Record<Period, string> = { month: 'har oy', quarter: 'har chorak', year: 'har yil' };
const CL_STATUS = { active: 'Faol', paused: "To'xtatilgan", closed: 'Yopilgan' } as const;
const PAY: Record<string, string> = { naqd: 'Naqd', karta: 'Karta', click_payme: 'Click/Payme', otkazma: "O'tkazma" };
const TASK_NEXT = { todo: 'doing', doing: 'done', done: 'todo' } as const;
const TASK_LABEL = { todo: 'Kutilmoqda', doing: 'Jarayonda', done: 'Bajarildi' } as const;
const MONTHS = ['Yanvar', 'Fevral', 'Mart', 'Aprel', 'May', 'Iyun', 'Iyul', 'Avgust', 'Sentabr', 'Oktabr', 'Noyabr', 'Dekabr'];
const WEEKDAYS = ['yakshanba', 'dushanba', 'seshanba', 'chorshanba', 'payshanba', 'juma', 'shanba'];
const dmy = (d: string) => d.slice(0, 10).split('-').reverse().join('.');
const num = (s: string) => Number(s.replace(/\s/g, '').replace(',', '.'));
const errText = (e: unknown) => (e instanceof ApiError ? e.message : "Aloqa yo'q");
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const monthIso = (y: number, m: number) => iso(new Date(y, m, 1));
const monthName = (d: string) => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;
// Hisobot davri: "Oktabr 2026", "3-chorak 2026", "2026 yil"
function periodLabel(period: string | null, kind: Period | undefined) {
  if (!period) return '';
  if (kind === 'quarter') return `${Math.floor((Number(period.slice(5, 7)) - 1) / 3) + 1}-chorak ${period.slice(0, 4)}`;
  if (kind === 'year') return `${period.slice(0, 4)} yil`;
  return monthName(period);
}
const useInvalidate = () => {
  const qc = useQueryClient();
  return () => { for (const k of ['bk-clients', 'bk-client', 'bk-tasks', 'bk-stats', 'bk-rules']) void qc.invalidateQueries({ queryKey: [k] }); };
};

// Kalendar: o'tgan va shu oy hisobotlari hamda abonent to'lovi kirishda bir marta yaratiladi (takrorlanmaydi)
let generated = false;
function useGenerate() {
  const refresh = useInvalidate();
  useEffect(() => {
    if (generated) return;
    generated = true;
    const d = new Date();
    void (async () => {
      for (const m of [monthIso(d.getFullYear(), d.getMonth() - 1), monthIso(d.getFullYear(), d.getMonth())]) {
        await post('/v1/bk/generate', { month: m }).catch(() => { generated = false; });
      }
      refresh();
    })();
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps
}

function BkStats() {
  const manage = useAuth((s) => s.can)('bookkeeping.manage');
  const stats = useQuery({ queryKey: ['bk-stats'], enabled: manage, queryFn: () => api<Stats>('/v1/bk/stats') });
  const st = stats.data;
  if (!manage) return null;
  return (
    <div className="kpis2">
      <Kpi icon={Building2} tone="info" label="Faol mijozlar" value={st?.clients ?? '—'} hint={st ? `abonent ${somShort(st.fee_month)} / oy` : undefined} />
      <Kpi icon={AlarmClock} tone={st?.overdue ? 'bad' : 'ok'} label="Muddati o'tgan" value={st?.overdue ?? '—'} hint="topshirilmagan hisobot va vazifa" />
      <Kpi icon={CalendarCheck} tone="violet" label="7 kun ichida" value={st?.due_week ?? '—'} hint="topshirish muddati yaqin" />
      <Kpi icon={Wallet} tone={st?.debt ? 'bad' : 'ok'} label="Mijozlar qarzi" value={st ? somShort(st.debt) : '—'}
        hint={st ? `${st.debtors} ta qarzdor · shu oy tushdi ${somShort(st.paid_month)}` : undefined} />
    </div>
  );
}

// ---------------------------------------------------------------- hisobot kalendari

export function BkCalendar() {
  useGenerate();
  const can = useAuth((s) => s.can);
  const manage = can('bookkeeping.manage');
  const now = new Date();
  const [ym, setYm] = useState({ y: now.getFullYear(), m: now.getMonth() });
  const [filter, setFilter] = useState<'open' | 'all' | 'done'>('open');
  const [who, setWho] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [rules, setRules] = useState(false);
  const month = monthIso(ym.y, ym.m);
  const qs = (extra: Record<string, string>) => new URLSearchParams({ ...extra, ...(who ? { assignee_id: who } : {}) });
  const tasks = useQuery({ queryKey: ['bk-tasks', month, who], queryFn: () => api<Task[]>(`/v1/bk/tasks?${qs({ month })}`) });
  const overdue = useQuery({ queryKey: ['bk-tasks', 'overdue', who], queryFn: () => api<Task[]>(`/v1/bk/tasks?${qs({ overdue: '1' })}`) });
  const ruleList = useQuery({ queryKey: ['bk-rules'], queryFn: () => api<Rule[]>('/v1/bk/rules') });
  const users = useQuery({ queryKey: ['users'], enabled: manage, queryFn: () => api<User[]>('/v1/users') });
  const kinds = Object.fromEntries((ruleList.data ?? []).map((r) => [r.code, r.period])) as Record<string, Period>;
  const shown = (tasks.data ?? []).filter((t) => filter === 'all' || (filter === 'done' ? t.status === 'done' : t.status !== 'done'));
  const days = [...new Set(shown.map((t) => t.due_on))];
  const late = (overdue.data ?? []).filter((t) => t.due_on < month);   // shu oydagilari pastda ko'rinadi
  const all = tasks.data ?? [];
  const done = all.filter((t) => t.status === 'done').length;
  const shift = (d: number) => setYm(({ y, m }) => { const x = new Date(y, m + d, 1); return { y: x.getFullYear(), m: x.getMonth() }; });
  return (
    <>
      <BkStats />
      <div className="toolbar bk-bar">
        <span className="bk-month">
          <button className="btn btn-ghost btn-icon" aria-label="Oldingi oy" onClick={() => shift(-1)}><ChevronLeft size={20} /></button>
          <b>{MONTHS[ym.m]} {ym.y}</b>
          <button className="btn btn-ghost btn-icon" aria-label="Keyingi oy" onClick={() => shift(1)}><ChevronRight size={20} /></button>
        </span>
        <small className="muted num">{done}/{all.length} bajarildi</small>
        <span className="cats">
          {([['open', 'Bajarilmagan'], ['all', 'Hammasi'], ['done', 'Bajarilgan']] as const).map(([k, v]) => (
            <button key={k} className="btn chip" aria-pressed={filter === k} onClick={() => setFilter(k)}>{v}</button>
          ))}
        </span>
        {manage && (
          <select className="input" style={{ maxWidth: 200 }} value={who} onChange={(e) => setWho(e.target.value)} aria-label="Buxgalter">
            <option value="">Barcha buxgalterlar</option>
            {(users.data ?? []).filter((u) => u.status === 'active').map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        )}
        {manage && <button className="btn btn-ghost" onClick={() => setRules(true)}><Settings2 size={17} aria-hidden />Hisobot turlari</button>}
      </div>
      {late.length > 0 && (
        <section className="card bk-day bk-late">
          <h3><AlarmClock size={17} aria-hidden /> Muddati o'tgan — {late.length} ta</h3>
          {late.map((t) => <TaskRow key={t.id} task={t} kind={kinds[t.rule_code ?? '']} onClient={setOpen} showDate />)}
        </section>
      )}
      {tasks.data && shown.length === 0 && (
        <Empty icon={CalendarCheck} title={filter === 'done' ? "Bajarilgan vazifa yo'q" : "Bu oyda topshiriladigan hisobot yo'q"}>
          {manage ? 'Mijoz korxonalarni qo\'shing: soliq rejimiga qarab hisobotlar kalendarga o\'zi tushadi.' : 'Sizga biriktirilgan korxonalarda bu oyga vazifa yo\'q.'}
        </Empty>
      )}
      {days.map((d) => {
        const list = shown.filter((t) => t.due_on === d);
        const dt = new Date(`${d}T00:00:00`);
        return (
          <section key={d} className={`card bk-day${list.some((t) => t.overdue) ? ' bk-late' : ''}`}>
            <h3>{dmy(d)} · {WEEKDAYS[dt.getDay()]} <small className="muted">{list.length} ta</small></h3>
            {list.map((t) => <TaskRow key={t.id} task={t} kind={kinds[t.rule_code ?? '']} onClient={setOpen} />)}
          </section>
        );
      })}
      {open && <ClientSheet id={open} onClose={() => setOpen(null)} />}
      {rules && <RulesSheet onClose={() => setRules(false)} />}
    </>
  );
}

function TaskRow({ task: t, kind, onClient, showDate, hideClient }: {
  task: Task; kind?: Period; onClient?: (id: string) => void; showDate?: boolean; hideClient?: boolean;
}) {
  const refresh = useInvalidate();
  const [error, setError] = useState('');
  const upd = useMutation({
    mutationFn: () => api(`/v1/bk/tasks/${t.id}`, { method: 'PATCH', body: JSON.stringify({ status: TASK_NEXT[t.status] }) }),
    onSuccess: () => { setError(''); refresh(); }, onError: (e) => setError(errText(e)),
  });
  const meta = [periodLabel(t.period, kind), showDate && `muddat ${dmy(t.due_on)}`, t.assignee_name,
    t.status === 'done' && t.done_by_name && `bajardi: ${t.done_by_name}`, t.note].filter(Boolean).join(' · ');
  return (
    <div className={`proj-task s-${t.status}`}>
      <button type="button" className="proj-check" disabled={upd.isPending} onClick={() => upd.mutate()}
        aria-label={`${t.title}: ${TASK_LABEL[t.status]} → ${TASK_LABEL[TASK_NEXT[t.status]]}`}>
        {t.status === 'done' ? <Check size={16} /> : t.status === 'doing' ? <span className="dot" /> : null}</button>
      <span className="who">
        <b>{t.title}</b>
        <small className="muted">
          {!hideClient && <button type="button" className="bk-link" onClick={() => onClient?.(t.client_id)}>{t.client_name}</button>}
          {!hideClient && meta ? ' · ' : ''}{meta}
        </small>
        {error && <small className="error" role="alert">{error}</small>}
      </span>
      <span className={`badge ${t.status === 'done' ? 'badge-ok' : t.overdue ? 'badge-bad' : 'badge-warn'}`}>{t.overdue ? "Kechikdi" : TASK_LABEL[t.status]}</span>
    </div>
  );
}

// ---------------------------------------------------------------- mijoz korxonalar

export function BkClients() {
  useGenerate();
  const can = useAuth((s) => s.can);
  const manage = can('bookkeeping.manage');
  const [closed, setClosed] = useState(false);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [edit, setEdit] = useState<ClientFull | 'new' | null>(null);
  const list = useQuery({ queryKey: ['bk-clients', closed, q],
    queryFn: () => api<Client[]>(`/v1/bk/clients?${new URLSearchParams({ ...(closed ? { closed: '1' } : {}), ...(q.trim() ? { q: q.trim() } : {}) })}`) });
  return (
    <>
      <BkStats />
      <div className="toolbar" style={{ marginBottom: 12 }}>
        <label className="search" style={{ flex: 1 }}><Search size={17} aria-hidden />
          <input className="input" placeholder="Korxona, STIR yoki rahbar" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Korxona qidirish" /></label>
        <button className="btn chip" aria-pressed={closed} onClick={() => setClosed(!closed)}>Yopilganlar</button>
        {manage && <button className="btn btn-primary" onClick={() => setEdit('new')}><Plus size={18} aria-hidden />Korxona</button>}
      </div>
      {list.data?.length === 0 && (
        <Empty icon={Building2} title={closed ? "Yopilgan korxona yo'q" : "Mijoz korxona yo'q"}>
          {manage ? '"Korxona" tugmasi: nomi, STIR, soliq rejimi, mas\'ul buxgalter va oylik abonent to\'lovi.' : 'Sizga hali korxona biriktirilmagan.'}
        </Empty>
      )}
      <div className="proj-grid">
        {list.data?.map((c) => (
          <button key={c.id} className={`card proj-card${c.overdue_tasks ? ' late' : ''}`} onClick={() => setOpen(c.id)}>
            <span className="row"><b>{c.name}</b><span className="badge badge-ok">{REGIME[c.regime]}</span></span>
            <small className="muted">{[c.inn && `STIR ${c.inn}`, c.director, c.accountant_name && `buxgalter: ${c.accountant_name}`].filter(Boolean).join(' · ') || '—'}</small>
            <span className="row">
              <small className={c.overdue_tasks ? 'error' : 'muted'}>
                {c.open_tasks ? `${c.open_tasks} ta ochiq vazifa` : "ochiq vazifa yo'q"}{c.overdue_tasks ? ` · ${c.overdue_tasks} tasi kechikkan` : ''}</small>
              {c.balance && c.balance.debt > 0 && <small className="error">qarz <b className="num">{somShort(c.balance.debt)}</b></small>}
            </span>
            {c.next_due && <small className="muted">eng yaqin muddat: {dmy(c.next_due)}</small>}
            {c.status !== 'active' && <small className="muted">{CL_STATUS[c.status]}</small>}
          </button>
        ))}
      </div>
      {open && <ClientSheet id={open} onClose={() => setOpen(null)} onEdit={manage ? (c) => { setOpen(null); setEdit(c); } : undefined} />}
      {edit && <EditSheet client={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
    </>
  );
}

function ClientSheet({ id, onClose, onEdit }: { id: string; onClose: () => void; onEdit?: (c: ClientFull) => void }) {
  const manage = useAuth((s) => s.can)('bookkeeping.manage');
  const [tab, setTab] = useState<'tasks' | 'pays'>('tasks');
  const q = useQuery({ queryKey: ['bk-client', id], queryFn: () => api<ClientFull>(`/v1/bk/clients/${id}`) });
  const rules = useQuery({ queryKey: ['bk-rules'], queryFn: () => api<Rule[]>('/v1/bk/rules') });
  const kinds = Object.fromEntries((rules.data ?? []).map((r) => [r.code, r.period])) as Record<string, Period>;
  const c = q.data;
  return (
    <div className="sheet" onClick={onClose}>
      <div className="card order-sheet proj-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>{c ? c.name : '…'}</h2>
          <span className="toolbar">{onEdit && c && <button className="btn btn-ghost" onClick={() => onEdit(c)}>Tahrirlash</button>}
            <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></span></div>
        {c && (
          <>
            <small className="muted">
              {[c.inn && `STIR ${c.inn}`, REGIME[c.regime], c.has_staff ? 'xodimlari bor' : 'xodimsiz', c.director, c.phone && phoneFmt(c.phone),
                c.accountant_name && `buxgalter: ${c.accountant_name}`, c.status !== 'active' && CL_STATUS[c.status]].filter(Boolean).join(' · ')}
              {c.phone && <a href={`tel:${c.phone}`} aria-label="Qo'ng'iroq" style={{ marginLeft: 6 }}><Phone size={14} /></a>}
            </small>
            {c.note && <small className="muted">{c.note}</small>}
            {c.balance && (
              <div className="proj-sum">
                <div><small>Abonent to'lovi / oy</small><b className="num">{som(c.fee ?? 0)}</b></div>
                <div><small>Hisoblangan</small><b className="num">{som(c.balance.charged)}</b></div>
                <div><small>To'langan</small><b className="num">{som(c.balance.paid)}</b></div>
                <div><small>{c.balance.debt < 0 ? 'Oldindan to\'lov' : 'Qarz'}</small><b className={`num ${c.balance.debt > 0 ? 'error' : ''}`}>{som(Math.abs(c.balance.debt))}</b></div>
              </div>
            )}
            <Tabs value={tab} onChange={setTab} items={[{ id: 'tasks', label: `Vazifalar ${c.tasks.filter((t) => t.status !== 'done').length}` },
              ...(manage ? [{ id: 'pays' as const, label: "To'lovlar" }] : [])]} />
            {tab === 'tasks' && <ClientTasks client={c} kinds={kinds} />}
            {tab === 'pays' && manage && <Payments client={c} />}
          </>
        )}
      </div>
    </div>
  );
}

function ClientTasks({ client, kinds }: { client: ClientFull; kinds: Record<string, Period> }) {
  const manage = useAuth((s) => s.can)('bookkeeping.manage');
  const refresh = useInvalidate();
  const [title, setTitle] = useState('');
  const [due, setDue] = useState(() => iso(new Date()));
  const [error, setError] = useState('');
  const add = useMutation({
    mutationFn: () => post(`/v1/bk/clients/${client.id}/tasks`, { title: title.trim(), due_on: due }),
    onSuccess: () => { refresh(); setTitle(''); setError(''); }, onError: (e) => setError(errText(e)),
  });
  const del = useMutation({
    mutationFn: (tid: string) => api(`/v1/bk/tasks/${tid}`, { method: 'DELETE' }),
    onSuccess: refresh, onError: (e) => setError(errText(e)),
  });
  return (
    <div className="proj-list">
      <form className="proj-add" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
        <input className="input" placeholder="Vazifa: bank ko'chirmasini olish" value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Vazifa nomi" />
        <input type="date" className="input" style={{ maxWidth: 170 }} value={due} onChange={(e) => setDue(e.target.value)} aria-label="Muddat" />
        <button className="btn btn-primary" disabled={add.isPending || !title.trim() || !due}><Plus size={17} aria-hidden />Qo'shish</button>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
      {client.tasks.length === 0 && <small className="muted">Vazifa yo'q. Kalendar hisobotlari har oy o'zi qo'shiladi.</small>}
      {client.tasks.map((t) => (
        <div key={t.id} className="bk-taskline">
          <TaskRow task={t} kind={kinds[t.rule_code ?? '']} showDate hideClient />
          {manage && <button type="button" className="btn btn-ghost btn-icon" aria-label={`${t.title} ni o'chirish`}
            onClick={() => { if (confirm(`"${t.title}" o'chirilsinmi?`)) del.mutate(t.id); }}><Trash2 size={16} /></button>}
        </div>
      ))}
    </div>
  );
}

function Payments({ client }: { client: ClientFull }) {
  const refresh = useInvalidate();
  const [amount, setAmount] = useState(client.balance && client.balance.debt > 0 ? String(client.balance.debt) : '');
  const [method, setMethod] = useState('otkazma');
  const [note, setNote] = useState('');
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [error, setError] = useState('');
  useEffect(() => { setKey(crypto.randomUUID()); }, [amount, method, note]);
  const add = useMutation({
    mutationFn: () => post(`/v1/bk/clients/${client.id}/payments`, { amount: Math.round(num(amount)), payment_type: method, ...(note.trim() ? { note: note.trim() } : {}) }, key),
    onSuccess: () => { refresh(); setAmount(''); setNote(''); setError(''); }, onError: (e) => setError(errText(e)),
  });
  const cancel = useMutation({
    mutationFn: (pid: string) => post(`/v1/bk/payments/${pid}/cancel`, {}),
    onSuccess: refresh, onError: (e) => setError(errText(e)),
  });
  return (
    <div className="proj-list">
      <form onSubmit={(e) => { e.preventDefault(); add.mutate(); }} style={{ display: 'grid', gap: 8 }}>
        <div className="pays">{Object.entries(PAY).map(([k, v]) => <button key={k} type="button" className="btn chip" aria-pressed={method === k} onClick={() => setMethod(k)}>{v}</button>)}</div>
        <div className="proj-add">
          <input className="input num" inputMode="numeric" style={{ maxWidth: 180 }} placeholder="Summa, so'm" aria-label="To'lov summasi" value={amount} onChange={(e) => setAmount(e.target.value)} />
          <input className="input" placeholder="Izoh: oktabr uchun" value={note} onChange={(e) => setNote(e.target.value)} aria-label="Izoh" />
          <button className="btn btn-success" disabled={add.isPending || !(num(amount) > 0)}>{add.isPending ? 'Saqlanmoqda…' : 'Qabul qilish'}</button>
        </div>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
      {client.payments.length === 0 && <small className="muted">To'lov yo'q.</small>}
      {client.payments.map((p) => (
        <div key={p.id} className={`row proj-line${p.cancelled ? ' off' : ''}`}>
          <span><b>{PAY[p.payment_type]}</b><small className="muted"> {dmy(p.paid_on)}{p.note ? ` · ${p.note}` : ''}{p.cancelled ? ' · bekor' : ''}</small></span>
          <span className="toolbar"><b className="num">{som(p.amount)}</b>
            {!p.cancelled && <button className="btn btn-ghost" style={{ minHeight: 32 }}
              onClick={() => { if (confirm(`${som(p.amount)} to'lov bekor qilinsinmi?`)) cancel.mutate(p.id); }}>Bekor</button>}</span>
        </div>
      ))}
      {client.charges.length > 0 && <h4 className="bk-h">Hisoblangan abonent to'lovlari</h4>}
      {client.charges.map((c) => (
        <div key={c.month} className="row proj-line"><span>{monthName(c.month)}</span><b className="num">{som(c.amount)}</b></div>
      ))}
    </div>
  );
}

function EditSheet({ client, onClose }: { client: ClientFull | null; onClose: () => void }) {
  const refresh = useInvalidate();
  const users = useQuery({ queryKey: ['users'], queryFn: () => api<User[]>('/v1/users') });
  const [f, setF] = useState({
    name: client?.name ?? '', inn: client?.inn ?? '', regime: client?.regime ?? 'umumiy' as Regime, has_staff: client?.has_staff ?? true,
    director: client?.director ?? '', phone: client?.phone ?? '', accountant_id: client?.accountant_id ?? '',
    fee: client ? String(client.fee || '') : '', start_on: client?.start_on ?? iso(new Date()), note: client?.note ?? '',
  });
  const [error, setError] = useState('');
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const save = useMutation({
    mutationFn: () => {
      const body = { name: f.name.trim(), inn: f.inn.trim(), regime: f.regime, has_staff: f.has_staff, director: f.director.trim(), phone: f.phone.trim(),
        accountant_id: f.accountant_id || null, fee: Math.round(num(f.fee) || 0), start_on: f.start_on, note: f.note.trim() };
      return client ? api(`/v1/bk/clients/${client.id}`, { method: 'PATCH', body: JSON.stringify(body) }) : post('/v1/bk/clients', body);
    },
    onSuccess: () => { refresh(); onClose(); }, onError: (e) => setError(errText(e)),
  });
  const status = useMutation({
    mutationFn: (s: Client['status']) => api(`/v1/bk/clients/${client!.id}`, { method: 'PATCH', body: JSON.stringify({ status: s }) }),
    onSuccess: () => { refresh(); onClose(); }, onError: (e) => setError(errText(e)),
  });
  return (
    <div className="sheet" onClick={onClose}>
      <form className="card order-sheet" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>{client ? `${client.name}: tahrirlash` : 'Yangi mijoz korxona'}</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        <div className="field"><label htmlFor="bn">Korxona nomi</label><input id="bn" className="input" required placeholder='"Orient Trade" MChJ' value={f.name} onChange={set('name')} /></div>
        <div className="svc-two">
          <div className="field"><label htmlFor="bi">STIR (YaTT — JShShIR)</label><input id="bi" className="input num" inputMode="numeric" maxLength={14} value={f.inn} onChange={set('inn')} /></div>
          <div className="field"><label htmlFor="bf">Abonent to'lovi / oy, so'm</label><input id="bf" className="input num" inputMode="numeric" value={f.fee} onChange={set('fee')} /></div>
        </div>
        <div className="field"><span className="label">Soliq rejimi</span>
          <div className="cats">{(Object.keys(REGIME) as Regime[]).map((k) => (
            <button key={k} type="button" className="btn chip" aria-pressed={f.regime === k} onClick={() => setF({ ...f, regime: k })}>{REGIME[k]}</button>
          ))}</div></div>
        <label className="row" style={{ justifyContent: 'flex-start', gap: 8, fontSize: 14 }}>
          <input type="checkbox" checked={f.has_staff} onChange={(e) => setF({ ...f, has_staff: e.target.checked })} /> Xodimlari bor (ish haqi hisobotlari)</label>
        <div className="svc-two">
          <div className="field"><label htmlFor="bd">Rahbar</label><input id="bd" className="input" value={f.director} onChange={set('director')} /></div>
          <div className="field"><label htmlFor="bp">Telefon</label><input id="bp" className="input num" inputMode="tel" placeholder="+998" value={f.phone} onChange={set('phone')} /></div>
        </div>
        <div className="svc-two">
          <div className="field"><label htmlFor="ba">Mas'ul buxgalter</label>
            <select id="ba" className="input" value={f.accountant_id} onChange={set('accountant_id')}>
              <option value="">— tanlanmagan —</option>
              {(users.data ?? []).filter((u) => u.status === 'active').map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </select></div>
          <div className="field"><label htmlFor="bs">Xizmat boshlangan sana</label><input id="bs" type="date" className="input" value={f.start_on} onChange={set('start_on')} /></div>
        </div>
        <small className="muted">Buxgalterni Sozlamalar → Foydalanuvchilar'da "Buxgalter" roli bilan qo'shing: u faqat o'z korxonalarini ko'radi, to'lovlarni ko'rmaydi.</small>
        <div className="field"><label htmlFor="bno">Izoh</label><input id="bno" className="input" value={f.note} onChange={set('note')} /></div>
        {client && (
          <div className="cats">{(Object.keys(CL_STATUS) as Client['status'][]).map((k) => (
            <button key={k} type="button" className="btn chip" aria-pressed={client.status === k} disabled={status.isPending}
              onClick={() => { if (k !== client.status && (k !== 'closed' || confirm("Korxona yopilsinmi? Yangi hisobot va abonent to'lovi hisoblanmaydi."))) status.mutate(k); }}>{CL_STATUS[k]}</button>
          ))}</div>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn btn-primary" style={{ width: '100%' }} disabled={save.isPending || !f.name.trim()}>{save.isPending ? 'Saqlanmoqda…' : 'Saqlash'}</button>
      </form>
    </div>
  );
}

// ---------------------------------------------------------------- hisobot turlari

function RulesSheet({ onClose }: { onClose: () => void }) {
  const refresh = useInvalidate();
  const rules = useQuery({ queryKey: ['bk-rules'], queryFn: () => api<Rule[]>('/v1/bk/rules') });
  const [error, setError] = useState('');
  const [nf, setNf] = useState({ title: '', period: 'month' as Period, due_day: '20', regimes: ['umumiy'] as Regime[] });
  const upd = useMutation({
    mutationFn: ({ id, ...body }: Partial<Rule> & { id: string }) => api(`/v1/bk/rules/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
    onSuccess: () => { setError(''); refresh(); }, onError: (e) => setError(errText(e)),
  });
  const add = useMutation({
    mutationFn: () => post('/v1/bk/rules', { code: `r${Date.now().toString(36)}`, title: nf.title.trim(), period: nf.period,
      due_day: Math.min(31, Math.max(1, Math.round(num(nf.due_day) || 1))), due_offset: 1, regimes: nf.regimes }),
    onSuccess: () => { setError(''); setNf({ ...nf, title: '' }); refresh(); }, onError: (e) => setError(errText(e)),
  });
  return (
    <div className="sheet" onClick={onClose}>
      <div className="card order-sheet proj-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>Hisobot turlari</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        <small className="muted">Muddatlar taxminiy kiritilgan — amaldagi Soliq kodeksiga qarab tekshiring. O'zgarish keyingi oylarga amal qiladi.
          "Oy keyin" — davr tugagandan necha oy o'tib topshiriladi (yillik hisobot: 2 → fevral).</small>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="proj-list">
          {rules.data?.length === 0 && <small className="muted">Ro'yxat kalendar birinchi ochilganda to'ldiriladi.</small>}
          {rules.data?.map((r) => (
            <div key={r.id} className={`bk-rule${r.active ? '' : ' off'}`}>
              <label className="row" style={{ justifyContent: 'flex-start', gap: 8 }}>
                <input type="checkbox" checked={r.active} onChange={(e) => upd.mutate({ id: r.id, active: e.target.checked })} aria-label={`${r.title} yoqilgan`} />
                <span className="who"><b>{r.title}</b>
                  <small className="muted">{PERIOD[r.period]} · {r.regimes.map((x) => REGIME[x]).join(', ')}{r.staff_only ? ' · xodimi borlarga' : ''}</small></span>
              </label>
              <span className="bk-due">
                <input className="input num" inputMode="numeric" defaultValue={r.due_offset} aria-label={`${r.title}: necha oy keyin`}
                  onBlur={(e) => { const v = Math.round(num(e.target.value)); if (v !== r.due_offset && v >= 0 && v <= 12) upd.mutate({ id: r.id, due_offset: v }); }} />
                <small className="muted">oy keyin,</small>
                <input className="input num" inputMode="numeric" defaultValue={r.due_day} aria-label={`${r.title}: kuni`}
                  onBlur={(e) => { const v = Math.round(num(e.target.value)); if (v !== r.due_day && v >= 1 && v <= 31) upd.mutate({ id: r.id, due_day: v }); }} />
                <small className="muted">-kun</small>
              </span>
            </div>
          ))}
        </div>
        <h4 className="bk-h">Yangi hisobot turi</h4>
        <form className="proj-costform" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
          <input className="input" placeholder="Masalan: Statistika hisoboti" value={nf.title} onChange={(e) => setNf({ ...nf, title: e.target.value })} aria-label="Hisobot nomi" />
          <div className="cats">{(Object.keys(PERIOD) as Period[]).map((k) => (
            <button key={k} type="button" className="btn chip" aria-pressed={nf.period === k} onClick={() => setNf({ ...nf, period: k })}>{PERIOD[k]}</button>
          ))}</div>
          <div className="cats">{(Object.keys(REGIME) as Regime[]).map((k) => (
            <button key={k} type="button" className="btn chip" aria-pressed={nf.regimes.includes(k)}
              onClick={() => setNf({ ...nf, regimes: nf.regimes.includes(k) ? nf.regimes.filter((x) => x !== k) : [...nf.regimes, k] })}>{REGIME[k]}</button>
          ))}</div>
          <div className="proj-add">
            <small className="muted">Topshirish kuni (keyingi oyning)</small>
            <input className="input num" inputMode="numeric" style={{ width: 70 }} value={nf.due_day} onChange={(e) => setNf({ ...nf, due_day: e.target.value })} aria-label="Topshirish kuni" />
            <button className="btn btn-primary" disabled={add.isPending || !nf.title.trim() || nf.regimes.length === 0}><Plus size={17} aria-hidden />Qo'shish</button>
          </div>
        </form>
      </div>
    </div>
  );
}
