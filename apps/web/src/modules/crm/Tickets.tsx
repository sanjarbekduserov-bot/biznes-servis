import { useState } from 'react';
import { AlarmClock, LifeBuoy, Plus, Send, X } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api, post } from '../../shared/api/client';
import { useAuth } from '../../shared/auth';
import { Empty, Kpi } from '../../shared/ui/kit';

// Murojaatlar (033): mijoz shikoyati / so'rovi, javob muddati (SLA), mas'ul, izohlar.
type Status = 'open' | 'in_progress' | 'waiting' | 'resolved' | 'closed';
type Priority = 'low' | 'normal' | 'high' | 'urgent';
interface Ticket {
  id: string; number: number; customer_name: string; customer_phone: string; subject: string; channel: string; priority: Priority; status: Status;
  assignee_id: string | null; assignee_name: string | null; due_at: string; created_at: string; first_response_at: string | null; overdue: boolean; comments: number;
}
interface Comment { id: string; body: string; internal: boolean; created_at: string; user_name: string }
type Detail = Omit<Ticket, 'comments'> & { description: string; created_by_name: string; resolved_at: string | null; comments: Comment[] };
interface User { id: string; name: string; status: string }

const STATUS: Record<Status, string> = { open: 'Yangi', in_progress: 'Jarayonda', waiting: 'Mijozni kutmoqda', resolved: 'Hal qilindi', closed: 'Yopildi' };
const PRIO: Record<Priority, string> = { urgent: 'Shoshilinch (4 soat)', high: 'Yuqori (1 kun)', normal: "O'rta (3 kun)", low: 'Past (7 kun)' };
const PRIO_BADGE: Record<Priority, string> = { urgent: 'badge-bad', high: 'badge-warn', normal: 'badge-ok', low: 'badge-ok' };
const CHANNEL: Record<string, string> = { telefon: 'Telefon', telegram: 'Telegram', dokon: "Do'konda", instagram: 'Instagram', boshqa: 'Boshqa' };
const when = (d: string) => new Date(d).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const errText = (e: unknown) => (e instanceof ApiError ? e.message : "Aloqa yo'q");
const left = (d: string) => { const h = Math.round((Date.parse(d) - Date.now()) / 3600000); return h >= 0 ? (h < 48 ? `${h} soat qoldi` : `${Math.round(h / 24)} kun qoldi`) : `${Math.abs(h) < 48 ? `${Math.abs(h)} soat` : `${Math.round(Math.abs(h) / 24)} kun`} kechikdi`; };

export function Tickets() {
  const [closed, setClosed] = useState(false);
  const [mine, setMine] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [add, setAdd] = useState(false);
  const list = useQuery({ queryKey: ['tickets', closed, mine], queryFn: () => api<Ticket[]>(`/v1/tickets?${new URLSearchParams({ ...(closed ? { closed: '1' } : {}), ...(mine ? { mine: '1' } : {}) })}`) });
  const rows = list.data ?? [];
  return (
    <>
      {!closed && (
        <div className="kpis2">
          <Kpi icon={LifeBuoy} tone="info" label="Ochiq murojaatlar" value={list.data ? rows.length : '—'} hint={list.data ? `${rows.filter((r) => r.status === 'open').length} tasi yangi` : undefined} />
          <Kpi icon={AlarmClock} tone={rows.some((r) => r.overdue) ? 'bad' : 'ok'} label="Muddati o'tgan" value={list.data ? rows.filter((r) => r.overdue).length : '—'} hint="javob berilmagan / hal qilinmagan" />
        </div>
      )}
      <div className="toolbar" style={{ marginBottom: 12 }}>
        <button className="btn chip" aria-pressed={!closed} onClick={() => setClosed(false)}>Ochiq</button>
        <button className="btn chip" aria-pressed={closed} onClick={() => setClosed(true)}>Hal qilingan</button>
        <button className="btn chip" aria-pressed={mine} onClick={() => setMine(!mine)}>Menga</button>
        <span style={{ flex: 1 }} />
        <button className="btn btn-primary" onClick={() => setAdd(true)}><Plus size={18} aria-hidden />Murojaat</button>
      </div>
      {list.data?.length === 0 && <Empty icon={LifeBuoy} title={closed ? "Hal qilingan murojaat yo'q" : "Ochiq murojaat yo'q"}>Mijoz shikoyati, qaytarish so'rovi, savol — qayd qiling, mas'ul tayinlang va muddatni kuzating.</Empty>}
      {rows.map((t) => (
        <button key={t.id} className={`card hd-row${t.overdue ? ' late' : ''}`} onClick={() => setOpen(t.id)}>
          <span className="row"><b>№{t.number} · {t.subject}</b><span className={`badge ${PRIO_BADGE[t.priority]}`}>{PRIO[t.priority].split(' (')[0]}</span></span>
          <small className="muted">{t.customer_name}{t.customer_phone ? ` · ${t.customer_phone}` : ''} · {CHANNEL[t.channel]} · {STATUS[t.status]}{t.assignee_name ? ` · ${t.assignee_name}` : ' · mas\'ul yo\'q'}{t.comments ? ` · ${t.comments} izoh` : ''}</small>
          {!closed && <small className={t.overdue ? 'error' : 'muted'}>{left(t.due_at)}</small>}
        </button>
      ))}
      {open && <TicketSheet id={open} onClose={() => setOpen(null)} />}
      {add && <AddSheet onClose={() => setAdd(false)} onSaved={(id) => { setAdd(false); setOpen(id); }} />}
    </>
  );
}

function TicketSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const qc = useQueryClient();
  const refresh = () => { for (const k of ['tickets', 'ticket']) void qc.invalidateQueries({ queryKey: [k] }); };
  const write = useAuth((s) => s.can)('crm.write');
  const q = useQuery({ queryKey: ['ticket', id], queryFn: () => api<Detail>(`/v1/tickets/${id}`) });
  const users = useQuery({ queryKey: ['users'], enabled: write, queryFn: () => api<User[]>('/v1/users').catch(() => []) });
  const [body, setBody] = useState('');
  const [internal, setInternal] = useState(false);
  const [error, setError] = useState('');
  const status = useMutation({ mutationFn: (s: Status) => post(`/v1/tickets/${id}/status`, { status: s }), onSuccess: refresh, onError: (e) => setError(errText(e)) });
  const patch = useMutation({ mutationFn: (b: object) => api(`/v1/tickets/${id}`, { method: 'PATCH', body: JSON.stringify(b) }), onSuccess: refresh, onError: (e) => setError(errText(e)) });
  const comment = useMutation({ mutationFn: () => post(`/v1/tickets/${id}/comments`, { body: body.trim(), internal }),
    onSuccess: () => { setBody(''); refresh(); }, onError: (e) => setError(errText(e)) });
  const t = q.data;
  return (
    <div className="sheet" onClick={onClose}>
      <div className="card order-sheet proj-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>{t ? `№${t.number} · ${t.subject}` : '…'}</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        {t && (
          <>
            <small className="muted">{t.customer_name}{t.customer_phone && <> · <a href={`tel:${t.customer_phone}`}>{t.customer_phone}</a></>} · {CHANNEL[t.channel]} · {when(t.created_at)} · {t.created_by_name}</small>
            {t.description && <p style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{t.description}</p>}
            <small className={t.overdue ? 'error' : 'muted'}>Muddat: {when(t.due_at)} ({t.status === 'resolved' || t.status === 'closed' ? 'yopilgan' : left(t.due_at)})
              {t.first_response_at ? ` · birinchi javob ${when(t.first_response_at)}` : ''}</small>
            {write && (
              <div className="svc-two">
                <div className="field"><label htmlFor="tp">Muhimlik</label>
                  <select id="tp" className="input" value={t.priority} onChange={(e) => patch.mutate({ priority: e.target.value })}>
                    {(Object.keys(PRIO) as Priority[]).map((k) => <option key={k} value={k}>{PRIO[k]}</option>)}</select></div>
                <div className="field"><label htmlFor="ta">Mas'ul</label>
                  <select id="ta" className="input" value={t.assignee_id ?? ''} onChange={(e) => patch.mutate({ assignee_id: e.target.value || null })}>
                    <option value="">— yo'q —</option>{(users.data ?? []).filter((u) => u.status === 'active').map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></div>
              </div>
            )}
            {write && <div className="cats">{(Object.keys(STATUS) as Status[]).map((s) => (
              <button key={s} className="btn chip" aria-pressed={t.status === s} disabled={status.isPending || (t.status === 'closed' && s !== 'open')}
                onClick={() => s !== t.status && status.mutate(s)}>{STATUS[s]}</button>
            ))}</div>}
            <div className="hd-comments">
              {t.comments.length === 0 && <small className="muted">Izoh yo'q.</small>}
              {t.comments.map((c) => (
                <div key={c.id} className={`hd-comment${c.internal ? ' internal' : ''}`}>
                  <small className="muted">{c.user_name} · {when(c.created_at)}{c.internal ? ' · ichki izoh' : ''}</small>
                  <span style={{ whiteSpace: 'pre-wrap' }}>{c.body}</span>
                </div>
              ))}
            </div>
            {write && t.status !== 'closed' && (
              <form className="proj-costform" onSubmit={(e) => { e.preventDefault(); comment.mutate(); }}>
                <textarea className="input" rows={2} placeholder="Mijozga javob yoki ichki izoh" value={body} onChange={(e) => setBody(e.target.value)} aria-label="Izoh" />
                <div className="row"><label className="lbl-chk"><input type="checkbox" checked={internal} onChange={(e) => setInternal(e.target.checked)} /> Ichki izoh (mijozga emas)</label>
                  <button className="btn btn-primary" disabled={comment.isPending || !body.trim()}><Send size={16} aria-hidden />Yozish</button></div>
              </form>
            )}
            {error && <p className="error" role="alert">{error}</p>}
          </>
        )}
      </div>
    </div>
  );
}

function AddSheet({ onClose, onSaved }: { onClose: () => void; onSaved: (id: string) => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ name: '', phone: '+998', subject: '', description: '', channel: 'telefon', priority: 'normal' as Priority });
  const [error, setError] = useState('');
  const save = useMutation({
    mutationFn: () => post<{ id: string }>('/v1/tickets', { customer_name: f.name.trim(), customer_phone: /^\+998\d{9}$/.test(f.phone) ? f.phone : '',
      subject: f.subject.trim(), description: f.description.trim(), channel: f.channel, priority: f.priority }),
    onSuccess: (r) => { void qc.invalidateQueries({ queryKey: ['tickets'] }); onSaved(r.id); }, onError: (e) => setError(errText(e)),
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <div className="sheet" onClick={onClose}>
      <form className="card order-sheet" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>Yangi murojaat</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        <div className="svc-two">
          <div className="field"><label htmlFor="hn">Mijoz</label><input id="hn" className="input" required value={f.name} onChange={set('name')} /></div>
          <div className="field"><label htmlFor="hp">Telefon</label><input id="hp" className="input num" inputMode="tel" value={f.phone} onChange={set('phone')} /></div>
        </div>
        <div className="field"><label htmlFor="hs">Mavzu</label><input id="hs" className="input" required placeholder="Tovar sifatsiz chiqdi, almashtirish" value={f.subject} onChange={set('subject')} /></div>
        <div className="field"><label htmlFor="hd">Tafsilot</label><textarea id="hd" className="input" rows={3} value={f.description} onChange={set('description')} /></div>
        <div className="field"><span>Kanal</span><div className="cats">{Object.entries(CHANNEL).map(([k, v]) => <button key={k} type="button" className="btn chip" aria-pressed={f.channel === k} onClick={() => setF({ ...f, channel: k })}>{v}</button>)}</div></div>
        <div className="field"><span>Muhimlik</span><div className="cats">{(Object.keys(PRIO) as Priority[]).map((k) => <button key={k} type="button" className="btn chip" aria-pressed={f.priority === k} onClick={() => setF({ ...f, priority: k })}>{PRIO[k]}</button>)}</div></div>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn btn-primary" style={{ width: '100%' }} disabled={save.isPending || !f.name.trim() || !f.subject.trim()}>{save.isPending ? 'Saqlanmoqda…' : 'Saqlash'}</button>
      </form>
    </div>
  );
}
