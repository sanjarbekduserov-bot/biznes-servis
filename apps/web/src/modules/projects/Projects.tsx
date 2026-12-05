import { useEffect, useState } from 'react';
import { AlarmClock, Banknote, Briefcase, Check, HardHat, MapPin, Phone, Plus, Search, Trash2, Wallet, X } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Product } from '@biznes/schemas';
import { ApiError, api, post } from '../../shared/api/client';
import { useAuth } from '../../shared/auth';
import { phoneFmt, qty, som, somShort } from '../../shared/format';
import { Empty, Kpi, Tabs } from '../../shared/ui/kit';
import { DocActivity } from '../../shared/DocActivity';

// Loyihalar (021): obyektlar, vazifalar (bajarilish foizi), xarajatlar (ombordan material), mijoz to'lovlari, foyda.
type Status = 'planned' | 'active' | 'paused' | 'done' | 'cancelled';
type Kind = 'material' | 'labor' | 'equipment' | 'other';
interface Summary {
  budget: number; cost: number; cost_by_kind: Partial<Record<Kind, number>>; progress: number; tasks: number; tasks_done: number;
  contract?: number; paid?: number; client_debt?: number; profit?: number; cash?: number;
}
interface Project {
  id: string; number: number; name: string; client_name: string; client_phone: string; address: string; status: Status;
  start_on: string | null; due_on: string | null; manager_id: string | null; manager_name: string | null; overdue: boolean; summary: Summary;
}
interface Task { id: string; title: string; status: 'todo' | 'doing' | 'done'; weight: number; due_on: string | null; assignee_id: string | null; assignee_name: string | null }
interface Cost { id: string; kind: Kind; amount: number; qty: number | null; note: string; spent_on: string; cancelled: boolean; product_name: string | null; unit: string | null; user_name: string }
interface Payment { id: string; amount: number; payment_type: string; note: string; paid_on: string; cancelled: boolean }
interface ProjectFull extends Project { note: string; budget: number; contract?: number; tasks: Task[]; costs: Cost[]; payments: Payment[] }
interface Stats { active: number; contract: number; paid: number; cost: number; client_debt: number; overdue: number; paid_month: number }
interface User { id: string; name: string; role: string; status: string }

const STATUS: Record<Status, string> = { planned: 'Rejada', active: 'Jarayonda', paused: "To'xtatilgan", done: 'Tugallangan', cancelled: 'Bekor' };
const BADGE: Record<Status, string> = { planned: 'badge-warn', active: 'badge-ok', paused: 'badge-warn', done: 'badge-ok', cancelled: 'badge-bad' };
const KIND: Record<Kind, string> = { material: 'Material', labor: 'Ish haqi', equipment: 'Texnika', other: 'Boshqa' };
const PAY: Record<string, string> = { naqd: 'Naqd', karta: 'Karta', click_payme: 'Click/Payme', otkazma: "O'tkazma" };
const TASK_NEXT = { todo: 'doing', doing: 'done', done: 'todo' } as const;
const TASK_LABEL = { todo: 'Kutilmoqda', doing: 'Jarayonda', done: 'Bajarildi' } as const;
const dmy = (d: string) => d.slice(0, 10).split('-').reverse().join('.');
const num = (s: string) => Number(s.replace(/\s/g, '').replace(',', '.'));
const errText = (e: unknown) => (e instanceof ApiError ? e.message : "Aloqa yo'q");
const useInvalidate = () => {
  const qc = useQueryClient();
  return () => { for (const k of ['proj-list', 'proj-one', 'proj-stats', 'products']) void qc.invalidateQueries({ queryKey: [k] }); };
};

export function Projects() {
  const can = useAuth((s) => s.can);
  const manage = can('projects.manage');
  const [closed, setClosed] = useState(false);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [edit, setEdit] = useState<ProjectFull | 'new' | null>(null);
  const stats = useQuery({ queryKey: ['proj-stats'], enabled: manage, queryFn: () => api<Stats>('/v1/proj/stats') });
  const list = useQuery({ queryKey: ['proj-list', closed, q],
    queryFn: () => api<Project[]>(`/v1/proj/projects?${new URLSearchParams({ ...(closed ? { closed: '1' } : {}), ...(q.trim() ? { q: q.trim() } : {}) })}`) });
  const st = stats.data;
  return (
    <>
      {manage && (
        <div className="kpis2">
          <Kpi icon={Briefcase} tone="info" label="Faol loyihalar" value={st?.active ?? '—'} hint={st?.overdue ? `${st.overdue} tasi muddatidan o'tgan` : "muddati o'tgani yo'q"} />
          <Kpi icon={Banknote} tone="violet" label="Shartnomalar" value={st ? somShort(st.contract) : '—'} hint={st ? `xarajat ${somShort(st.cost)}` : undefined} />
          <Kpi icon={Wallet} tone="ok" label="Mijozlardan tushdi" value={st ? somShort(st.paid) : '—'} hint={st ? `shu oy ${somShort(st.paid_month)}` : undefined} />
          <Kpi icon={AlarmClock} tone={st?.client_debt ? 'bad' : 'ok'} label="Mijozlar qarzi" value={st ? somShort(st.client_debt) : '—'} hint="shartnoma − tushgan" />
        </div>
      )}
      <div className="toolbar" style={{ marginBottom: 12 }}>
        <label className="search" style={{ flex: 1 }}><Search size={17} aria-hidden />
          <input className="input" placeholder="Loyiha, mijoz yoki manzil" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Loyiha qidirish" /></label>
        <button className="btn chip" aria-pressed={closed} onClick={() => setClosed(!closed)}>Tugallanganlar</button>
        {manage && <button className="btn btn-primary" onClick={() => setEdit('new')}><Plus size={18} aria-hidden />Loyiha</button>}
      </div>
      {list.data?.length === 0 && (
        <Empty icon={HardHat} title={closed ? "Tugallangan loyiha yo'q" : "Faol loyiha yo'q"}>
          {manage ? '"Loyiha" tugmasi: obyekt nomi, mijoz, shartnoma summasi va muddat.' : "Sizga hali loyiha biriktirilmagan."}
        </Empty>
      )}
      <div className="proj-grid">
        {list.data?.map((p) => {
          const s = p.summary;
          const over = s.budget > 0 && s.cost > s.budget;
          return (
            <button key={p.id} className={`card proj-card${p.overdue ? ' late' : ''}`} onClick={() => setOpen(p.id)}>
              <span className="row"><b>№{p.number} · {p.name}</b><span className={`badge ${BADGE[p.status]}`}>{STATUS[p.status]}</span></span>
              <small className="muted">{[p.client_name, p.manager_name && `prorab: ${p.manager_name}`].filter(Boolean).join(' · ') || '—'}</small>
              {p.address && <small className="muted"><MapPin size={13} aria-hidden /> {p.address}</small>}
              <span className="proj-progress"><span className="track"><span className="t-ok" style={{ width: `${s.progress}%` }} /></span>
                <small className="num">{s.progress}%{s.tasks ? ` · ${s.tasks_done}/${s.tasks} vazifa` : ''}</small></span>
              <span className="row"><small className={over ? 'error' : 'muted'}>xarajat <b className="num">{somShort(s.cost)}</b>{s.budget ? ` / ${somShort(s.budget)}` : ''}</small>
                {s.profit !== undefined && <small className={s.profit < 0 ? 'error' : 'muted'}>foyda <b className="num">{somShort(s.profit)}</b></small>}</span>
              {p.due_on && <small className={p.overdue ? 'error' : 'muted'}>muddat: {dmy(p.due_on)}{p.overdue ? " — o'tib ketgan" : ''}</small>}
            </button>
          );
        })}
      </div>
      {open && <ProjectSheet id={open} onClose={() => setOpen(null)} onEdit={manage ? (p) => { setOpen(null); setEdit(p); } : undefined} />}
      {edit && <EditSheet project={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
    </>
  );
}

function ProjectSheet({ id, onClose, onEdit }: { id: string; onClose: () => void; onEdit?: (p: ProjectFull) => void }) {
  const can = useAuth((s) => s.can);
  const manage = can('projects.manage');
  const refresh = useInvalidate();
  const [tab, setTab] = useState<'tasks' | 'costs' | 'pays'>('tasks');
  const [error, setError] = useState('');
  const q = useQuery({ queryKey: ['proj-one', id], queryFn: () => api<ProjectFull>(`/v1/proj/projects/${id}`) });
  const status = useMutation({
    mutationFn: (s: Status) => api(`/v1/proj/projects/${id}`, { method: 'PATCH', body: JSON.stringify({ status: s }) }),
    onSuccess: refresh, onError: (e) => setError(errText(e)),
  });
  const p = q.data;
  const s = p?.summary;
  const closed = p ? p.status === 'done' || p.status === 'cancelled' : false;
  return (
    <div className="sheet" onClick={onClose}>
      <div className="card order-sheet proj-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>{p ? `№${p.number} · ${p.name}` : '…'}</h2>
          <span className="toolbar">{onEdit && p && <button className="btn btn-ghost" onClick={() => onEdit(p)}>Tahrirlash</button>}
            <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></span></div>
        {p && s && (
          <>
            <small className="muted">
              {[p.client_name, p.client_phone && phoneFmt(p.client_phone), p.address, p.manager_name && `prorab: ${p.manager_name}`,
                p.start_on && `${dmy(p.start_on)}${p.due_on ? ` — ${dmy(p.due_on)}` : ''}`].filter(Boolean).join(' · ')}
              {p.client_phone && <a href={`tel:${p.client_phone}`} aria-label="Mijozga qo'ng'iroq" style={{ marginLeft: 6 }}><Phone size={14} /></a>}
            </small>
            <div className="proj-sum">
              {s.contract !== undefined && <div><small>Shartnoma</small><b className="num">{som(s.contract)}</b></div>}
              <div><small>Xarajat{s.budget ? ` / byudjet ${somShort(s.budget)}` : ''}</small><b className={`num ${s.budget && s.cost > s.budget ? 'error' : ''}`}>{som(s.cost)}</b></div>
              {s.paid !== undefined && <div><small>Mijozdan tushdi</small><b className="num">{som(s.paid)}</b></div>}
              {s.client_debt !== undefined && <div><small>Mijoz qarzi</small><b className={`num ${s.client_debt ? 'error' : ''}`}>{som(s.client_debt)}</b></div>}
              {s.profit !== undefined && <div><small>Foyda (shartnoma − xarajat)</small><b className={`num ${s.profit < 0 ? 'error' : ''}`}>{som(s.profit)}</b></div>}
              {s.cash !== undefined && <div><small>Qo'lda (tushgan − xarajat)</small><b className={`num ${s.cash < 0 ? 'error' : ''}`}>{som(s.cash)}</b></div>}
            </div>
            <small className="muted">{(Object.keys(KIND) as Kind[]).filter((k) => s.cost_by_kind[k]).map((k) => `${KIND[k]}: ${somShort(s.cost_by_kind[k]!)}`).join(' · ')}</small>
            <span className="proj-progress"><span className="track"><span className="t-ok" style={{ width: `${s.progress}%` }} /></span><small className="num">{s.progress}% bajarildi</small></span>
            {manage && (
              <div className="cats">
                {(['planned', 'active', 'paused', 'done', 'cancelled'] as Status[]).map((k) => (
                  <button key={k} type="button" className="btn chip" aria-pressed={p.status === k} disabled={status.isPending}
                    onClick={() => { if (k !== p.status && (k !== 'cancelled' || confirm('Loyiha bekor qilinsinmi?'))) status.mutate(k); }}>{STATUS[k]}</button>
                ))}
              </div>
            )}
            {closed && <p className="muted" style={{ margin: 0 }}>Loyiha yopilgan: xarajat va vazifa qo'shish uchun "Jarayonda" ni tanlang.</p>}
            {error && <p className="error" role="alert">{error}</p>}
            <Tabs value={tab} onChange={setTab} items={[{ id: 'tasks', label: `Vazifalar ${s.tasks_done}/${s.tasks}` }, { id: 'costs', label: 'Xarajatlar' },
              ...(manage ? [{ id: 'pays' as const, label: "Mijoz to'lovlari" }] : [])]} />
            {tab === 'tasks' && <Tasks project={p} closed={closed} />}
            {tab === 'costs' && <Costs project={p} closed={closed} />}
            {tab === 'pays' && manage && <Payments project={p} closed={closed} />}
            {manage && <DocActivity entity="project" id={p.id} />}
          </>
        )}
      </div>
    </div>
  );
}

function Tasks({ project, closed }: { project: ProjectFull; closed: boolean }) {
  const can = useAuth((s) => s.can);
  const manage = can('projects.manage');
  const refresh = useInvalidate();
  const users = useQuery({ queryKey: ['users'], enabled: manage, queryFn: () => api<User[]>('/v1/users') });
  const [title, setTitle] = useState('');
  const [weight, setWeight] = useState('1');
  const [assignee, setAssignee] = useState('');
  const [error, setError] = useState('');
  const add = useMutation({
    mutationFn: () => post(`/v1/proj/projects/${project.id}/tasks`, { title: title.trim(), weight: Math.min(100, Math.max(1, Math.round(num(weight) || 1))),
      ...(assignee ? { assignee_id: assignee } : {}) }),
    onSuccess: () => { refresh(); setTitle(''); setWeight('1'); setError(''); }, onError: (e) => setError(errText(e)),
  });
  const upd = useMutation({
    mutationFn: (t: Task) => api(`/v1/proj/tasks/${t.id}`, { method: 'PATCH', body: JSON.stringify({ status: TASK_NEXT[t.status] }) }),
    onSuccess: refresh, onError: (e) => setError(errText(e)),
  });
  const del = useMutation({
    mutationFn: (tid: string) => api(`/v1/proj/tasks/${tid}`, { method: 'DELETE' }),
    onSuccess: refresh, onError: (e) => setError(errText(e)),
  });
  return (
    <div className="proj-list">
      {project.tasks.length === 0 && <small className="muted">Vazifa yo'q. Masalan: poydevor, devor, tom, elektr, suvoq.</small>}
      {project.tasks.map((t) => (
        <div key={t.id} className={`proj-task s-${t.status}`}>
          <button type="button" className="proj-check" aria-label={`${t.title}: ${TASK_LABEL[t.status]} → ${TASK_LABEL[TASK_NEXT[t.status]]}`} disabled={closed || upd.isPending}
            onClick={() => upd.mutate(t)}>{t.status === 'done' ? <Check size={16} /> : t.status === 'doing' ? <span className="dot" /> : null}</button>
          <span className="who"><b>{t.title}</b><small className="muted">{TASK_LABEL[t.status]}{t.weight > 1 ? ` · ulushi ${t.weight}` : ''}{t.assignee_name ? ` · ${t.assignee_name}` : ''}</small></span>
          {manage && !closed && <button type="button" className="btn btn-ghost btn-icon" aria-label={`${t.title} ni o'chirish`}
            onClick={() => { if (confirm(`"${t.title}" o'chirilsinmi?`)) del.mutate(t.id); }}><Trash2 size={16} /></button>}
        </div>
      ))}
      {!closed && (
        <form className="proj-add" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
          <input className="input" placeholder="Yangi vazifa: tom yopish" value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Vazifa nomi" />
          <input className="input num" inputMode="numeric" style={{ width: 70 }} title="Ulushi (og'irligi): katta ish — katta son" aria-label="Vazifa ulushi" value={weight} onChange={(e) => setWeight(e.target.value)} />
          {manage && (
            <select className="input" value={assignee} onChange={(e) => setAssignee(e.target.value)} aria-label="Bajaruvchi">
              <option value="">— bajaruvchi —</option>
              {(users.data ?? []).filter((u) => u.status === 'active').map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </select>
          )}
          <button className="btn btn-primary" disabled={add.isPending || !title.trim()}><Plus size={17} aria-hidden />Qo'shish</button>
        </form>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}

function Costs({ project, closed }: { project: ProjectFull; closed: boolean }) {
  const can = useAuth((s) => s.can);
  const manage = can('projects.manage');
  const refresh = useInvalidate();
  const [kind, setKind] = useState<Kind>('material');
  const [fromStock, setFromStock] = useState(true);
  const [q, setQ] = useState('');
  const [prod, setProd] = useState<Product | null>(null);
  const [amountQty, setAmountQty] = useState('');
  const [note, setNote] = useState('');
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [error, setError] = useState('');
  useEffect(() => { setKey(crypto.randomUUID()); }, [kind, fromStock, prod, amountQty, note]);
  const stock = kind === 'material' && fromStock;
  const found = useQuery({ queryKey: ['products', 'proj', q], enabled: stock && q.trim().length >= 2,
    queryFn: () => api<{ items: Product[] }>(`/v1/products?sellable=1&limit=8&q=${encodeURIComponent(q.trim())}`) });
  const add = useMutation({
    mutationFn: () => post(`/v1/proj/projects/${project.id}/costs`, stock
      ? { kind, product_id: prod!.id, qty: num(amountQty), ...(note.trim() ? { note: note.trim() } : {}) }
      : { kind, amount: Math.round(num(amountQty)), ...(note.trim() ? { note: note.trim() } : {}) }, key),
    onSuccess: () => { refresh(); setProd(null); setAmountQty(''); setNote(''); setQ(''); setError(''); }, onError: (e) => setError(errText(e)),
  });
  const cancel = useMutation({
    mutationFn: (cid: string) => post(`/v1/proj/costs/${cid}/cancel`, {}),
    onSuccess: refresh, onError: (e) => setError(errText(e)),
  });
  const n = num(amountQty);
  return (
    <div className="proj-list">
      {!closed && (
        <form className="proj-costform" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
          <div className="cats">{(Object.keys(KIND) as Kind[]).map((k) => (
            <button key={k} type="button" className="btn chip" aria-pressed={kind === k} onClick={() => setKind(k)}>{KIND[k]}</button>
          ))}</div>
          {kind === 'material' && (
            <label className="row" style={{ justifyContent: 'flex-start', gap: 8, fontSize: 14 }}>
              <input type="checkbox" checked={fromStock} onChange={(e) => setFromStock(e.target.checked)} /> Ombordan olish (qoldiq kamayadi)</label>
          )}
          {stock && !prod && (
            <>
              <label className="search"><Search size={17} aria-hidden />
                <input className="input" placeholder="Material: sement, g'isht, armatura…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Material qidirish" /></label>
              {q.trim().length >= 2 && <div className="cats">
                {found.data?.items.map((p) => <button key={p.id} type="button" className="btn chip" onClick={() => setProd(p)}>{p.name} <small className="muted">{qty(p.stock)} {p.unit}</small></button>)}
                {found.data?.items.length === 0 && <small className="muted">Omborda topilmadi — "Ombordan olish"ni o'chirib summani yozing.</small>}
              </div>}
            </>
          )}
          {stock && prod && <div className="row"><span><b>{prod.name}</b> <small className="muted">omborda {qty(prod.stock)} {prod.unit} · {som(prod.buy_price)} / {prod.unit}</small></span>
            <button type="button" className="btn btn-ghost btn-icon" aria-label="Boshqa material" onClick={() => setProd(null)}><X size={16} /></button></div>}
          {(!stock || prod) && (
            <div className="proj-add">
              <input className="input num" inputMode="decimal" style={{ maxWidth: 160 }} placeholder={stock ? `Miqdor, ${prod?.unit}` : "Summa, so'm"}
                aria-label={stock ? 'Miqdor' : 'Summa'} value={amountQty} onChange={(e) => setAmountQty(e.target.value)} />
              <input className="input" placeholder="Izoh: brigada, kran 2 soat…" value={note} onChange={(e) => setNote(e.target.value)} aria-label="Izoh" />
              <button className="btn btn-primary" disabled={add.isPending || !(n > 0)}>
                {add.isPending ? 'Saqlanmoqda…' : `Yozish${n > 0 ? `: ${som(stock && prod ? n * prod.buy_price : n)}` : ''}`}</button>
            </div>
          )}
        </form>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      {project.costs.length === 0 && <small className="muted">Xarajat yo'q.</small>}
      {project.costs.map((c) => (
        <div key={c.id} className={`row proj-line${c.cancelled ? ' off' : ''}`}>
          <span><b>{c.product_name ? `${c.product_name} · ${qty(c.qty!)} ${c.unit}` : KIND[c.kind]}</b>
            <small className="muted"> {dmy(c.spent_on)}{c.note ? ` · ${c.note}` : ''} · {c.user_name}{c.cancelled ? ' · bekor' : ''}</small></span>
          <span className="toolbar"><b className="num">{som(c.amount)}</b>
            {manage && !closed && !c.cancelled && <button className="btn btn-ghost" style={{ minHeight: 32 }}
              onClick={() => { if (confirm(`${som(c.amount)} xarajat bekor qilinsinmi?${c.product_name ? ' Material omborga qaytadi.' : ''}`)) cancel.mutate(c.id); }}>Bekor</button>}</span>
        </div>
      ))}
    </div>
  );
}

function Payments({ project, closed }: { project: ProjectFull; closed: boolean }) {
  const refresh = useInvalidate();
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('otkazma');
  const [note, setNote] = useState('');
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [error, setError] = useState('');
  useEffect(() => { setKey(crypto.randomUUID()); }, [amount, method, note]);
  const add = useMutation({
    mutationFn: () => post(`/v1/proj/projects/${project.id}/payments`, { amount: Math.round(num(amount)), payment_type: method, ...(note.trim() ? { note: note.trim() } : {}) }, key),
    onSuccess: () => { refresh(); setAmount(''); setNote(''); setError(''); }, onError: (e) => setError(errText(e)),
  });
  const cancel = useMutation({
    mutationFn: (pid: string) => post(`/v1/proj/payments/${pid}/cancel`, {}),
    onSuccess: refresh, onError: (e) => setError(errText(e)),
  });
  return (
    <div className="proj-list">
      {!closed && (
        <form onSubmit={(e) => { e.preventDefault(); add.mutate(); }} style={{ display: 'grid', gap: 8 }}>
          <div className="pays">{Object.entries(PAY).map(([k, v]) => <button key={k} type="button" className="btn chip" aria-pressed={method === k} onClick={() => setMethod(k)}>{v}</button>)}</div>
          <div className="proj-add">
            <input className="input num" inputMode="numeric" style={{ maxWidth: 180 }} placeholder="Summa, so'm" aria-label="To'lov summasi" value={amount} onChange={(e) => setAmount(e.target.value)} />
            <input className="input" placeholder="Izoh: avans, 2-bosqich…" value={note} onChange={(e) => setNote(e.target.value)} aria-label="Izoh" />
            <button className="btn btn-success" disabled={add.isPending || !(num(amount) > 0)}>{add.isPending ? 'Saqlanmoqda…' : 'Qabul qilish'}</button>
          </div>
        </form>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      {project.payments.length === 0 && <small className="muted">To'lov yo'q.</small>}
      {project.payments.map((p) => (
        <div key={p.id} className={`row proj-line${p.cancelled ? ' off' : ''}`}>
          <span><b>{PAY[p.payment_type]}</b><small className="muted"> {dmy(p.paid_on)}{p.note ? ` · ${p.note}` : ''}{p.cancelled ? ' · bekor' : ''}</small></span>
          <span className="toolbar"><b className="num">{som(p.amount)}</b>
            {!p.cancelled && <button className="btn btn-ghost" style={{ minHeight: 32 }}
              onClick={() => { if (confirm(`${som(p.amount)} to'lov bekor qilinsinmi?`)) cancel.mutate(p.id); }}>Bekor</button>}</span>
        </div>
      ))}
    </div>
  );
}

function EditSheet({ project, onClose }: { project: ProjectFull | null; onClose: () => void }) {
  const refresh = useInvalidate();
  const users = useQuery({ queryKey: ['users'], queryFn: () => api<User[]>('/v1/users') });
  const [f, setF] = useState({
    name: project?.name ?? '', client_name: project?.client_name ?? '', client_phone: project?.client_phone ?? '', address: project?.address ?? '',
    contract: project?.contract !== undefined ? String(project.contract) : '', budget: project ? String(project.budget || '') : '',
    start_on: project?.start_on ?? '', due_on: project?.due_on ?? '', manager_id: project?.manager_id ?? '', note: project?.note ?? '',
  });
  const [error, setError] = useState('');
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const save = useMutation({
    mutationFn: () => {
      const body = { name: f.name.trim(), client_name: f.client_name.trim(), client_phone: f.client_phone.trim(), address: f.address.trim(),
        contract: Math.round(num(f.contract) || 0), budget: Math.round(num(f.budget) || 0), start_on: f.start_on || null, due_on: f.due_on || null,
        manager_id: f.manager_id || null, note: f.note.trim() };
      return project ? api(`/v1/proj/projects/${project.id}`, { method: 'PATCH', body: JSON.stringify(body) }) : post('/v1/proj/projects', body);
    },
    onSuccess: () => { refresh(); onClose(); }, onError: (e) => setError(errText(e)),
  });
  return (
    <div className="sheet" onClick={onClose}>
      <form className="card order-sheet" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>{project ? `№${project.number}: tahrirlash` : 'Yangi loyiha'}</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        <div className="field"><label htmlFor="pn">Loyiha (obyekt) nomi</label><input id="pn" className="input" required placeholder="Hovli uy, Chilonzor 5-kvartal" value={f.name} onChange={set('name')} /></div>
        <div className="svc-two">
          <div className="field"><label htmlFor="pc">Mijoz</label><input id="pc" className="input" value={f.client_name} onChange={set('client_name')} /></div>
          <div className="field"><label htmlFor="pcp">Mijoz telefoni</label><input id="pcp" className="input num" inputMode="tel" placeholder="+998" value={f.client_phone} onChange={set('client_phone')} /></div>
        </div>
        <div className="field"><label htmlFor="pa">Manzil</label><input id="pa" className="input" value={f.address} onChange={set('address')} /></div>
        <div className="svc-two">
          <div className="field"><label htmlFor="pk">Shartnoma summasi, so'm</label><input id="pk" className="input num" inputMode="numeric" value={f.contract} onChange={set('contract')} /></div>
          <div className="field"><label htmlFor="pb">Byudjet (rejadagi xarajat), so'm</label><input id="pb" className="input num" inputMode="numeric" value={f.budget} onChange={set('budget')} /></div>
        </div>
        <div className="svc-two">
          <div className="field"><label htmlFor="ps">Boshlanish</label><input id="ps" type="date" className="input" value={f.start_on} onChange={set('start_on')} /></div>
          <div className="field"><label htmlFor="pd">Topshirish muddati</label><input id="pd" type="date" className="input" value={f.due_on} onChange={set('due_on')} /></div>
        </div>
        <div className="field"><label htmlFor="pm">Mas'ul (prorab)</label>
          <select id="pm" className="input" value={f.manager_id} onChange={set('manager_id')}>
            <option value="">— tanlanmagan —</option>
            {(users.data ?? []).filter((u) => u.status === 'active').map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
          <small className="muted">Prorabni Sozlamalar → Foydalanuvchilar'da "Prorab" roli bilan qo'shing: u faqat o'z obyektini ko'radi.</small></div>
        <div className="field"><label htmlFor="pno">Izoh</label><input id="pno" className="input" value={f.note} onChange={set('note')} /></div>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn btn-primary" style={{ width: '100%' }} disabled={save.isPending || !f.name.trim()}>{save.isPending ? 'Saqlanmoqda…' : 'Saqlash'}</button>
      </form>
    </div>
  );
}
