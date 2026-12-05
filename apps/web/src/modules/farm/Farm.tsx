import { useEffect, useState } from 'react';
import { Plus, Sprout, Tractor, Wallet, Wheat, X } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api, post } from '../../shared/api/client';
import { som, somShort } from '../../shared/format';
import { useTenant } from '../../shared/tenant';
import { Empty, Kpi } from '../../shared/ui/kit';

// Fermer xo'jaligi (046): dalalar va mavsumlar; mavsum ichida xarajatlar, hosil, sotuv va hisobot (gektaridan hosil, 1 kg tannarxi, foyda).
type CostKind = 'urug' | 'ogit' | 'kimyo' | 'yoqilgi' | 'suv' | 'ish_haqi' | 'texnika' | 'boshqa';
interface Summary { costs: number; harvest_kg: number; sold_kg: number; stock_kg: number; sales: number; profit: number; yield_per_ha: number; cost_per_kg: number | null }
interface Field { id: string; name: string; area_ha: number; location: string; archived: boolean; seasons: { id: string; crop: string; year: number; status: 'active' | 'closed'; summary: Summary }[] | null }
interface Season { id: string; crop: string; year: number; status: 'active' | 'closed'; field: string; area_ha: number; sown_on: string | null; note: string; summary: Summary;
  costs: { id: string; kind: CostKind; amount: number; qty: number | null; unit: string; method: string; spent_on: string; note: string; cancelled: boolean }[];
  harvests: { id: string; qty_kg: number; harvested_on: string; note: string; cancelled: boolean }[];
  sales: { id: string; buyer: string; phone: string | null; qty_kg: number; price: number; total: number; payment_type: string; sold_on: string; cancelled: boolean }[] }

const COST: Record<CostKind, string> = { urug: "Urug'", ogit: "O'g'it", kimyo: 'Kimyo', yoqilgi: "Yoqilg'i", suv: 'Suv', ish_haqi: 'Ish haqi', texnika: 'Texnika', boshqa: 'Boshqa' };
const PAY: Record<string, string> = { naqd: 'Naqd', karta: 'Karta', click_payme: 'Click/Payme', otkazma: "O'tkazma" };
const num = (s: string) => Number(s.replace(/\s/g, '').replace(',', '.'));
let TZ = 'Asia/Tashkent';
const todayIso = () => new Date().toLocaleDateString('sv-SE', { timeZone: TZ });
const dmy = (d: string) => d.slice(0, 10).split('-').reverse().join('.');
const kg = (n: number) => (n >= 1000 ? `${(n / 1000).toLocaleString('ru-RU', { maximumFractionDigits: 1 })} t` : `${n.toLocaleString('ru-RU')} kg`);
const errText = (e: unknown) => (e instanceof ApiError ? e.message : "Aloqa yo'q");
const useInvalidate = () => {
  const qc = useQueryClient();
  return () => { for (const k of ['fm-fields', 'fm-season']) void qc.invalidateQueries({ queryKey: [k] }); };
};

export function Farm() {
  TZ = useTenant().data?.timezone ?? 'Asia/Tashkent';
  const refresh = useInvalidate();
  const fields = useQuery({ queryKey: ['fm-fields'], queryFn: () => api<Field[]>('/v1/fm/fields') });
  const [open, setOpen] = useState<string | null>(null);
  const [f, setF] = useState({ name: '', area_ha: '', location: '' });
  const [sf, setSf] = useState<{ field_id: string; crop: string; year: string } | null>(null);
  const [error, setError] = useState('');
  const addF = useMutation({ mutationFn: () => post('/v1/fm/fields', { name: f.name.trim(), area_ha: num(f.area_ha), location: f.location.trim() }),
    onSuccess: () => { setF({ name: '', area_ha: '', location: '' }); setError(''); refresh(); }, onError: (e) => setError(errText(e)) });
  const addS = useMutation({ mutationFn: () => post<{ id: string }>('/v1/fm/seasons', { field_id: sf!.field_id, crop: sf!.crop.trim(), year: Math.round(num(sf!.year)) }),
    onSuccess: (r) => { setSf(null); setError(''); refresh(); setOpen(r.id); }, onError: (e) => setError(errText(e)) });
  const active = (fields.data ?? []).flatMap((x) => (x.seasons ?? []).filter((s) => s.status === 'active'));
  const tot = active.reduce((a, s) => ({ costs: a.costs + s.summary.costs, sales: a.sales + s.summary.sales, stock: a.stock + s.summary.stock_kg }), { costs: 0, sales: 0, stock: 0 });
  const area = (fields.data ?? []).filter((x) => !x.archived).reduce((a, x) => a + x.area_ha, 0);
  return (
    <>
      <div className="kpis2">
        <Kpi icon={Sprout} tone="info" label="Maydon" value={`${area.toLocaleString('ru-RU')} ga`} hint={`${active.length} ta faol mavsum`} />
        <Kpi icon={Tractor} tone="violet" label="Mavsum xarajati" value={somShort(tot.costs)} />
        <Kpi icon={Wallet} tone="ok" label="Sotuv" value={somShort(tot.sales)} hint={`foyda ${somShort(tot.sales - tot.costs)}`} />
        <Kpi icon={Wheat} tone="info" label="Omborda hosil" value={kg(tot.stock)} />
      </div>
      {fields.data?.length === 0 && <Empty icon={Sprout} title="Dala yo'q">Pastda dalani qo'shing: nomi va maydoni (gektar).</Empty>}
      <div className="proj-grid">
        {fields.data?.filter((x) => !x.archived).map((x) => (
          <div key={x.id} className="card proj-card">
            <span className="row"><b>{x.name}</b><small className="muted">{x.area_ha} ga</small></span>
            {x.location && <small className="muted">{x.location}</small>}
            {(x.seasons ?? []).map((s) => (
              <button key={s.id} className="btn chip" style={{ justifyContent: 'space-between', width: '100%' }} onClick={() => setOpen(s.id)}>
                <span>{s.year} · {s.crop}{s.status === 'closed' ? ' (yopilgan)' : ''}</span>
                <b className={`num ${s.summary.profit < 0 ? 'error' : ''}`}>{somShort(s.summary.profit)}</b></button>
            ))}
            <button className="btn btn-ghost" onClick={() => setSf({ field_id: x.id, crop: '', year: todayIso().slice(0, 4) })}><Plus size={16} aria-hidden />Mavsum</button>
          </div>
        ))}
      </div>
      {sf && (
        <form className="card acc-newacc" onSubmit={(e) => { e.preventDefault(); addS.mutate(); }}>
          <b>Yangi mavsum · {fields.data?.find((x) => x.id === sf.field_id)?.name}</b>
          <div className="proj-add">
            <input className="input" placeholder="Ekin: paxta, bug'doy, pomidor" value={sf.crop} onChange={(e) => setSf({ ...sf, crop: e.target.value })} aria-label="Ekin" />
            <input className="input num" style={{ maxWidth: 100 }} inputMode="numeric" value={sf.year} onChange={(e) => setSf({ ...sf, year: e.target.value })} aria-label="Yil" />
            <button className="btn btn-primary" disabled={addS.isPending || !sf.crop.trim()}>Boshlash</button>
            <button type="button" className="btn btn-ghost" onClick={() => setSf(null)}>Bekor</button>
          </div>
        </form>
      )}
      <form className="card acc-newacc" onSubmit={(e) => { e.preventDefault(); addF.mutate(); }}>
        <b>Yangi dala</b>
        <div className="proj-add">
          <input className="input" style={{ maxWidth: 160 }} placeholder="3-dala" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} aria-label="Dala nomi" />
          <input className="input num" style={{ maxWidth: 110 }} inputMode="decimal" placeholder="Gektar" value={f.area_ha} onChange={(e) => setF({ ...f, area_ha: e.target.value })} aria-label="Maydoni" />
          <input className="input" placeholder="Joylashuvi" value={f.location} onChange={(e) => setF({ ...f, location: e.target.value })} aria-label="Joylashuvi" />
          <button className="btn btn-primary" disabled={addF.isPending || !f.name.trim() || !(num(f.area_ha) > 0)}><Plus size={17} aria-hidden />Qo'shish</button>
        </div>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
      {open && <SeasonSheet id={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function SeasonSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const refresh = useInvalidate();
  const q = useQuery({ queryKey: ['fm-season', id], queryFn: () => api<Season>(`/v1/fm/seasons/${id}`) });
  const s = q.data;
  const [tab, setTab] = useState<'cost' | 'harvest' | 'sale'>('cost');
  const [c, setC] = useState({ kind: 'ogit' as CostKind, amount: '', qty: '', unit: '', method: 'naqd', note: '' });
  const [h, setH] = useState('');
  const [sl, setSl] = useState({ buyer: '', qty: '', price: '', pay: 'otkazma' });
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [msg, setMsg] = useState('');
  useEffect(() => { setKey(crypto.randomUUID()); }, [c, sl]);
  const done = () => { setMsg(''); setKey(crypto.randomUUID()); refresh(); };
  const addC = useMutation({ mutationFn: () => post('/v1/fm/costs', { season_id: id, kind: c.kind, amount: Math.round(num(c.amount)), method: c.method,
      ...(num(c.qty) > 0 ? { qty: num(c.qty), unit: c.unit.trim() } : {}), ...(c.note.trim() ? { note: c.note.trim() } : {}) }, key),
    onSuccess: () => { setC({ ...c, amount: '', qty: '', note: '' }); done(); }, onError: (e) => setMsg(errText(e)) });
  const addH = useMutation({ mutationFn: () => post('/v1/fm/harvests', { season_id: id, qty_kg: num(h) }), onSuccess: () => { setH(''); done(); }, onError: (e) => setMsg(errText(e)) });
  const addS = useMutation({ mutationFn: () => post('/v1/fm/sales', { season_id: id, buyer: sl.buyer.trim(), qty_kg: num(sl.qty), price: Math.round(num(sl.price)), payment_type: sl.pay }, key),
    onSuccess: () => { setSl({ ...sl, buyer: '', qty: '' }); done(); }, onError: (e) => setMsg(errText(e)) });
  const cancel = useMutation({ mutationFn: ({ kind, rid }: { kind: string; rid: string }) => post(`/v1/fm/${kind}/${rid}/cancel`, {}), onSuccess: done, onError: (e) => setMsg(errText(e)) });
  const close = useMutation({ mutationFn: (closed: boolean) => post(`/v1/fm/seasons/${id}/close`, { closed }), onSuccess: done, onError: (e) => setMsg(errText(e)) });
  const open = s?.status === 'active';
  const del = (kind: string, rid: string) => { if (confirm('Bekor qilinsinmi?')) cancel.mutate({ kind, rid }); };
  return (
    <div className="sheet" onClick={onClose}>
      <div className="card order-sheet proj-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>{s ? `${s.crop} · ${s.year}` : '…'}</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        {s && (
          <>
            <small className="muted" style={{ display: 'block' }}>{s.field} · {s.area_ha} ga{s.status === 'closed' ? ' · mavsum yopilgan' : ''}</small>
            <div className="proj-sum">
              <div><small>Xarajat</small><b className="num">{som(s.summary.costs)}</b></div>
              <div><small>Sotuv</small><b className="num">{som(s.summary.sales)}</b></div>
              <div><small>Foyda</small><b className={`num ${s.summary.profit < 0 ? 'error' : ''}`}>{som(s.summary.profit)}</b></div>
            </div>
            <div className="proj-sum">
              <div><small>Hosil</small><b className="num">{kg(s.summary.harvest_kg)}</b></div>
              <div><small>Gektaridan</small><b className="num">{kg(s.summary.yield_per_ha)}</b></div>
              <div><small>1 kg tannarxi</small><b className="num">{s.summary.cost_per_kg !== null ? som(s.summary.cost_per_kg) : '—'}</b></div>
            </div>
            <small className="muted">Omborda: {kg(s.summary.stock_kg)} (sotilgan {kg(s.summary.sold_kg)})</small>
            {open && (
              <>
                <div className="cats">{(['cost', 'harvest', 'sale'] as const).map((k) => <button key={k} className="btn chip" aria-pressed={tab === k} onClick={() => setTab(k)}>{k === 'cost' ? 'Xarajat' : k === 'harvest' ? 'Hosil' : 'Sotuv'}</button>)}</div>
                {tab === 'cost' && (
                  <form className="proj-costform" onSubmit={(e) => { e.preventDefault(); addC.mutate(); }}>
                    <div className="cats">{(Object.keys(COST) as CostKind[]).map((k) => <button key={k} type="button" className="btn chip" aria-pressed={c.kind === k} onClick={() => setC({ ...c, kind: k })}>{COST[k]}</button>)}</div>
                    <div className="proj-add">
                      <input className="input num" inputMode="numeric" style={{ maxWidth: 150 }} placeholder="Summa" value={c.amount} onChange={(e) => setC({ ...c, amount: e.target.value })} aria-label="Summa" />
                      <input className="input num" inputMode="decimal" style={{ maxWidth: 90 }} placeholder="Miqdor" value={c.qty} onChange={(e) => setC({ ...c, qty: e.target.value })} aria-label="Miqdor" />
                      <input className="input" style={{ maxWidth: 70 }} placeholder="kg" value={c.unit} onChange={(e) => setC({ ...c, unit: e.target.value })} aria-label="Birlik" />
                      <input className="input" placeholder="Izoh" value={c.note} onChange={(e) => setC({ ...c, note: e.target.value })} aria-label="Izoh" />
                    </div>
                    <div className="pays">{Object.entries(PAY).map(([k, v]) => <button key={k} type="button" className="btn chip" aria-pressed={c.method === k} onClick={() => setC({ ...c, method: k })}>{v}</button>)}</div>
                    <button className="btn" disabled={addC.isPending || !(num(c.amount) > 0)}>Yozish</button>
                  </form>
                )}
                {tab === 'harvest' && (
                  <form className="proj-costform proj-add" onSubmit={(e) => { e.preventDefault(); addH.mutate(); }}>
                    <input className="input num" inputMode="decimal" style={{ maxWidth: 160 }} placeholder="Hosil, kg" value={h} onChange={(e) => setH(e.target.value)} aria-label="Hosil kg" />
                    <button className="btn btn-primary" disabled={addH.isPending || !(num(h) > 0)}>Omborga</button>
                  </form>
                )}
                {tab === 'sale' && (
                  <form className="proj-costform" onSubmit={(e) => { e.preventDefault(); addS.mutate(); }}>
                    <div className="proj-add">
                      <input className="input" placeholder="Xaridor" value={sl.buyer} onChange={(e) => setSl({ ...sl, buyer: e.target.value })} aria-label="Xaridor" />
                      <input className="input num" inputMode="decimal" style={{ maxWidth: 120 }} placeholder="kg" value={sl.qty} onChange={(e) => setSl({ ...sl, qty: e.target.value })} aria-label="Sotilgan kg" />
                      <input className="input num" inputMode="numeric" style={{ maxWidth: 130 }} placeholder="1 kg narxi" value={sl.price} onChange={(e) => setSl({ ...sl, price: e.target.value })} aria-label="1 kg narxi" />
                    </div>
                    <div className="pays">{Object.entries(PAY).map(([k, v]) => <button key={k} type="button" className="btn chip" aria-pressed={sl.pay === k} onClick={() => setSl({ ...sl, pay: k })}>{v}</button>)}</div>
                    <button className="btn btn-success" disabled={addS.isPending || !sl.buyer.trim() || !(num(sl.qty) > 0) || !(num(sl.price) > 0)}>Sotish: {som(Math.round((num(sl.qty) || 0) * (num(sl.price) || 0)))}</button>
                  </form>
                )}
              </>
            )}
            <div className="cats"><button className="btn btn-ghost" onClick={() => close.mutate(open)}>{open ? 'Mavsumni yopish' : 'Mavsumni qayta ochish'}</button></div>
            {msg && <p className="error" role="alert">{msg}</p>}
            {s.sales.length > 0 && <h4 className="bk-h">Sotuvlar</h4>}
            {s.sales.map((x) => (
              <div key={x.id} className={`row proj-line${x.cancelled ? ' off' : ''}`}><span>{x.buyer} <small className="muted">{dmy(x.sold_on)} · {kg(x.qty_kg)} × {som(x.price)} · {PAY[x.payment_type]}{x.cancelled ? ' · bekor' : ''}</small></span>
                <span className="toolbar"><b className="num">{som(x.total)}</b>{open && !x.cancelled && <button className="btn btn-ghost" style={{ minHeight: 30 }} onClick={() => del('sale', x.id)}>Bekor</button>}</span></div>
            ))}
            {s.harvests.length > 0 && <h4 className="bk-h">Hosil</h4>}
            {s.harvests.map((x) => (
              <div key={x.id} className={`row proj-line${x.cancelled ? ' off' : ''}`}><span>{dmy(x.harvested_on)} <small className="muted">{x.note}{x.cancelled ? ' · bekor' : ''}</small></span>
                <span className="toolbar"><b className="num">{kg(x.qty_kg)}</b>{open && !x.cancelled && <button className="btn btn-ghost" style={{ minHeight: 30 }} onClick={() => del('harvest', x.id)}>Bekor</button>}</span></div>
            ))}
            {s.costs.length > 0 && <h4 className="bk-h">Xarajatlar</h4>}
            {s.costs.map((x) => (
              <div key={x.id} className={`row proj-line${x.cancelled ? ' off' : ''}`}><span>{COST[x.kind]} <small className="muted">{dmy(x.spent_on)}{x.qty ? ` · ${x.qty} ${x.unit}` : ''}{x.note ? ` · ${x.note}` : ''}{x.cancelled ? ' · bekor' : ''}</small></span>
                <span className="toolbar"><b className="num">{som(x.amount)}</b>{open && !x.cancelled && <button className="btn btn-ghost" style={{ minHeight: 30 }} onClick={() => del('cost', x.id)}>Bekor</button>}</span></div>
            ))}
          </>
        )}
      </div>
    </div>
  );
}
