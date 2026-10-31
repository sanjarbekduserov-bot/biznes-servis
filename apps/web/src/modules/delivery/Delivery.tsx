import { useEffect, useState } from 'react';
import { Bike, HandCoins, MapPin, PackageCheck, Plus, Truck, Wallet, X } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api, post } from '../../shared/api/client';
import { useAuth } from '../../shared/auth';
import { som, somShort } from '../../shared/format';
import { useTenant } from '../../shared/tenant';
import { Empty, Kpi, Tabs } from '../../shared/ui/kit';

// Yetkazib berish (038): dispetcher — buyurtmalar, kuryerga berish, kuryer pulini qabul qilish, hududlar;
// kuryer — o'z buyurtmalari (yo'lga chiqdi → yetkazildi / qaytdi) va qo'lidagi pul.
type Status = 'new' | 'assigned' | 'on_way' | 'delivered' | 'returned' | 'cancelled';
interface Order { id: string; number: number; customer_name: string; phone: string; address: string; amount: number; fee: number; courier_fee: number; pay_mode: 'naqd' | 'oldindan'; status: Status; collected: number; reason: string; note: string; deliver_on: string; created_at: string; closed_at: string | null; courier_id: string | null; courier: string | null; zone: string | null }
interface Zone { id: string; name: string; fee: number; courier_fee: number; archived: boolean }
interface Courier { id: string; name: string; phone: string; cash: number; active: number; delivered_today: number; fee_month: number }
interface Handover { id: string; amount: number; created_at: string; cancelled: boolean; received_by: string }
interface Stats { today: number; unassigned: number; active: number; delivered_today: number; couriers_cash: number }
interface Me { cash: number; delivered_today: number; fee_month: number }

const STATUS: Record<Status, string> = { new: 'Yangi', assigned: 'Kuryerda', on_way: "Yo'lda", delivered: 'Yetkazildi', returned: 'Qaytdi', cancelled: 'Bekor' };
const BADGE: Record<Status, string> = { new: 'badge-warn', assigned: 'badge-warn', on_way: 'badge-warn', delivered: 'badge-ok', returned: 'badge-bad', cancelled: 'badge-bad' };
const num = (s: string) => Number(s.replace(/\s/g, '').replace(',', '.'));
let TZ = 'Asia/Tashkent';
const todayIso = () => new Date().toLocaleDateString('sv-SE', { timeZone: TZ });
const hm = (d: string) => new Date(d).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', timeZone: TZ });
const dmy = (d: string) => d.slice(0, 10).split('-').reverse().join('.');
const errText = (e: unknown) => (e instanceof ApiError ? e.message : "Aloqa yo'q");
const useInvalidate = () => {
  const qc = useQueryClient();
  return () => { for (const k of ['dl-stats', 'dl-orders', 'dl-couriers', 'dl-me', 'dl-zones', 'dl-handovers']) void qc.invalidateQueries({ queryKey: [k] }); };
};

export function Delivery() {
  TZ = useTenant().data?.timezone ?? 'Asia/Tashkent';
  const manage = useAuth((s) => s.can)('delivery.manage');
  const [tab, setTab] = useState<'orders' | 'couriers' | 'zones'>('orders');
  if (!manage) return <CourierView />;
  return (
    <>
      <StatsBar />
      <div className="toolbar" style={{ marginBottom: 12 }}>
        <Tabs value={tab} onChange={setTab} items={[{ id: 'orders', label: 'Buyurtmalar' }, { id: 'couriers', label: 'Kuryerlar' }, { id: 'zones', label: 'Hududlar va narxlar' }]} />
      </div>
      {tab === 'orders' && <Orders />}
      {tab === 'couriers' && <Couriers />}
      {tab === 'zones' && <Zones />}
    </>
  );
}

function StatsBar() {
  const s = useQuery({ queryKey: ['dl-stats'], queryFn: () => api<Stats>('/v1/dl/stats'), refetchInterval: 60_000 }).data;
  return (
    <div className="kpis2">
      <Kpi icon={Truck} tone="info" label="Bugungi buyurtmalar" value={s?.today ?? '—'} hint={s ? `${s.delivered_today} tasi yetkazildi` : undefined} />
      <Kpi icon={MapPin} tone={s?.unassigned ? 'bad' : 'ok'} label="Kuryersiz" value={s?.unassigned ?? '—'} hint="kuryerga berilmagan" />
      <Kpi icon={Bike} tone="violet" label="Kuryerlarda" value={s?.active ?? '—'} hint="yo'lda va navbatda" />
      <Kpi icon={HandCoins} tone={s?.couriers_cash ? 'bad' : 'ok'} label="Kuryerlar qo'lida" value={s ? somShort(s.couriers_cash) : '—'} hint="topshirilmagan naqd" />
    </div>
  );
}

function OrderRow({ o, onOpen, showCourier }: { o: Order; onOpen: () => void; showCourier: boolean }) {
  return (
    <button className={`card hd-row${o.status === 'new' ? ' late' : ''}`} onClick={onOpen}>
      <span className="row"><b>№{o.number} · {o.customer_name}</b><span className={`badge ${BADGE[o.status]}`}>{STATUS[o.status]}</span></span>
      <small>{o.address}{o.zone ? <span className="muted"> · {o.zone}</span> : null}</small>
      <small className="muted">{o.status === 'delivered' ? `olindi ${som(o.collected)}` : o.pay_mode === 'naqd' ? `olinadi ${som(o.amount + o.fee)}` : "oldindan to'langan"}
        {showCourier ? ` · ${o.courier ?? 'kuryer yo\'q'}` : ''}{o.status === 'delivered' && o.closed_at ? ` · ${hm(o.closed_at)}` : ''}{o.status === 'returned' && o.reason ? ` · ${o.reason}` : ''}</small>
    </button>
  );
}

function Orders() {
  const [day, setDay] = useState('');
  const [courier, setCourier] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [create, setCreate] = useState(false);
  const couriers = useQuery({ queryKey: ['dl-couriers'], queryFn: () => api<Courier[]>('/v1/dl/couriers') });
  const list = useQuery({ queryKey: ['dl-orders', day, courier], refetchInterval: 30_000,
    queryFn: () => api<Order[]>(`/v1/dl/orders?${new URLSearchParams({ ...(day ? { day } : {}), ...(courier ? { courier_id: courier } : {}) })}`) });
  const cur = list.data?.find((o) => o.id === open);
  return (
    <>
      <div className="toolbar" style={{ marginBottom: 8 }}>
        <button className="btn chip" aria-pressed={!day} onClick={() => setDay('')}>Ochiq va bugungi</button>
        <input type="date" className="input" style={{ maxWidth: 170 }} value={day} onChange={(e) => setDay(e.target.value)} aria-label="Kun" />
        <select className="input" style={{ maxWidth: 200 }} value={courier} onChange={(e) => setCourier(e.target.value)} aria-label="Kuryer">
          <option value="">Barcha kuryerlar</option>{couriers.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        <span style={{ flex: 1 }} />
        <button className="btn btn-primary" onClick={() => setCreate(true)}><Plus size={18} aria-hidden />Buyurtma</button>
      </div>
      {list.data?.length === 0 && <Empty icon={Truck} title="Buyurtma yo'q">Mijoz qo'ng'iroq qilsa yoki saytdan yozsa — "Buyurtma" tugmasi.</Empty>}
      {list.data?.map((o) => <OrderRow key={o.id} o={o} showCourier onOpen={() => setOpen(o.id)} />)}
      {cur && <OrderSheet o={cur} manage couriers={couriers.data ?? []} onClose={() => setOpen(null)} />}
      {create && <OrderCreate couriers={couriers.data ?? []} onClose={() => setCreate(false)} />}
    </>
  );
}

function OrderSheet({ o, manage, couriers, onClose }: { o: Order; manage: boolean; couriers: Courier[]; onClose: () => void }) {
  const refresh = useInvalidate();
  const [msg, setMsg] = useState('');
  const [collected, setCollected] = useState(String(o.pay_mode === 'naqd' ? o.amount + o.fee : 0));
  const [reason, setReason] = useState('');
  const [mode, setMode] = useState<'' | 'delivered' | 'returned'>('');
  const status = useMutation({ mutationFn: (b: object) => post(`/v1/dl/orders/${o.id}/status`, b), onSuccess: () => { setMsg(''); setMode(''); refresh(); }, onError: (e) => setMsg(errText(e)) });
  const assign = useMutation({ mutationFn: (cid: string) => post(`/v1/dl/orders/${o.id}/assign`, { courier_id: cid }), onSuccess: refresh, onError: (e) => setMsg(errText(e)) });
  return (
    <div className="sheet" onClick={onClose}>
      <div className="card order-sheet proj-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>№{o.number} · {o.customer_name}</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        <small className="muted">{STATUS[o.status]} · {dmy(o.deliver_on)}{o.courier ? ` · ${o.courier}` : ''} · <a href={`tel:${o.phone}`}>{o.phone}</a></small>
        <p style={{ margin: '4px 0' }}><MapPin size={15} aria-hidden /> {o.address}{o.zone ? <span className="muted"> · {o.zone}</span> : null}</p>
        {o.note && <small className="muted">Izoh: {o.note}</small>}
        <div className="proj-sum">
          <div><small>Tovar</small><b className="num">{som(o.amount)}</b></div>
          <div><small>Yetkazish</small><b className="num">{som(o.fee)}</b></div>
          <div><small>{o.status === 'delivered' ? 'Olindi' : o.pay_mode === 'naqd' ? 'Olinadi' : "To'langan"}</small>
            <b className="num">{som(o.status === 'delivered' ? o.collected : o.pay_mode === 'naqd' ? o.amount + o.fee : 0)}</b></div>
        </div>
        {manage && ['new', 'assigned'].includes(o.status) && (
          <div className="field"><label htmlFor="dlc">Kuryer</label>
            <select id="dlc" className="input" value={o.courier_id ?? ''} onChange={(e) => e.target.value && assign.mutate(e.target.value)}>
              <option value="">— tanlang —</option>{couriers.map((c) => <option key={c.id} value={c.id}>{c.name} · {c.active} ta faol</option>)}</select></div>
        )}
        <div className="cats">
          {o.status === 'assigned' && <button className="btn btn-primary" onClick={() => status.mutate({ status: 'on_way' })}>Yo'lga chiqdi</button>}
          {o.status === 'on_way' && <button className="btn btn-success" onClick={() => setMode('delivered')}>Yetkazildi</button>}
          {o.status === 'on_way' && <button className="btn btn-ghost" onClick={() => setMode('returned')}>Qaytdi</button>}
          {manage && ['new', 'assigned'].includes(o.status) && <button className="btn btn-ghost" onClick={() => { if (confirm('Buyurtma bekor qilinsinmi?')) status.mutate({ status: 'cancelled' }); }}>Bekor qilish</button>}
        </div>
        {mode === 'delivered' && (
          <form className="proj-costform" onSubmit={(e) => { e.preventDefault(); status.mutate({ status: 'delivered', collected: Math.round(num(collected) || 0) }); }}>
            <label htmlFor="dlcol">Mijozdan olingan naqd, so'm</label>
            <div className="proj-add"><input id="dlcol" className="input num" inputMode="numeric" style={{ maxWidth: 180 }} value={collected} onChange={(e) => setCollected(e.target.value)} />
              <button className="btn btn-success" disabled={status.isPending}>Tasdiqlash</button></div>
          </form>
        )}
        {mode === 'returned' && (
          <form className="proj-costform" onSubmit={(e) => { e.preventDefault(); status.mutate({ status: 'returned', reason: reason.trim() }); }}>
            <div className="proj-add"><input className="input" placeholder="Sabab: mijoz telefonni olmadi" value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Qaytish sababi" />
              <button className="btn btn-primary" disabled={status.isPending || !reason.trim()}>Saqlash</button></div>
          </form>
        )}
        {msg && <p className="error" role="alert">{msg}</p>}
      </div>
    </div>
  );
}

function OrderCreate({ couriers, onClose }: { couriers: Courier[]; onClose: () => void }) {
  const refresh = useInvalidate();
  const zones = useQuery({ queryKey: ['dl-zones'], queryFn: () => api<Zone[]>('/v1/dl/zones') });
  const [f, setF] = useState({ customer_name: '', phone: '+998', address: '', zone_id: '', amount: '', fee: '', pay_mode: 'naqd', deliver_on: todayIso(), courier_id: '', note: '' });
  const [error, setError] = useState('');
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const save = useMutation({
    mutationFn: () => post('/v1/dl/orders', { customer_name: f.customer_name.trim(), phone: f.phone, address: f.address.trim(), deliver_on: f.deliver_on, pay_mode: f.pay_mode,
      amount: Math.round(num(f.amount) || 0), ...(f.zone_id ? { zone_id: f.zone_id } : {}), ...(f.fee !== '' ? { fee: Math.round(num(f.fee) || 0) } : {}),
      ...(f.courier_id ? { courier_id: f.courier_id } : {}), ...(f.note.trim() ? { note: f.note.trim() } : {}) }),
    onSuccess: () => { refresh(); onClose(); }, onError: (e) => setError(errText(e)),
  });
  const zone = zones.data?.find((z) => z.id === f.zone_id);
  return (
    <div className="sheet" onClick={onClose}>
      <form className="card order-sheet" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>Yangi buyurtma</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        <div className="svc-two">
          <div className="field"><label htmlFor="dn">Mijoz</label><input id="dn" className="input" value={f.customer_name} onChange={set('customer_name')} /></div>
          <div className="field"><label htmlFor="dp">Telefon</label><input id="dp" className="input num" inputMode="tel" value={f.phone} onChange={set('phone')} /></div>
        </div>
        <div className="field"><label htmlFor="da">Manzil</label><input id="da" className="input" placeholder="Ko'cha, uy, mo'ljal" value={f.address} onChange={set('address')} /></div>
        <div className="svc-two">
          <div className="field"><label htmlFor="dz">Hudud</label>
            <select id="dz" className="input" value={f.zone_id} onChange={set('zone_id')}><option value="">— hududsiz —</option>
              {zones.data?.filter((z) => !z.archived).map((z) => <option key={z.id} value={z.id}>{z.name} · {som(z.fee)}</option>)}</select></div>
          <div className="field"><label htmlFor="dd">Qachon</label><input id="dd" type="date" className="input" value={f.deliver_on} onChange={set('deliver_on')} /></div>
        </div>
        <div className="svc-two">
          <div className="field"><label htmlFor="dam">Tovar summasi, so'm</label><input id="dam" className="input num" inputMode="numeric" value={f.amount} onChange={set('amount')} /></div>
          <div className="field"><label htmlFor="df">Yetkazish narxi</label><input id="df" className="input num" inputMode="numeric" placeholder={zone ? String(zone.fee) : '0'} value={f.fee} onChange={set('fee')} /></div>
        </div>
        <div className="pays">
          <button type="button" className="btn chip" aria-pressed={f.pay_mode === 'naqd'} onClick={() => setF({ ...f, pay_mode: 'naqd' })}>Kuryerga naqd</button>
          <button type="button" className="btn chip" aria-pressed={f.pay_mode === 'oldindan'} onClick={() => setF({ ...f, pay_mode: 'oldindan' })}>Oldindan to'langan</button>
        </div>
        <div className="field"><label htmlFor="dc">Kuryer (ixtiyoriy)</label>
          <select id="dc" className="input" value={f.courier_id} onChange={set('courier_id')}><option value="">— keyin beraman —</option>{couriers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
        <div className="field"><label htmlFor="dnote">Izoh</label><input id="dnote" className="input" placeholder="Soat 18:00 dan keyin" value={f.note} onChange={set('note')} /></div>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn btn-primary" style={{ width: '100%' }} disabled={save.isPending || !f.customer_name.trim() || !/^\+998\d{9}$/.test(f.phone) || !f.address.trim()}>
          {save.isPending ? 'Saqlanmoqda…' : 'Buyurtmani saqlash'}</button>
      </form>
    </div>
  );
}

function Couriers() {
  const refresh = useInvalidate();
  const list = useQuery({ queryKey: ['dl-couriers'], queryFn: () => api<Courier[]>('/v1/dl/couriers') });
  const [open, setOpen] = useState<string | null>(null);
  const [amount, setAmount] = useState('');
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [msg, setMsg] = useState('');
  useEffect(() => { setKey(crypto.randomUUID()); setAmount(''); setMsg(''); }, [open]);
  const hist = useQuery({ queryKey: ['dl-handovers', open], enabled: Boolean(open), queryFn: () => api<Handover[]>(`/v1/dl/couriers/${open}/handovers`) });
  const take = useMutation({ mutationFn: () => post('/v1/dl/handovers', { courier_id: open, ...(amount.trim() ? { amount: Math.round(num(amount)) } : {}) }, key),
    onSuccess: () => { setKey(crypto.randomUUID()); setAmount(''); setMsg('Pul qabul qilindi'); refresh(); }, onError: (e) => setMsg(errText(e)) });
  const cancel = useMutation({ mutationFn: (id: string) => post(`/v1/dl/handovers/${id}/cancel`, {}), onSuccess: refresh, onError: (e) => setMsg(errText(e)) });
  const cur = list.data?.find((c) => c.id === open);
  return (
    <>
      {list.data?.length === 0 && <Empty icon={Bike} title="Kuryer yo'q">Sozlamalar → Foydalanuvchilar: yangi foydalanuvchi qo'shib, rolini "Kuryer" qiling.</Empty>}
      <div className="proj-grid">
        {list.data?.map((c) => (
          <button key={c.id} className={`card proj-card${c.cash > 0 ? ' late' : ''}`} style={{ textAlign: 'left', font: 'inherit', cursor: 'pointer' }} onClick={() => setOpen(c.id)}>
            <span className="row"><b>{c.name}</b><b className={`num ${c.cash > 0 ? 'error' : ''}`}>{som(c.cash)}</b></span>
            <small className="muted">{c.active} ta faol · bugun {c.delivered_today} ta · shu oy haqi {som(c.fee_month)}</small>
          </button>
        ))}
      </div>
      {cur && (
        <div className="sheet" onClick={() => setOpen(null)}>
          <div className="card order-sheet proj-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>{cur.name}</h2>
              <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={() => setOpen(null)}><X size={20} /></button></div>
            <small className="muted"><a href={`tel:${cur.phone}`}>{cur.phone}</a> · shu oy haqi {som(cur.fee_month)}</small>
            <div className="proj-sum"><div><small>Qo'lidagi naqd</small><b className={`num ${cur.cash > 0 ? 'error' : ''}`}>{som(cur.cash)}</b></div>
              <div><small>Faol buyurtma</small><b className="num">{cur.active}</b></div><div><small>Bugun yetkazdi</small><b className="num">{cur.delivered_today}</b></div></div>
            <form className="proj-costform" onSubmit={(e) => { e.preventDefault(); take.mutate(); }}>
              <b><Wallet size={16} aria-hidden /> Kuryerdan pul qabul qilish</b>
              <div className="proj-add">
                <input className="input num" inputMode="numeric" style={{ maxWidth: 180 }} placeholder={`Hammasi: ${som(cur.cash)}`} value={amount} onChange={(e) => setAmount(e.target.value)} aria-label="Summa" />
                <button className="btn btn-success" disabled={take.isPending || cur.cash <= 0}>Qabul qildim</button>
              </div>
            </form>
            {msg && <p className="muted" role="status">{msg}</p>}
            <h4 className="bk-h">Topshirgan pullari</h4>
            {hist.data?.length === 0 && <small className="muted">Yo'q.</small>}
            {hist.data?.map((h) => (
              <div key={h.id} className={`row proj-line${h.cancelled ? ' off' : ''}`}><span>{new Date(h.created_at).toLocaleString('ru-RU', { timeZone: TZ })} <small className="muted">· {h.received_by}{h.cancelled ? ' · bekor' : ''}</small></span>
                <span className="toolbar"><b className="num">{som(h.amount)}</b>{!h.cancelled && <button className="btn btn-ghost" style={{ minHeight: 30 }} onClick={() => { if (confirm('Bekor qilinsinmi?')) cancel.mutate(h.id); }}>Bekor</button>}</span></div>
            ))}
          </div>
        </div>
      )}
    </>
  );
}

function Zones() {
  const refresh = useInvalidate();
  const zones = useQuery({ queryKey: ['dl-zones'], queryFn: () => api<Zone[]>('/v1/dl/zones') });
  const [f, setF] = useState({ name: '', fee: '', courier_fee: '' });
  const [error, setError] = useState('');
  const add = useMutation({ mutationFn: () => post('/v1/dl/zones', { name: f.name.trim(), fee: Math.round(num(f.fee) || 0), courier_fee: Math.round(num(f.courier_fee) || 0) }),
    onSuccess: () => { setF({ name: '', fee: '', courier_fee: '' }); setError(''); refresh(); }, onError: (e) => setError(errText(e)) });
  const arch = useMutation({ mutationFn: (z: Zone) => api(`/v1/dl/zones/${z.id}`, { method: 'PATCH', body: JSON.stringify({ archived: !z.archived }) }), onSuccess: refresh });
  return (
    <>
      {zones.data?.map((z) => (
        <div key={z.id} className={`row proj-line${z.archived ? ' off' : ''}`}><span><b>{z.name}</b> <small className="muted">kuryer haqi {som(z.courier_fee)}</small></span>
          <span className="toolbar"><b className="num">{som(z.fee)}</b><button className="btn btn-ghost" style={{ minHeight: 30 }} onClick={() => arch.mutate(z)}>{z.archived ? 'Qaytarish' : 'Arxiv'}</button></span></div>
      ))}
      <form className="card acc-newacc" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
        <b>Yangi hudud</b>
        <div className="proj-add">
          <input className="input" placeholder="Chilonzor" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} aria-label="Hudud nomi" />
          <input className="input num" style={{ maxWidth: 150 }} inputMode="numeric" placeholder="Yetkazish narxi" value={f.fee} onChange={(e) => setF({ ...f, fee: e.target.value })} aria-label="Yetkazish narxi" />
          <input className="input num" style={{ maxWidth: 150 }} inputMode="numeric" placeholder="Kuryer haqi" value={f.courier_fee} onChange={(e) => setF({ ...f, courier_fee: e.target.value })} aria-label="Kuryer haqi" />
          <button className="btn btn-primary" disabled={add.isPending || !f.name.trim()}><Plus size={17} aria-hidden />Qo'shish</button>
        </div>
        {error && <p className="error" role="alert">{error}</p>}
      </form>
    </>
  );
}

// Kuryer ekrani: telefonda — katta tugmalar, o'z buyurtmalari
function CourierView() {
  const me = useQuery({ queryKey: ['dl-me'], queryFn: () => api<Me>('/v1/dl/me'), refetchInterval: 60_000 }).data;
  const list = useQuery({ queryKey: ['dl-orders', 'me'], queryFn: () => api<Order[]>('/v1/dl/orders'), refetchInterval: 30_000 });
  const [open, setOpen] = useState<string | null>(null);
  const cur = list.data?.find((o) => o.id === open);
  return (
    <>
      <div className="kpis2">
        <Kpi icon={HandCoins} tone={me?.cash ? 'bad' : 'ok'} label="Qo'limdagi naqd" value={me ? som(me.cash) : '—'} hint="kassaga topshiriladi" />
        <Kpi icon={PackageCheck} tone="ok" label="Bugun yetkazdim" value={me?.delivered_today ?? '—'} />
        <Kpi icon={Wallet} tone="violet" label="Shu oy haqim" value={me ? somShort(me.fee_month) : '—'} />
      </div>
      {list.data?.length === 0 && <Empty icon={Bike} title="Buyurtma yo'q">Dispetcher buyurtma bersa, shu yerda chiqadi.</Empty>}
      {list.data?.map((o) => <OrderRow key={o.id} o={o} showCourier={false} onOpen={() => setOpen(o.id)} />)}
      {cur && <OrderSheet o={cur} manage={false} couriers={[]} onClose={() => setOpen(null)} />}
    </>
  );
}
