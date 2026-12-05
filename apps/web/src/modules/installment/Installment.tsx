import { useEffect, useState } from 'react';
import { AlarmClock, CalendarClock, FileSignature, Plus, Search, Wallet, X } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api, post } from '../../shared/api/client';
import { useAuth } from '../../shared/auth';
import { som, somShort } from '../../shared/format';
import { useTenant } from '../../shared/tenant';
import { Empty, Kpi } from '../../shared/ui/kit';

// Muddatli to'lov (044): shartnomalar (kechikkanlar yuqorida), to'lov jadvali, to'lov qabul qilish (kassir ham), yangi shartnoma (ombordan tovar).
interface Balance { total: number; paid: number; debt: number; overdue: number; next_due: string | null }
interface Contract { id: string; number: number; customer_name: string; phone: string; item: string; total: number; monthly: number; months: number; start_on: string; status: 'active' | 'closed' | 'cancelled'; balance: Balance }
interface ContractFull extends Contract { passport: string; address: string; guarantor: string; guarantor_phone: string | null; qty: number; price: number; markup_pct: number; down_payment: number; note: string;
  schedule: { n: number; due_on: string; amount: number }[]; payments: { id: string; amount: number; payment_type: string; paid_on: string; cancelled: boolean }[] }
interface Product { id: string; name: string; code: string | null; sell_price: number; stock: number }
interface Stats { active: number; debt: number; overdue_count: number; overdue: number; paid_month: number }

const STATUS = { active: 'Faol', closed: "To'liq to'langan", cancelled: 'Bekor' } as const;
const PAY: Record<string, string> = { naqd: 'Naqd', karta: 'Karta', click_payme: 'Click/Payme', otkazma: "O'tkazma" };
const num = (s: string) => Number(s.replace(/\s/g, '').replace(',', '.'));
let TZ = 'Asia/Tashkent';
const todayIso = () => new Date().toLocaleDateString('sv-SE', { timeZone: TZ });
const dmy = (d: string) => d.slice(0, 10).split('-').reverse().join('.');
const errText = (e: unknown) => (e instanceof ApiError ? e.message : "Aloqa yo'q");
const useInvalidate = () => {
  const qc = useQueryClient();
  return () => { for (const k of ['in-stats', 'in-contracts', 'in-contract', 'in-products']) void qc.invalidateQueries({ queryKey: [k] }); };
};

export function Installment() {
  TZ = useTenant().data?.timezone ?? 'Asia/Tashkent';
  const manage = useAuth((s) => s.can)('installment.manage');
  const [q, setQ] = useState('');
  const [closed, setClosed] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [create, setCreate] = useState(false);
  const s = useQuery({ queryKey: ['in-stats'], queryFn: () => api<Stats>('/v1/in/stats') }).data;
  const list = useQuery({ queryKey: ['in-contracts', q.trim(), closed], queryFn: () => api<Contract[]>(`/v1/in/contracts?${new URLSearchParams({ ...(q.trim() ? { q: q.trim() } : {}), ...(closed ? { closed: '1' } : {}) })}`) });
  return (
    <>
      <div className="kpis2">
        <Kpi icon={FileSignature} tone="info" label="Faol shartnomalar" value={s?.active ?? '—'} />
        <Kpi icon={Wallet} tone="violet" label="Mijozlar qarzi" value={s ? somShort(s.debt) : '—'} hint="hali muddati kelmaganlari bilan" />
        <Kpi icon={AlarmClock} tone={s?.overdue ? 'bad' : 'ok'} label="Kechikkan" value={s ? somShort(s.overdue) : '—'} hint={s ? `${s.overdue_count} ta mijoz` : undefined} />
        <Kpi icon={CalendarClock} tone="ok" label="Shu oy tushdi" value={s ? somShort(s.paid_month) : '—'} />
      </div>
      <div className="toolbar" style={{ marginBottom: 8 }}>
        <label className="search" style={{ flex: 1, minWidth: 220, display: 'flex' }}><Search size={17} aria-hidden />
          <input className="input" placeholder="Mijoz ismi, telefon yoki shartnoma raqami" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Qidirish" /></label>
        <button className="btn chip" aria-pressed={!closed} onClick={() => setClosed(false)}>Faol</button>
        <button className="btn chip" aria-pressed={closed} onClick={() => setClosed(true)}>Yopilgan</button>
        {manage && <button className="btn btn-primary" onClick={() => setCreate(true)}><Plus size={18} aria-hidden />Shartnoma</button>}
      </div>
      {list.data?.length === 0 && <Empty icon={FileSignature} title="Shartnoma yo'q">{manage ? '"Shartnoma" tugmasi: mijoz, tovar, ustama, boshlang\'ich to\'lov, muddat.' : 'Topilmadi.'}</Empty>}
      {list.data?.map((c) => (
        <button key={c.id} className={`card hd-row${c.balance.overdue > 0 ? ' late' : ''}`} onClick={() => setOpen(c.id)}>
          <span className="row"><b>№{c.number} · {c.customer_name}</b>
            <b className={`num ${c.balance.overdue > 0 ? 'error' : ''}`}>{c.status !== 'active' ? STATUS[c.status] : c.balance.overdue > 0 ? `kechikdi ${som(c.balance.overdue)}` : `qoldi ${som(c.balance.debt)}`}</b></span>
          <small>{c.item}</small>
          <small className="muted">{c.phone} · {som(c.monthly)} × {c.months} oy{c.balance.next_due && c.status === 'active' ? ` · keyingi to'lov ${dmy(c.balance.next_due)}` : ''}</small>
        </button>
      ))}
      {open && <ContractSheet id={open} manage={manage} onClose={() => setOpen(null)} />}
      {create && <ContractCreate onClose={() => setCreate(false)} onSaved={(id) => { setCreate(false); setOpen(id); }} />}
    </>
  );
}

function ContractSheet({ id, manage, onClose }: { id: string; manage: boolean; onClose: () => void }) {
  const refresh = useInvalidate();
  const q = useQuery({ queryKey: ['in-contract', id], queryFn: () => api<ContractFull>(`/v1/in/contracts/${id}`) });
  const c = q.data;
  const [amount, setAmount] = useState('');
  const [pay, setPay] = useState('naqd');
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [msg, setMsg] = useState('');
  useEffect(() => { setKey(crypto.randomUUID()); }, [amount, pay]);
  // Taklif: kechikkan bo'lsa — kechikkani, bo'lmasa — bir oylik (qarzdan oshmasin)
  useEffect(() => { if (c && c.status === 'active') setAmount(String(Math.min(c.balance.debt, c.balance.overdue || c.monthly))); }, [c?.balance.debt]);   // eslint-disable-line react-hooks/exhaustive-deps
  const payM = useMutation({ mutationFn: () => post(`/v1/in/contracts/${id}/payments`, { amount: Math.round(num(amount)), payment_type: pay }, key),
    onSuccess: () => { setMsg(''); refresh(); }, onError: (e) => setMsg(errText(e)) });
  const cancelPay = useMutation({ mutationFn: (pid: string) => post(`/v1/in/payments/${pid}/cancel`, {}), onSuccess: refresh, onError: (e) => setMsg(errText(e)) });
  const cancel = useMutation({ mutationFn: () => post(`/v1/in/contracts/${id}/cancel`, {}), onSuccess: refresh, onError: (e) => setMsg(errText(e)) });
  // Jadval qatori to'langanmi: boshlang'ich + shu oygacha yig'indi ≤ to'langan
  let acc = c?.down_payment ?? 0;
  const today = todayIso();
  return (
    <div className="sheet" onClick={onClose}>
      <div className="card order-sheet proj-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>{c ? `№${c.number} · ${c.customer_name}` : '…'}</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        {c && (
          <>
            <small className="muted" style={{ display: 'block' }}>{STATUS[c.status]} · <a href={`tel:${c.phone}`}>{c.phone}</a>{c.passport ? ` · ${c.passport}` : ''}{c.address ? ` · ${c.address}` : ''}</small>
            {c.guarantor && <small style={{ display: 'block' }}>Kafil: {c.guarantor}{c.guarantor_phone && <> · <a href={`tel:${c.guarantor_phone}`}>{c.guarantor_phone}</a></>}</small>}
            <div className="hd-comment"><small className="muted">Tovar</small>
              <span>{c.item}{c.qty !== 1 ? ` × ${c.qty}` : ''} · naqd narx {som(c.price)}{c.markup_pct ? ` + ${c.markup_pct}% ustama` : ''} = {som(c.total)}</span>
              <small className="muted">boshlang'ich {som(c.down_payment)} · {c.months} oy × {som(c.monthly)} · {dmy(c.start_on)} dan</small></div>
            <div className="proj-sum">
              <div><small>To'langan</small><b className="num">{som(c.balance.paid)}</b></div>
              <div><small>Qoldi</small><b className="num">{som(c.balance.debt)}</b></div>
              <div><small>Kechikkan</small><b className={`num ${c.balance.overdue > 0 ? 'error' : ''}`}>{som(c.balance.overdue)}</b></div>
            </div>
            {c.status === 'active' && (
              <form className="proj-costform" onSubmit={(e) => { e.preventDefault(); payM.mutate(); }}>
                <b><Wallet size={16} aria-hidden /> To'lov qabul qilish</b>
                <div className="pays">{Object.entries(PAY).map(([k, v]) => <button key={k} type="button" className="btn chip" aria-pressed={pay === k} onClick={() => setPay(k)}>{v}</button>)}</div>
                <div className="proj-add">
                  <input className="input num" inputMode="numeric" style={{ maxWidth: 180 }} value={amount} onChange={(e) => setAmount(e.target.value)} aria-label="To'lov summasi" />
                  <button className="btn btn-success" disabled={payM.isPending || !(num(amount) > 0)}>Qabul qilish</button>
                  <button type="button" className="btn btn-ghost" onClick={() => setAmount(String(c.balance.debt))}>Hammasi</button>
                </div>
              </form>
            )}
            {manage && c.status === 'active' && c.balance.paid === 0 && (
              <div className="cats"><button className="btn btn-ghost" onClick={() => { if (confirm('Shartnoma bekor qilinsinmi? Tovar omborga qaytadi.')) cancel.mutate(); }}>Bekor qilish (tovar qaytdi)</button></div>
            )}
            {msg && <p className="error" role="alert">{msg}</p>}
            <h4 className="bk-h">To'lov jadvali</h4>
            {c.schedule.map((s) => {
              acc += s.amount;
              const paid = acc <= c.balance.paid;
              const late = !paid && s.due_on <= today;
              return (
                <div key={s.n} className="row proj-line"><span>{s.n}-oy · {dmy(s.due_on)} <small className={late ? 'error' : 'muted'}>{paid ? "to'langan" : late ? 'kechikdi' : 'kutilmoqda'}</small></span>
                  <b className="num">{som(s.amount)}</b></div>
              );
            })}
            {c.payments.length > 0 && <h4 className="bk-h">To'lovlar</h4>}
            {c.payments.map((p) => (
              <div key={p.id} className={`row proj-line${p.cancelled ? ' off' : ''}`}><span>{PAY[p.payment_type]} <small className="muted">{dmy(p.paid_on)}{p.cancelled ? ' · bekor' : ''}</small></span>
                <span className="toolbar"><b className="num">{som(p.amount)}</b>{manage && !p.cancelled && c.status !== 'cancelled' && <button className="btn btn-ghost" style={{ minHeight: 30 }} onClick={() => { if (confirm("To'lov bekor qilinsinmi?")) cancelPay.mutate(p.id); }}>Bekor</button>}</span></div>
            ))}
          </>
        )}
      </div>
    </div>
  );
}

function ContractCreate({ onClose, onSaved }: { onClose: () => void; onSaved: (id: string) => void }) {
  const refresh = useInvalidate();
  const [pq, setPq] = useState('');
  const products = useQuery({ queryKey: ['in-products', pq.trim()], queryFn: () => api<Product[]>(`/v1/in/products${pq.trim() ? `?q=${encodeURIComponent(pq.trim())}` : ''}`) });
  const [prod, setProd] = useState<Product | null>(null);
  const [f, setF] = useState({ customer_name: '', phone: '+998', passport: '', address: '', guarantor: '', guarantor_phone: '+998', item: '', price: '', markup: '20', down: '', months: '6', pay: 'naqd', note: '' });
  const [key] = useState(() => crypto.randomUUID());
  const [error, setError] = useState('');
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const price = f.price.trim() ? num(f.price) : prod?.sell_price ?? 0;
  const total = Math.round(price * (1 + (num(f.markup) || 0) / 100));
  const down = num(f.down) || 0;
  const months = Math.max(1, Math.round(num(f.months) || 1));
  const raw = Math.floor((total - down) / months);
  const monthly = raw >= 1000 ? Math.floor(raw / 1000) * 1000 : raw;   // bazadagidek: 1000 so'mga yaxlit, qoldiq oxirgi oyga
  const save = useMutation({
    mutationFn: () => post<{ id: string }>('/v1/in/contracts', { customer_name: f.customer_name.trim(), phone: f.phone, months, markup_pct: num(f.markup) || 0,
      ...(prod ? { product_id: prod.id } : { item: f.item.trim() }), ...(f.price.trim() ? { price: Math.round(num(f.price)) } : {}),
      ...(down > 0 ? { down_payment: Math.round(down), payment_type: f.pay } : {}), ...(f.passport.trim() ? { passport: f.passport.trim().toUpperCase() } : {}),
      ...(f.address.trim() ? { address: f.address.trim() } : {}), ...(f.guarantor.trim() ? { guarantor: f.guarantor.trim() } : {}),
      ...(/^\+998\d{9}$/.test(f.guarantor_phone) ? { guarantor_phone: f.guarantor_phone } : {}), ...(f.note.trim() ? { note: f.note.trim() } : {}) }, down > 0 ? key : undefined),
    onSuccess: (r) => { refresh(); onSaved(r.id); }, onError: (e) => setError(errText(e)),
  });
  return (
    <div className="sheet" onClick={onClose}>
      <form className="card order-sheet" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>Muddatli to'lov shartnomasi</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        <div className="svc-two">
          <div className="field"><label htmlFor="inn">Mijoz F.I.Sh.</label><input id="inn" className="input" value={f.customer_name} onChange={set('customer_name')} /></div>
          <div className="field"><label htmlFor="inp">Telefon</label><input id="inp" className="input num" inputMode="tel" value={f.phone} onChange={set('phone')} /></div>
        </div>
        <div className="svc-two">
          <div className="field"><label htmlFor="inps">Pasport</label><input id="inps" className="input num" placeholder="AA1234567" value={f.passport} onChange={set('passport')} /></div>
          <div className="field"><label htmlFor="ina">Manzil</label><input id="ina" className="input" value={f.address} onChange={set('address')} /></div>
        </div>
        <div className="svc-two">
          <div className="field"><label htmlFor="ing">Kafil</label><input id="ing" className="input" value={f.guarantor} onChange={set('guarantor')} /></div>
          <div className="field"><label htmlFor="ingp">Kafil telefoni</label><input id="ingp" className="input num" inputMode="tel" value={f.guarantor_phone} onChange={set('guarantor_phone')} /></div>
        </div>
        <b>Tovar</b>
        {prod ? (
          <div className="row proj-line"><span><b>{prod.name}</b> <small className="muted">omborda {prod.stock} · {som(prod.sell_price)}</small></span>
            <button type="button" className="btn btn-ghost" style={{ minHeight: 30 }} onClick={() => setProd(null)}>Boshqa</button></div>
        ) : (
          <>
            <label className="search" style={{ display: 'flex' }}><Search size={17} aria-hidden /><input className="input" placeholder="Ombordan qidirish" value={pq} onChange={(e) => setPq(e.target.value)} aria-label="Tovar qidirish" /></label>
            <div className="cats">{products.data?.slice(0, 8).map((p) => <button key={p.id} type="button" className="btn chip" onClick={() => setProd(p)}>{p.name} · {somShort(p.sell_price)}</button>)}</div>
            <input className="input" placeholder="yoki tovar nomini yozing (ombordan emas)" value={f.item} onChange={set('item')} aria-label="Tovar nomi" />
          </>
        )}
        <div className="svc-two">
          <div className="field"><label htmlFor="inpr">Naqd narx, so'm</label><input id="inpr" className="input num" inputMode="numeric" placeholder={prod ? String(prod.sell_price) : ''} value={f.price} onChange={set('price')} /></div>
          <div className="field"><label htmlFor="inm">Ustama, %</label><input id="inm" className="input num" inputMode="decimal" value={f.markup} onChange={set('markup')} /></div>
        </div>
        <div className="svc-two">
          <div className="field"><label htmlFor="ind">Boshlang'ich to'lov</label><input id="ind" className="input num" inputMode="numeric" value={f.down} onChange={set('down')} /></div>
          <div className="field"><label htmlFor="inmo">Muddat, oy</label><input id="inmo" className="input num" inputMode="numeric" value={f.months} onChange={set('months')} /></div>
        </div>
        {down > 0 && <div className="pays">{Object.entries(PAY).map(([k, v]) => <button key={k} type="button" className="btn chip" aria-pressed={f.pay === k} onClick={() => setF({ ...f, pay: k })}>{v}</button>)}</div>}
        <div className="proj-sum">
          <div><small>Jami</small><b className="num">{som(total)}</b></div>
          <div><small>Oylik</small><b className="num">{som(Math.max(monthly, 0))}</b></div>
          <div><small>Ustama foydasi</small><b className="num">{som(total - price)}</b></div>
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn btn-primary" style={{ width: '100%' }} disabled={save.isPending || !f.customer_name.trim() || !/^\+998\d{9}$/.test(f.phone) || (!prod && !f.item.trim()) || !(price > 0) || down >= total}>
          {save.isPending ? 'Saqlanmoqda…' : 'Shartnoma tuzish'}</button>
      </form>
    </div>
  );
}
