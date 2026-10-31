import { useEffect, useState } from 'react';
import { AlarmClock, Building2, Home, Plus, Receipt, Wallet, X } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api, post } from '../../shared/api/client';
import { som, somShort } from '../../shared/format';
import { useTenant } from '../../shared/tenant';
import { Empty, Kpi, Tabs } from '../../shared/ui/kit';

// Uy-joy shirkati (048): xonadonlar (qarzdorlar), tariflar, oylik hisoblash, to'lovlar, shirkat xarajatlari.
type Basis = 'm2' | 'unit' | 'person';
type ExpKind = 'tozalash' | 'lift' | 'elektr' | 'suv' | 'tamir' | 'qorovul' | 'boshqa';
interface Balance { charged: number; paid: number; debt: number }
interface Unit { id: string; number: string; entrance: number | null; floor: number | null; area_m2: number; owner_name: string; phone: string | null; residents: number; archived: boolean; balance: Balance }
interface UnitFull extends Unit { charges: { month: string; amount: number; detail: string }[]; payments: { id: string; amount: number; payment_type: string; paid_on: string; cancelled: boolean }[] }
interface Tariff { id: string; name: string; basis: Basis; rate: number; active: boolean }
interface Expense { id: string; kind: ExpKind; amount: number; method: string; spent_on: string; note: string; cancelled: boolean; user_name: string }
interface Stats { units: number; debtors: number; debt: number; paid_month: number; charged_month: number; expenses_month: number }

const BASIS: Record<Basis, string> = { m2: "m² uchun", unit: 'xonadonga', person: 'kishi boshiga' };
const EXP: Record<ExpKind, string> = { tozalash: 'Tozalash', lift: 'Lift', elektr: 'Elektr', suv: 'Suv', tamir: "Ta'mir", qorovul: 'Qorovul', boshqa: 'Boshqa' };
const PAY: Record<string, string> = { naqd: 'Naqd', karta: 'Karta', click_payme: 'Click/Payme', otkazma: "O'tkazma" };
const MONTHS = ['Yanvar', 'Fevral', 'Mart', 'Aprel', 'May', 'Iyun', 'Iyul', 'Avgust', 'Sentabr', 'Oktabr', 'Noyabr', 'Dekabr'];
const month = (d: string) => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;
const num = (s: string) => Number(s.replace(/\s/g, '').replace(',', '.'));
let TZ = 'Asia/Tashkent';
const todayIso = () => new Date().toLocaleDateString('sv-SE', { timeZone: TZ });
const dmy = (d: string) => d.slice(0, 10).split('-').reverse().join('.');
const errText = (e: unknown) => (e instanceof ApiError ? e.message : "Aloqa yo'q");
const useInvalidate = () => {
  const qc = useQueryClient();
  return () => { for (const k of ['hoa-stats', 'hoa-units', 'hoa-unit', 'hoa-tariffs', 'hoa-expenses']) void qc.invalidateQueries({ queryKey: [k] }); };
};

export function Hoa() {
  TZ = useTenant().data?.timezone ?? 'Asia/Tashkent';
  const refresh = useInvalidate();
  const [tab, setTab] = useState<'units' | 'tariffs' | 'expenses'>('units');
  const [msg, setMsg] = useState('');
  const s = useQuery({ queryKey: ['hoa-stats'], queryFn: () => api<Stats>('/v1/hoa/stats') }).data;
  const gen = useMutation({ mutationFn: () => post<{ charges: number; sum: number }>('/v1/hoa/generate', { month: `${todayIso().slice(0, 8)}01` }),
    onSuccess: (r) => { setMsg(r.charges ? `Shu oy uchun ${som(r.sum)} hisoblandi` : 'Shu oy allaqachon hisoblangan'); refresh(); }, onError: (e) => setMsg(errText(e)) });
  return (
    <>
      <div className="kpis2">
        <Kpi icon={Home} tone="info" label="Xonadonlar" value={s?.units ?? '—'} />
        <Kpi icon={AlarmClock} tone={s?.debt ? 'bad' : 'ok'} label="Qarzdorlar" value={s ? somShort(s.debt) : '—'} hint={s ? `${s.debtors} ta xonadon` : undefined} />
        <Kpi icon={Wallet} tone="ok" label="Shu oy yig'ildi" value={s ? somShort(s.paid_month) : '—'} hint={s ? `hisoblangan ${somShort(s.charged_month)}` : undefined} />
        <Kpi icon={Receipt} tone="violet" label="Shu oy xarajat" value={s ? somShort(s.expenses_month) : '—'} hint={s ? `qoldiq ${somShort(s.paid_month - s.expenses_month)}` : undefined} />
      </div>
      <div className="toolbar" style={{ marginBottom: 12 }}>
        <Tabs value={tab} onChange={setTab} items={[{ id: 'units', label: 'Xonadonlar' }, { id: 'tariffs', label: 'Tariflar' }, { id: 'expenses', label: 'Xarajatlar' }]} />
        <span style={{ flex: 1 }} />
        <button className="btn" disabled={gen.isPending} onClick={() => gen.mutate()}>Shu oy badalini hisoblash</button>
      </div>
      {msg && <p className="muted">{msg}</p>}
      {tab === 'units' && <Units />}
      {tab === 'tariffs' && <Tariffs />}
      {tab === 'expenses' && <Expenses />}
    </>
  );
}

function Units() {
  const refresh = useInvalidate();
  const [debt, setDebt] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const units = useQuery({ queryKey: ['hoa-units', debt], queryFn: () => api<Unit[]>(`/v1/hoa/units${debt ? '?debt=1' : ''}`) });
  const [f, setF] = useState({ number: '', entrance: '', floor: '', area_m2: '', owner_name: '', phone: '+998', residents: '1' });
  const [error, setError] = useState('');
  const add = useMutation({
    mutationFn: () => post('/v1/hoa/units', { number: f.number.trim(), area_m2: num(f.area_m2), owner_name: f.owner_name.trim(), residents: Math.round(num(f.residents) || 0),
      ...(f.entrance ? { entrance: Math.round(num(f.entrance)) } : {}), ...(f.floor ? { floor: Math.round(num(f.floor)) } : {}), ...(/^\+998\d{9}$/.test(f.phone) ? { phone: f.phone } : {}) }),
    onSuccess: () => { setF({ ...f, number: '', area_m2: '', owner_name: '', phone: '+998' }); setError(''); refresh(); }, onError: (e) => setError(errText(e)),
  });
  return (
    <>
      <div className="toolbar" style={{ marginBottom: 8 }}>
        <button className="btn chip" aria-pressed={!debt} onClick={() => setDebt(false)}>Hammasi</button>
        <button className="btn chip" aria-pressed={debt} onClick={() => setDebt(true)}>Qarzdorlar</button>
      </div>
      {units.data?.length === 0 && <Empty icon={Building2} title={debt ? "Qarzdor yo'q" : "Xonadon yo'q"}>{debt ? '' : "Pastda xonadonlarni qo'shing: raqami, maydoni, egasi."}</Empty>}
      <div className="proj-grid">
        {units.data?.filter((u) => !u.archived).map((u) => (
          <button key={u.id} className={`card proj-card${u.balance.debt > 0 ? ' late' : ''}`} style={{ textAlign: 'left', font: 'inherit', cursor: 'pointer' }} onClick={() => setOpen(u.id)}>
            <span className="row"><b>{u.number}-xonadon</b><b className={`num ${u.balance.debt > 0 ? 'error' : ''}`}>{u.balance.debt > 0 ? `qarz ${som(u.balance.debt)}` : u.balance.debt < 0 ? `oldindan ${som(-u.balance.debt)}` : "qarz yo'q"}</b></span>
            <small className="muted">{u.owner_name || '—'}{u.entrance ? ` · ${u.entrance}-podyezd` : ''}{u.floor !== null ? ` · ${u.floor}-qavat` : ''} · {u.area_m2} m² · {u.residents} kishi</small>
          </button>
        ))}
      </div>
      <form className="card acc-newacc" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
        <b>Yangi xonadon</b>
        <div className="proj-add">
          <input className="input num" style={{ maxWidth: 80 }} placeholder="№" value={f.number} onChange={(e) => setF({ ...f, number: e.target.value })} aria-label="Xonadon raqami" />
          <input className="input num" style={{ maxWidth: 90 }} inputMode="numeric" placeholder="Podyezd" value={f.entrance} onChange={(e) => setF({ ...f, entrance: e.target.value })} aria-label="Podyezd" />
          <input className="input num" style={{ maxWidth: 80 }} inputMode="numeric" placeholder="Qavat" value={f.floor} onChange={(e) => setF({ ...f, floor: e.target.value })} aria-label="Qavat" />
          <input className="input num" style={{ maxWidth: 90 }} inputMode="decimal" placeholder="m²" value={f.area_m2} onChange={(e) => setF({ ...f, area_m2: e.target.value })} aria-label="Maydoni" />
          <input className="input num" style={{ maxWidth: 80 }} inputMode="numeric" placeholder="Kishi" value={f.residents} onChange={(e) => setF({ ...f, residents: e.target.value })} aria-label="Yashovchilar" />
        </div>
        <div className="proj-add">
          <input className="input" placeholder="Egasi F.I.Sh." value={f.owner_name} onChange={(e) => setF({ ...f, owner_name: e.target.value })} aria-label="Egasi" />
          <input className="input num" style={{ maxWidth: 160 }} inputMode="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} aria-label="Telefon" />
          <button className="btn btn-primary" disabled={add.isPending || !f.number.trim() || !(num(f.area_m2) > 0)}><Plus size={17} aria-hidden />Qo'shish</button>
        </div>
        {error && <p className="error" role="alert">{error}</p>}
      </form>
      {open && <UnitSheet id={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function UnitSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const refresh = useInvalidate();
  const q = useQuery({ queryKey: ['hoa-unit', id], queryFn: () => api<UnitFull>(`/v1/hoa/units/${id}`) });
  const u = q.data;
  const [amount, setAmount] = useState('');
  const [pay, setPay] = useState('naqd');
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [msg, setMsg] = useState('');
  useEffect(() => { setKey(crypto.randomUUID()); }, [amount, pay]);
  useEffect(() => { if (u && u.balance.debt > 0) setAmount(String(u.balance.debt)); }, [u?.balance.debt]);   // eslint-disable-line react-hooks/exhaustive-deps
  const payM = useMutation({ mutationFn: () => post(`/v1/hoa/units/${id}/payments`, { amount: Math.round(num(amount)), payment_type: pay }, key),
    onSuccess: () => { setAmount(''); setMsg(''); refresh(); }, onError: (e) => setMsg(errText(e)) });
  const cancel = useMutation({ mutationFn: (pid: string) => post(`/v1/hoa/payments/${pid}/cancel`, {}), onSuccess: refresh, onError: (e) => setMsg(errText(e)) });
  return (
    <div className="sheet" onClick={onClose}>
      <div className="card order-sheet proj-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>{u ? `${u.number}-xonadon · ${u.owner_name || '—'}` : '…'}</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        {u && (
          <>
            <small className="muted" style={{ display: 'block' }}>{u.area_m2} m² · {u.residents} kishi{u.phone && <> · <a href={`tel:${u.phone}`}>{u.phone}</a></>}</small>
            <div className="proj-sum">
              <div><small>Hisoblangan</small><b className="num">{som(u.balance.charged)}</b></div>
              <div><small>To'langan</small><b className="num">{som(u.balance.paid)}</b></div>
              <div><small>{u.balance.debt < 0 ? 'Oldindan' : 'Qarz'}</small><b className={`num ${u.balance.debt > 0 ? 'error' : ''}`}>{som(Math.abs(u.balance.debt))}</b></div>
            </div>
            <form className="proj-costform" onSubmit={(e) => { e.preventDefault(); payM.mutate(); }}>
              <div className="pays">{Object.entries(PAY).map(([k, v]) => <button key={k} type="button" className="btn chip" aria-pressed={pay === k} onClick={() => setPay(k)}>{v}</button>)}</div>
              <div className="proj-add">
                <input className="input num" inputMode="numeric" style={{ maxWidth: 180 }} placeholder="Summa" value={amount} onChange={(e) => setAmount(e.target.value)} aria-label="To'lov summasi" />
                <button className="btn btn-success" disabled={payM.isPending || !(num(amount) > 0)}>To'lovni qabul qilish</button>
              </div>
            </form>
            {msg && <p className="error" role="alert">{msg}</p>}
            <h4 className="bk-h">To'lovlar</h4>
            {u.payments.length === 0 && <small className="muted">Yo'q.</small>}
            {u.payments.map((p) => (
              <div key={p.id} className={`row proj-line${p.cancelled ? ' off' : ''}`}><span>{PAY[p.payment_type]} <small className="muted">{dmy(p.paid_on)}{p.cancelled ? ' · bekor' : ''}</small></span>
                <span className="toolbar"><b className="num">{som(p.amount)}</b>{!p.cancelled && <button className="btn btn-ghost" style={{ minHeight: 30 }} onClick={() => { if (confirm("To'lov bekor qilinsinmi?")) cancel.mutate(p.id); }}>Bekor</button>}</span></div>
            ))}
            <h4 className="bk-h">Oylik hisob</h4>
            {u.charges.map((c) => <div key={c.month} className="row proj-line"><span>{month(c.month)} <small className="muted">{c.detail}</small></span><b className="num">{som(c.amount)}</b></div>)}
          </>
        )}
      </div>
    </div>
  );
}

function Tariffs() {
  const refresh = useInvalidate();
  const tariffs = useQuery({ queryKey: ['hoa-tariffs'], queryFn: () => api<Tariff[]>('/v1/hoa/tariffs') });
  const [f, setF] = useState({ name: '', basis: 'm2' as Basis, rate: '' });
  const [error, setError] = useState('');
  const add = useMutation({ mutationFn: () => post('/v1/hoa/tariffs', { name: f.name.trim(), basis: f.basis, rate: Math.round(num(f.rate)) }),
    onSuccess: () => { setF({ ...f, name: '', rate: '' }); setError(''); refresh(); }, onError: (e) => setError(errText(e)) });
  const toggle = useMutation({ mutationFn: (t: Tariff) => api(`/v1/hoa/tariffs/${t.id}`, { method: 'PATCH', body: JSON.stringify({ active: !t.active }) }), onSuccess: refresh });
  return (
    <>
      {tariffs.data?.length === 0 && <Empty icon={Receipt} title="Tarif yo'q">Masalan: "Ta'mirlash fondi" 1 500 so'm m² uchun, "Tozalash" 20 000 so'm xonadonga.</Empty>}
      {tariffs.data?.map((t) => (
        <div key={t.id} className={`row proj-line${t.active ? '' : ' off'}`}><span><b>{t.name}</b> <small className="muted">{BASIS[t.basis]}</small></span>
          <span className="toolbar"><b className="num">{som(t.rate)}</b><button className="btn btn-ghost" style={{ minHeight: 30 }} onClick={() => toggle.mutate(t)}>{t.active ? "O'chirish" : 'Yoqish'}</button></span></div>
      ))}
      <form className="card acc-newacc" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
        <b>Yangi tarif</b>
        <div className="cats">{(Object.keys(BASIS) as Basis[]).map((k) => <button key={k} type="button" className="btn chip" aria-pressed={f.basis === k} onClick={() => setF({ ...f, basis: k })}>{BASIS[k]}</button>)}</div>
        <div className="proj-add">
          <input className="input" placeholder="Ta'mirlash fondi" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} aria-label="Tarif nomi" />
          <input className="input num" style={{ maxWidth: 140 }} inputMode="numeric" placeholder="Narx" value={f.rate} onChange={(e) => setF({ ...f, rate: e.target.value })} aria-label="Narx" />
          <button className="btn btn-primary" disabled={add.isPending || !f.name.trim() || !(num(f.rate) > 0)}><Plus size={17} aria-hidden />Qo'shish</button>
        </div>
        {error && <p className="error" role="alert">{error}</p>}
      </form>
    </>
  );
}

function Expenses() {
  const refresh = useInvalidate();
  const list = useQuery({ queryKey: ['hoa-expenses'], queryFn: () => api<Expense[]>('/v1/hoa/expenses') });
  const [f, setF] = useState({ kind: 'tozalash' as ExpKind, amount: '', method: 'naqd', note: '' });
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [error, setError] = useState('');
  useEffect(() => { setKey(crypto.randomUUID()); }, [f]);
  const add = useMutation({ mutationFn: () => post('/v1/hoa/expenses', { kind: f.kind, amount: Math.round(num(f.amount)), method: f.method, ...(f.note.trim() ? { note: f.note.trim() } : {}) }, key),
    onSuccess: () => { setF({ ...f, amount: '', note: '' }); setError(''); refresh(); }, onError: (e) => setError(errText(e)) });
  const cancel = useMutation({ mutationFn: (id: string) => post(`/v1/hoa/expenses/${id}/cancel`, {}), onSuccess: refresh });
  const total = (list.data ?? []).filter((e) => !e.cancelled).reduce((a, e) => a + e.amount, 0);
  return (
    <>
      <form className="card acc-newacc" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
        <b>Xarajat yozish</b>
        <div className="cats">{(Object.keys(EXP) as ExpKind[]).map((k) => <button key={k} type="button" className="btn chip" aria-pressed={f.kind === k} onClick={() => setF({ ...f, kind: k })}>{EXP[k]}</button>)}</div>
        <div className="proj-add">
          <input className="input num" style={{ maxWidth: 150 }} inputMode="numeric" placeholder="Summa" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} aria-label="Summa" />
          <input className="input" placeholder="Izoh: podyezd tozalash, oktabr" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} aria-label="Izoh" />
        </div>
        <div className="pays">{Object.entries(PAY).map(([k, v]) => <button key={k} type="button" className="btn chip" aria-pressed={f.method === k} onClick={() => setF({ ...f, method: k })}>{v}</button>)}</div>
        <button className="btn btn-primary" disabled={add.isPending || !(num(f.amount) > 0)}>Yozish</button>
        {error && <p className="error" role="alert">{error}</p>}
      </form>
      <div className="row proj-line"><b>Shu oy jami</b><b className="num">{som(total)}</b></div>
      {list.data?.map((e) => (
        <div key={e.id} className={`row proj-line${e.cancelled ? ' off' : ''}`}><span><b>{EXP[e.kind]}</b> <small className="muted">{dmy(e.spent_on)} · {PAY[e.method]}{e.note ? ` · ${e.note}` : ''} · {e.user_name}{e.cancelled ? ' · bekor' : ''}</small></span>
          <span className="toolbar"><b className="num">{som(e.amount)}</b>{!e.cancelled && <button className="btn btn-ghost" style={{ minHeight: 30 }} onClick={() => { if (confirm('Xarajat bekor qilinsinmi?')) cancel.mutate(e.id); }}>Bekor</button>}</span></div>
      ))}
    </>
  );
}
