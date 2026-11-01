import { useEffect, useMemo, useState, type DragEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CrmOrder, CrmStage } from '@biznes/schemas';
import { ApiError, api, post } from '../../shared/api/client';
import {
  AlarmClock, Briefcase, CalendarDays, Check, CheckCircle2, Filter, ListTodo, Percent, Phone, Plus, Search, Send, StickyNote,
  Trophy, UserPlus, Users, X, type LucideIcon,
} from 'lucide-react';
import { phoneFmt, som, somShort } from '../../shared/format';
import { useAuth } from '../../shared/auth';
import { Avatar, Empty, Kpi, PageBar, Tabs, type Tone } from '../../shared/ui/kit';
import { DocActivity } from '../../shared/DocActivity';
import { ExportButton } from '../../shared/ui/ExportButton';

export const STAGES: { id: CrmStage; title: string; tone: Tone }[] = [
  { id: 'new', title: 'Yangi', tone: 'info' }, { id: 'contacted', title: 'Gaplashildi', tone: 'violet' },
  { id: 'proposal', title: 'Taklif', tone: 'warn' }, { id: 'won', title: 'Yutildi', tone: 'ok' }, { id: 'lost', title: "Yo'qotildi", tone: 'bad' },
];
const stageOf = (s: CrmStage) => STAGES.find((x) => x.id === s)!;
const stageTitle = (s: CrmStage) => stageOf(s).title;
const StagePill = ({ stage }: { stage: CrmStage }) => <span className={`pill t-${stageOf(stage).tone}`}>{stageTitle(stage)}</span>;
const todayIso = () => new Date().toLocaleDateString('sv-SE');
const MONTHS_SHORT = ['Yan', 'Fev', 'Mar', 'Apr', 'May', 'Iyn', 'Iyl', 'Avg', 'Sen', 'Okt', 'Noy', 'Dek'];
const dt = (iso: string) => new Date(iso).toLocaleString('uz-UZ', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });

interface Today {
  day: string; won_today: number;
  tasks: { id: string; kind: string; text: string; due_at: string; overdue: boolean; contact_id: string; contact: string; phone: string | null }[];
  orders: { id: string; title: string; amount: number; stage: CrmStage; due_date: string; overdue: boolean; contact: string; phone: string | null }[];
}
interface Stats {
  stages: { stage: CrmStage; count: number; amount: number }[];
  by_month: { month: string; amount: number; count: number }[];
  sources: { source: string; count: number }[];
  won_count: number; won_amount: number; lost_count: number; prev_won_amount: number; unpaid: number;
  conversion: number | null; overdue_tasks: number; contacts: number; new_contacts: number;
}
interface Contact { id: string; name: string; phone: string | null; company: string; source: string; note: string; open_orders: number; created_at: string }
interface ContactCard extends Contact {
  orders: { id: string; title: string; amount: number; paid: number; stage: CrmStage; due_date: string | null; version: number }[];
  activities: { id: string; kind: string; text: string; due_at: string | null; done_at: string | null; created_at: string; user_name: string | null }[];
}

type Tab = 'overview' | 'board' | 'contacts';

// CRM (TZ 2.0, 2.1): umumiy panel (ko'rsatkichlar, voronka, bugungi ishlar), buyurtmalar doskasi (Kanban), mijozlar.
export function Crm() {
  const params = new URLSearchParams(location.hash.split('?')[1]);
  const [tab, setTab] = useState<Tab>((params.get('tab') as Tab) || 'overview');
  const [contactId, setContactId] = useState<string | null>(params.get('contact'));
  const [newOrder, setNewOrder] = useState(false);
  const [newContact, setNewContact] = useState(false);
  const canWrite = useAuth((s) => s.can('crm.write'));
  return (
    <div>
      <PageBar actions={canWrite && <>
        <button className="btn" onClick={() => setNewContact(true)}><UserPlus size={18} aria-hidden />Mijoz</button>
        <button className="btn btn-primary" onClick={() => setNewOrder(true)}><Plus size={18} aria-hidden />Buyurtma</button>
      </>}>
        <Tabs value={tab} onChange={setTab} items={[{ id: 'overview', label: 'Umumiy' }, { id: 'board', label: 'Buyurtmalar' }, { id: 'contacts', label: 'Mijozlar' }]} />
      </PageBar>
      {tab === 'overview' && <Overview open={setContactId} toBoard={() => setTab('board')} />}
      {tab === 'board' && <Board open={setContactId} />}
      {tab === 'contacts' && <Contacts open={setContactId} />}
      {contactId && <ContactSheet id={contactId} onClose={() => setContactId(null)} />}
      {newOrder && <OrderForm onClose={() => setNewOrder(false)} />}
      {newContact && <ContactForm onClose={() => setNewContact(false)} onSaved={(id) => { setNewContact(false); setContactId(id); }} />}
    </div>
  );
}

const CallBtn = ({ phone }: { phone: string | null }) =>
  phone ? <a className="btn btn-icon" href={`tel:${phone}`} onClick={(e) => e.stopPropagation()} aria-label="Qo'ng'iroq" title={phone}><Phone size={18} /></a> : null;

function Overview({ open, toBoard }: { open: (id: string) => void; toBoard: () => void }) {
  const qc = useQueryClient();
  const stats = useQuery({ queryKey: ['crm-stats'], queryFn: () => api<Stats>('/v1/crm/stats'), refetchInterval: 120_000 });
  const today = useQuery({ queryKey: ['crm-today'], queryFn: () => api<Today>('/v1/crm/today'), refetchInterval: 60_000 });
  const done = useMutation({
    mutationFn: (id: string) => post(`/v1/crm/activities/${id}/done`, {}),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['crm-today'] }); void qc.invalidateQueries({ queryKey: ['crm-stats'] }); },
  });
  const st = stats.data;
  const t = today.data;
  const open_ = (st?.stages ?? []).filter((x) => !['won', 'lost'].includes(x.stage));
  const pipe = open_.reduce((a, x) => a + x.amount, 0);
  const pipeN = open_.reduce((a, x) => a + x.count, 0);
  const delta = st && st.prev_won_amount ? Math.round(((st.won_amount - st.prev_won_amount) / st.prev_won_amount) * 100) : null;
  const funnelMax = Math.max(1, ...(st?.stages ?? []).map((x) => x.amount));
  const monthMax = Math.max(1, ...(st?.by_month ?? []).map((x) => x.amount));
  const srcMax = Math.max(1, ...(st?.sources ?? []).map((x) => x.count));

  return (
    <div>
      <div className="kpis2">
        <Kpi icon={Filter} tone="info" label="Voronkada" value={st ? somShort(pipe) : '—'} hint={`${pipeN} ta ochiq buyurtma`} onClick={toBoard} />
        <Kpi icon={Trophy} tone="ok" label="Shu oy yutildi" value={st ? somShort(st.won_amount) : '—'} delta={delta} hint={st ? `${st.won_count} ta buyurtma` : undefined} />
        <Kpi icon={Percent} tone="violet" label="Konversiya" value={st?.conversion != null ? `${st.conversion}%` : '—'} hint="90 kun, yutildi / yopildi" />
        <Kpi icon={AlarmClock} tone={st?.overdue_tasks ? 'bad' : 'ok'} label="Muddati o'tgan vazifa" value={st?.overdue_tasks ?? '—'}
          hint={st && st.unpaid > 0 ? `to'lanmagan ${somShort(st.unpaid)}` : undefined} />
      </div>

      <div className="split">
        <div className="stack">
          <section className="card">
            <div className="card-title"><h2>Bugungi ishlar</h2>{t && <small>{t.tasks.length} vazifa · bugun yutildi: {t.won_today}</small>}</div>
            {!t && <div className="skeleton" style={{ height: 140 }} />}
            {t && t.tasks.length === 0 && t.orders.length === 0 && <Empty icon={CheckCircle2} title="Bugunga ish yo'q">Yangi vazifani mijoz kartasidan qo'shing.</Empty>}
            <div className="task-list">
              {t?.tasks.map((a) => (
                <div key={a.id} className="task" onClick={() => open(a.contact_id)}>
                  <button className="task-check" aria-label="Bajarildi" title="Bajarildi" disabled={done.isPending}
                    onClick={(e) => { e.stopPropagation(); done.mutate(a.id); }}><Check size={16} /></button>
                  <span className="task-body">
                    <b>{a.text}</b>
                    <small><Avatar name={a.contact} size={20} /> {a.contact}</small>
                  </span>
                  <span className={`pill ${a.overdue ? 't-bad' : 't-warn'}`}>{a.overdue ? "Muddati o'tdi" : 'Bugun'} · {dt(a.due_at)}</span>
                  <CallBtn phone={a.phone} />
                </div>
              ))}
            </div>
            {t && t.orders.length > 0 && (
              <>
                <h3 className="sub-h">Muddati kelgan buyurtmalar</h3>
                <div className="task-list">
                  {t.orders.map((o) => (
                    <div key={o.id} className="task">
                      <Avatar name={o.contact} size={36} />
                      <span className="task-body"><b>{o.title}</b><small>{o.contact} · <span className="num">{som(o.amount)}</span></small></span>
                      <span className={`pill ${o.overdue ? 't-bad' : 't-warn'}`}>{o.overdue ? "Muddati o'tdi" : 'Bugun'}</span>
                      <CallBtn phone={o.phone} />
                    </div>
                  ))}
                </div>
              </>
            )}
          </section>
          <section className="card">
            <div className="card-title"><h2>Yutilgan buyurtmalar, 6 oy</h2>{st && <small>jami {somShort(st.by_month.reduce((a, x) => a + x.amount, 0))}</small>}</div>
            {!st ? <div className="skeleton" style={{ height: 170 }} /> : (
              <div className="colchart" role="img" aria-label="Oylar bo'yicha yutilgan buyurtmalar">
                {st.by_month.map((m, i) => (
                  <div key={m.month} className={i === st.by_month.length - 1 ? 'now' : undefined}>
                    <span className="v">{m.amount ? somShort(m.amount) : '—'}</span>
                    <span className="c" style={{ height: `${Math.max(3, (m.amount / monthMax) * 100)}%` }} title={`${m.count} ta`} />
                    <span className="m">{MONTHS_SHORT[Number(m.month.slice(5, 7)) - 1]}</span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        <div className="stack">
          <section className="card">
            <div className="card-title"><h2>Savdo voronkasi</h2><small>shu oy</small></div>
            {!st ? <div className="skeleton" style={{ height: 200 }} /> : (
              <div className="hbars">
                {STAGES.map((sg) => {
                  const x = st.stages.find((y) => y.stage === sg.id) ?? { count: 0, amount: 0 };
                  return (
                    <div key={sg.id} className={`hbar t-${sg.tone}`}>
                      <span>{sg.title}<small>{x.count} ta</small></span><b className="num">{somShort(x.amount)}</b>
                      <div className="track"><span style={{ width: `${(x.amount / funnelMax) * 100}%` }} /></div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
          <section className="card">
            <div className="card-title"><h2>Mijozlar qayerdan keladi</h2>{st && <small>{st.contacts} mijoz</small>}</div>
            {!st ? <div className="skeleton" style={{ height: 120 }} /> : st.sources.length === 0 ? <p className="muted">Hali mijoz yo'q.</p> : (
              <div className="hbars">
                {st.sources.map((x, i) => (
                  <div key={x.source} className={`hbar t-${(['info', 'violet', 'ok', 'warn', 'bad', 'info'] as const)[i]}`}>
                    <span>{x.source}</span><b className="num">{x.count}</b>
                    <div className="track"><span style={{ width: `${(x.count / srcMax) * 100}%` }} /></div>
                  </div>
                ))}
              </div>
            )}
            {st && st.new_contacts > 0 && <p className="muted" style={{ margin: '14px 0 0', fontSize: 13.5 }}>Shu oy {st.new_contacts} ta yangi mijoz.</p>}
          </section>
        </div>
      </div>
    </div>
  );
}

function Board({ open }: { open: (id: string) => void }) {
  const qc = useQueryClient();
  const canWrite = useAuth((s) => s.can('crm.write'));
  const [mine, setMine] = useState(false);
  const [search, setSearch] = useState('');
  const [mobileStage, setMobileStage] = useState<CrmStage>('new');
  const [over, setOver] = useState<CrmStage | null>(null);
  const [msg, setMsg] = useState('');
  const q = useQuery({ queryKey: ['crm-orders', mine], queryFn: () => api<CrmOrder[]>(`/v1/crm/orders${mine ? '?mine=1' : ''}`) });
  const [lost, setLost] = useState<CrmOrder | null>(null);
  const move = useMutation({
    mutationFn: ({ o, stage, reason }: { o: CrmOrder; stage: CrmStage; reason?: string }) =>
      api(`/v1/crm/orders/${o.id}`, { method: 'PATCH', body: JSON.stringify({ version: o.version, stage, ...(reason ? { lost_reason: reason } : {}) }) }),
    // Darhol ko'rsatamiz (optimistik), xato bo'lsa qaytadan yuklaymiz
    onMutate: ({ o, stage }) => {
      qc.setQueryData<CrmOrder[]>(['crm-orders', mine], (old) => old?.map((x) => (x.id === o.id ? { ...x, stage } : x)));
    },
    onError: (e) => setMsg(e instanceof ApiError ? e.message : 'Xato'),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['crm-orders'] }); void qc.invalidateQueries({ queryKey: ['crm-stats'] }); },
  });
  const request = (o: CrmOrder, stage: CrmStage) => {
    if (stage === o.stage) return;
    setMsg('');
    if (stage === 'lost') setLost(o); else move.mutate({ o, stage });
  };
  const by = useMemo(() => {
    const m = new Map<CrmStage, CrmOrder[]>(STAGES.map((s) => [s.id, []]));
    const needle = search.trim().toLowerCase();
    for (const o of q.data ?? []) if (!needle || `${o.title} ${o.contact} ${o.phone ?? ''}`.toLowerCase().includes(needle)) m.get(o.stage)!.push(o);
    return m;
  }, [q.data, search]);

  const onDrop = (stage: CrmStage) => (e: DragEvent) => {
    e.preventDefault(); setOver(null);
    const o = q.data?.find((x) => x.id === e.dataTransfer.getData('text/plain'));
    if (o) request(o, stage);
  };

  const card = (o: CrmOrder) => {
    const late = o.due_date && o.due_date < todayIso() && !['won', 'lost'].includes(o.stage);
    const p = o.amount > 0 ? Math.min(100, (o.paid / o.amount) * 100) : 0;
    return (
      <div key={o.id} className="card deal" draggable={canWrite}
        onDragStart={(e) => e.dataTransfer.setData('text/plain', o.id)} onClick={() => open(o.contact_id)}>
        <b className="deal-title">{o.title}</b>
        <span className="deal-amount num">{som(o.amount)}</span>
        {o.paid > 0 && <div className="deal-paid"><div className="track mini"><span className="t-ok" style={{ width: `${p}%` }} /></div><small className="muted">to'landi {somShort(o.paid)}</small></div>}
        <div className="deal-foot">
          <span className="who2"><Avatar name={o.contact} size={26} /><small>{o.contact}</small></span>
          {o.due_date && <span className={`due${late ? ' late' : ''}`}><CalendarDays size={13} aria-hidden />{o.due_date.slice(5).split('-').reverse().join('.')}</span>}
        </div>
        {canWrite && (
          <select className="input only-mobile" aria-label="Bosqich" value={o.stage}
            onClick={(e) => e.stopPropagation()} onChange={(e) => request(o, e.target.value as CrmStage)}>
            {STAGES.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
          </select>
        )}
      </div>
    );
  };

  return (
    <div>
      <div className="toolbar">
        <label className="search"><Search size={18} aria-hidden />
          <input className="input" placeholder="Buyurtma, mijoz yoki telefon" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Buyurtma qidirish" /></label>
        <label className="switch"><input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /><span>Faqat menikilar</span></label>
      </div>
      {msg && <p className="error" role="alert">{msg}</p>}
      {/* Telefon: bosqich tanlanadi, ro'yxat */}
      <div className="only-mobile">
        <div className="cats">
          {STAGES.map((s) => (
            <button key={s.id} className="btn chip" aria-pressed={mobileStage === s.id} onClick={() => setMobileStage(s.id)}>
              {s.title} <span className="muted num">{by.get(s.id)!.length}</span></button>
          ))}
        </div>
        <div className="list">{by.get(mobileStage)!.map(card)}</div>
        {by.get(mobileStage)!.length === 0 && <Empty icon={Briefcase} title="Bu bosqichda buyurtma yo'q" />}
      </div>
      {/* Kompyuter: ustunlar, sudrab o'tkazish */}
      <div className="kanban only-desktop-flex">
        {STAGES.map((s) => {
          const items = by.get(s.id)!;
          return (
            <section key={s.id} className={`kanban-col t-${s.tone}${over === s.id ? ' over' : ''}`} aria-label={s.title}
              onDragOver={(e) => { e.preventDefault(); setOver(s.id); }} onDragLeave={() => setOver(null)} onDrop={onDrop(s.id)}>
              <header>
                <span className="kc-name"><i />{s.title}<span className="kc-n num">{items.length}</span></span>
                <b className="num">{somShort(items.reduce((a, o) => a + o.amount, 0))}</b>
              </header>
              {items.map(card)}
              {items.length === 0 && <div className="kc-empty">Bu yerga sudrang</div>}
            </section>
          );
        })}
      </div>
      {lost && <LostReason onCancel={() => setLost(null)} onOk={(reason) => { move.mutate({ o: lost, stage: 'lost', reason }); setLost(null); }} />}
    </div>
  );
}

function LostReason({ onOk, onCancel }: { onOk: (r: string) => void; onCancel: () => void }) {
  const [r, setR] = useState('');
  return (
    <div className="sheet" onClick={onCancel}>
      <form className="card" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); if (r.trim()) onOk(r.trim()); }}>
        <h2 style={{ marginTop: 0, fontSize: 18 }}>Nega yo'qotildi?</h2>
        <div className="field"><input className="input" value={r} onChange={(e) => setR(e.target.value)} autoFocus placeholder="masalan: narx qimmat" /></div>
        <div className="toolbar"><button className="btn btn-primary" disabled={!r.trim()}>Saqlash</button><button type="button" className="btn" onClick={onCancel}>Bekor</button></div>
      </form>
    </div>
  );
}

function Contacts({ open }: { open: (id: string) => void }) {
  const [search, setSearch] = useState('');
  const q = useQuery({
    queryKey: ['crm-contacts', search],
    queryFn: () => api<{ items: Contact[] }>(`/v1/crm/contacts${search ? `?q=${encodeURIComponent(search)}` : ''}`),
  });
  const items = q.data?.items ?? [];
  return (
    <div>
      <div className="toolbar">
        <label className="search"><Search size={18} aria-hidden />
          <input className="input" placeholder="Ism, telefon yoki kompaniya" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Mijoz qidirish" /></label>
        {items.length > 0 && <ExportButton file="crm_mijozlar" sheet="Mijozlar" load={() => ({
          cols: [{ title: 'Ism', width: 26 }, { title: 'Telefon', width: 16 }, { title: 'Kompaniya', width: 22 }, { title: 'Manba', width: 14 },
            { title: 'Ochiq buyurtma', type: 'number' as const, width: 10 }, { title: "Qo'shilgan", type: 'date' as const }, { title: 'Izoh', width: 36 }],
          rows: items.map((c) => [c.name, c.phone, c.company, c.source, c.open_orders, c.created_at, c.note]),
        })} />}
      </div>
      {q.data && items.length === 0 && <Empty icon={Users} title={search ? 'Mijoz topilmadi' : "Hali mijoz yo'q"}>{search ? 'Boshqa so\'z bilan qidirib ko\'ring.' : '"Mijoz" tugmasi bilan qo\'shing.'}</Empty>}
      {/* Telefon */}
      <div className="list only-mobile">
        {items.map((c) => (
          <button key={c.id} className="card" onClick={() => open(c.id)}>
            <div className="who2">
              <Avatar name={c.name} />
              <span style={{ flex: 1 }}><b>{c.name}</b><small>{[c.company, c.phone].filter(Boolean).join(' · ') || '—'}</small></span>
              {c.open_orders > 0 && <span className="pill t-info">{c.open_orders}</span>}
            </div>
          </button>
        ))}
      </div>
      {/* Kompyuter */}
      {items.length > 0 && (
        <section className="card only-desktop-block">
          <table className="dtable">
            <thead><tr><th>Mijoz</th><th>Telefon</th><th>Manba</th><th>Ochiq buyurtma</th><th className="r">Qo'shilgan</th></tr></thead>
            <tbody>
              {items.map((c) => (
                <tr key={c.id} className="click" onClick={() => open(c.id)}>
                  <td><div className="who2"><Avatar name={c.name} size={36} /><span><b>{c.name}</b>{c.company && <small>{c.company}</small>}</span></div></td>
                  <td className="num">{phoneFmt(c.phone)}</td>
                  <td>{c.source ? <span className="pill plain">{c.source}</span> : <span className="muted">—</span>}</td>
                  <td>{c.open_orders > 0 ? <span className="pill t-info">{c.open_orders} ta</span> : <span className="muted">—</span>}</td>
                  <td className="r muted num">{new Date(c.created_at).toLocaleDateString('uz-UZ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}

const KIND: Record<string, { label: string; icon: LucideIcon; tone: Tone }> = {
  call: { label: "Qo'ng'iroq", icon: Phone, tone: 'info' }, meeting: { label: 'Uchrashuv', icon: Users, tone: 'violet' },
  note: { label: 'Izoh', icon: StickyNote, tone: 'warn' }, task: { label: 'Vazifa', icon: ListTodo, tone: 'ok' },
};

function ContactSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const qc = useQueryClient();
  const canWrite = useAuth((s) => s.can('crm.write'));
  const q = useQuery({ queryKey: ['crm-contact', id], queryFn: () => api<ContactCard>(`/v1/crm/contacts/${id}`) });
  const [kind, setKind] = useState<'call' | 'note' | 'task' | 'meeting'>('call');
  const [text, setText] = useState('');
  const [due, setDue] = useState('');
  const [error, setError] = useState('');
  const [paying, setPaying] = useState<ContactCard['orders'][number] | null>(null);
  const add = useMutation({
    mutationFn: () => post('/v1/crm/activities', {
      contact_id: id, kind, text, ...(kind === 'task' && due ? { due_at: new Date(due).toISOString() } : {}),
    }),
    onSuccess: () => {
      setText(''); setDue('');
      for (const k of [['crm-contact', id], ['crm-today'], ['crm-stats']]) void qc.invalidateQueries({ queryKey: k });
    },
    onError: (e) => setError(e instanceof ApiError ? e.message : 'Xato'),
  });
  const c = q.data;
  const total = c?.orders.filter((o) => o.stage !== 'lost').reduce((a, o) => a + o.amount, 0) ?? 0;
  const paid = c?.orders.reduce((a, o) => a + o.paid, 0) ?? 0;
  return (
    <div className="sheet" onClick={onClose}>
      <div className="card contact-sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Mijoz kartasi">
        {!c ? <div className="skeleton" style={{ height: 160 }} /> : (
          <>
            <div className="cs-head">
              <Avatar name={c.name} size={56} />
              <span style={{ flex: 1, minWidth: 0 }}><h2>{c.name}</h2><span className="muted">{[c.company, c.phone].filter(Boolean).join(' · ') || '—'}</span></span>
              <button className="btn btn-ghost btn-icon" onClick={onClose} aria-label="Yopish"><X size={20} /></button>
            </div>
            {c.phone && (
              <div className="cs-actions">
                <a className="btn" href={`tel:${c.phone}`}><Phone size={17} aria-hidden />Qo'ng'iroq</a>
                <a className="btn" href={`https://t.me/${c.phone.replace('+', '')}`} target="_blank" rel="noreferrer"><Send size={17} aria-hidden />Telegram</a>
              </div>
            )}
            <div className="cs-stats">
              <div><small>Buyurtmalar</small><b className="num">{c.orders.length}</b></div>
              <div><small>Jami</small><b className="num">{somShort(total)}</b></div>
              <div><small>To'landi</small><b className="num">{somShort(paid)}</b></div>
            </div>
            {(c.source || c.note) && <p className="cs-note">{c.source && <span className="pill plain">{c.source}</span>} {c.note}</p>}

            <h3 className="sub-h">Buyurtmalar</h3>
            {c.orders.length === 0 && <p className="muted">Yo'q</p>}
            <div className="cs-orders">
              {c.orders.map((o) => (
                <div key={o.id} className="cs-order">
                  <div className="row"><b>{o.title}</b><StagePill stage={o.stage} /></div>
                  <div className="row"><small className="muted num">{som(o.paid)} / {som(o.amount)}</small>
                    {canWrite && o.paid < o.amount && o.stage !== 'lost' && <button className="btn btn-ghost" style={{ minHeight: 34, padding: '4px 10px' }} onClick={() => setPaying(o)}>To'lov</button>}</div>
                  <div className="track mini"><span className="t-ok" style={{ width: `${o.amount ? Math.min(100, (o.paid / o.amount) * 100) : 0}%` }} /></div>
                </div>
              ))}
            </div>

            <h3 className="sub-h">Muloqot tarixi</h3>
            {canWrite && (
              <form className="cs-compose" onSubmit={(e) => { e.preventDefault(); setError(''); add.mutate(); }}>
                <div className="cats" style={{ margin: '0 0 8px' }}>
                  {(['call', 'meeting', 'note', 'task'] as const).map((k) => (
                    <button type="button" key={k} className="btn chip" aria-pressed={kind === k} onClick={() => setKind(k)}>{KIND[k]!.label}</button>
                  ))}
                </div>
                <textarea className="input" rows={2} value={text} onChange={(e) => setText(e.target.value)}
                  placeholder={kind === 'task' ? 'Nima qilish kerak?' : 'Nima haqida gaplashildi?'} aria-label="Matn" />
                {kind === 'task' && <div className="field" style={{ margin: '8px 0 0' }}><label htmlFor="du">Muddat</label>
                  <input id="du" type="datetime-local" className="input" value={due} onChange={(e) => setDue(e.target.value)} /></div>}
                {error && <p className="error" role="alert">{error}</p>}
                <button className="btn btn-primary" style={{ marginTop: 8 }} disabled={!text.trim() || (kind === 'task' && !due) || add.isPending}>Qo'shish</button>
              </form>
            )}
            <ol className="timeline">
              {c.activities.map((a) => {
                const k = KIND[a.kind] ?? KIND.note!;
                const Icon = k.icon;
                return (
                  <li key={a.id}>
                    <span className={`tl-ic t-${k.tone}`}><Icon size={15} aria-hidden /></span>
                    <div>
                      <small className="muted">{k.label} · {dt(a.created_at)}{a.user_name ? ` · ${a.user_name}` : ''}</small>
                      <div className="tl-text">{a.text}</div>
                      {a.kind === 'task' && (a.done_at ? <span className="pill t-ok">Bajarildi</span> : a.due_at ? <span className="pill t-warn">Muddat {dt(a.due_at)}</span> : null)}
                    </div>
                  </li>
                );
              })}
            </ol>
            <DocActivity entity="crm_contact" id={id} />
          </>
        )}
      </div>
      {paying && <OrderPayment order={paying} onClose={() => { setPaying(null); void qc.invalidateQueries({ queryKey: ['crm-contact', id] }); }} />}
    </div>
  );
}

function ContactForm({ onClose, onSaved }: { onClose: () => void; onSaved: (id: string) => void }) {
  const qc = useQueryClient();
  const [error, setError] = useState('');
  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) => post<{ id: string }>('/v1/crm/contacts', body),
    onSuccess: (r) => { void qc.invalidateQueries({ queryKey: ['crm-contacts'] }); void qc.invalidateQueries({ queryKey: ['crm-stats'] }); onSaved(r.id); },
    onError: (e) => setError(e instanceof ApiError ? e.message : "Aloqa yo'q. Qayta bosing"),
  });
  return (
    <div className="sheet" onClick={onClose}>
      <form className="card" onClick={(e) => e.stopPropagation()} onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const phone = String(f.get('phone') ?? '').replace(/\s/g, '');
        const opt = (k: string) => { const v = String(f.get(k) ?? '').trim(); return v ? { [k]: v } : {}; };
        save.mutate({ name: String(f.get('name')).trim(), ...(phone.length > 4 ? { phone } : {}), ...opt('company'), ...opt('source'), ...opt('note') });
      }}>
        <h2 style={{ marginTop: 0, fontSize: 18 }}>Yangi mijoz</h2>
        <div className="field"><label htmlFor="cn">Ism</label><input id="cn" name="name" className="input" required autoFocus /></div>
        <div className="field"><label htmlFor="cp">Telefon</label><input id="cp" name="phone" className="input" inputMode="tel" defaultValue="+998" /></div>
        <div className="field"><label htmlFor="cc">Kompaniya</label><input id="cc" name="company" className="input" placeholder="ixtiyoriy" /></div>
        <div className="field"><label htmlFor="cs">Qayerdan keldi</label>
          <input id="cs" name="source" className="input" list="crm-sources" placeholder="masalan: Instagram" />
          <datalist id="crm-sources">{['Instagram', 'Telegram', 'OLX', 'Tanish', "Do'konga kelgan"].map((x) => <option key={x} value={x} />)}</datalist></div>
        <div className="field"><label htmlFor="cno">Izoh</label><textarea id="cno" name="note" className="input" rows={2} /></div>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="toolbar"><button className="btn btn-primary" disabled={save.isPending}>Saqlash</button><button type="button" className="btn" onClick={onClose}>Bekor</button></div>
      </form>
    </div>
  );
}

function OrderPayment({ order, onClose }: { order: { id: string; title: string; amount: number; paid: number }; onClose: () => void }) {
  const qc = useQueryClient();
  const [amount, setAmount] = useState(String(order.amount - order.paid));
  const [error, setError] = useState('');
  const [key, setKey] = useState(() => crypto.randomUUID());
  useEffect(() => { setKey(crypto.randomUUID()); }, [amount]);
  const save = useMutation({
    mutationFn: () => post(`/v1/crm/orders/${order.id}/payments`, { amount: Math.round(Number(amount.replace(/\s/g, ''))) }, key),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['crm-orders'] }); onClose(); },
    onError: (e) => setError(e instanceof ApiError ? e.message : 'Xato'),
  });
  return (
    <div className="sheet" onClick={(e) => { e.stopPropagation(); onClose(); }}>
      <form className="card" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <h2 style={{ marginTop: 0, fontSize: 18 }}>To'lov: {order.title}</h2>
        <p className="muted">Qoldi: {som(order.amount - order.paid)}</p>
        <div className="field"><input className="input" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} aria-label="Summa" /></div>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="toolbar"><button className="btn btn-primary" disabled={save.isPending}>Saqlash</button><button type="button" className="btn" onClick={onClose}>Bekor</button></div>
      </form>
    </div>
  );
}

function OrderForm({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const [error, setError] = useState('');
  const [key] = useState(() => crypto.randomUUID());
  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) => post('/v1/crm/orders', body, key),
    onSuccess: () => { for (const k of ['crm-orders', 'crm-contacts', 'crm-stats']) void qc.invalidateQueries({ queryKey: [k] }); onClose(); },
    onError: (e) => setError(e instanceof ApiError ? e.message : "Aloqa yo'q. Qayta bosing"),
  });
  return (
    <div className="sheet" onClick={onClose}>
      <form className="card" onClick={(e) => e.stopPropagation()} onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const phone = String(f.get('phone') ?? '').replace(/\s/g, '');
        const due = String(f.get('due_date') ?? '');
        save.mutate({
          title: String(f.get('title')).trim(),
          amount: Math.round(Number(String(f.get('amount') ?? '0').replace(/\s/g, '')) || 0),
          contact: { name: String(f.get('name')).trim(), ...(phone.length > 4 ? { phone } : {}) },
          ...(due ? { due_date: due } : {}),
        });
      }}>
        <h2 style={{ marginTop: 0, fontSize: 18 }}>Yangi buyurtma</h2>
        <div className="field"><label htmlFor="on">Mijoz ismi</label><input id="on" name="name" className="input" required /></div>
        <div className="field"><label htmlFor="op">Telefon</label><input id="op" name="phone" className="input" inputMode="tel" defaultValue="+998" />
          <small className="muted">Bu raqamli mijoz bo'lsa, buyurtma unga qo'shiladi.</small></div>
        <div className="field"><label htmlFor="ot">Nima kerak</label><input id="ot" name="title" className="input" required placeholder="masalan: 50 ta futbolka" /></div>
        <div className="field"><label htmlFor="oa">Summa (so'm)</label><input id="oa" name="amount" className="input" inputMode="numeric" /></div>
        <div className="field"><label htmlFor="od">Muddat</label><input id="od" name="due_date" type="date" className="input" /></div>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="toolbar"><button className="btn btn-primary" disabled={save.isPending}>Saqlash</button><button type="button" className="btn" onClick={onClose}>Bekor</button></div>
      </form>
    </div>
  );
}
