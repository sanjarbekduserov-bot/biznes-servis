import { useEffect, useRef, useState } from 'react';
import { CalendarClock, DoorOpen, Plus, Search, UserCheck, Users, Wallet, X } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api, post } from '../../shared/api/client';
import { useAuth } from '../../shared/auth';
import { som, somShort } from '../../shared/format';
import { useBarcodeScanner } from '../../shared/useBarcodeScanner';
import { Empty, Kpi, Tabs } from '../../shared/ui/kit';

// A'zolik va abonementlar (034): kirish (karta / telefon / raqam), a'zolar, abonement sotish, tariflar.
interface Stats { active: number; expiring: number; visits_today: number; revenue_month: number }
interface Plan { id: string; name: string; days: number; visits: number | null; price: number; archived: boolean; active: number }
interface Member { id: string; number: number; name: string; phone: string | null; card_code: string | null; note: string; end_on: string | null; visits_left: number | null; active: boolean; last_visit: string | null }
interface MemberFull extends Member {
  subs: { id: string; plan_name: string; start_on: string; end_on: string; visits_total: number | null; visits_used: number; price: number; payment_type: string; status: string }[];
  visits: string[];
}
interface Checkin { name: string; number: number; end_on: string; days_left: number; visits_left: number | null; repeat: boolean }

const dmy = (d: string) => d.slice(0, 10).split('-').reverse().join('.');
const num = (s: string) => Number(s.replace(/\s/g, '').replace(',', '.'));
const errText = (e: unknown) => (e instanceof ApiError ? e.message : "Aloqa yo'q");
const PAY: Record<string, string> = { naqd: 'Naqd', karta: 'Karta', click_payme: 'Click/Payme' };
const useInvalidate = () => {
  const qc = useQueryClient();
  return () => { for (const k of ['ms-stats', 'ms-members', 'ms-member', 'ms-plans', 'ms-visits']) void qc.invalidateQueries({ queryKey: [k] }); };
};

function StatsBar() {
  const s = useQuery({ queryKey: ['ms-stats'], queryFn: () => api<Stats>('/v1/ms/stats'), refetchInterval: 60_000 });
  const d = s.data;
  return (
    <div className="kpis2">
      <Kpi icon={Users} tone="info" label="Faol a'zolar" value={d?.active ?? '—'} hint="bugun amal qiladigan abonement" />
      <Kpi icon={CalendarClock} tone={d?.expiring ? 'bad' : 'ok'} label="7 kunda tugaydi" value={d?.expiring ?? '—'} hint="uzaytirishni taklif qiling" />
      <Kpi icon={DoorOpen} tone="violet" label="Bugun keldi" value={d?.visits_today ?? '—'} hint="tashriflar" />
      <Kpi icon={Wallet} tone="ok" label="Shu oy sotildi" value={d ? somShort(d.revenue_month) : '—'} hint="abonementlar" />
    </div>
  );
}

// ---------------------------------------------------------------- kirish
export function MsDesk() {
  const refresh = useInvalidate();
  const [code, setCode] = useState('');
  const [res, setRes] = useState<{ ok: true; c: Checkin } | { ok: false; msg: string } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const visits = useQuery({ queryKey: ['ms-visits'], queryFn: () => api<{ at: string; member_id: string; name: string; number: number }[]>('/v1/ms/visits/today') });
  const checkin = useMutation({
    mutationFn: (c: string) => post<Checkin>('/v1/ms/checkin', { code: c }),
    onSuccess: (c) => { setRes({ ok: true, c }); setCode(''); refresh(); },
    onError: (e) => { setRes({ ok: false, msg: errText(e) }); setCode(''); },
  });
  useBarcodeScanner((c) => checkin.mutate(c), true);
  useEffect(() => { input.current?.focus(); }, [res]);
  return (
    <>
      <StatsBar />
      <form className="card ms-desk" onSubmit={(e) => { e.preventDefault(); if (code.trim()) checkin.mutate(code.trim()); }}>
        <label htmlFor="ms-code"><b>Kirish</b> — kartani skanerlang yoki telefon / a'zo raqamini yozing</label>
        <div className="proj-add">
          <input id="ms-code" ref={input} className="input ms-code" autoFocus value={code} onChange={(e) => setCode(e.target.value)} placeholder="K-1001 yoki +998… yoki 15" />
          <button className="btn btn-primary" disabled={checkin.isPending || !code.trim()}><UserCheck size={18} aria-hidden />Kiritish</button>
        </div>
        {res && (res.ok
          ? <div className="ms-res ok" role="status"><b>{res.c.name}</b> (№{res.c.number}) — {res.c.repeat ? 'hozirgina kirgan' : 'kirdi'}
              <small>Abonement {dmy(res.c.end_on)} gacha ({res.c.days_left} kun){res.c.visits_left !== null ? ` · qolgan tashrif: ${res.c.visits_left}` : ''}</small>
              {(res.c.days_left <= 3 || (res.c.visits_left !== null && res.c.visits_left <= 1)) && <small className="error">Tugashiga oz qoldi — uzaytirishni taklif qiling</small>}</div>
          : <div className="ms-res bad" role="alert"><b>Kirish mumkin emas</b><small>{res.msg}</small></div>)}
      </form>
      <h3 style={{ fontSize: 15, margin: '14px 0 6px' }}>Bugun kelganlar ({visits.data?.length ?? 0})</h3>
      {visits.data?.length === 0 && <small className="muted">Hali hech kim kelmagan.</small>}
      {visits.data?.map((v, i) => (
        <div key={i} className="row proj-line"><span><b>{v.name}</b> <small className="muted">№{v.number}</small></span>
          <small className="muted num">{new Date(v.at).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}</small></div>
      ))}
    </>
  );
}

// ---------------------------------------------------------------- a'zolar va tariflar
export function MsMembers() {
  const manage = useAuth((s) => s.can)('membership.manage');
  const [tab, setTab] = useState<'members' | 'plans'>('members');
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<'' | 'active' | 'expiring' | 'expired'>('');
  const [open, setOpen] = useState<string | null>(null);
  const [add, setAdd] = useState(false);
  const list = useQuery({ queryKey: ['ms-members', q, filter], queryFn: () => api<Member[]>(`/v1/ms/members?${new URLSearchParams({ ...(q.trim() ? { q: q.trim() } : {}), ...(filter ? { filter } : {}) })}`) });
  return (
    <>
      <StatsBar />
      <Tabs value={tab} onChange={setTab} items={[{ id: 'members', label: "A'zolar" }, { id: 'plans', label: 'Tariflar' }]} />
      {tab === 'plans' && <Plans manage={manage} />}
      {tab === 'members' && (
        <>
          <div className="toolbar" style={{ margin: '12px 0' }}>
            <label className="search" style={{ flex: 1 }}><Search size={17} aria-hidden />
              <input className="input" placeholder="Ism, telefon, karta kodi yoki raqam" value={q} onChange={(e) => setQ(e.target.value)} aria-label="A'zo qidirish" /></label>
            <button className="btn btn-primary" onClick={() => setAdd(true)}><Plus size={18} aria-hidden />A'zo</button>
          </div>
          <div className="cats">{([['', 'Hammasi'], ['active', 'Faol'], ['expiring', '7 kunda tugaydi'], ['expired', 'Muddati tugagan']] as const).map(([k, v]) => (
            <button key={k} className="btn chip" aria-pressed={filter === k} onClick={() => setFilter(k)}>{v}</button>
          ))}</div>
          {list.data?.length === 0 && <Empty icon={Users} title="A'zo topilmadi">"A'zo" tugmasi: ism, telefon va karta kodi — keyin abonement soting.</Empty>}
          {list.data?.map((m) => (
            <button key={m.id} className={`card hd-row${m.active ? '' : ' late'}`} onClick={() => setOpen(m.id)}>
              <span className="row"><b>№{m.number} · {m.name}</b><span className={`badge ${m.active ? 'badge-ok' : 'badge-bad'}`}>{m.active ? 'Faol' : 'Abonement yo\'q'}</span></span>
              <small className="muted">{[m.phone, m.card_code && `karta ${m.card_code}`, m.end_on && `${dmy(m.end_on)} gacha`, m.visits_left !== null && `qolgan tashrif ${m.visits_left}`,
                m.last_visit && `oxirgi tashrif ${dmy(m.last_visit)}`].filter(Boolean).join(' · ')}</small>
            </button>
          ))}
        </>
      )}
      {open && <MemberSheet id={open} manage={manage} onClose={() => setOpen(null)} />}
      {add && <MemberEdit onClose={() => setAdd(false)} onSaved={(id) => { setAdd(false); setOpen(id); }} />}
    </>
  );
}

function Plans({ manage }: { manage: boolean }) {
  const refresh = useInvalidate();
  const plans = useQuery({ queryKey: ['ms-plans'], queryFn: () => api<Plan[]>('/v1/ms/plans') });
  const [f, setF] = useState({ name: '', days: '30', visits: '', price: '' });
  const [error, setError] = useState('');
  const add = useMutation({ mutationFn: () => post('/v1/ms/plans', { name: f.name.trim(), days: Math.round(num(f.days)), visits: f.visits ? Math.round(num(f.visits)) : null, price: Math.round(num(f.price)) }),
    onSuccess: () => { setF({ name: '', days: '30', visits: '', price: '' }); setError(''); refresh(); }, onError: (e) => setError(errText(e)) });
  const arch = useMutation({ mutationFn: (p: Plan) => api(`/v1/ms/plans/${p.id}`, { method: 'PATCH', body: JSON.stringify({ archived: !p.archived }) }), onSuccess: refresh });
  return (
    <div style={{ marginTop: 12 }}>
      {plans.data?.map((p) => (
        <div key={p.id} className={`row proj-line${p.archived ? ' off' : ''}`}>
          <span><b>{p.name}</b> <small className="muted">{p.days} kun · {p.visits ? `${p.visits} tashrif` : 'cheksiz'} · hozir {p.active} ta faol</small></span>
          <span className="toolbar"><b className="num">{som(p.price)}</b>{manage && <button className="btn btn-ghost" style={{ minHeight: 32 }} onClick={() => arch.mutate(p)}>{p.archived ? 'Tiklash' : 'Arxivga'}</button>}</span>
        </div>
      ))}
      {manage && (
        <form className="card acc-newacc" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
          <b>Yangi tarif</b>
          <div className="proj-add">
            <input className="input" placeholder="Nomi: Oylik, 12 tashrif" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} aria-label="Tarif nomi" />
            <input className="input num" style={{ maxWidth: 90 }} inputMode="numeric" placeholder="Kun" value={f.days} onChange={(e) => setF({ ...f, days: e.target.value })} aria-label="Kunlar" />
            <input className="input num" style={{ maxWidth: 110 }} inputMode="numeric" placeholder="Tashrif (bo'sh — cheksiz)" value={f.visits} onChange={(e) => setF({ ...f, visits: e.target.value })} aria-label="Tashriflar" />
            <input className="input num" style={{ maxWidth: 140 }} inputMode="numeric" placeholder="Narx" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} aria-label="Narx" />
            <button className="btn btn-primary" disabled={add.isPending || !f.name.trim() || !(num(f.days) > 0) || f.price === ''}><Plus size={17} aria-hidden />Qo'shish</button>
          </div>
          {error && <p className="error" role="alert">{error}</p>}
        </form>
      )}
    </div>
  );
}

function MemberSheet({ id, manage, onClose }: { id: string; manage: boolean; onClose: () => void }) {
  const refresh = useInvalidate();
  const m = useQuery({ queryKey: ['ms-member', id], queryFn: () => api<MemberFull>(`/v1/ms/members/${id}`) });
  const plans = useQuery({ queryKey: ['ms-plans'], queryFn: () => api<Plan[]>('/v1/ms/plans') });
  const [plan, setPlan] = useState('');
  const [pay, setPay] = useState('naqd');
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [edit, setEdit] = useState(false);
  const [msg, setMsg] = useState('');
  useEffect(() => { setKey(crypto.randomUUID()); }, [plan, pay]);
  const sell = useMutation({ mutationFn: () => post<{ start_on: string; end_on: string }>(`/v1/ms/members/${id}/subs`, { plan_id: plan, payment_type: pay }, key),
    onSuccess: (r) => { setMsg(`Sotildi: ${dmy(r.start_on)} — ${dmy(r.end_on)}`); setPlan(''); refresh(); }, onError: (e) => setMsg(errText(e)) });
  const cancel = useMutation({ mutationFn: (sid: string) => post(`/v1/ms/subs/${sid}/cancel`, {}), onSuccess: refresh, onError: (e) => setMsg(errText(e)) });
  const d = m.data;
  if (edit && d) return <MemberEdit member={d} onClose={() => setEdit(false)} onSaved={() => { setEdit(false); refresh(); }} />;
  const chosen = plans.data?.find((p) => p.id === plan);
  return (
    <div className="sheet" onClick={onClose}>
      <div className="card order-sheet proj-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>{d ? `№${d.number} · ${d.name}` : '…'}</h2>
          <span className="toolbar">{d && <button className="btn btn-ghost" onClick={() => setEdit(true)}>Tahrirlash</button>}
            <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></span></div>
        {d && (
          <>
            <small className="muted">{[d.phone, d.card_code && `karta ${d.card_code}`, d.note].filter(Boolean).join(' · ') || '—'}</small>
            <div className={`ms-res ${d.active ? 'ok' : 'bad'}`}>{d.active ? <><b>Faol</b><small>{dmy(d.end_on!)} gacha{d.visits_left !== null ? ` · qolgan tashrif ${d.visits_left}` : ''}</small></>
              : <><b>Faol abonement yo'q</b><small>{d.end_on ? `oxirgisi ${dmy(d.end_on)} da tugagan` : 'hali sotilmagan'}</small></>}</div>
            <div className="proj-costform">
              <b>Abonement sotish{d.active ? ' (faol tugagach boshlanadi)' : ''}</b>
              <div className="cats">{plans.data?.filter((p) => !p.archived).map((p) => (
                <button key={p.id} type="button" className="btn chip" aria-pressed={plan === p.id} onClick={() => setPlan(p.id)}>{p.name} · {som(p.price)}</button>
              ))}</div>
              {plans.data?.filter((p) => !p.archived).length === 0 && <small className="muted">Avval "Tariflar"da tarif qo'shing.</small>}
              <div className="pays">{Object.entries(PAY).map(([k, v]) => <button key={k} type="button" className="btn chip" aria-pressed={pay === k} onClick={() => setPay(k)}>{v}</button>)}</div>
              <button className="btn btn-success" disabled={!plan || sell.isPending} onClick={() => sell.mutate()}>{sell.isPending ? 'Saqlanmoqda…' : chosen ? `Sotish: ${som(chosen.price)}` : 'Tarifni tanlang'}</button>
            </div>
            {msg && <small className={msg.startsWith('Sotildi') ? 'muted' : 'error'}>{msg}</small>}
            <h4 className="bk-h">Abonementlar</h4>
            {d.subs.length === 0 && <small className="muted">Yo'q.</small>}
            {d.subs.map((s) => (
              <div key={s.id} className={`row proj-line${s.status === 'cancelled' ? ' off' : ''}`}>
                <span><b>{s.plan_name}</b> <small className="muted">{dmy(s.start_on)} — {dmy(s.end_on)}{s.visits_total ? ` · ${s.visits_used}/${s.visits_total} tashrif` : ` · ${s.visits_used} tashrif`} · {PAY[s.payment_type]}{s.status === 'cancelled' ? ' · bekor' : ''}</small></span>
                <span className="toolbar"><b className="num">{som(s.price)}</b>
                  {manage && s.status === 'active' && <button className="btn btn-ghost" style={{ minHeight: 32 }} onClick={() => { if (confirm('Abonement bekor qilinsinmi? To\'lov daromaddan chiqadi.')) cancel.mutate(s.id); }}>Bekor</button>}</span>
              </div>
            ))}
            {d.visits.length > 0 && <small className="muted">Oxirgi tashriflar: {d.visits.slice(0, 10).map((v) => dmy(v)).join(', ')}</small>}
          </>
        )}
      </div>
    </div>
  );
}

function MemberEdit({ member, onClose, onSaved }: { member?: Member; onClose: () => void; onSaved: (id: string) => void }) {
  const [f, setF] = useState({ name: member?.name ?? '', phone: member?.phone ?? '+998', card: member?.card_code ?? '', note: member?.note ?? '' });
  const [error, setError] = useState('');
  const save = useMutation({
    mutationFn: () => {
      const body = { name: f.name.trim(), phone: /^\+998\d{9}$/.test(f.phone) ? f.phone : '', card_code: f.card.trim(), note: f.note.trim() };
      return member ? api<{ id: string }>(`/v1/ms/members/${member.id}`, { method: 'PATCH', body: JSON.stringify(body) }) : post<{ id: string }>('/v1/ms/members', body);
    },
    onSuccess: (r) => onSaved(r.id), onError: (e) => setError(errText(e)),
  });
  return (
    <div className="sheet" onClick={onClose}>
      <form className="card order-sheet" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>{member ? `№${member.number}: tahrirlash` : "Yangi a'zo"}</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        <div className="field"><label htmlFor="mn">Ism familiya</label><input id="mn" className="input" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
        <div className="svc-two">
          <div className="field"><label htmlFor="mp">Telefon</label><input id="mp" className="input num" inputMode="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></div>
          <div className="field"><label htmlFor="mc">Karta kodi</label><input id="mc" className="input" placeholder="skanerlang yoki yozing" value={f.card} onChange={(e) => setF({ ...f, card: e.target.value })} /></div>
        </div>
        <div className="field"><label htmlFor="mno">Izoh</label><input id="mno" className="input" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></div>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn btn-primary" style={{ width: '100%' }} disabled={save.isPending || !f.name.trim()}>{save.isPending ? 'Saqlanmoqda…' : 'Saqlash'}</button>
      </form>
    </div>
  );
}
