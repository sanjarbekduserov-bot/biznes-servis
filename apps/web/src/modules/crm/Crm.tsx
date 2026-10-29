import { useEffect, useMemo, useState, type DragEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CrmOrder, CrmStage } from '@biznes/schemas';
import { ApiError, api, post } from '../../shared/api/client';
import { som, somShort } from '../../shared/format';
import { useAuth } from '../../shared/auth';

export const STAGES: { id: CrmStage; title: string }[] = [
  { id: 'new', title: 'Yangi' }, { id: 'contacted', title: 'Gaplashildi' }, { id: 'proposal', title: 'Taklif' },
  { id: 'won', title: 'Yutildi' }, { id: 'lost', title: "Yo'qotildi" },
];
const stageTitle = (s: CrmStage) => STAGES.find((x) => x.id === s)!.title;

interface Today {
  day: string; won_today: number;
  tasks: { id: string; kind: string; text: string; due_at: string; overdue: boolean; contact_id: string; contact: string; phone: string | null }[];
  orders: { id: string; title: string; amount: number; stage: CrmStage; due_date: string; overdue: boolean; contact: string; phone: string | null }[];
}
interface Contact { id: string; name: string; phone: string | null; company: string; source: string; note: string; open_orders: number }
interface ContactCard extends Contact {
  orders: { id: string; title: string; amount: number; paid: number; stage: CrmStage; due_date: string | null; version: number }[];
  activities: { id: string; kind: string; text: string; due_at: string | null; done_at: string | null; created_at: string; user_name: string | null }[];
}

// CRM (TZ 2.0, 2.1): bugungi ishlar, buyurtmalar doskasi (Kanban), mijozlar.
export function Crm() {
  const [tab, setTab] = useState<'today' | 'board' | 'contacts'>('today');
  const [contactId, setContactId] = useState<string | null>(null);
  const [newOrder, setNewOrder] = useState(false);
  const canWrite = useAuth((s) => s.can('crm.write'));
  return (
    <div>
      <div className="tabs" role="tablist">
        <button role="tab" className="btn chip" aria-pressed={tab === 'today'} onClick={() => setTab('today')}>Bugun</button>
        <button role="tab" className="btn chip" aria-pressed={tab === 'board'} onClick={() => setTab('board')}>Buyurtmalar</button>
        <button role="tab" className="btn chip" aria-pressed={tab === 'contacts'} onClick={() => setTab('contacts')}>Mijozlar</button>
        {canWrite && <button className="btn btn-primary" style={{ marginLeft: 'auto' }} onClick={() => setNewOrder(true)}>+ Buyurtma</button>}
      </div>
      {tab === 'today' && <TodayView open={setContactId} />}
      {tab === 'board' && <Board open={setContactId} />}
      {tab === 'contacts' && <Contacts open={setContactId} />}
      {contactId && <ContactSheet id={contactId} onClose={() => setContactId(null)} />}
      {newOrder && <OrderForm onClose={() => setNewOrder(false)} />}
    </div>
  );
}

const Call = ({ phone }: { phone: string | null }) =>
  phone ? <a className="btn" href={`tel:${phone}`} onClick={(e) => e.stopPropagation()}>Qo'ng'iroq</a> : null;

function TodayView({ open }: { open: (id: string) => void }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['crm-today'], queryFn: () => api<Today>('/v1/crm/today'), refetchInterval: 60_000 });
  const done = useMutation({
    mutationFn: (id: string) => post(`/v1/crm/activities/${id}/done`, {}),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['crm-today'] }),
  });
  const t = q.data;
  if (!t) return <div className="skeleton" style={{ height: 120 }} />;
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <div className="kpis">
        <div className="card kpi"><div className="label">Vazifalar</div><div className="value num">{t.tasks.length}</div></div>
        <div className="card kpi"><div className="label">Bugun yutildi</div><div className="value num">{t.won_today}</div></div>
      </div>
      {t.tasks.length === 0 && t.orders.length === 0 && <p className="muted">Bugunga ish yo'q. 👍</p>}
      {t.tasks.map((a) => (
        <div key={a.id} className="card row" onClick={() => open(a.contact_id)} style={{ cursor: 'pointer' }}>
          <span>
            {a.overdue ? <span className="badge badge-bad">Muddati o'tdi</span> : <span className="badge badge-warn">Bugun</span>}{' '}
            <strong>{a.contact}</strong><br />{a.text}
            <br /><small className="muted">{new Date(a.due_at).toLocaleString('uz-UZ', { dateStyle: 'short', timeStyle: 'short' })}</small>
          </span>
          <span style={{ display: 'flex', gap: 6 }}>
            <Call phone={a.phone} />
            <button className="btn btn-success" onClick={(e) => { e.stopPropagation(); done.mutate(a.id); }}>Bajarildi</button>
          </span>
        </div>
      ))}
      {t.orders.length > 0 && <h2 style={{ fontSize: 16, margin: '8px 0 0' }}>Muddati kelgan buyurtmalar</h2>}
      {t.orders.map((o) => (
        <div key={o.id} className="card row">
          <span>{o.overdue ? <span className="badge badge-bad">Muddati o'tdi</span> : <span className="badge badge-warn">Bugun</span>}{' '}
            <strong>{o.title}</strong> · {o.contact}<br /><small className="muted">{stageTitle(o.stage)} · {som(o.amount)}</small></span>
          <Call phone={o.phone} />
        </div>
      ))}
    </div>
  );
}

function Board({ open }: { open: (id: string) => void }) {
  const qc = useQueryClient();
  const canWrite = useAuth((s) => s.can('crm.write'));
  const [mine, setMine] = useState(false);
  const [mobileStage, setMobileStage] = useState<CrmStage>('new');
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
    onSettled: () => void qc.invalidateQueries({ queryKey: ['crm-orders'] }),
  });
  const request = (o: CrmOrder, stage: CrmStage) => {
    if (stage === o.stage) return;
    setMsg('');
    if (stage === 'lost') setLost(o); else move.mutate({ o, stage });
  };
  const by = useMemo(() => {
    const m = new Map<CrmStage, CrmOrder[]>(STAGES.map((s) => [s.id, []]));
    for (const o of q.data ?? []) m.get(o.stage)!.push(o);
    return m;
  }, [q.data]);

  const onDrop = (stage: CrmStage) => (e: DragEvent) => {
    e.preventDefault();
    const o = q.data?.find((x) => x.id === e.dataTransfer.getData('text/plain'));
    if (o) request(o, stage);
  };

  const card = (o: CrmOrder) => (
    <div key={o.id} className="card crm-card" draggable={canWrite}
      onDragStart={(e) => e.dataTransfer.setData('text/plain', o.id)} onClick={() => open(o.contact_id)}>
      <strong>{o.title}</strong>
      <span className="muted">{o.contact}</span>
      <span className="num">{som(o.amount)}{o.paid > 0 && <small className="muted"> · to'landi {somShort(o.paid)}</small>}</span>
      {o.due_date && <small className={o.due_date < new Date().toLocaleDateString('sv-SE') && !['won', 'lost'].includes(o.stage) ? 'error' : 'muted'}>muddat {o.due_date}</small>}
      {canWrite && (
        <select className="input only-mobile" aria-label="Bosqich" value={o.stage}
          onClick={(e) => e.stopPropagation()} onChange={(e) => request(o, e.target.value as CrmStage)}>
          {STAGES.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
        </select>
      )}
    </div>
  );

  return (
    <div>
      <label className="muted" style={{ display: 'inline-flex', gap: 6, alignItems: 'center', marginBottom: 8 }}>
        <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /> Faqat menikilar
      </label>
      {msg && <p className="error" role="alert">{msg}</p>}
      {/* Telefon: bosqich tanlanadi, ro'yxat */}
      <div className="only-mobile">
        <div className="tabs" style={{ overflowX: 'auto' }}>
          {STAGES.map((s) => (
            <button key={s.id} className="btn chip" aria-pressed={mobileStage === s.id} onClick={() => setMobileStage(s.id)}>
              {s.title} ({by.get(s.id)!.length})</button>
          ))}
        </div>
        <div className="list">{by.get(mobileStage)!.map(card)}</div>
      </div>
      {/* Desktop: ustunlar, sudrab o'tkazish */}
      <div className="kanban only-desktop-flex">
        {STAGES.map((s) => {
          const items = by.get(s.id)!;
          return (
            <section key={s.id} className="kanban-col" onDragOver={(e) => e.preventDefault()} onDrop={onDrop(s.id)} aria-label={s.title}>
              <header><strong>{s.title}</strong> <span className="muted num">{items.length} · {somShort(items.reduce((a, o) => a + o.amount, 0))}</span></header>
              {items.map(card)}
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
  return (
    <div>
      <div className="toolbar"><input className="input" placeholder="Ism, telefon yoki kompaniya…" value={search}
        onChange={(e) => setSearch(e.target.value)} aria-label="Mijoz qidirish" /></div>
      {q.data?.items.length === 0 && <p className="muted">Mijoz topilmadi.</p>}
      <div className="list">
        {q.data?.items.map((c) => (
          <button key={c.id} className="card row" style={{ textAlign: 'left' }} onClick={() => open(c.id)}>
            <span><strong>{c.name}</strong>{c.company && <small className="muted"> · {c.company}</small>}<br />
              <small className="muted">{c.phone ?? ''}{c.source ? ` · ${c.source}` : ''}</small></span>
            {c.open_orders > 0 && <span className="badge badge-ok">{c.open_orders} ochiq</span>}
          </button>
        ))}
      </div>
    </div>
  );
}

const KIND: Record<string, string> = { call: "Qo'ng'iroq", meeting: 'Uchrashuv', note: 'Izoh', task: 'Vazifa' };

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
    onSuccess: () => { setText(''); setDue(''); void qc.invalidateQueries({ queryKey: ['crm-contact', id] }); void qc.invalidateQueries({ queryKey: ['crm-today'] }); },
    onError: (e) => setError(e instanceof ApiError ? e.message : 'Xato'),
  });
  const c = q.data;
  return (
    <div className="sheet" onClick={onClose}>
      <div className="card" onClick={(e) => e.stopPropagation()} style={{ overflowY: 'auto' }}>
        {!c ? <div className="skeleton" style={{ height: 160 }} /> : (
          <>
            <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>{c.name}</h2><button className="btn" onClick={onClose} aria-label="Yopish">✕</button></div>
            <p className="muted" style={{ marginTop: 4 }}>{[c.company, c.phone, c.source].filter(Boolean).join(' · ')}</p>
            {c.phone && <div className="toolbar"><a className="btn" href={`tel:${c.phone}`}>Qo'ng'iroq</a>
              <a className="btn" href={`https://t.me/${c.phone.replace('+', '')}`} target="_blank" rel="noreferrer">Telegram</a></div>}
            {c.note && <p>{c.note}</p>}

            <h3 style={{ fontSize: 15 }}>Buyurtmalar</h3>
            {c.orders.length === 0 && <p className="muted">Yo'q</p>}
            {c.orders.map((o) => (
              <div key={o.id} className="row" style={{ padding: '6px 0', borderBottom: '1px solid var(--border)' }}>
                <span><strong>{o.title}</strong> <span className="badge">{stageTitle(o.stage)}</span><br />
                  <small className="muted num">{som(o.amount)} · to'landi {som(o.paid)}</small></span>
                {canWrite && o.paid < o.amount && <button className="btn" onClick={() => setPaying(o)}>To'lov</button>}
              </div>
            ))}

            <h3 style={{ fontSize: 15 }}>Muloqot</h3>
            {canWrite && (
              <form onSubmit={(e) => { e.preventDefault(); setError(''); add.mutate(); }} style={{ marginBottom: 12 }}>
                <div className="pays">
                  {(['call', 'meeting', 'note', 'task'] as const).map((k) => (
                    <button type="button" key={k} className="btn chip" aria-pressed={kind === k} onClick={() => setKind(k)}>{KIND[k]}</button>
                  ))}
                </div>
                <div className="field"><textarea className="input" rows={2} value={text} onChange={(e) => setText(e.target.value)}
                  placeholder={kind === 'task' ? 'Nima qilish kerak?' : 'Nima haqida gaplashildi?'} aria-label="Matn" /></div>
                {kind === 'task' && <div className="field"><label htmlFor="du">Muddat</label>
                  <input id="du" type="datetime-local" className="input" value={due} onChange={(e) => setDue(e.target.value)} /></div>}
                {error && <p className="error" role="alert">{error}</p>}
                <button className="btn btn-primary" disabled={!text.trim() || (kind === 'task' && !due) || add.isPending}>Qo'shish</button>
              </form>
            )}
            {c.activities.map((a) => (
              <div key={a.id} style={{ padding: '6px 0', borderBottom: '1px solid var(--border)' }}>
                <small className="muted">{KIND[a.kind]} · {new Date(a.created_at).toLocaleString('uz-UZ', { dateStyle: 'short', timeStyle: 'short' })}
                  {a.user_name ? ` · ${a.user_name}` : ''}{a.kind === 'task' && (a.done_at ? ' · bajarildi' : a.due_at ? ` · muddat ${new Date(a.due_at).toLocaleString('uz-UZ', { dateStyle: 'short', timeStyle: 'short' })}` : '')}</small>
                <div style={{ whiteSpace: 'pre-wrap' }}>{a.text}</div>
              </div>
            ))}
          </>
        )}
      </div>
      {paying && <OrderPayment order={paying} onClose={() => { setPaying(null); void qc.invalidateQueries({ queryKey: ['crm-contact', id] }); }} />}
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
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['crm-orders'] }); void qc.invalidateQueries({ queryKey: ['crm-contacts'] }); onClose(); },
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
