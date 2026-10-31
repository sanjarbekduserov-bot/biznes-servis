import { useEffect, useState } from 'react';
import { AlarmClock, Gem, HandCoins, Plus, Search, Tag, X } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api, post } from '../../shared/api/client';
import { som, somShort } from '../../shared/format';
import { useTenant } from '../../shared/tenant';
import { Empty, Kpi } from '../../shared/ui/kit';

// Lombard (045): garovlar (muddati yaqinlashgan yuqorida), foiz to'lab uzaytirish, qaytarib olish, muddati o'tganini olish va sotish.
type Status = 'active' | 'redeemed' | 'forfeited' | 'sold';
type Category = 'oltin' | 'telefon' | 'texnika' | 'avto' | 'boshqa';
interface Loan { id: string; number: number; customer_name: string; phone: string; passport: string; item: string; category: Category; weight_g: number | null; appraised: number; amount: number;
  rate_pct: number; term_days: number; issued_on: string; interest_from: string; status: Status; sold_price: number | null; closed_on: string | null; due_on: string; interest: number }
interface LoanFull extends Loan { note: string; payments: { id: string; kind: 'foiz' | 'qaytarish'; principal: number; interest: number; payment_type: string; paid_on: string; cancelled: boolean }[] }
interface Stats { active: number; portfolio: number; accrued: number; overdue: number; for_sale: number; interest_month: number }

const STATUS: Record<Status, string> = { active: 'Garovda', redeemed: 'Qaytarib olindi', forfeited: "Lombardga o'tdi", sold: 'Sotildi' };
const CAT: Record<Category, string> = { oltin: 'Oltin', telefon: 'Telefon', texnika: 'Texnika', avto: 'Avtomobil', boshqa: 'Boshqa' };
const PAY: Record<string, string> = { naqd: 'Naqd', karta: 'Karta', click_payme: 'Click/Payme', otkazma: "O'tkazma" };
const num = (s: string) => Number(s.replace(/\s/g, '').replace(',', '.'));
let TZ = 'Asia/Tashkent';
const todayIso = () => new Date().toLocaleDateString('sv-SE', { timeZone: TZ });
const dmy = (d: string) => d.slice(0, 10).split('-').reverse().join('.');
const errText = (e: unknown) => (e instanceof ApiError ? e.message : "Aloqa yo'q");
const useInvalidate = () => {
  const qc = useQueryClient();
  return () => { for (const k of ['pw-stats', 'pw-loans', 'pw-loan']) void qc.invalidateQueries({ queryKey: [k] }); };
};

export function Pawn() {
  TZ = useTenant().data?.timezone ?? 'Asia/Tashkent';
  const [status, setStatus] = useState<'active' | 'forfeited' | 'closed'>('active');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [create, setCreate] = useState(false);
  const s = useQuery({ queryKey: ['pw-stats'], queryFn: () => api<Stats>('/v1/pw/stats') }).data;
  const list = useQuery({ queryKey: ['pw-loans', status, q.trim()], queryFn: () => api<Loan[]>(`/v1/pw/loans?${new URLSearchParams({ status, ...(q.trim() ? { q: q.trim() } : {}) })}`) });
  const today = todayIso();
  return (
    <>
      <div className="kpis2">
        <Kpi icon={Gem} tone="info" label="Garovdagi qarzlar" value={s ? somShort(s.portfolio) : '—'} hint={s ? `${s.active} ta garov` : undefined} />
        <Kpi icon={HandCoins} tone="ok" label="Hisoblangan foiz" value={s ? somShort(s.accrued) : '—'} hint={s ? `shu oy olindi ${somShort(s.interest_month)}` : undefined} />
        <Kpi icon={AlarmClock} tone={s?.overdue ? 'bad' : 'ok'} label="Muddati o'tgan" value={s?.overdue ?? '—'} onClick={() => setStatus('active')} />
        <Kpi icon={Tag} tone="violet" label="Sotuvga" value={s?.for_sale ?? '—'} hint="lombardga o'tgan" onClick={() => setStatus('forfeited')} />
      </div>
      <div className="toolbar" style={{ marginBottom: 8 }}>
        <label className="search" style={{ flex: 1, minWidth: 220, display: 'flex' }}><Search size={17} aria-hidden />
          <input className="input" placeholder="Ism, telefon, pasport yoki chipta raqami" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Qidirish" /></label>
        {(['active', 'forfeited', 'closed'] as const).map((k) => <button key={k} className="btn chip" aria-pressed={status === k} onClick={() => setStatus(k)}>{k === 'active' ? 'Garovda' : k === 'forfeited' ? 'Sotuvga' : 'Yopilgan'}</button>)}
        <button className="btn btn-primary" onClick={() => setCreate(true)}><Plus size={18} aria-hidden />Garov</button>
      </div>
      {list.data?.length === 0 && <Empty icon={Gem} title="Garov yo'q">"Garov" tugmasi: mijoz pasporti, buyum, baho, qarz summasi va foiz.</Empty>}
      {list.data?.map((l) => {
        const late = l.status === 'active' && l.due_on < today;
        return (
          <button key={l.id} className={`card hd-row${late ? ' late' : ''}`} onClick={() => setOpen(l.id)}>
            <span className="row"><b>№{l.number} · {l.item}</b><b className={`num ${late ? 'error' : ''}`}>{som(l.amount)}</b></span>
            <small>{l.customer_name} · {l.phone} · {CAT[l.category]}{l.weight_g ? ` · ${l.weight_g} g` : ''}</small>
            <small className="muted">{l.status === 'active' ? `${l.rate_pct}% oyiga · foiz ${som(l.interest)} · muddat ${dmy(l.due_on)}${late ? ' — o\'tgan' : ''}` : `${STATUS[l.status]}${l.closed_on ? ` · ${dmy(l.closed_on)}` : ''}${l.sold_price ? ` · ${som(l.sold_price)}` : ''}`}</small>
          </button>
        );
      })}
      {open && <LoanSheet id={open} onClose={() => setOpen(null)} />}
      {create && <LoanCreate onClose={() => setCreate(false)} onSaved={(id) => { setCreate(false); setOpen(id); }} />}
    </>
  );
}

function LoanSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const refresh = useInvalidate();
  const q = useQuery({ queryKey: ['pw-loan', id], queryFn: () => api<LoanFull>(`/v1/pw/loans/${id}`) });
  const l = q.data;
  const [pay, setPay] = useState('naqd');
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [price, setPrice] = useState('');
  const [msg, setMsg] = useState('');
  useEffect(() => { setKey(crypto.randomUUID()); }, [pay]);
  useEffect(() => { if (l && !price) setPrice(String(l.appraised)); }, [l?.appraised]);   // eslint-disable-line react-hooks/exhaustive-deps
  const payM = useMutation({ mutationFn: (kind: 'foiz' | 'qaytarish') => post(`/v1/pw/loans/${id}/payments`, { kind, payment_type: pay }, key),
    onSuccess: () => { setKey(crypto.randomUUID()); setMsg(''); refresh(); }, onError: (e) => setMsg(errText(e)) });
  const forfeit = useMutation({ mutationFn: () => post(`/v1/pw/loans/${id}/forfeit`, {}), onSuccess: refresh, onError: (e) => setMsg(errText(e)) });
  const sell = useMutation({ mutationFn: () => post(`/v1/pw/loans/${id}/sell`, { price: Math.round(num(price)), payment_type: pay }), onSuccess: refresh, onError: (e) => setMsg(errText(e)) });
  const cancelPay = useMutation({ mutationFn: (pid: string) => post(`/v1/pw/payments/${pid}/cancel`, {}), onSuccess: refresh, onError: (e) => setMsg(errText(e)) });
  const late = l && l.status === 'active' && l.due_on < todayIso();
  const pays = <div className="pays">{Object.entries(PAY).map(([k, v]) => <button key={k} type="button" className="btn chip" aria-pressed={pay === k} onClick={() => setPay(k)}>{v}</button>)}</div>;
  return (
    <div className="sheet" onClick={onClose}>
      <div className="card order-sheet proj-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>{l ? `Chipta №${l.number}` : '…'}</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        {l && (
          <>
            <small className="muted" style={{ display: 'block' }}>{STATUS[l.status]} · {l.customer_name} · {l.passport} · <a href={`tel:${l.phone}`}>{l.phone}</a></small>
            <div className="hd-comment"><small className="muted">Garov</small><span>{l.item}</span>
              <small className="muted">{CAT[l.category]}{l.weight_g ? ` · ${l.weight_g} g` : ''} · baho {som(l.appraised)} · berilgan {dmy(l.issued_on)}</small></div>
            <div className="proj-sum">
              <div><small>Qarz</small><b className="num">{som(l.amount)}</b></div>
              <div><small>Foiz ({l.rate_pct}% oyiga)</small><b className="num">{som(l.status === 'active' ? l.interest : 0)}</b></div>
              <div><small>Muddat</small><b className={`num ${late ? 'error' : ''}`}>{dmy(l.due_on)}</b></div>
            </div>
            {l.status === 'active' && (
              <div className="proj-costform">
                {pays}
                <div className="cats">
                  <button className="btn" disabled={payM.isPending} onClick={() => payM.mutate('foiz')}>Foizni to'lab uzaytirish: {som(l.interest)}</button>
                  <button className="btn btn-success" disabled={payM.isPending} onClick={() => payM.mutate('qaytarish')}>Qaytarib olish: {som(l.amount + l.interest)}</button>
                </div>
                {late && <button className="btn btn-ghost" onClick={() => { if (confirm("Garov lombardga o'tkazilsinmi? Mijoz qaytarib ololmaydi.")) forfeit.mutate(); }}>Muddat o'tdi — lombardga o'tkazish</button>}
              </div>
            )}
            {l.status === 'forfeited' && (
              <form className="proj-costform" onSubmit={(e) => { e.preventDefault(); sell.mutate(); }}>
                <b>Sotish</b>{pays}
                <div className="proj-add">
                  <input className="input num" inputMode="numeric" style={{ maxWidth: 180 }} value={price} onChange={(e) => setPrice(e.target.value)} aria-label="Sotish narxi" />
                  <small className={num(price) < l.amount ? 'error' : 'muted'}>{num(price) >= l.amount ? `foyda ${som(num(price) - l.amount)}` : `zarar ${som(l.amount - num(price))}`}</small>
                  <button className="btn btn-success" disabled={sell.isPending || !(num(price) > 0)}>Sotildi</button>
                </div>
              </form>
            )}
            {msg && <p className="error" role="alert">{msg}</p>}
            {l.payments.length > 0 && <h4 className="bk-h">To'lovlar</h4>}
            {l.payments.map((p, i) => (
              <div key={p.id} className={`row proj-line${p.cancelled ? ' off' : ''}`}>
                <span>{p.kind === 'foiz' ? 'Foiz (uzaytirish)' : 'Qaytarib olish'} <small className="muted">{dmy(p.paid_on)} · {PAY[p.payment_type]}{p.cancelled ? ' · bekor' : ''}</small></span>
                <span className="toolbar"><b className="num">{som(p.principal + p.interest)}</b>
                  {!p.cancelled && i === l.payments.findIndex((x) => !x.cancelled) && ['active', 'redeemed'].includes(l.status) &&
                    <button className="btn btn-ghost" style={{ minHeight: 30 }} onClick={() => { if (confirm("To'lov bekor qilinsinmi?")) cancelPay.mutate(p.id); }}>Bekor</button>}</span></div>
            ))}
          </>
        )}
      </div>
    </div>
  );
}

function LoanCreate({ onClose, onSaved }: { onClose: () => void; onSaved: (id: string) => void }) {
  const refresh = useInvalidate();
  const [f, setF] = useState({ customer_name: '', phone: '+998', passport: '', item: '', category: 'oltin' as Category, weight_g: '', appraised: '', amount: '', rate_pct: '6', term_days: '30', issue_method: 'naqd' });
  const [error, setError] = useState('');
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const daily = Math.round((num(f.amount) || 0) * (num(f.rate_pct) || 0) / 100 / 30);
  const save = useMutation({
    mutationFn: () => post<{ id: string }>('/v1/pw/loans', { customer_name: f.customer_name.trim(), phone: f.phone, passport: f.passport.trim().toUpperCase(), item: f.item.trim(),
      category: f.category, appraised: Math.round(num(f.appraised)), amount: Math.round(num(f.amount)), rate_pct: num(f.rate_pct), term_days: Math.round(num(f.term_days) || 30),
      issue_method: f.issue_method, ...(num(f.weight_g) > 0 ? { weight_g: num(f.weight_g) } : {}) }),
    onSuccess: (r) => { refresh(); onSaved(r.id); }, onError: (e) => setError(errText(e)),
  });
  return (
    <div className="sheet" onClick={onClose}>
      <form className="card order-sheet" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>Yangi garov</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        <div className="svc-two">
          <div className="field"><label htmlFor="pwn">Mijoz F.I.Sh.</label><input id="pwn" className="input" value={f.customer_name} onChange={set('customer_name')} /></div>
          <div className="field"><label htmlFor="pwp">Telefon</label><input id="pwp" className="input num" inputMode="tel" value={f.phone} onChange={set('phone')} /></div>
        </div>
        <div className="field"><label htmlFor="pwps">Pasport (majburiy)</label><input id="pwps" className="input num" style={{ maxWidth: 180 }} placeholder="AA1234567" value={f.passport} onChange={set('passport')} /></div>
        <div className="cats">{(Object.keys(CAT) as Category[]).map((k) => <button key={k} type="button" className="btn chip" aria-pressed={f.category === k} onClick={() => setF({ ...f, category: k })}>{CAT[k]}</button>)}</div>
        <div className="svc-two">
          <div className="field"><label htmlFor="pwi">Buyum</label><input id="pwi" className="input" placeholder="Oltin uzuk 585 proba" value={f.item} onChange={set('item')} /></div>
          <div className="field"><label htmlFor="pww">Og'irligi, g</label><input id="pww" className="input num" inputMode="decimal" value={f.weight_g} onChange={set('weight_g')} /></div>
        </div>
        <div className="svc-two">
          <div className="field"><label htmlFor="pwa">Baho, so'm</label><input id="pwa" className="input num" inputMode="numeric" value={f.appraised} onChange={set('appraised')} /></div>
          <div className="field"><label htmlFor="pwam">Beriladigan qarz</label><input id="pwam" className="input num" inputMode="numeric" value={f.amount} onChange={set('amount')} /></div>
        </div>
        <div className="svc-two">
          <div className="field"><label htmlFor="pwr">Foiz, oyiga %</label><input id="pwr" className="input num" inputMode="decimal" value={f.rate_pct} onChange={set('rate_pct')} /></div>
          <div className="field"><label htmlFor="pwt">Muddat, kun</label><input id="pwt" className="input num" inputMode="numeric" value={f.term_days} onChange={set('term_days')} /></div>
        </div>
        <div className="pays">{Object.entries(PAY).map(([k, v]) => <button key={k} type="button" className="btn chip" aria-pressed={f.issue_method === k} onClick={() => setF({ ...f, issue_method: k })}>{v}</button>)}</div>
        <small className="muted">Kuniga foiz: {som(daily)} · {Math.round(num(f.term_days) || 30)} kunda {som(daily * (Math.round(num(f.term_days) || 30)))}</small>
        {num(f.amount) > num(f.appraised) && <p className="error">Qarz bahodan oshmasin</p>}
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn btn-primary" style={{ width: '100%' }} disabled={save.isPending || !f.customer_name.trim() || !/^\+998\d{9}$/.test(f.phone) || !/^[A-Za-z]{2}\d{7}$/.test(f.passport.trim())
          || !f.item.trim() || !(num(f.amount) > 0) || num(f.amount) > num(f.appraised) || !(num(f.rate_pct) > 0)}>{save.isPending ? 'Saqlanmoqda…' : 'Qarz berish'}</button>
      </form>
    </div>
  );
}
