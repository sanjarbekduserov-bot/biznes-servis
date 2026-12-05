import { useState } from 'react';
import { Boxes, Plus, TrendingDown, Wallet, X } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api, post } from '../../shared/api/client';
import { useAuth } from '../../shared/auth';
import { som, somShort } from '../../shared/format';
import { Empty, Kpi } from '../../shared/ui/kit';

// Asosiy vositalar (029): ro'yxat, to'g'ri chiziqli eskirish (provodkalar avtomatik), sotish / hisobdan chiqarish.
type Cat = '0130' | '0150' | '0160' | '0170' | '0180';
interface Asset {
  id: string; number: number; name: string; category: Cat; inv_no: string; cost: number; salvage: number; acquired_on: string; useful_months: number;
  pay_method: string; location: string; employee_id: string | null; employee_name: string | null; note: string; status: 'active' | 'disposed';
  disposed_on: string | null; dispose_kind: 'sold' | 'written_off' | null; sale_price: number | null; accumulated: number; monthly: number; book_value: number;
}
interface AssetFull extends Asset { schedule: { k: number; day: string; amount: number; posted: boolean }[] }
interface Employee { id: string; name: string; status: string }

const CAT: Record<Cat, string> = { '0130': 'Bino, inshoot', '0150': 'Mashina, uskuna', '0160': 'Mebel, jihoz', '0170': 'Kompyuter, texnika', '0180': 'Transport' };
const PAY: Record<string, string> = { naqd: 'Naqd', otkazma: "O'tkazma (bank)", nasiya: 'Qarzga (ta\'minotchi)', boshlangich: "Ta'sischi hissasi / avvaldan bor" };
const dmy = (d: string) => d.slice(0, 10).split('-').reverse().join('.');
const num = (s: string) => Number(s.replace(/\s/g, '').replace(',', '.'));
const errText = (e: unknown) => (e instanceof ApiError ? e.message : "Aloqa yo'q");
const iso = () => new Date().toLocaleDateString('sv-SE');
const useInvalidate = () => {
  const qc = useQueryClient();
  return () => { for (const k of ['fa-list', 'fa-one', 'acc-turnover', 'acc-pnl', 'acc-balance', 'acc-journal', 'acc-accounts']) void qc.invalidateQueries({ queryKey: [k] }); };
};

export function AccAssets() {
  const write = useAuth((s) => s.can)('accounting.write');
  const [disposed, setDisposed] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [edit, setEdit] = useState<Asset | 'new' | null>(null);
  const list = useQuery({ queryKey: ['fa-list', disposed], queryFn: () => api<Asset[]>(`/v1/acc/assets${disposed ? '?disposed=1' : ''}`) });
  const rows = list.data ?? [];
  const sum = (f: (a: Asset) => number) => rows.reduce((s, a) => s + f(a), 0);
  return (
    <>
      {!disposed && (
        <div className="kpis2">
          <Kpi icon={Boxes} tone="info" label="Asosiy vositalar" value={list.data ? rows.length : '—'} hint={list.data ? `boshlang'ich qiymati ${somShort(sum((a) => a.cost))}` : undefined} />
          <Kpi icon={Wallet} tone="violet" label="Qoldiq qiymati" value={list.data ? somShort(sum((a) => a.book_value)) : '—'} hint="narx − to'plangan eskirish" />
          <Kpi icon={TrendingDown} tone="bad" label="Oylik eskirish" value={list.data ? somShort(sum((a) => (a.accumulated < a.cost - a.salvage ? a.monthly : 0))) : '—'} hint="ma'muriy xarajatga (9420)" />
        </div>
      )}
      <div className="toolbar" style={{ marginBottom: 12 }}>
        <button className="btn chip" aria-pressed={!disposed} onClick={() => setDisposed(false)}>Faol</button>
        <button className="btn chip" aria-pressed={disposed} onClick={() => setDisposed(true)}>Chiqarilgan</button>
        <span style={{ flex: 1 }} />
        {write && <button className="btn btn-primary" onClick={() => setEdit('new')}><Plus size={18} aria-hidden />Vosita</button>}
      </div>
      {list.data?.length === 0 && <Empty icon={Boxes} title={disposed ? "Chiqarilgan vosita yo'q" : "Asosiy vosita yo'q"}>Kassa apparati, peshtaxta, muzlatgich, kompyuter, mashina — narxi va foydalanish muddati bilan.</Empty>}
      {rows.length > 0 && (
        <div className="card table-wrap">
          <table className="table">
            <thead><tr><th>Vosita</th><th>Toifa</th><th className="num">Narx</th><th className="num">Eskirish</th><th className="num">Qoldiq qiymat</th><th>Olingan</th></tr></thead>
            <tbody>{rows.map((a) => (
              <tr key={a.id} className="acc-click" onClick={() => setOpen(a.id)}>
                <td><b>№{a.number} {a.name}</b>{a.inv_no && <small className="muted"> · inv. {a.inv_no}</small>}{a.location && <small className="muted"> · {a.location}</small>}</td>
                <td><small className="muted">{a.category} {CAT[a.category]}</small></td>
                <td className="num">{som(a.cost)}</td><td className="num">{som(a.accumulated)}</td><td className="num"><b>{som(a.book_value)}</b></td>
                <td className="num">{dmy(a.acquired_on)}{a.disposed_on && <small className="muted"> → {dmy(a.disposed_on)}</small>}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      <small className="muted acc-note">Eskirish to'g'ri chiziqli: (narx − tugatish qiymati) / oylar, olingan oydan keyingi oydan; har oy oxirida provodka Dt 9420 — Kt 02xx avtomatik.</small>
      {open && <AssetSheet id={open} onClose={() => setOpen(null)} onEdit={write ? (a) => { setOpen(null); setEdit(a); } : undefined} />}
      {edit && <EditSheet asset={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
    </>
  );
}

function AssetSheet({ id, onClose, onEdit }: { id: string; onClose: () => void; onEdit?: (a: Asset) => void }) {
  const refresh = useInvalidate();
  const q = useQuery({ queryKey: ['fa-one', id], queryFn: () => api<AssetFull>(`/v1/acc/assets/${id}`) });
  const [disp, setDisp] = useState({ open: false, day: iso(), kind: 'sold' as 'sold' | 'written_off', price: '', method: 'naqd' });
  const [error, setError] = useState('');
  const dispose = useMutation({
    mutationFn: () => post(`/v1/acc/assets/${id}/dispose`, { disposed_on: disp.day, kind: disp.kind,
      ...(disp.kind === 'sold' ? { sale_price: Math.round(num(disp.price)), sale_method: disp.method } : {}) }),
    onSuccess: () => { refresh(); setDisp({ ...disp, open: false }); }, onError: (e) => setError(errText(e)),
  });
  const a = q.data;
  return (
    <div className="sheet" onClick={onClose}>
      <div className="card order-sheet proj-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>{a ? `№${a.number} · ${a.name}` : '…'}</h2>
          <span className="toolbar">{onEdit && a && a.status === 'active' && <button className="btn btn-ghost" onClick={() => onEdit(a)}>Tahrirlash</button>}
            <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></span></div>
        {a && (
          <>
            <small className="muted">{[`${a.category} ${CAT[a.category]}`, a.inv_no && `inv. ${a.inv_no}`, a.location, a.employee_name && `mas'ul: ${a.employee_name}`,
              `olingan ${dmy(a.acquired_on)} (${PAY[a.pay_method]})`].filter(Boolean).join(' · ')}</small>
            <div className="proj-sum">
              <div><small>Narx</small><b className="num">{som(a.cost)}</b></div>
              <div><small>Eskirish / oy</small><b className="num">{som(a.monthly)}</b></div>
              <div><small>To'plangan eskirish</small><b className="num">{som(a.accumulated)}</b></div>
              <div><small>Qoldiq qiymat</small><b className="num">{som(a.book_value)}</b></div>
            </div>
            {a.status === 'disposed'
              ? <p className="muted" style={{ margin: 0 }}>{a.dispose_kind === 'sold' ? `Sotilgan ${dmy(a.disposed_on!)}: ${som(a.sale_price ?? 0)}` : `Hisobdan chiqarilgan ${dmy(a.disposed_on!)}`}</p>
              : onEdit && !disp.open && <div className="cats"><button className="btn" onClick={() => setDisp({ ...disp, open: true })}>Sotish / hisobdan chiqarish</button></div>}
            {disp.open && (
              <form className="proj-costform" onSubmit={(e) => { e.preventDefault(); dispose.mutate(); }}>
                <div className="cats">
                  <button type="button" className="btn chip" aria-pressed={disp.kind === 'sold'} onClick={() => setDisp({ ...disp, kind: 'sold' })}>Sotildi</button>
                  <button type="button" className="btn chip" aria-pressed={disp.kind === 'written_off'} onClick={() => setDisp({ ...disp, kind: 'written_off' })}>Hisobdan chiqarildi (buzildi, yo'qoldi)</button>
                </div>
                <div className="proj-add">
                  <input type="date" className="input" style={{ maxWidth: 170 }} value={disp.day} max={iso()} onChange={(e) => setDisp({ ...disp, day: e.target.value })} aria-label="Sana" />
                  {disp.kind === 'sold' && <>
                    <input className="input num" inputMode="numeric" style={{ maxWidth: 170 }} placeholder="Sotuv narxi" value={disp.price} onChange={(e) => setDisp({ ...disp, price: e.target.value })} aria-label="Sotuv narxi" />
                    <select className="input" style={{ maxWidth: 150 }} value={disp.method} onChange={(e) => setDisp({ ...disp, method: e.target.value })} aria-label="To'lov usuli">
                      <option value="naqd">Naqd</option><option value="otkazma">O'tkazma</option></select>
                  </>}
                  <button className="btn btn-primary" disabled={dispose.isPending || (disp.kind === 'sold' && !(num(disp.price) > 0))}>Tasdiqlash</button>
                </div>
                <small className="muted">Qoldiq qiymat ({som(a.book_value)}) boshqa xarajatga (9430){disp.kind === 'sold' ? ", sotuv tushumi boshqa daromadga (9390)" : ''} yoziladi.</small>
              </form>
            )}
            {error && <p className="error" role="alert">{error}</p>}
            <details><summary className="muted">Eskirish jadvali ({a.useful_months} oy)</summary>
              <div className="table-wrap"><table className="table">
                <thead><tr><th>Oy</th><th>Sana</th><th className="num">Summa</th><th /></tr></thead>
                <tbody>{a.schedule.map((s) => (
                  <tr key={s.k} className={s.posted ? '' : 'muted'}><td className="num">{s.k}</td><td className="num">{dmy(s.day)}</td><td className="num">{som(s.amount)}</td>
                    <td><small className="muted">{s.posted ? 'provodka qilingan' : 'kelgusida'}</small></td></tr>
                ))}</tbody>
              </table></div>
            </details>
          </>
        )}
      </div>
    </div>
  );
}

function EditSheet({ asset, onClose }: { asset: Asset | null; onClose: () => void }) {
  const refresh = useInvalidate();
  const staff = useQuery({ queryKey: ['employees', false], queryFn: () => api<Employee[]>('/v1/employees').catch(() => []) });
  const [f, setF] = useState({
    name: asset?.name ?? '', category: asset?.category ?? '0160' as Cat, inv_no: asset?.inv_no ?? '', cost: asset ? String(asset.cost) : '',
    salvage: asset ? String(asset.salvage || '') : '', acquired_on: asset?.acquired_on ?? iso(), years: asset ? String(asset.useful_months / 12) : '5',
    pay_method: asset?.pay_method ?? 'otkazma', location: asset?.location ?? '', employee_id: asset?.employee_id ?? '', note: asset?.note ?? '',
  });
  const [error, setError] = useState('');
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const months = Math.round(num(f.years) * 12);
  const save = useMutation({
    mutationFn: () => {
      const money = { category: f.category, cost: Math.round(num(f.cost)), salvage: Math.round(num(f.salvage) || 0), acquired_on: f.acquired_on, useful_months: months, pay_method: f.pay_method };
      const changedMoney = !asset || asset.category !== money.category || asset.cost !== money.cost || asset.salvage !== money.salvage
        || asset.acquired_on !== money.acquired_on || asset.useful_months !== money.useful_months || asset.pay_method !== money.pay_method;
      const body = { name: f.name.trim(), inv_no: f.inv_no.trim(), location: f.location.trim(), employee_id: f.employee_id || null, note: f.note.trim(), ...(changedMoney ? money : {}) };
      return asset ? api(`/v1/acc/assets/${asset.id}`, { method: 'PATCH', body: JSON.stringify(body) }) : post('/v1/acc/assets', body);
    },
    onSuccess: () => { refresh(); onClose(); }, onError: (e) => setError(errText(e)),
  });
  const valid = f.name.trim() && num(f.cost) > 0 && months >= 1 && months <= 600 && (num(f.salvage) || 0) < num(f.cost);
  return (
    <div className="sheet" onClick={onClose}>
      <form className="card order-sheet" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>{asset ? `№${asset.number}: tahrirlash` : 'Yangi asosiy vosita'}</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        <div className="field"><label htmlFor="fn">Nomi</label><input id="fn" className="input" required placeholder="Muzlatgich vitrina Samsung" value={f.name} onChange={set('name')} /></div>
        <div className="field"><span>Toifa</span><div className="cats">{(Object.keys(CAT) as Cat[]).map((k) => (
          <button key={k} type="button" className="btn chip" aria-pressed={f.category === k} onClick={() => setF({ ...f, category: k })}>{CAT[k]}</button>
        ))}</div></div>
        <div className="svc-two">
          <div className="field"><label htmlFor="fc">Narxi, so'm</label><input id="fc" className="input num" inputMode="numeric" value={f.cost} onChange={set('cost')} /></div>
          <div className="field"><label htmlFor="fy">Foydalanish muddati, yil</label><input id="fy" className="input num" inputMode="decimal" value={f.years} onChange={set('years')} />
            {months > 0 && num(f.cost) > 0 && <small className="muted">{months} oy · oyiga {som(Math.round((num(f.cost) - (num(f.salvage) || 0)) / months))}</small>}</div>
        </div>
        <div className="svc-two">
          <div className="field"><label htmlFor="fd">Olingan sana</label><input id="fd" type="date" className="input" max={iso()} value={f.acquired_on} onChange={set('acquired_on')} /></div>
          <div className="field"><label htmlFor="fs">Tugatish qiymati (ixtiyoriy)</label><input id="fs" className="input num" inputMode="numeric" placeholder="0" value={f.salvage} onChange={set('salvage')} /></div>
        </div>
        <div className="field"><label htmlFor="fp">Qanday olingan</label>
          <select id="fp" className="input" value={f.pay_method} onChange={set('pay_method')}>{Object.entries(PAY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
        <div className="svc-two">
          <div className="field"><label htmlFor="fl">Joyi</label><input id="fl" className="input" placeholder="Do'kon, 1-zal" value={f.location} onChange={set('location')} /></div>
          <div className="field"><label htmlFor="fi">Inventar raqami</label><input id="fi" className="input" value={f.inv_no} onChange={set('inv_no')} /></div>
        </div>
        {(staff.data?.length ?? 0) > 0 && (
          <div className="field"><label htmlFor="fe">Mas'ul xodim</label>
            <select id="fe" className="input" value={f.employee_id} onChange={set('employee_id')}><option value="">— yo'q —</option>
              {staff.data!.filter((e) => e.status === 'active').map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select></div>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn btn-primary" style={{ width: '100%' }} disabled={save.isPending || !valid}>{save.isPending ? 'Saqlanmoqda…' : 'Saqlash'}</button>
      </form>
    </div>
  );
}
