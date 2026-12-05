import { useEffect, useState } from 'react';
import { AlarmClock, ClipboardCheck, FileSignature, Plus, Wrench, X } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api, post } from '../../shared/api/client';
import { useAuth } from '../../shared/auth';
import { som, somShort } from '../../shared/format';
import { useTenant } from '../../shared/tenant';
import { Empty, Kpi, Tabs } from '../../shared/ui/kit';

// Texnik xizmat (043): tashriflar (rejadagi, o'tib ketgan, bajarilgan), shartnomalar (har N oyda, qarz), mijozlar.
// Usta: o'z tashriflari — "Bajardim" (hisobot), "Kelolmadim", boshqa kunga; pulni ko'rmaydi.
type VStatus = 'planned' | 'done' | 'missed' | 'cancelled';
interface Visit { id: string; planned_on: string; status: VStatus; amount?: number; report: string; done_on: string | null; technician_id: string | null; technician: string | null; contract_id: string; number: number; object: string; fee?: number; client: string; phone: string | null; address: string }
interface Balance { charged: number; paid: number; debt: number }
interface Contract { id: string; number: number; object: string; every_months: number; fee: number; start_on: string; end_on: string | null; status: 'active' | 'ended'; technician_id: string | null; technician: string | null; client: string; phone: string | null; address: string; balance: Balance; next_visit: string | null }
interface ContractFull extends Contract { note: string; visits: { id: string; planned_on: string; status: VStatus; amount: number; report: string; done_on: string | null; technician: string | null }[]; payments: { id: string; amount: number; payment_type: string; paid_on: string; cancelled: boolean }[] }
interface Client { id: string; name: string; phone: string | null; address: string }
interface Tech { id: string; name: string; phone: string }
interface Stats { contracts: number; week: number; overdue: number; debt: number }

const VSTATUS: Record<VStatus, string> = { planned: 'Rejada', done: 'Bajarildi', missed: "O'tkazib yuborildi", cancelled: 'Bekor' };
const VBADGE: Record<VStatus, string> = { planned: 'badge-warn', done: 'badge-ok', missed: 'badge-bad', cancelled: 'badge-bad' };
const EVERY: Record<number, string> = { 1: 'har oy', 2: 'har 2 oyda', 3: 'har 3 oyda', 6: 'har 6 oyda', 12: 'yiliga bir' };
const PAY: Record<string, string> = { otkazma: "O'tkazma", naqd: 'Naqd', karta: 'Karta', click_payme: 'Click/Payme' };
const num = (s: string) => Number(s.replace(/\s/g, '').replace(',', '.'));
let TZ = 'Asia/Tashkent';
const todayIso = () => new Date().toLocaleDateString('sv-SE', { timeZone: TZ });
const dmy = (d: string) => d.slice(0, 10).split('-').reverse().join('.');
const errText = (e: unknown) => (e instanceof ApiError ? e.message : "Aloqa yo'q");
const useInvalidate = () => {
  const qc = useQueryClient();
  return () => { for (const k of ['mt-stats', 'mt-visits', 'mt-contracts', 'mt-contract', 'mt-clients']) void qc.invalidateQueries({ queryKey: [k] }); };
};

export function Maintenance() {
  TZ = useTenant().data?.timezone ?? 'Asia/Tashkent';
  const manage = useAuth((s) => s.can)('maintenance.manage');
  const [tab, setTab] = useState<'visits' | 'contracts' | 'clients'>('visits');
  const s = useQuery({ queryKey: ['mt-stats'], enabled: manage, queryFn: () => api<Stats>('/v1/mt/stats') }).data;
  return (
    <>
      {manage && (
        <div className="kpis2">
          <Kpi icon={FileSignature} tone="info" label="Faol shartnomalar" value={s?.contracts ?? '—'} />
          <Kpi icon={Wrench} tone="violet" label="Shu hafta tashrif" value={s?.week ?? '—'} />
          <Kpi icon={AlarmClock} tone={s?.overdue ? 'bad' : 'ok'} label="O'tib ketgan" value={s?.overdue ?? '—'} hint="rejada, kuni o'tgan" />
          <Kpi icon={ClipboardCheck} tone={s?.debt ? 'bad' : 'ok'} label="Mijozlar qarzi" value={s ? somShort(s.debt) : '—'} />
        </div>
      )}
      {manage && (
        <div className="toolbar" style={{ marginBottom: 12 }}>
          <Tabs value={tab} onChange={setTab} items={[{ id: 'visits', label: 'Tashriflar' }, { id: 'contracts', label: 'Shartnomalar' }, { id: 'clients', label: 'Mijozlar' }]} />
        </div>
      )}
      {tab === 'visits' && <Visits manage={manage} />}
      {tab === 'contracts' && manage && <Contracts />}
      {tab === 'clients' && manage && <Clients />}
    </>
  );
}

function Visits({ manage }: { manage: boolean }) {
  const [done, setDone] = useState(false);
  const [tech, setTech] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const techs = useQuery({ queryKey: ['mt-techs'], enabled: manage, queryFn: () => api<Tech[]>('/v1/mt/technicians') });
  const list = useQuery({ queryKey: ['mt-visits', done, tech], queryFn: () => api<Visit[]>(`/v1/mt/visits?${new URLSearchParams({ ...(done ? { done: '1' } : {}), ...(tech ? { technician_id: tech } : {}) })}`) });
  const today = todayIso();
  const cur = list.data?.find((v) => v.id === open);
  return (
    <>
      <div className="toolbar" style={{ marginBottom: 8 }}>
        <button className="btn chip" aria-pressed={!done} onClick={() => setDone(false)}>Rejada (14 kun)</button>
        <button className="btn chip" aria-pressed={done} onClick={() => setDone(true)}>Bajarilgan (31 kun)</button>
        {manage && <select className="input" style={{ maxWidth: 200 }} value={tech} onChange={(e) => setTech(e.target.value)} aria-label="Usta">
          <option value="">Barcha ustalar</option>{techs.data?.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>}
      </div>
      {list.data?.length === 0 && <Empty icon={Wrench} title={done ? "Bajarilgan tashrif yo'q" : "Yaqin kunlarda tashrif yo'q"} />}
      {list.data?.map((v) => (
        <button key={v.id} className={`card hd-row${v.status === 'planned' && v.planned_on < today ? ' late' : ''}`} onClick={() => setOpen(v.id)}>
          <span className="row"><b>{dmy(v.planned_on)} · {v.client}</b><span className={`badge ${VBADGE[v.status]}`}>{v.status === 'planned' && v.planned_on < today ? 'Kechikdi' : VSTATUS[v.status]}</span></span>
          <small>{v.object}{v.address ? <span className="muted"> · {v.address}</span> : null}</small>
          <small className="muted">№{v.number}{v.technician ? ` · ${v.technician}` : ' · usta yo\'q'}{v.report ? ` · ${v.report}` : ''}</small>
        </button>
      ))}
      {cur && <VisitSheet v={cur} manage={manage} onClose={() => setOpen(null)} />}
    </>
  );
}

function VisitSheet({ v, manage, onClose }: { v: Visit; manage: boolean; onClose: () => void }) {
  const refresh = useInvalidate();
  const [report, setReport] = useState(v.report);
  const [amount, setAmount] = useState(v.amount !== undefined ? String(v.status === 'done' ? v.amount : v.fee ?? '') : '');
  const [day, setDay] = useState('');
  const [msg, setMsg] = useState('');
  const status = useMutation({ mutationFn: (b: object) => post(`/v1/mt/visits/${v.id}/status`, b), onSuccess: () => { refresh(); onClose(); }, onError: (e) => setMsg(errText(e)) });
  const doneBody = () => ({ status: 'done', report: report.trim(), ...(manage && amount.trim() ? { amount: Math.round(num(amount)) } : {}) });
  return (
    <div className="sheet" onClick={onClose}>
      <div className="card order-sheet proj-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>{v.client}</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        <small className="muted" style={{ display: 'block' }}>{dmy(v.planned_on)} · {VSTATUS[v.status]} · shartnoma №{v.number}{v.technician ? ` · ${v.technician}` : ''}</small>
        <p style={{ margin: '4px 0' }}><b>{v.object}</b>{v.address ? ` · ${v.address}` : ''}{v.phone && <> · <a href={`tel:${v.phone}`}>{v.phone}</a></>}</p>
        {['planned', 'done'].includes(v.status) && (
          <form className="proj-costform" onSubmit={(e) => { e.preventDefault(); status.mutate(doneBody()); }}>
            <b><ClipboardCheck size={16} aria-hidden /> Bajarilgan ish</b>
            <textarea className="input" rows={3} placeholder="Filtrlar tozalandi, freon tekshirildi" value={report} onChange={(e) => setReport(e.target.value)} aria-label="Hisobot" />
            {manage && <div className="proj-add"><input className="input num" inputMode="numeric" style={{ maxWidth: 180 }} value={amount} onChange={(e) => setAmount(e.target.value)} aria-label="Tashrif narxi" />
              <small className="muted">so'm — mijozga hisoblanadi</small></div>}
            <button className="btn btn-success" disabled={status.isPending}>{v.status === 'done' ? 'Saqlash' : 'Bajardim'}</button>
          </form>
        )}
        {v.status === 'planned' && (
          <>
            <div className="proj-add">
              <input type="date" className="input" min={todayIso()} value={day} onChange={(e) => setDay(e.target.value)} aria-label="Yangi kun" />
              <button className="btn" disabled={!day || status.isPending} onClick={() => status.mutate({ status: 'planned', planned_on: day })}>Boshqa kunga</button>
            </div>
            <div className="cats">
              <button className="btn btn-ghost" onClick={() => status.mutate({ status: 'missed', report: report.trim() })}>Kelolmadim / mijoz yo'q</button>
              {manage && <button className="btn btn-ghost" onClick={() => { if (confirm('Tashrif bekor qilinsinmi?')) status.mutate({ status: 'cancelled' }); }}>Bekor qilish</button>}
            </div>
          </>
        )}
        {msg && <p className="error" role="alert">{msg}</p>}
      </div>
    </div>
  );
}

function Contracts() {
  const [ended, setEnded] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [create, setCreate] = useState(false);
  const list = useQuery({ queryKey: ['mt-contracts', ended], queryFn: () => api<Contract[]>(`/v1/mt/contracts${ended ? '?ended=1' : ''}`) });
  return (
    <>
      <div className="toolbar" style={{ marginBottom: 8 }}>
        <button className="btn chip" aria-pressed={!ended} onClick={() => setEnded(false)}>Faol</button>
        <button className="btn chip" aria-pressed={ended} onClick={() => setEnded(true)}>Tugagan</button>
        <span style={{ flex: 1 }} />
        <button className="btn btn-primary" onClick={() => setCreate(true)}><Plus size={18} aria-hidden />Shartnoma</button>
      </div>
      {list.data?.length === 0 && <Empty icon={FileSignature} title="Shartnoma yo'q">Avval mijozni qo'shing, keyin shartnoma: nima xizmat qilinadi, har necha oyda, narxi.</Empty>}
      {list.data?.map((c) => (
        <button key={c.id} className={`card hd-row${c.balance.debt > 0 ? ' late' : ''}`} onClick={() => setOpen(c.id)}>
          <span className="row"><b>{c.client} · {c.object}</b><b className={`num ${c.balance.debt > 0 ? 'error' : ''}`}>{c.balance.debt > 0 ? `qarz ${som(c.balance.debt)}` : "qarz yo'q"}</b></span>
          <small className="muted">№{c.number} · {EVERY[c.every_months]} · {som(c.fee)} / tashrif{c.technician ? ` · ${c.technician}` : ''}{c.next_visit ? ` · keyingi ${dmy(c.next_visit)}` : ''}</small>
        </button>
      ))}
      {open && <ContractSheet id={open} onClose={() => setOpen(null)} />}
      {create && <ContractCreate onClose={() => setCreate(false)} onSaved={(id) => { setCreate(false); setOpen(id); }} />}
    </>
  );
}

function ContractSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const refresh = useInvalidate();
  const q = useQuery({ queryKey: ['mt-contract', id], queryFn: () => api<ContractFull>(`/v1/mt/contracts/${id}`) });
  const techs = useQuery({ queryKey: ['mt-techs'], queryFn: () => api<Tech[]>('/v1/mt/technicians') });
  const c = q.data;
  const [amount, setAmount] = useState('');
  const [pay, setPay] = useState('otkazma');
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [msg, setMsg] = useState('');
  useEffect(() => { setKey(crypto.randomUUID()); }, [amount, pay]);
  useEffect(() => { if (c && c.balance.debt > 0) setAmount(String(c.balance.debt)); }, [c?.balance.debt]);   // eslint-disable-line react-hooks/exhaustive-deps
  const payM = useMutation({ mutationFn: () => post(`/v1/mt/contracts/${id}/payments`, { amount: Math.round(num(amount)), payment_type: pay }, key),
    onSuccess: () => { setAmount(''); setMsg(''); refresh(); }, onError: (e) => setMsg(errText(e)) });
  const patch = useMutation({ mutationFn: (b: object) => api(`/v1/mt/contracts/${id}`, { method: 'PATCH', body: JSON.stringify(b) }), onSuccess: refresh, onError: (e) => setMsg(errText(e)) });
  const cancelPay = useMutation({ mutationFn: (pid: string) => post(`/v1/mt/payments/${pid}/cancel`, {}), onSuccess: refresh, onError: (e) => setMsg(errText(e)) });
  return (
    <div className="sheet" onClick={onClose}>
      <div className="card order-sheet proj-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>{c ? `${c.client} · ${c.object}` : '…'}</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        {c && (
          <>
            <small className="muted" style={{ display: 'block' }}>Shartnoma №{c.number} · {EVERY[c.every_months]} · {som(c.fee)} / tashrif · {dmy(c.start_on)} dan{c.end_on ? ` ${dmy(c.end_on)} gacha` : ''}
              {c.phone && <> · <a href={`tel:${c.phone}`}>{c.phone}</a></>}</small>
            <div className="proj-sum">
              <div><small>Hisoblangan</small><b className="num">{som(c.balance.charged)}</b></div>
              <div><small>To'langan</small><b className="num">{som(c.balance.paid)}</b></div>
              <div><small>{c.balance.debt < 0 ? 'Oldindan' : 'Qarz'}</small><b className={`num ${c.balance.debt > 0 ? 'error' : ''}`}>{som(Math.abs(c.balance.debt))}</b></div>
            </div>
            {c.status === 'active' && (
              <div className="field"><label htmlFor="mtt">Mas'ul usta</label>
                <select id="mtt" className="input" value={c.technician_id ?? ''} onChange={(e) => patch.mutate({ technician_id: e.target.value || null })}>
                  <option value="">— tanlanmagan —</option>{techs.data?.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></div>
            )}
            <form className="proj-costform" onSubmit={(e) => { e.preventDefault(); payM.mutate(); }}>
              <div className="pays">{Object.entries(PAY).map(([k, v]) => <button key={k} type="button" className="btn chip" aria-pressed={pay === k} onClick={() => setPay(k)}>{v}</button>)}</div>
              <div className="proj-add">
                <input className="input num" inputMode="numeric" style={{ maxWidth: 180 }} placeholder="Summa" value={amount} onChange={(e) => setAmount(e.target.value)} aria-label="To'lov summasi" />
                <button className="btn btn-success" disabled={payM.isPending || !(num(amount) > 0)}>To'lovni qabul qilish</button>
              </div>
            </form>
            {c.status === 'active' && <div className="cats"><button className="btn btn-ghost" onClick={() => { if (confirm('Shartnoma bugun bilan tugatilsinmi? Keyingi tashriflar bekor bo\'ladi.')) patch.mutate({ end_on: todayIso() }); }}>Shartnomani tugatish</button></div>}
            {msg && <p className="error" role="alert">{msg}</p>}
            <h4 className="bk-h">Tashriflar</h4>
            {c.visits.map((v) => (
              <div key={v.id} className={`row proj-line${['cancelled', 'missed'].includes(v.status) ? ' off' : ''}`}>
                <span>{dmy(v.planned_on)} <small className="muted">{VSTATUS[v.status]}{v.technician ? ` · ${v.technician}` : ''}{v.report ? ` · ${v.report}` : ''}</small></span>
                <b className="num">{v.status === 'done' ? som(v.amount) : ''}</b></div>
            ))}
            {c.payments.length > 0 && <h4 className="bk-h">To'lovlar</h4>}
            {c.payments.map((p) => (
              <div key={p.id} className={`row proj-line${p.cancelled ? ' off' : ''}`}><span>{PAY[p.payment_type]} <small className="muted">{dmy(p.paid_on)}{p.cancelled ? ' · bekor' : ''}</small></span>
                <span className="toolbar"><b className="num">{som(p.amount)}</b>{!p.cancelled && <button className="btn btn-ghost" style={{ minHeight: 30 }} onClick={() => { if (confirm("To'lov bekor qilinsinmi?")) cancelPay.mutate(p.id); }}>Bekor</button>}</span></div>
            ))}
          </>
        )}
      </div>
    </div>
  );
}

function ContractCreate({ onClose, onSaved }: { onClose: () => void; onSaved: (id: string) => void }) {
  const refresh = useInvalidate();
  const clients = useQuery({ queryKey: ['mt-clients'], queryFn: () => api<Client[]>('/v1/mt/clients') });
  const techs = useQuery({ queryKey: ['mt-techs'], queryFn: () => api<Tech[]>('/v1/mt/technicians') });
  const [f, setF] = useState({ client_id: '', object: '', every_months: 3, fee: '', start_on: todayIso(), technician_id: '', note: '' });
  const [error, setError] = useState('');
  const save = useMutation({
    mutationFn: () => post<{ id: string }>('/v1/mt/contracts', { client_id: f.client_id, object: f.object.trim(), every_months: f.every_months, fee: Math.round(num(f.fee) || 0),
      start_on: f.start_on, ...(f.technician_id ? { technician_id: f.technician_id } : {}), ...(f.note.trim() ? { note: f.note.trim() } : {}) }),
    onSuccess: (r) => { refresh(); onSaved(r.id); }, onError: (e) => setError(errText(e)),
  });
  return (
    <div className="sheet" onClick={onClose}>
      <form className="card order-sheet" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>Yangi xizmat shartnomasi</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        <div className="field"><label htmlFor="mtc">Mijoz</label>
          <select id="mtc" className="input" value={f.client_id} onChange={(e) => setF({ ...f, client_id: e.target.value })}><option value="">— tanlang —</option>
            {clients.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
        <div className="field"><label htmlFor="mto">Nimaga xizmat</label><input id="mto" className="input" placeholder="Konditsioner 6 dona" value={f.object} onChange={(e) => setF({ ...f, object: e.target.value })} /></div>
        <div className="pays">{[1, 2, 3, 6, 12].map((n) => <button key={n} type="button" className="btn chip" aria-pressed={f.every_months === n} onClick={() => setF({ ...f, every_months: n })}>{EVERY[n]}</button>)}</div>
        <div className="svc-two">
          <div className="field"><label htmlFor="mtf">Bir tashrif narxi, so'm</label><input id="mtf" className="input num" inputMode="numeric" value={f.fee} onChange={(e) => setF({ ...f, fee: e.target.value })} /></div>
          <div className="field"><label htmlFor="mts">Birinchi tashrif</label><input id="mts" type="date" className="input" value={f.start_on} onChange={(e) => setF({ ...f, start_on: e.target.value })} /></div>
        </div>
        <div className="field"><label htmlFor="mtu">Mas'ul usta</label>
          <select id="mtu" className="input" value={f.technician_id} onChange={(e) => setF({ ...f, technician_id: e.target.value })}><option value="">— keyin —</option>
            {techs.data?.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></div>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn btn-primary" style={{ width: '100%' }} disabled={save.isPending || !f.client_id || !f.object.trim() || f.fee === ''}>{save.isPending ? 'Saqlanmoqda…' : 'Shartnoma tuzish'}</button>
      </form>
    </div>
  );
}

function Clients() {
  const refresh = useInvalidate();
  const clients = useQuery({ queryKey: ['mt-clients'], queryFn: () => api<Client[]>('/v1/mt/clients') });
  const [f, setF] = useState({ name: '', phone: '+998', address: '' });
  const [error, setError] = useState('');
  const add = useMutation({ mutationFn: () => post('/v1/mt/clients', { name: f.name.trim(), phone: /^\+998\d{9}$/.test(f.phone) ? f.phone : '', address: f.address.trim() }),
    onSuccess: () => { setF({ name: '', phone: '+998', address: '' }); setError(''); refresh(); }, onError: (e) => setError(errText(e)) });
  return (
    <>
      {clients.data?.map((c) => <div key={c.id} className="row proj-line"><span><b>{c.name}</b> <small className="muted">{[c.phone, c.address].filter(Boolean).join(' · ')}</small></span></div>)}
      <form className="card acc-newacc" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
        <b>Yangi mijoz</b>
        <div className="proj-add">
          <input className="input" placeholder="Navro'z restorani" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} aria-label="Mijoz nomi" />
          <input className="input num" style={{ maxWidth: 160 }} inputMode="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} aria-label="Telefon" />
          <input className="input" placeholder="Manzil" value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} aria-label="Manzil" />
          <button className="btn btn-primary" disabled={add.isPending || !f.name.trim()}><Plus size={17} aria-hidden />Qo'shish</button>
        </div>
        {error && <p className="error" role="alert">{error}</p>}
      </form>
    </>
  );
}
