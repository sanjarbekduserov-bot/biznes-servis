import { useEffect, useState } from 'react';
import { BarChart3, Clock, Gamepad2, Plus, Wallet, X } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api, post } from '../../shared/api/client';
import { useAuth } from '../../shared/auth';
import { som, somShort } from '../../shared/format';
import { Empty, Kpi, Tabs } from '../../shared/ui/kit';

// Soatlik klub (059): joylar taxtasi (taymer jonli), bar, to'lov; narxlar va hisobot — boshqaruv.
type Kind = 'playstation' | 'bilyard' | 'kompyuter' | 'sauna' | 'boshqa';
interface Extra { line_no: number; name: string; qty: number; price: number }
interface Station { id: string; name: string; kind: Kind; hour_price: number; archived: boolean; session_id: string | null; number: number | null; customer: string | null;
  started_at: string | null; planned_min: number | null; session_price: number | null; extras_amount: number | null; minutes: number | null; time_amount: number | null; extras: Extra[] }
interface Board { stations: Station[]; stats: { sessions: number; revenue: number; minutes: number } }
interface Item { id: string; name: string; price: number; archived: boolean }
interface Rep { id: string; name: string; kind: Kind; sessions: number; minutes: number; time_amount: number; extras: number; total: number }

const KIND: Record<Kind, string> = { playstation: 'PlayStation', bilyard: 'Bilyard', kompyuter: 'Kompyuter', sauna: 'Sauna', boshqa: 'Boshqa' };
const num = (s: string) => Math.round(Number(s.replace(/\s/g, '').replace(',', '.')) || 0);
const errText = (e: unknown) => (e instanceof ApiError ? e.message : "Aloqa yo'q");
const hm = (min: number) => `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}`;
// Server bilan bir xil: daqiqa yuqoriga, summa 100 so'mga yuqoriga
export const liveMinutes = (startedAt: string, now: number) => Math.max(1, Math.ceil((now - new Date(startedAt).getTime()) / 60000));
export const liveAmount = (hourPrice: number, minutes: number) => Math.ceil((hourPrice * minutes) / 60 / 100) * 100;

function useBoard() {
  return useQuery({ queryKey: ['tc-board'], queryFn: () => api<Board>('/v1/tc/board'), refetchInterval: 60_000 });
}

export function TimeClub() {
  const manage = useAuth((s) => s.can('timeclub.manage'));
  const [tab, setTab] = useState<'board' | 'prices' | 'report'>('board');
  const b = useBoard();
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 15_000); return () => clearInterval(id); }, []);
  const list = (b.data?.stations ?? []).filter((s) => !s.archived);
  const busy = list.filter((s) => s.session_id).length;
  return (
    <>
      <div className="kpis2">
        <Kpi icon={Gamepad2} tone={busy ? 'ok' : 'info'} label="Band joylar" value={b.data ? `${busy} / ${list.length}` : '—'} />
        <Kpi icon={Wallet} tone="ok" label="Bugungi tushum" value={b.data ? somShort(b.data.stats.revenue) : '—'} hint={b.data ? `${b.data.stats.sessions} ta seans` : undefined} />
        <Kpi icon={Clock} tone="violet" label="Bugun o'ynaldi" value={b.data ? `${hm(b.data.stats.minutes)} soat` : '—'} />
      </div>
      {manage && <div className="toolbar" style={{ marginBottom: 12 }}><Tabs value={tab} onChange={setTab} items={[{ id: 'board', label: 'Joylar' }, { id: 'prices', label: 'Joy va bar narxlari' }, { id: 'report', label: 'Hisobot' }]} /></div>}
      {tab === 'board' && <BoardView stations={list} now={now} manage={manage} loaded={!!b.data} />}
      {tab === 'prices' && manage && <Prices stations={b.data?.stations ?? []} />}
      {tab === 'report' && manage && <Report />}
    </>
  );
}

function BoardView({ stations, now, manage, loaded }: { stations: Station[]; now: number; manage: boolean; loaded: boolean }) {
  const [open, setOpen] = useState<string | null>(null);
  const qc = useQueryClient();
  const [msg, setMsg] = useState('');
  const start = useMutation({
    mutationFn: (v: { station_id: string; customer?: string; planned_min?: number }) => post('/v1/tc/sessions', v, crypto.randomUUID()),
    onSuccess: () => { setMsg(''); void qc.invalidateQueries({ queryKey: ['tc-board'] }); }, onError: (e) => setMsg(errText(e)),
  });
  const cur = stations.find((s) => s.id === open);
  if (loaded && stations.length === 0) return <Empty icon={Gamepad2} title="Hali joy yo'q">{manage ? '"Joy va bar narxlari" bo\'limida qo\'shing.' : 'Boshqaruvchi joylarni qo\'shishi kerak.'}</Empty>;
  return (
    <>
      {msg && <p className="error" role="alert">{msg}</p>}
      <div className="tc-grid">
        {stations.map((s) => {
          const mins = s.started_at ? liveMinutes(s.started_at, now) : 0;
          const left = s.planned_min ? s.planned_min - mins : null;
          const amount = s.started_at ? liveAmount(s.session_price ?? 0, mins) + (s.extras_amount ?? 0) : 0;
          return (
            <button key={s.id} className={`card tc-card${s.session_id ? ' busy' : ''}${left !== null && left <= 0 ? ' over' : ''}`}
              onClick={() => (s.session_id ? setOpen(s.id) : start.mutate({ station_id: s.id }))} disabled={start.isPending}>
              <span className="row"><b>{s.name}</b><small className="muted">{KIND[s.kind]}</small></span>
              {s.session_id ? <>
                <span className="tc-time num">{hm(mins)}</span>
                <span className="num"><b>{som(amount)}</b></span>
                <small className={left !== null && left <= 0 ? 'error' : 'muted'}>{s.customer || `Seans №${s.number}`}{left !== null ? (left > 0 ? ` · ${left} daq. qoldi` : ` · vaqt tugadi (${-left} daq.)`) : ''}</small>
              </> : <>
                <span className="tc-time muted">Bo'sh</span>
                <small className="muted num">{som(s.hour_price)} / soat · bosing — boshlanadi</small>
              </>}
            </button>
          );
        })}
      </div>
      {cur && cur.session_id && <SessionSheet s={cur} stations={stations} now={now} manage={manage} onClose={() => setOpen(null)} />}
    </>
  );
}

function SessionSheet({ s, stations, now, manage, onClose }: { s: Station; stations: Station[]; now: number; manage: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const refresh = () => void qc.invalidateQueries({ queryKey: ['tc-board'] });
  const items = useQuery({ queryKey: ['tc-items'], queryFn: () => api<Item[]>('/v1/tc/items') });
  const [method, setMethod] = useState('naqd');
  const [discount, setDiscount] = useState('');
  const [msg, setMsg] = useState('');
  const fail = (e: unknown) => setMsg(errText(e));
  const base = `/v1/tc/sessions/${s.session_id}`;
  const add = useMutation({ mutationFn: (item_id: string) => post(`${base}/extras`, { item_id, qty: 1 }), onSuccess: refresh, onError: fail });
  const rm = useMutation({ mutationFn: (line: number) => api(`${base}/extras/${line}`, { method: 'DELETE' }), onSuccess: refresh, onError: fail });
  const move = useMutation({ mutationFn: (station_id: string) => post(`${base}/move`, { station_id }), onSuccess: () => { refresh(); onClose(); }, onError: fail });
  const pay = useMutation({ mutationFn: () => post(`${base}/pay`, { payment_type: method, ...(num(discount) > 0 ? { discount: num(discount) } : {}) }),
    onSuccess: () => { refresh(); onClose(); }, onError: fail });
  const cancel = useMutation({ mutationFn: (reason: string) => post(`${base}/cancel`, { reason }), onSuccess: () => { refresh(); onClose(); }, onError: fail });
  const mins = liveMinutes(s.started_at!, now);
  const ta = liveAmount(s.session_price ?? 0, mins);
  const total = ta + (s.extras_amount ?? 0) - num(discount);
  const free = stations.filter((x) => !x.session_id);
  return (
    <div className="sheet" onClick={onClose}>
      <div className="card" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={s.name}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>{s.name} · №{s.number}</h2>
          <button className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        <dl className="cart-sum">
          <dt>Vaqt ({hm(mins)}, {som(s.session_price ?? 0)} / soat)</dt><dd className="num">{som(ta)}</dd>
          {s.extras.map((e) => <div key={e.line_no} style={{ display: 'contents' }}>
            <dt>{e.name} × {e.qty} <button className="btn btn-ghost" style={{ minHeight: 24, padding: '0 6px' }} aria-label={`O'chirish: ${e.name}`} onClick={() => rm.mutate(e.line_no)}>×</button></dt>
            <dd className="num">{som(e.qty * e.price)}</dd></div>)}
          <dt><b>Jami</b></dt><dd className="num"><b>{som(Math.max(total, 0))}</b></dd>
        </dl>
        {(items.data?.filter((i) => !i.archived).length ?? 0) > 0 && (
          <div className="cats" style={{ marginBottom: 10 }} aria-label="Bar">
            {items.data!.filter((i) => !i.archived).map((i) => <button key={i.id} className="btn chip" disabled={add.isPending} onClick={() => add.mutate(i.id)}><Plus size={14} aria-hidden />{i.name} · {somShort(i.price)}</button>)}
          </div>
        )}
        <div className="field"><label htmlFor="tcm">To'lov</label>
          <select id="tcm" className="input" value={method} onChange={(e) => setMethod(e.target.value)}><option value="naqd">Naqd</option><option value="karta">Karta</option><option value="click_payme">Click / Payme</option></select></div>
        {manage && <div className="field"><label htmlFor="tcd">Chegirma (so'm)</label><input id="tcd" className="input num" inputMode="numeric" placeholder="0" value={discount} onChange={(e) => setDiscount(e.target.value)} /></div>}
        {msg && <p className="error" role="alert">{msg}</p>}
        <button className="btn btn-success" style={{ width: '100%' }} disabled={pay.isPending || total < 0} onClick={() => pay.mutate()}>To'xtatish va to'lash: {som(Math.max(total, 0))}</button>
        <div className="toolbar" style={{ marginTop: 10 }}>
          {free.length > 0 && <select className="input" style={{ width: 'auto' }} aria-label="Boshqa joyga o'tkazish" value="" onChange={(e) => e.target.value && move.mutate(e.target.value)}>
            <option value="">Boshqa joyga…</option>{free.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select>}
          <button className="btn btn-ghost" onClick={() => { const r = prompt('Bekor qilish sababi'); if (r && r.trim().length >= 2) cancel.mutate(r.trim()); }}>Bekor qilish</button>
        </div>
      </div>
    </div>
  );
}

function Prices({ stations }: { stations: Station[] }) {
  const qc = useQueryClient();
  const items = useQuery({ queryKey: ['tc-items'], queryFn: () => api<Item[]>('/v1/tc/items') });
  const [st, setSt] = useState({ name: '', kind: 'playstation' as Kind, hour_price: '' });
  const [it, setIt] = useState({ name: '', price: '' });
  const [msg, setMsg] = useState('');
  const refresh = () => { setMsg(''); void qc.invalidateQueries({ queryKey: ['tc-board'] }); void qc.invalidateQueries({ queryKey: ['tc-items'] }); };
  const fail = (e: unknown) => setMsg(errText(e));
  const addS = useMutation({ mutationFn: () => post('/v1/tc/stations', { name: st.name.trim(), kind: st.kind, hour_price: num(st.hour_price) }), onSuccess: () => { setSt({ ...st, name: '' }); refresh(); }, onError: fail });
  const addI = useMutation({ mutationFn: () => post('/v1/tc/items', { name: it.name.trim(), price: num(it.price) }), onSuccess: () => { setIt({ name: '', price: '' }); refresh(); }, onError: fail });
  const patch = useMutation({ mutationFn: ({ url, body }: { url: string; body: Record<string, unknown> }) => api(url, { method: 'PATCH', body: JSON.stringify(body) }), onSuccess: refresh, onError: fail });
  return (
    <>
      {msg && <p className="error" role="alert">{msg}</p>}
      <div className="card" style={{ marginBottom: 12 }}>
        <h3 style={{ marginTop: 0, fontSize: 15 }}>Joylar</h3>
        <form className="proj-add" onSubmit={(e) => { e.preventDefault(); if (st.name.trim()) addS.mutate(); }}>
          <input className="input" placeholder="PS-1, Stol 2" aria-label="Joy nomi" value={st.name} onChange={(e) => setSt({ ...st, name: e.target.value })} />
          <select className="input" aria-label="Turi" value={st.kind} onChange={(e) => setSt({ ...st, kind: e.target.value as Kind })}>{(Object.keys(KIND) as Kind[]).map((k) => <option key={k} value={k}>{KIND[k]}</option>)}</select>
          <input className="input num" inputMode="numeric" placeholder="Soatiga, so'm" aria-label="Soatlik narx" value={st.hour_price} onChange={(e) => setSt({ ...st, hour_price: e.target.value })} />
          <button className="btn btn-primary"><Plus size={16} aria-hidden />Qo'shish</button>
        </form>
        <table className="table"><tbody>{stations.map((s) => (
          <tr key={s.id} className={s.archived ? 'muted' : undefined}><td><b>{s.name}</b> <small className="muted">{KIND[s.kind]}</small></td>
            <td className="num"><input className="input num" style={{ maxWidth: 110, minHeight: 34 }} inputMode="numeric" defaultValue={s.hour_price} aria-label={`${s.name} narxi`} key={s.hour_price}
              onBlur={(e) => { const v = num(e.target.value); if (v !== s.hour_price) patch.mutate({ url: `/v1/tc/stations/${s.id}`, body: { hour_price: v } }); }} /></td>
            <td style={{ textAlign: 'right' }}><button className="btn btn-ghost" disabled={!!s.session_id} onClick={() => patch.mutate({ url: `/v1/tc/stations/${s.id}`, body: { archived: !s.archived } })}>{s.archived ? 'Qaytarish' : 'Arxiv'}</button></td></tr>
        ))}</tbody></table>
      </div>
      <div className="card">
        <h3 style={{ marginTop: 0, fontSize: 15 }}>Bar (ichimlik, gazak)</h3>
        <form className="proj-add" onSubmit={(e) => { e.preventDefault(); if (it.name.trim()) addI.mutate(); }}>
          <input className="input" placeholder="Cola 0,5" aria-label="Nomi" value={it.name} onChange={(e) => setIt({ ...it, name: e.target.value })} />
          <input className="input num" inputMode="numeric" placeholder="Narx, so'm" aria-label="Narx" value={it.price} onChange={(e) => setIt({ ...it, price: e.target.value })} />
          <button className="btn btn-primary"><Plus size={16} aria-hidden />Qo'shish</button>
        </form>
        <table className="table"><tbody>{items.data?.map((i) => (
          <tr key={i.id} className={i.archived ? 'muted' : undefined}><td>{i.name}</td><td className="num">{som(i.price)}</td>
            <td style={{ textAlign: 'right' }}><button className="btn btn-ghost" onClick={() => patch.mutate({ url: `/v1/tc/items/${i.id}`, body: { archived: !i.archived } })}>{i.archived ? 'Qaytarish' : 'Arxiv'}</button></td></tr>
        ))}</tbody></table>
      </div>
    </>
  );
}

function Report() {
  const today = new Date().toLocaleDateString('sv-SE');
  const [from, setFrom] = useState(`${today.slice(0, 8)}01`);
  const [to, setTo] = useState(today);
  const q = useQuery({ queryKey: ['tc-report', from, to], queryFn: () => api<Rep[]>(`/v1/tc/report?from=${from}&to=${to}`) });
  const rows = q.data ?? [];
  const sum = rows.reduce((a, r) => a + r.total, 0);
  return (
    <>
      <div className="toolbar" style={{ marginBottom: 10 }}>
        <input type="date" className="input" style={{ width: 'auto' }} aria-label="Dan" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} />
        <input type="date" className="input" style={{ width: 'auto' }} aria-label="Gacha" value={to} max={today} onChange={(e) => e.target.value && setTo(e.target.value)} />
        <span className="muted">Jami: <b className="num">{som(sum)}</b></span>
      </div>
      {q.data && rows.length === 0 && <Empty icon={BarChart3} title="Ma'lumot yo'q" />}
      {rows.length > 0 && <div className="card" style={{ padding: 0, overflowX: 'auto' }}><table className="table">
        <thead><tr><th>Joy</th><th className="num">Seans</th><th className="num">Soat</th><th className="num">Vaqt</th><th className="num">Bar</th><th className="num">Jami</th></tr></thead>
        <tbody>{rows.map((r) => <tr key={r.id}><td>{r.name}</td><td className="num">{r.sessions}</td><td className="num">{hm(r.minutes)}</td><td className="num">{som(r.time_amount)}</td><td className="num">{r.extras ? som(r.extras) : ''}</td><td className="num"><b>{som(r.total)}</b></td></tr>)}</tbody>
      </table></div>}
    </>
  );
}
