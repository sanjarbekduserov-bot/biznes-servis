import { useTenant } from '../../shared/tenant';
import { useEffect, useState } from 'react';
import { AlarmClock, Building, FileSignature, Plus, Wallet, X } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api, post } from '../../shared/api/client';
import { som, somShort } from '../../shared/format';
import { Empty, Kpi, Tabs } from '../../shared/ui/kit';

// Ijara (037): shartnomalar (qarz, kechikish), obyektlar (bo'sh / band), ijarachilar, oylik hisob, to'lovlar.
type Kind = 'dokon' | 'ofis' | 'kvartira' | 'ombor' | 'boshqa';
interface Unit { id: string; name: string; kind: Kind; area: number | null; rent: number; archived: boolean; lease_id: string | null; renter: string | null; lease_rent: number | null; end_on: string | null }
interface Renter { id: string; name: string; phone: string | null; inn: string; note: string }
interface Balance { charged: number; paid: number; debt: number }
interface Lease { id: string; number: number; start_on: string; end_on: string | null; rent: number; deposit: number; due_day: number; status: 'active' | 'ended'; unit: string; renter: string; phone: string | null; balance: Balance; overdue: boolean }
interface LeaseFull extends Lease { inn: string; note: string; charges: { month: string; amount: number }[]; payments: { id: string; amount: number; payment_type: string; paid_on: string; note: string; cancelled: boolean }[] }
interface Stats { units: number; occupied: number; monthly: number; debt: number; paid_month: number }

const KIND: Record<Kind, string> = { dokon: "Do'kon", ofis: 'Ofis', kvartira: 'Kvartira', ombor: 'Ombor', boshqa: 'Boshqa' };
const PAY: Record<string, string> = { otkazma: "O'tkazma", naqd: 'Naqd', karta: 'Karta', click_payme: 'Click/Payme' };
const MONTHS = ['Yanvar', 'Fevral', 'Mart', 'Aprel', 'May', 'Iyun', 'Iyul', 'Avgust', 'Sentabr', 'Oktabr', 'Noyabr', 'Dekabr'];
const dmy = (d: string) => d.slice(0, 10).split('-').reverse().join('.');
const month = (d: string) => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;
const num = (s: string) => Number(s.replace(/\s/g, '').replace(',', '.'));
let TZ = 'Asia/Tashkent';
const iso = () => new Date().toLocaleDateString('sv-SE', { timeZone: TZ });
const errText = (e: unknown) => (e instanceof ApiError ? e.message : "Aloqa yo'q");
const useInvalidate = () => {
  const qc = useQueryClient();
  return () => { for (const k of ['rt-stats', 'rt-units', 'rt-renters', 'rt-leases', 'rt-lease']) void qc.invalidateQueries({ queryKey: [k] }); };
};

export function Rental() {
  TZ = useTenant().data?.timezone ?? 'Asia/Tashkent';
  const refresh = useInvalidate();
  const [tab, setTab] = useState<'leases' | 'units' | 'renters'>('leases');
  const [msg, setMsg] = useState('');
  const stats = useQuery({ queryKey: ['rt-stats'], queryFn: () => api<Stats>('/v1/rt/stats') });
  const gen = useMutation({ mutationFn: () => post<{ charges: number }>('/v1/rt/generate', { month: `${iso().slice(0, 8)}01` }),
    onSuccess: (r) => { setMsg(r.charges ? `${r.charges} ta shartnomaga shu oy ijarasi hisoblandi` : 'Shu oy ijarasi allaqachon hisoblangan'); refresh(); }, onError: (e) => setMsg(errText(e)) });
  const s = stats.data;
  return (
    <>
      <div className="kpis2">
        <Kpi icon={Building} tone="info" label="Band obyektlar" value={s ? `${s.occupied} / ${s.units}` : '—'} hint={s && s.units ? `${s.units - s.occupied} tasi bo'sh` : undefined} />
        <Kpi icon={FileSignature} tone="violet" label="Oylik ijara" value={s ? somShort(s.monthly) : '—'} hint="faol shartnomalar" />
        <Kpi icon={AlarmClock} tone={s?.debt ? 'bad' : 'ok'} label="Ijarachilar qarzi" value={s ? somShort(s.debt) : '—'} />
        <Kpi icon={Wallet} tone="ok" label="Shu oy tushdi" value={s ? somShort(s.paid_month) : '—'} />
      </div>
      <div className="toolbar" style={{ marginBottom: 12 }}>
        <Tabs value={tab} onChange={setTab} items={[{ id: 'leases', label: 'Shartnomalar' }, { id: 'units', label: 'Obyektlar' }, { id: 'renters', label: 'Ijarachilar' }]} />
        <span style={{ flex: 1 }} />
        <button className="btn" disabled={gen.isPending} onClick={() => gen.mutate()}>Shu oy ijarasini hisoblash</button>
      </div>
      {msg && <p className="muted">{msg}</p>}
      {tab === 'leases' && <Leases />}
      {tab === 'units' && <Units />}
      {tab === 'renters' && <Renters />}
    </>
  );
}

function Leases() {
  const [ended, setEnded] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [create, setCreate] = useState(false);
  const list = useQuery({ queryKey: ['rt-leases', ended], queryFn: () => api<Lease[]>(`/v1/rt/leases${ended ? '?ended=1' : ''}`) });
  return (
    <>
      <div className="toolbar" style={{ marginBottom: 8 }}>
        <button className="btn chip" aria-pressed={!ended} onClick={() => setEnded(false)}>Faol</button>
        <button className="btn chip" aria-pressed={ended} onClick={() => setEnded(true)}>Tugagan</button>
        <span style={{ flex: 1 }} />
        <button className="btn btn-primary" onClick={() => setCreate(true)}><Plus size={18} aria-hidden />Shartnoma</button>
      </div>
      {list.data?.length === 0 && <Empty icon={FileSignature} title="Shartnoma yo'q">Avval obyekt va ijarachini qo'shing, keyin shartnoma tuzing.</Empty>}
      {list.data?.map((l) => (
        <button key={l.id} className={`card hd-row${l.overdue ? ' late' : ''}`} onClick={() => setOpen(l.id)}>
          <span className="row"><b>{l.unit} · {l.renter}</b><b className={`num ${l.balance.debt > 0 ? 'error' : ''}`}>{l.balance.debt > 0 ? `qarz ${som(l.balance.debt)}` : l.balance.debt < 0 ? `oldindan ${som(-l.balance.debt)}` : 'qarz yo\'q'}</b></span>
          <small className="muted">№{l.number} · {som(l.rent)} / oy · har oyning {l.due_day}-sanasigacha · {dmy(l.start_on)} dan{l.end_on ? ` ${dmy(l.end_on)} gacha` : ''}{l.overdue ? ' · to\'lov kechikdi' : ''}</small>
        </button>
      ))}
      {open && <LeaseSheet id={open} onClose={() => setOpen(null)} />}
      {create && <LeaseCreate onClose={() => setCreate(false)} onSaved={(id) => { setCreate(false); setOpen(id); }} />}
    </>
  );
}

function LeaseSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const refresh = useInvalidate();
  const q = useQuery({ queryKey: ['rt-lease', id], queryFn: () => api<LeaseFull>(`/v1/rt/leases/${id}`) });
  const [amount, setAmount] = useState('');
  const [pay, setPay] = useState('otkazma');
  const [note, setNote] = useState('');
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [msg, setMsg] = useState('');
  useEffect(() => { setKey(crypto.randomUUID()); }, [amount, pay, note]);
  const l = q.data;
  useEffect(() => { if (l && l.balance.debt > 0) setAmount(String(l.balance.debt)); }, [l?.balance.debt]);   // eslint-disable-line react-hooks/exhaustive-deps
  const payM = useMutation({ mutationFn: () => post(`/v1/rt/leases/${id}/payments`, { amount: Math.round(num(amount)), payment_type: pay, ...(note.trim() ? { note: note.trim() } : {}) }, key),
    onSuccess: () => { setAmount(''); setNote(''); setMsg(''); refresh(); }, onError: (e) => setMsg(errText(e)) });
  const end = useMutation({ mutationFn: () => post(`/v1/rt/leases/${id}/end`, { end_on: iso() }), onSuccess: refresh, onError: (e) => setMsg(errText(e)) });
  const cancel = useMutation({ mutationFn: (pid: string) => post(`/v1/rt/payments/${pid}/cancel`, {}), onSuccess: refresh, onError: (e) => setMsg(errText(e)) });
  return (
    <div className="sheet" onClick={onClose}>
      <div className="card order-sheet proj-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>{l ? `${l.unit} · ${l.renter}` : '…'}</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        {l && (
          <>
            <small className="muted">Shartnoma №{l.number} · {dmy(l.start_on)} dan{l.end_on ? ` ${dmy(l.end_on)} gacha` : ''} · {som(l.rent)} / oy · to'lov kuni {l.due_day}
              {l.deposit ? ` · garov ${som(l.deposit)}` : ''}{l.inn ? ` · STIR ${l.inn}` : ''}{l.phone && <> · <a href={`tel:${l.phone}`}>{l.phone}</a></>}</small>
            <div className="proj-sum">
              <div><small>Hisoblangan</small><b className="num">{som(l.balance.charged)}</b></div>
              <div><small>To'langan</small><b className="num">{som(l.balance.paid)}</b></div>
              <div><small>{l.balance.debt < 0 ? 'Oldindan' : 'Qarz'}</small><b className={`num ${l.balance.debt > 0 ? 'error' : ''}`}>{som(Math.abs(l.balance.debt))}</b></div>
            </div>
            <form className="proj-costform" onSubmit={(e) => { e.preventDefault(); payM.mutate(); }}>
              <div className="pays">{Object.entries(PAY).map(([k, v]) => <button key={k} type="button" className="btn chip" aria-pressed={pay === k} onClick={() => setPay(k)}>{v}</button>)}</div>
              <div className="proj-add">
                <input className="input num" inputMode="numeric" style={{ maxWidth: 180 }} placeholder="Summa" value={amount} onChange={(e) => setAmount(e.target.value)} aria-label="To'lov summasi" />
                <input className="input" placeholder="Izoh: noyabr uchun" value={note} onChange={(e) => setNote(e.target.value)} aria-label="Izoh" />
                <button className="btn btn-success" disabled={payM.isPending || !(num(amount) > 0)}>Qabul qilish</button>
              </div>
            </form>
            {l.status === 'active' && <div className="cats"><button className="btn btn-ghost" onClick={() => { if (confirm('Shartnoma bugungi sana bilan tugatilsinmi?')) end.mutate(); }}>Shartnomani tugatish</button></div>}
            {msg && <p className="error" role="alert">{msg}</p>}
            <h4 className="bk-h">To'lovlar</h4>
            {l.payments.length === 0 && <small className="muted">Yo'q.</small>}
            {l.payments.map((p) => (
              <div key={p.id} className={`row proj-line${p.cancelled ? ' off' : ''}`}><span>{PAY[p.payment_type]} <small className="muted">{dmy(p.paid_on)}{p.note ? ` · ${p.note}` : ''}{p.cancelled ? ' · bekor' : ''}</small></span>
                <span className="toolbar"><b className="num">{som(p.amount)}</b>{!p.cancelled && <button className="btn btn-ghost" style={{ minHeight: 30 }} onClick={() => { if (confirm("To'lov bekor qilinsinmi?")) cancel.mutate(p.id); }}>Bekor</button>}</span></div>
            ))}
            <h4 className="bk-h">Hisoblangan ijara</h4>
            {l.charges.map((c) => <div key={c.month} className="row proj-line"><span>{month(c.month)}</span><b className="num">{som(c.amount)}</b></div>)}
          </>
        )}
      </div>
    </div>
  );
}

function LeaseCreate({ onClose, onSaved }: { onClose: () => void; onSaved: (id: string) => void }) {
  const refresh = useInvalidate();
  const units = useQuery({ queryKey: ['rt-units'], queryFn: () => api<Unit[]>('/v1/rt/units') });
  const renters = useQuery({ queryKey: ['rt-renters'], queryFn: () => api<Renter[]>('/v1/rt/renters') });
  const free = (units.data ?? []).filter((u) => !u.archived && !u.lease_id);
  const [f, setF] = useState({ unit_id: '', renter_id: '', start_on: iso(), end_on: '', rent: '', deposit: '', due_day: '5', note: '' });
  const [error, setError] = useState('');
  const save = useMutation({
    mutationFn: () => post<{ id: string }>('/v1/rt/leases', { unit_id: f.unit_id, renter_id: f.renter_id, start_on: f.start_on, ...(f.end_on ? { end_on: f.end_on } : {}),
      rent: Math.round(num(f.rent)), deposit: Math.round(num(f.deposit) || 0), due_day: Math.min(28, Math.max(1, Math.round(num(f.due_day) || 5))), note: f.note.trim() }),
    onSuccess: (r) => { refresh(); onSaved(r.id); }, onError: (e) => setError(errText(e)),
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <div className="sheet" onClick={onClose}>
      <form className="card order-sheet" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>Yangi ijara shartnomasi</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        <div className="svc-two">
          <div className="field"><label htmlFor="lu">Obyekt (bo'sh)</label>
            <select id="lu" className="input" value={f.unit_id} onChange={(e) => { const u = free.find((x) => x.id === e.target.value); setF({ ...f, unit_id: e.target.value, rent: u?.rent ? String(u.rent) : f.rent }); }}>
              <option value="">— tanlang —</option>{free.map((u) => <option key={u.id} value={u.id}>{u.name} · {KIND[u.kind]}{u.area ? ` · ${u.area} m²` : ''}</option>)}</select></div>
          <div className="field"><label htmlFor="lr">Ijarachi</label>
            <select id="lr" className="input" value={f.renter_id} onChange={set('renter_id')}><option value="">— tanlang —</option>{renters.data?.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></div>
        </div>
        <div className="svc-two">
          <div className="field"><label htmlFor="ls">Boshlanishi</label><input id="ls" type="date" className="input" value={f.start_on} onChange={set('start_on')} /></div>
          <div className="field"><label htmlFor="le">Tugashi (ixtiyoriy)</label><input id="le" type="date" className="input" min={f.start_on} value={f.end_on} onChange={set('end_on')} /></div>
        </div>
        <div className="svc-two">
          <div className="field"><label htmlFor="lrent">Oylik ijara, so'm</label><input id="lrent" className="input num" inputMode="numeric" value={f.rent} onChange={set('rent')} /></div>
          <div className="field"><label htmlFor="ld">Garov, so'm</label><input id="ld" className="input num" inputMode="numeric" value={f.deposit} onChange={set('deposit')} /></div>
        </div>
        <div className="field"><label htmlFor="ldd">Har oyning nechanchi sanasigacha to'lanadi</label><input id="ldd" className="input num" style={{ maxWidth: 90 }} inputMode="numeric" value={f.due_day} onChange={set('due_day')} /></div>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn btn-primary" style={{ width: '100%' }} disabled={save.isPending || !f.unit_id || !f.renter_id || !(num(f.rent) > 0)}>{save.isPending ? 'Saqlanmoqda…' : 'Shartnoma tuzish'}</button>
      </form>
    </div>
  );
}

function Units() {
  const refresh = useInvalidate();
  const units = useQuery({ queryKey: ['rt-units'], queryFn: () => api<Unit[]>('/v1/rt/units') });
  const [f, setF] = useState({ name: '', kind: 'dokon' as Kind, area: '', rent: '' });
  const [error, setError] = useState('');
  const addU = useMutation({ mutationFn: () => post('/v1/rt/units', { name: f.name.trim(), kind: f.kind, area: f.area ? num(f.area) : null, rent: Math.round(num(f.rent) || 0) }),
    onSuccess: () => { setF({ ...f, name: '', area: '' }); setError(''); refresh(); }, onError: (e) => setError(errText(e)) });
  return (
    <>
      <div className="proj-grid">
        {units.data?.filter((u) => !u.archived).map((u) => (
          <div key={u.id} className="card proj-card">
            <span className="row"><b>{u.name}</b><span className={`badge ${u.lease_id ? 'badge-ok' : 'badge-warn'}`}>{u.lease_id ? 'Ijarada' : "Bo'sh"}</span></span>
            <small className="muted">{KIND[u.kind]}{u.area ? ` · ${u.area} m²` : ''} · {som(u.lease_rent ?? u.rent)} / oy</small>
            {u.renter && <small>{u.renter}{u.end_on ? <span className="muted"> · {dmy(u.end_on)} gacha</span> : null}</small>}
          </div>
        ))}
      </div>
      <form className="card acc-newacc" onSubmit={(e) => { e.preventDefault(); addU.mutate(); }}>
        <b>Yangi obyekt</b>
        <div className="cats">{(Object.keys(KIND) as Kind[]).map((k) => <button key={k} type="button" className="btn chip" aria-pressed={f.kind === k} onClick={() => setF({ ...f, kind: k })}>{KIND[k]}</button>)}</div>
        <div className="proj-add">
          <input className="input" style={{ maxWidth: 140 }} placeholder="Nomi: A-12" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} aria-label="Obyekt nomi" />
          <input className="input num" style={{ maxWidth: 100 }} inputMode="decimal" placeholder="m²" value={f.area} onChange={(e) => setF({ ...f, area: e.target.value })} aria-label="Maydon" />
          <input className="input num" style={{ maxWidth: 160 }} inputMode="numeric" placeholder="Oylik ijara" value={f.rent} onChange={(e) => setF({ ...f, rent: e.target.value })} aria-label="Ijara narxi" />
          <button className="btn btn-primary" disabled={addU.isPending || !f.name.trim()}><Plus size={17} aria-hidden />Qo'shish</button>
        </div>
        {error && <p className="error" role="alert">{error}</p>}
      </form>
    </>
  );
}

function Renters() {
  const refresh = useInvalidate();
  const renters = useQuery({ queryKey: ['rt-renters'], queryFn: () => api<Renter[]>('/v1/rt/renters') });
  const [f, setF] = useState({ name: '', phone: '+998', inn: '' });
  const [error, setError] = useState('');
  const addR = useMutation({ mutationFn: () => post('/v1/rt/renters', { name: f.name.trim(), phone: /^\+998\d{9}$/.test(f.phone) ? f.phone : '', inn: f.inn.trim() }),
    onSuccess: () => { setF({ name: '', phone: '+998', inn: '' }); setError(''); refresh(); }, onError: (e) => setError(errText(e)) });
  return (
    <>
      {renters.data?.map((r) => <div key={r.id} className="row proj-line"><span><b>{r.name}</b> <small className="muted">{[r.phone, r.inn && `STIR ${r.inn}`].filter(Boolean).join(' · ')}</small></span></div>)}
      <form className="card acc-newacc" onSubmit={(e) => { e.preventDefault(); addR.mutate(); }}>
        <b>Yangi ijarachi</b>
        <div className="proj-add">
          <input className="input" placeholder='"Baraka" MChJ yoki F.I.Sh.' value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} aria-label="Ijarachi nomi" />
          <input className="input num" style={{ maxWidth: 160 }} inputMode="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} aria-label="Telefon" />
          <input className="input num" style={{ maxWidth: 150 }} inputMode="numeric" placeholder="STIR" value={f.inn} onChange={(e) => setF({ ...f, inn: e.target.value })} aria-label="STIR" />
          <button className="btn btn-primary" disabled={addR.isPending || !f.name.trim()}><Plus size={17} aria-hidden />Qo'shish</button>
        </div>
        {error && <p className="error" role="alert">{error}</p>}
      </form>
    </>
  );
}
