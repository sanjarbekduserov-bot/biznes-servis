import { useEffect, useState } from 'react';
import { BellRing, CheckCircle2, Plus, Search, Shirt, Trash2, Wallet, X } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api, post } from '../../shared/api/client';
import { useAuth } from '../../shared/auth';
import { som, somShort } from '../../shared/format';
import { useTenant } from '../../shared/tenant';
import { Empty, Kpi } from '../../shared/ui/kit';

// Kir yuvish va ximchistka (049): qabul (chipta), ishda, tayyor (olib ketilmaganlar), berildi; narxlar (dona / m² / kg).
type Status = 'received' | 'washing' | 'ready' | 'issued' | 'cancelled';
type Unit = 'dona' | 'm2' | 'kg';
interface Price { id: string; name: string; unit: Unit; price: number; days: number; archived: boolean }
interface Order { id: string; number: number; customer_name: string; phone: string; status: Status; ready_on: string; total: number; paid: number; delivery: boolean; address: string;
  created_at: string; ready_at: string | null; issued_at: string | null; items: string }
interface OrderFull extends Order { note: string; lines: { line_no: number; name: string; unit: Unit; qty: number; price: number; amount: number; note: string }[];
  payments: { id: string; amount: number; payment_type: string; created_at: string; cancelled: boolean }[] }
interface Stats { in_work: number; due_today: number; ready: number; forgotten: number; paid_month: number }

const STATUS: Record<Status, string> = { received: 'Qabul qilindi', washing: 'Yuvilmoqda', ready: 'Tayyor', issued: 'Berildi', cancelled: 'Bekor' };
const BADGE: Record<Status, string> = { received: 'badge-warn', washing: 'badge-warn', ready: 'badge-ok', issued: '', cancelled: 'badge-bad' };
const UNIT: Record<Unit, string> = { dona: 'dona', m2: 'm²', kg: 'kg' };
const PAY: Record<string, string> = { naqd: 'Naqd', karta: 'Karta', click_payme: 'Click/Payme' };
const num = (s: string) => Number(s.replace(/\s/g, '').replace(',', '.'));
let TZ = 'Asia/Tashkent';
const todayIso = () => new Date().toLocaleDateString('sv-SE', { timeZone: TZ });
const dmy = (d: string) => d.slice(0, 10).split('-').reverse().join('.');
const errText = (e: unknown) => (e instanceof ApiError ? e.message : "Aloqa yo'q");
const useInvalidate = () => {
  const qc = useQueryClient();
  return () => { for (const k of ['ld-stats', 'ld-orders', 'ld-order', 'ld-prices']) void qc.invalidateQueries({ queryKey: [k] }); };
};

export function Laundry() {
  TZ = useTenant().data?.timezone ?? 'Asia/Tashkent';
  const manage = useAuth((s) => s.can)('laundry.manage');
  const [status, setStatus] = useState<'work' | 'ready' | 'issued' | 'prices'>('work');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [create, setCreate] = useState(false);
  const s = useQuery({ queryKey: ['ld-stats'], queryFn: () => api<Stats>('/v1/ld/stats'), refetchInterval: 60_000 }).data;
  const list = useQuery({ queryKey: ['ld-orders', status, q.trim()], enabled: status !== 'prices',
    queryFn: () => api<Order[]>(`/v1/ld/orders?${new URLSearchParams({ status, ...(q.trim() ? { q: q.trim() } : {}) })}`) });
  const today = todayIso();
  return (
    <>
      <div className="kpis2">
        <Kpi icon={Shirt} tone="info" label="Ishda" value={s?.in_work ?? '—'} hint={s?.due_today ? `${s.due_today} tasi bugun tayyor bo'lishi kerak` : undefined} onClick={() => setStatus('work')} />
        <Kpi icon={CheckCircle2} tone="ok" label="Tayyor, olib ketilmagan" value={s?.ready ?? '—'} onClick={() => setStatus('ready')} />
        <Kpi icon={BellRing} tone={s?.forgotten ? 'bad' : 'ok'} label="7 kundan ko'p turibdi" value={s?.forgotten ?? '—'} hint="mijozga qo'ng'iroq" />
        <Kpi icon={Wallet} tone="violet" label="Shu oy tushdi" value={s ? somShort(s.paid_month) : '—'} />
      </div>
      <div className="toolbar" style={{ marginBottom: 8 }}>
        <label className="search" style={{ flex: 1, minWidth: 200, display: 'flex' }}><Search size={17} aria-hidden />
          <input className="input" placeholder="Chipta raqami, ism yoki telefon" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Qidirish" /></label>
        {(['work', 'ready', 'issued'] as const).map((k) => <button key={k} className="btn chip" aria-pressed={status === k} onClick={() => setStatus(k)}>{k === 'work' ? 'Ishda' : k === 'ready' ? 'Tayyor' : 'Berilgan'}</button>)}
        {manage && <button className="btn chip" aria-pressed={status === 'prices'} onClick={() => setStatus('prices')}>Narxlar</button>}
        <button className="btn btn-primary" onClick={() => setCreate(true)}><Plus size={18} aria-hidden />Qabul</button>
      </div>
      {status === 'prices' ? <Prices /> : (
        <>
          {list.data?.length === 0 && <Empty icon={Shirt} title="Bu yerda buyurtma yo'q">"Qabul" tugmasi: mijoz, buyumlar, tayyor bo'lish kuni.</Empty>}
          {list.data?.map((o) => {
            const late = ['received', 'washing'].includes(o.status) && o.ready_on < today;
            const debt = o.total - o.paid;
            return (
              <button key={o.id} className={`card hd-row${late ? ' late' : ''}`} onClick={() => setOpen(o.id)}>
                <span className="row"><b>№{o.number} · {o.customer_name}</b><span className={`badge ${BADGE[o.status]}`}>{STATUS[o.status]}</span></span>
                <small>{o.items}</small>
                <small className="muted">{o.phone} · {o.status === 'issued' && o.issued_at ? `berildi ${dmy(o.issued_at)}` : `tayyor ${dmy(o.ready_on)}${late ? ' — kechikdi' : ''}`}
                  {' · '}{som(o.total)}{debt > 0 && o.status !== 'cancelled' ? ` · qarz ${som(debt)}` : ''}{o.delivery ? ' · yetkazish' : ''}</small>
              </button>
            );
          })}
        </>
      )}
      {open && <OrderSheet id={open} manage={manage} onClose={() => setOpen(null)} />}
      {create && <OrderCreate onClose={() => setCreate(false)} onSaved={(id) => { setCreate(false); setOpen(id); }} />}
    </>
  );
}

function OrderSheet({ id, manage, onClose }: { id: string; manage: boolean; onClose: () => void }) {
  const refresh = useInvalidate();
  const q = useQuery({ queryKey: ['ld-order', id], queryFn: () => api<OrderFull>(`/v1/ld/orders/${id}`) });
  const o = q.data;
  const [pay, setPay] = useState('naqd');
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [msg, setMsg] = useState('');
  useEffect(() => { setKey(crypto.randomUUID()); }, [pay]);
  const status = useMutation({ mutationFn: (b: object) => post(`/v1/ld/orders/${id}/status`, b), onSuccess: () => { setMsg(''); refresh(); }, onError: (e) => setMsg(errText(e)) });
  const payM = useMutation({ mutationFn: () => post(`/v1/ld/orders/${id}/payments`, { payment_type: pay }, key), onSuccess: () => { setKey(crypto.randomUUID()); setMsg(''); refresh(); }, onError: (e) => setMsg(errText(e)) });
  const cancelPay = useMutation({ mutationFn: (pid: string) => post(`/v1/ld/payments/${pid}/cancel`, {}), onSuccess: refresh, onError: (e) => setMsg(errText(e)) });
  const debt = o ? o.total - o.paid : 0;
  return (
    <div className="sheet" onClick={onClose}>
      <div className="card order-sheet proj-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>{o ? `Chipta №${o.number} · ${o.customer_name}` : '…'}</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        {o && (
          <>
            <small className="muted" style={{ display: 'block' }}>{STATUS[o.status]} · tayyor {dmy(o.ready_on)} · <a href={`tel:${o.phone}`}>{o.phone}</a>{o.delivery ? ` · yetkazish: ${o.address}` : ''}</small>
            {o.note && <small style={{ display: 'block' }}>Izoh: {o.note}</small>}
            {o.lines.map((l) => (
              <div key={l.line_no} className="row proj-line"><span>{l.name} <small className="muted">{l.qty} {UNIT[l.unit]} × {som(l.price)}{l.note ? ` · ${l.note}` : ''}</small></span><b className="num">{som(l.amount)}</b></div>
            ))}
            <div className="proj-sum">
              <div><small>Jami</small><b className="num">{som(o.total)}</b></div>
              <div><small>To'langan</small><b className="num">{som(o.paid)}</b></div>
              <div><small>Qoldi</small><b className={`num ${debt > 0 ? 'error' : ''}`}>{som(Math.max(debt, 0))}</b></div>
            </div>
            <div className="cats">
              {o.status === 'received' && <button className="btn" onClick={() => status.mutate({ status: 'washing' })}>Yuvishga berildi</button>}
              {['received', 'washing'].includes(o.status) && <button className="btn btn-primary" onClick={() => status.mutate({ status: 'ready' })}>Tayyor</button>}
              {o.status === 'ready' && debt <= 0 && <button className="btn btn-success" onClick={() => status.mutate({ status: 'issued' })}>Mijozga berildi</button>}
              {o.status === 'ready' && debt > 0 && manage && <button className="btn btn-ghost" onClick={() => { if (confirm("To'lanmagan holda (qarzga) berilsinmi?")) status.mutate({ status: 'issued', force: true }); }}>Qarzga berish</button>}
              {['received', 'washing'].includes(o.status) && o.paid === 0 && <button className="btn btn-ghost" onClick={() => { if (confirm('Buyurtma bekor qilinsinmi?')) status.mutate({ status: 'cancelled' }); }}>Bekor qilish</button>}
            </div>
            {debt > 0 && o.status !== 'cancelled' && (
              <form className="proj-costform" onSubmit={(e) => { e.preventDefault(); payM.mutate(); }}>
                <div className="pays">{Object.entries(PAY).map(([k, v]) => <button key={k} type="button" className="btn chip" aria-pressed={pay === k} onClick={() => setPay(k)}>{v}</button>)}</div>
                <button className="btn btn-success" disabled={payM.isPending}>To'lov: {som(debt)}</button>
              </form>
            )}
            {msg && <p className="error" role="alert">{msg}</p>}
            {o.payments.length > 0 && <h4 className="bk-h">To'lovlar</h4>}
            {o.payments.map((p) => (
              <div key={p.id} className={`row proj-line${p.cancelled ? ' off' : ''}`}><span>{PAY[p.payment_type]} <small className="muted">{dmy(p.created_at)}{p.cancelled ? ' · bekor' : ''}</small></span>
                <span className="toolbar"><b className="num">{som(p.amount)}</b>{manage && !p.cancelled && o.status !== 'issued' && <button className="btn btn-ghost" style={{ minHeight: 30 }} onClick={() => { if (confirm("To'lov bekor qilinsinmi?")) cancelPay.mutate(p.id); }}>Bekor</button>}</span></div>
            ))}
          </>
        )}
      </div>
    </div>
  );
}

function OrderCreate({ onClose, onSaved }: { onClose: () => void; onSaved: (id: string) => void }) {
  const refresh = useInvalidate();
  const prices = useQuery({ queryKey: ['ld-prices'], queryFn: () => api<Price[]>('/v1/ld/prices') });
  const [f, setF] = useState({ customer_name: '', phone: '+998', ready_on: '', delivery: false, address: '', note: '', prepay: '', pay: 'naqd' });
  const [lines, setLines] = useState<{ price_id: string; qty: string; note: string }[]>([]);
  const [key] = useState(() => crypto.randomUUID());
  const [error, setError] = useState('');
  const pmap = new Map((prices.data ?? []).map((p) => [p.id, p]));
  const total = lines.reduce((a, l) => a + Math.round((num(l.qty) || 0) * (pmap.get(l.price_id)?.price ?? 0)), 0);
  const days = Math.max(0, ...lines.map((l) => pmap.get(l.price_id)?.days ?? 0));
  const autoReady = new Date(Date.parse(`${todayIso()}T12:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
  const save = useMutation({
    mutationFn: () => post<{ id: string }>('/v1/ld/orders', { customer_name: f.customer_name.trim(), phone: f.phone,
      lines: lines.map((l) => ({ price_id: l.price_id, qty: num(l.qty), ...(l.note.trim() ? { note: l.note.trim() } : {}) })),
      ...(f.ready_on ? { ready_on: f.ready_on } : {}), ...(f.delivery ? { delivery: true, address: f.address.trim() } : {}), ...(f.note.trim() ? { note: f.note.trim() } : {}),
      ...(num(f.prepay) > 0 ? { prepay: Math.round(num(f.prepay)), payment_type: f.pay } : {}) }, key),
    onSuccess: (r) => { refresh(); onSaved(r.id); }, onError: (e) => setError(errText(e)),
  });
  return (
    <div className="sheet" onClick={onClose}>
      <form className="card order-sheet" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>Buyum qabul qilish</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        <div className="svc-two">
          <div className="field"><label htmlFor="ldn">Mijoz</label><input id="ldn" className="input" value={f.customer_name} onChange={(e) => setF({ ...f, customer_name: e.target.value })} /></div>
          <div className="field"><label htmlFor="ldp">Telefon</label><input id="ldp" className="input num" inputMode="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></div>
        </div>
        <b>Buyumlar</b>
        <div className="cats">{prices.data?.filter((p) => !p.archived).map((p) => (
          <button key={p.id} type="button" className="btn chip" onClick={() => setLines([...lines, { price_id: p.id, qty: '1', note: '' }])}>+ {p.name} · {somShort(p.price)}/{UNIT[p.unit]}</button>
        ))}</div>
        {lines.map((l, i) => {
          const p = pmap.get(l.price_id);
          return (
            <div key={i} className="proj-add">
              <b style={{ minWidth: 90 }}>{p?.name}</b>
              <input className="input num" inputMode="decimal" style={{ maxWidth: 90 }} value={l.qty} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x)))} aria-label={`${p?.name} miqdori`} />
              <small className="muted">{p ? UNIT[p.unit] : ''}</small>
              <input className="input" placeholder="Rangi, dog'i" value={l.note} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, note: e.target.value } : x)))} aria-label="Izoh" />
              <button type="button" className="btn btn-ghost btn-icon" aria-label="O'chirish" onClick={() => setLines(lines.filter((_, j) => j !== i))}><Trash2 size={16} /></button>
            </div>
          );
        })}
        <div className="svc-two">
          <div className="field"><label htmlFor="ldr">Tayyor bo'lish kuni</label><input id="ldr" type="date" className="input" min={todayIso()} value={f.ready_on || autoReady} onChange={(e) => setF({ ...f, ready_on: e.target.value })} /></div>
          <div className="field"><label htmlFor="ldpp">Oldindan to'lov</label><input id="ldpp" className="input num" inputMode="numeric" value={f.prepay} onChange={(e) => setF({ ...f, prepay: e.target.value })} /></div>
        </div>
        {num(f.prepay) > 0 && <div className="pays">{Object.entries(PAY).map(([k, v]) => <button key={k} type="button" className="btn chip" aria-pressed={f.pay === k} onClick={() => setF({ ...f, pay: k })}>{v}</button>)}</div>}
        <label className="row" style={{ justifyContent: 'flex-start', gap: 8 }}><input type="checkbox" checked={f.delivery} onChange={(e) => setF({ ...f, delivery: e.target.checked })} /> Uyga yetkazib berish</label>
        {f.delivery && <input className="input" placeholder="Manzil" value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} aria-label="Manzil" />}
        <b className="num">Jami: {som(total)}</b>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn btn-primary" style={{ width: '100%' }} disabled={save.isPending || !f.customer_name.trim() || !/^\+998\d{9}$/.test(f.phone) || lines.length === 0 || lines.some((l) => !(num(l.qty) > 0)) || num(f.prepay) > total}>
          {save.isPending ? 'Saqlanmoqda…' : 'Qabul qilish va chipta'}</button>
      </form>
    </div>
  );
}

function Prices() {
  const refresh = useInvalidate();
  const prices = useQuery({ queryKey: ['ld-prices'], queryFn: () => api<Price[]>('/v1/ld/prices') });
  const [f, setF] = useState({ name: '', unit: 'dona' as Unit, price: '', days: '2' });
  const [error, setError] = useState('');
  const add = useMutation({ mutationFn: () => post('/v1/ld/prices', { name: f.name.trim(), unit: f.unit, price: Math.round(num(f.price) || 0), days: Math.round(num(f.days) || 0) }),
    onSuccess: () => { setF({ ...f, name: '', price: '' }); setError(''); refresh(); }, onError: (e) => setError(errText(e)) });
  const arch = useMutation({ mutationFn: (p: Price) => api(`/v1/ld/prices/${p.id}`, { method: 'PATCH', body: JSON.stringify({ archived: !p.archived }) }), onSuccess: refresh });
  return (
    <>
      {prices.data?.map((p) => (
        <div key={p.id} className={`row proj-line${p.archived ? ' off' : ''}`}><span><b>{p.name}</b> <small className="muted">{p.days} kunda tayyor</small></span>
          <span className="toolbar"><b className="num">{som(p.price)} / {UNIT[p.unit]}</b><button className="btn btn-ghost" style={{ minHeight: 30 }} onClick={() => arch.mutate(p)}>{p.archived ? 'Qaytarish' : 'Arxiv'}</button></span></div>
      ))}
      <form className="card acc-newacc" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
        <b>Yangi narx</b>
        <div className="cats">{(Object.keys(UNIT) as Unit[]).map((k) => <button key={k} type="button" className="btn chip" aria-pressed={f.unit === k} onClick={() => setF({ ...f, unit: k })}>{UNIT[k]}</button>)}</div>
        <div className="proj-add">
          <input className="input" placeholder="Palto, gilam, parda" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} aria-label="Buyum nomi" />
          <input className="input num" style={{ maxWidth: 130 }} inputMode="numeric" placeholder="Narx" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} aria-label="Narx" />
          <input className="input num" style={{ maxWidth: 90 }} inputMode="numeric" placeholder="Kun" value={f.days} onChange={(e) => setF({ ...f, days: e.target.value })} aria-label="Necha kunda tayyor" />
          <button className="btn btn-primary" disabled={add.isPending || !f.name.trim()}><Plus size={17} aria-hidden />Qo'shish</button>
        </div>
        {error && <p className="error" role="alert">{error}</p>}
      </form>
    </>
  );
}
