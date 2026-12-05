import { useEffect, useRef, useState } from 'react';
import { Car, CircleParking, IdCard, Wallet, X } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api, post } from '../../shared/api/client';
import { useAuth } from '../../shared/auth';
import { som, somShort } from '../../shared/format';
import { Empty, Kpi, Tabs } from '../../shared/ui/kit';

// Avtoturargoh (060): kirish (davlat raqami), ichkaridagilar va chiqish hisobi, abonentlar, tarif.
interface Settings { capacity: number; free_min: number; hour_price: number; day_price: number; sub_price: number }
interface Inside { id: string; number: number; plate: string; entered_at: string; minutes: number; amount: number; sub_until: string | null }
interface Board { settings: Settings; inside: Inside[]; stats: { exits: number; revenue: number; subs_revenue: number } }
interface Hist { id: string; number: number; plate: string; status: 'out' | 'cancelled'; entered_at: string; exited_at: string; minutes: number | null; amount: number | null; discount: number; subscribed: boolean; payment_type: string | null }
interface Sub { id: string; plate: string; owner_name: string; phone: string | null; start_on: string; end_on: string; amount: number; payment_type: string; active: boolean; days_left: number }

const num = (s: string) => Math.round(Number(s.replace(/\s/g, '').replace(',', '.')) || 0);
const errText = (e: unknown) => (e instanceof ApiError ? e.message : "Aloqa yo'q");
const dmy = (d: string) => d.slice(0, 10).split('-').reverse().join('.');
const dur = (m: number) => (m >= 1440 ? `${Math.floor(m / 1440)} kun ${Math.floor((m % 1440) / 60)} soat` : `${Math.floor(m / 60)} soat ${m % 60} daq.`);
const hhmm = (iso: string) => new Date(iso).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

export function Parking() {
  const manage = useAuth((s) => s.can('parking.manage'));
  const [tab, setTab] = useState<'in' | 'history' | 'subs' | 'tariff'>('in');
  const b = useQuery({ queryKey: ['pk-board'], queryFn: () => api<Board>('/v1/pk/board'), refetchInterval: 60_000 });
  const d = b.data;
  const free = d ? d.settings.capacity - d.inside.length : 0;
  return (
    <>
      <div className="kpis2">
        <Kpi icon={CircleParking} tone={d && free <= 0 ? 'bad' : 'ok'} label="Bo'sh joy" value={d ? `${free} / ${d.settings.capacity}` : '—'} />
        <Kpi icon={Car} tone="info" label="Ichkarida" value={d ? d.inside.length : '—'} hint={d ? `bugun chiqdi ${d.stats.exits}` : undefined} />
        <Kpi icon={Wallet} tone="ok" label="Bugungi tushum" value={d ? somShort(d.stats.revenue + d.stats.subs_revenue) : '—'} hint={d && d.stats.subs_revenue ? `abonent ${somShort(d.stats.subs_revenue)}` : undefined} />
      </div>
      <div className="toolbar" style={{ marginBottom: 12 }}>
        <Tabs value={tab} onChange={setTab} items={[{ id: 'in', label: 'Ichkarida' }, { id: 'history', label: 'Tarix' }, { id: 'subs', label: 'Abonentlar' }, ...(manage ? [{ id: 'tariff' as const, label: 'Tarif' }] : [])]} />
      </div>
      {tab === 'in' && <InsideView data={d} manage={manage} />}
      {tab === 'history' && <History />}
      {tab === 'subs' && <Subs settings={d?.settings} manage={manage} />}
      {tab === 'tariff' && manage && d && <Tariff s={d.settings} />}
    </>
  );
}

function InsideView({ data, manage }: { data: Board | undefined; manage: boolean }) {
  const qc = useQueryClient();
  const [plate, setPlate] = useState('');
  const [msg, setMsg] = useState('');
  const [leaving, setLeaving] = useState<Inside | null>(null);
  const inp = useRef<HTMLInputElement>(null);
  useEffect(() => { inp.current?.focus(); }, []);
  const enter = useMutation({
    mutationFn: () => post<{ plate: string; number: number; sub_until: string | null }>('/v1/pk/enter', { plate: plate.trim() }, crypto.randomUUID()),
    onSuccess: (r) => { setMsg(`Kirdi: ${r.plate} (№${r.number})${r.sub_until ? ` · abonent ${dmy(r.sub_until)} gacha` : ''}`); setPlate(''); void qc.invalidateQueries({ queryKey: ['pk-board'] }); inp.current?.focus(); },
    onError: (e) => setMsg(errText(e)),
  });
  const q = plate.toUpperCase().replace(/\s/g, '');
  const rows = (data?.inside ?? []).filter((x) => !q || x.plate.includes(q));
  const found = q.length >= 4 ? (data?.inside ?? []).find((x) => x.plate === q) : undefined;
  return (
    <>
      <form className="card acc-newacc proj-add" onSubmit={(e) => { e.preventDefault(); if (found) setLeaving(found); else if (q.length >= 4) enter.mutate(); }}>
        <input ref={inp} className="input num" placeholder="Davlat raqami: 01A123BC" aria-label="Davlat raqami" autoCapitalize="characters" value={plate} onChange={(e) => { setPlate(e.target.value); setMsg(''); }} />
        {found ? <button className="btn btn-success">Chiqish</button> : <button className="btn btn-primary" disabled={q.length < 4 || enter.isPending}>Kirish</button>}
      </form>
      {msg && <p className={/^Kirdi|^Chiqdi/.test(msg) ? 'muted' : 'error'} role="status">{msg}</p>}
      {data && data.inside.length === 0 && <Empty icon={Car} title="Ichkarida mashina yo'q">Raqamni yozib "Kirish" ni bosing.</Empty>}
      <div className="list">
        {rows.map((x) => (
          <button key={x.id} className="card sale-row" onClick={() => setLeaving(x)}>
            <span className="num muted">{hhmm(x.entered_at)}</span>
            <span className="who"><b className="num">{x.plate}</b><small>{dur(x.minutes)}{x.sub_until ? ` · abonent ${dmy(x.sub_until)} gacha` : ''}</small></span>
            <span className="r"><b className="num">{x.sub_until ? 'Bepul' : som(x.amount)}</b></span>
          </button>
        ))}
      </div>
      {leaving && <ExitSheet x={leaving} manage={manage} onClose={() => setLeaving(null)} onDone={(t) => { setMsg(t); setPlate(''); setLeaving(null); inp.current?.focus(); }} />}
    </>
  );
}

function ExitSheet({ x, manage, onClose, onDone }: { x: Inside; manage: boolean; onClose: () => void; onDone: (t: string) => void }) {
  const qc = useQueryClient();
  const [method, setMethod] = useState('naqd');
  const [discount, setDiscount] = useState('');
  const [msg, setMsg] = useState('');
  const refresh = () => { for (const k of ['pk-board', 'pk-history']) void qc.invalidateQueries({ queryKey: [k] }); };
  const exit = useMutation({
    mutationFn: () => post<{ amount: number; minutes: number }>(`/v1/pk/entries/${x.id}/exit`, { payment_type: method, ...(num(discount) > 0 ? { discount: num(discount) } : {}) }),
    onSuccess: (r) => { refresh(); onDone(`Chiqdi: ${x.plate} · ${r.amount ? som(r.amount) : 'bepul'}`); }, onError: (e) => setMsg(errText(e)),
  });
  const cancel = useMutation({ mutationFn: () => post(`/v1/pk/entries/${x.id}/cancel`, {}), onSuccess: () => { refresh(); onClose(); }, onError: (e) => setMsg(errText(e)) });
  const pay = Math.max(x.amount - num(discount), 0);
  return (
    <div className="sheet" onClick={onClose}>
      <form className="card" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); exit.mutate(); }}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }} className="num">{x.plate}</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        <dl className="cart-sum"><dt>Kirdi</dt><dd className="num">{hhmm(x.entered_at)}</dd><dt>Turdi</dt><dd>{dur(x.minutes)}</dd>
          {x.sub_until && <><dt>Abonent</dt><dd className="num">{dmy(x.sub_until)} gacha</dd></>}
          <dt><b>To'lov</b></dt><dd className="num"><b>{pay ? som(pay) : 'Bepul'}</b></dd></dl>
        {x.amount > 0 && <div className="field"><label htmlFor="pkm">To'lov turi</label>
          <select id="pkm" className="input" value={method} onChange={(e) => setMethod(e.target.value)}><option value="naqd">Naqd</option><option value="karta">Karta</option><option value="click_payme">Click / Payme</option></select></div>}
        {manage && x.amount > 0 && <div className="field"><label htmlFor="pkd">Chegirma (so'm)</label><input id="pkd" className="input num" inputMode="numeric" placeholder="0" value={discount} onChange={(e) => setDiscount(e.target.value)} /></div>}
        {msg && <p className="error" role="alert">{msg}</p>}
        <button className="btn btn-success" style={{ width: '100%' }} disabled={exit.isPending}>{pay ? `Chiqish: ${som(pay)}` : 'Chiqish'}</button>
        {manage && <button type="button" className="btn btn-ghost" style={{ marginTop: 8 }} onClick={() => { if (confirm("Xato yozilganmi? Kirish to'lovsiz bekor qilinadi.")) cancel.mutate(); }}>Xato kirish — bekor qilish</button>}
      </form>
    </div>
  );
}

function History() {
  const [q, setQ] = useState('');
  const h = useQuery({ queryKey: ['pk-history', q], queryFn: () => api<Hist[]>(`/v1/pk/history${q.trim() ? `?plate=${encodeURIComponent(q.trim())}` : ''}`) });
  return (
    <>
      <input className="input" style={{ marginBottom: 10 }} placeholder="Raqam bo'yicha qidirish" aria-label="Raqam bo'yicha qidirish" value={q} onChange={(e) => setQ(e.target.value)} />
      {h.data?.length === 0 && <Empty icon={Car} title="Yozuv yo'q" />}
      <div className="list">{h.data?.map((x) => (
        <div key={x.id} className="card sale-row" style={{ cursor: 'default' }}>
          <span className="num muted">{hhmm(x.entered_at)}</span>
          <span className="who"><b className="num">{x.plate}</b><small>{x.status === 'cancelled' ? 'Bekor qilingan' : `${dur(x.minutes ?? 0)}${x.subscribed ? ' · abonent' : ''}`}</small></span>
          <span className="r"><b className="num">{x.status === 'out' && x.amount ? som((x.amount ?? 0) - x.discount) : '—'}</b></span>
        </div>
      ))}</div>
    </>
  );
}

function Subs({ settings, manage }: { settings: Settings | undefined; manage: boolean }) {
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ['pk-subs'], queryFn: () => api<Sub[]>('/v1/pk/subs') });
  const [f, setF] = useState({ plate: '', owner_name: '', phone: '+998', months: '1', payment_type: 'naqd' });
  const [msg, setMsg] = useState('');
  const refresh = () => { for (const k of ['pk-subs', 'pk-board']) void qc.invalidateQueries({ queryKey: [k] }); };
  const add = useMutation({
    mutationFn: () => post<{ end_on: string; amount: number }>('/v1/pk/subs', { plate: f.plate.trim(), owner_name: f.owner_name.trim(), phone: f.phone.length > 4 ? f.phone : '', months: Number(f.months), payment_type: f.payment_type }, crypto.randomUUID()),
    onSuccess: (r) => { setMsg(`Saqlandi: ${dmy(r.end_on)} gacha, ${som(r.amount)}`); setF({ ...f, plate: '', owner_name: '', phone: '+998' }); refresh(); }, onError: (e) => setMsg(errText(e)),
  });
  const cancel = useMutation({ mutationFn: (id: string) => post(`/v1/pk/subs/${id}/cancel`, {}), onSuccess: refresh, onError: (e) => setMsg(errText(e)) });
  const price = (settings?.sub_price ?? 0) * Number(f.months);
  return (
    <>
      <form className="card acc-newacc" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
        <b>Yangi abonent</b>
        <div className="proj-add">
          <input className="input num" placeholder="01A123BC" aria-label="Davlat raqami" value={f.plate} onChange={(e) => setF({ ...f, plate: e.target.value })} />
          <input className="input" placeholder="Egasi" aria-label="Egasi" value={f.owner_name} onChange={(e) => setF({ ...f, owner_name: e.target.value })} />
          <input className="input num" inputMode="tel" aria-label="Telefon" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
          <select className="input" aria-label="Necha oy" value={f.months} onChange={(e) => setF({ ...f, months: e.target.value })}>{[1, 2, 3, 6, 12].map((m) => <option key={m} value={m}>{m} oy</option>)}</select>
          <select className="input" aria-label="To'lov" value={f.payment_type} onChange={(e) => setF({ ...f, payment_type: e.target.value })}><option value="naqd">Naqd</option><option value="karta">Karta</option><option value="click_payme">Click / Payme</option></select>
          <button className="btn btn-primary" disabled={f.plate.trim().length < 4 || add.isPending}>Saqlash: {som(price)}</button>
        </div>
        {msg && <small className={msg.startsWith('Saqlandi') ? 'muted' : 'error'} role="status">{msg}</small>}
      </form>
      {list.data?.length === 0 && <Empty icon={IdCard} title="Abonent yo'q" />}
      <div className="list">{list.data?.map((s) => (
        <div key={s.id} className="card sale-row" style={{ cursor: 'default' }}>
          <span className="who"><b className="num">{s.plate}</b><small>{[s.owner_name, s.phone].filter(Boolean).join(' · ')}</small></span>
          <span className="r"><span className={`badge ${s.days_left < 0 ? 'badge-bad' : s.days_left <= 3 ? 'badge-warn' : 'badge-ok'}`}>{dmy(s.end_on)} gacha</span>
            {manage && <button className="btn btn-ghost" style={{ minHeight: 28, padding: '0 6px' }} onClick={() => { if (confirm('Abonent bekor qilinsinmi?')) cancel.mutate(s.id); }}>Bekor</button>}</span>
        </div>
      ))}</div>
    </>
  );
}

function Tariff({ s }: { s: Settings }) {
  const qc = useQueryClient();
  const [msg, setMsg] = useState('');
  const save = useMutation({ mutationFn: (b: Settings) => api('/v1/pk/settings', { method: 'PUT', body: JSON.stringify(b) }),
    onSuccess: () => { setMsg('Saqlandi'); void qc.invalidateQueries({ queryKey: ['pk-board'] }); }, onError: (e) => setMsg(errText(e)) });
  return (
    <form className="card" onSubmit={(e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget); const n = (k: string) => num(String(f.get(k)));
      save.mutate({ capacity: n('capacity'), free_min: n('free_min'), hour_price: n('hour_price'), day_price: n('day_price'), sub_price: n('sub_price') });
    }}>
      <div className="field"><label htmlFor="pc">Joylar soni</label><input id="pc" name="capacity" className="input num" inputMode="numeric" defaultValue={s.capacity} /></div>
      <div className="field"><label htmlFor="pf">Bepul vaqt (daqiqa)</label><input id="pf" name="free_min" className="input num" inputMode="numeric" defaultValue={s.free_min} /></div>
      <div className="field"><label htmlFor="ph">Soatiga (so'm)</label><input id="ph" name="hour_price" className="input num" inputMode="numeric" defaultValue={s.hour_price} /></div>
      <div className="field"><label htmlFor="pd">Sutkasiga, ko'pi bilan (so'm)</label><input id="pd" name="day_price" className="input num" inputMode="numeric" defaultValue={s.day_price} /></div>
      <div className="field"><label htmlFor="ps">Abonent, oyiga (so'm)</label><input id="ps" name="sub_price" className="input num" inputMode="numeric" defaultValue={s.sub_price} /></div>
      <button className="btn btn-primary" disabled={save.isPending}>Saqlash</button>
      {msg && <p role="status" className={msg === 'Saqlandi' ? 'muted' : 'error'}>{msg}</p>}
    </form>
  );
}
