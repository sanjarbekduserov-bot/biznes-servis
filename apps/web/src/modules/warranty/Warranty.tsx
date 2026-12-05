import { useEffect, useState } from 'react';
import { Barcode, Search, ShieldCheck, ShoppingCart, Smartphone, Wrench, X } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api, post } from '../../shared/api/client';
import { useAuth } from '../../shared/auth';
import { som } from '../../shared/format';
import { useTenant } from '../../shared/tenant';
import { Empty, Kpi, Tabs } from '../../shared/ui/kit';

// IMEI va kafolat (039): seriya raqami bo'yicha qidiruv, IMEI bilan sotish (kassa sotuvi), kafolat murojaatlari, ro'yxatga olish.
type UStatus = 'in_stock' | 'sold' | 'defective';
type CStatus = 'received' | 'in_repair' | 'ready' | 'closed';
type Outcome = 'repaired' | 'replaced' | 'rejected';
interface Unit { id: string; serial: string; status: UStatus; warranty_months: number; received_on: string; sold_on: string | null; price: number | null; customer_name: string; customer_phone: string | null; note: string; warranty_until: string | null; product_id: string; product: string; open_claim: boolean }
interface Claim { id: string; number: number; complaint: string; in_warranty: boolean; status: CStatus; outcome: Outcome | null; resolution: string; cost: number; created_at: string; closed_at: string | null; new_serial: string | null }
interface UnitFull extends Unit { in_warranty: boolean | null; claims: (Claim & { payment_type: string | null })[] }
interface ClaimRow extends Claim { unit_id: string; serial: string; customer_name: string; customer_phone: string | null; product: string }
interface Product { id: string; name: string; code: string | null; sell_price: number; stock: number; serials: number }
interface Stats { in_stock: number; sold_month: number; under_warranty: number; open_claims: number; defective: number }

const USTATUS: Record<UStatus, string> = { in_stock: 'Omborda', sold: 'Sotilgan', defective: 'Nuqsonli' };
const UBADGE: Record<UStatus, string> = { in_stock: 'badge-ok', sold: '', defective: 'badge-bad' };
const CSTATUS: Record<CStatus, string> = { received: 'Qabul qilindi', in_repair: "Ta'mirda", ready: 'Tayyor', closed: 'Topshirildi' };
const OUTCOME: Record<Outcome, string> = { repaired: "Ta'mirlandi", replaced: 'Almashtirildi', rejected: 'Rad etildi' };
const PAY: Record<string, string> = { naqd: 'Naqd', karta: 'Karta', click_payme: 'Click/Payme' };
const num = (s: string) => Number(s.replace(/\s/g, '').replace(',', '.'));
let TZ = 'Asia/Tashkent';
const todayIso = () => new Date().toLocaleDateString('sv-SE', { timeZone: TZ });
const dmy = (d: string) => d.slice(0, 10).split('-').reverse().join('.');
const errText = (e: unknown) => (e instanceof ApiError ? e.message : "Aloqa yo'q");
const useInvalidate = () => {
  const qc = useQueryClient();
  return () => { for (const k of ['sn-stats', 'sn-units', 'sn-unit', 'sn-products', 'wc-claims']) void qc.invalidateQueries({ queryKey: [k] }); };
};

export function Warranty() {
  TZ = useTenant().data?.timezone ?? 'Asia/Tashkent';
  const can = useAuth((s) => s.can);
  const manage = can('warranty.manage');
  const [tab, setTab] = useState<'search' | 'sell' | 'claims' | 'receive'>('search');
  const s = useQuery({ queryKey: ['sn-stats'], queryFn: () => api<Stats>('/v1/sn/stats') }).data;
  return (
    <>
      <div className="kpis2">
        <Kpi icon={Smartphone} tone="info" label="Omborda (IMEI)" value={s?.in_stock ?? '—'} hint={s?.defective ? `${s.defective} ta nuqsonli` : undefined} />
        <Kpi icon={ShoppingCart} tone="ok" label="Shu oy sotildi" value={s?.sold_month ?? '—'} />
        <Kpi icon={ShieldCheck} tone="violet" label="Kafolatda" value={s?.under_warranty ?? '—'} hint="muddati tugamagan" />
        <Kpi icon={Wrench} tone={s?.open_claims ? 'bad' : 'ok'} label="Ochiq murojaatlar" value={s?.open_claims ?? '—'} onClick={() => setTab('claims')} />
      </div>
      <div className="toolbar" style={{ marginBottom: 12 }}>
        <Tabs value={tab} onChange={setTab} items={[{ id: 'search', label: 'Qidiruv' }, ...(can('sale.create') ? [{ id: 'sell' as const, label: 'IMEI bilan sotish' }] : []),
          { id: 'claims', label: 'Kafolat murojaatlari' }, ...(manage ? [{ id: 'receive' as const, label: "Ro'yxatga olish" }] : [])]} />
      </div>
      {tab === 'search' && <SearchTab manage={manage} />}
      {tab === 'sell' && <SellTab />}
      {tab === 'claims' && <Claims />}
      {tab === 'receive' && <Receive />}
    </>
  );
}

function SearchTab({ manage }: { manage: boolean }) {
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<UStatus | ''>('');
  const [open, setOpen] = useState<string | null>(null);
  const list = useQuery({ queryKey: ['sn-units', q.trim(), status],
    queryFn: () => api<Unit[]>(`/v1/sn/units?${new URLSearchParams({ ...(q.trim() ? { q: q.trim() } : {}), ...(status ? { status } : {}) })}`) });
  return (
    <>
      <div className="toolbar" style={{ marginBottom: 8 }}>
        <label className="search" style={{ flex: 1, minWidth: 220, display: 'flex' }}><Search size={17} aria-hidden />
          <input className="input" placeholder="IMEI (oxirgi raqamlari ham), tovar yoki mijoz telefoni" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Qidirish" /></label>
        {(['', 'in_stock', 'sold', 'defective'] as const).map((s) => <button key={s} className="btn chip" aria-pressed={status === s} onClick={() => setStatus(s)}>{s ? USTATUS[s] : 'Hammasi'}</button>)}
      </div>
      {list.data?.length === 0 && <Empty icon={Barcode} title="Topilmadi">IMEI hali ro'yxatga olinmagan bo'lsa — "Ro'yxatga olish" bo'limi.</Empty>}
      {list.data?.map((u) => <UnitRow key={u.id} u={u} onOpen={() => setOpen(u.id)} />)}
      {open && <UnitSheet id={open} manage={manage} onClose={() => setOpen(null)} />}
    </>
  );
}

function UnitRow({ u, onOpen }: { u: Unit; onOpen: () => void }) {
  const expired = u.warranty_until !== null && u.warranty_until < todayIso();
  return (
    <button className={`card hd-row${u.open_claim ? ' late' : ''}`} onClick={onOpen}>
      <span className="row"><b className="num">{u.serial}</b><span className={`badge ${UBADGE[u.status]}`}>{USTATUS[u.status]}</span></span>
      <small>{u.product}</small>
      <small className="muted">{u.status === 'sold' && u.sold_on
        ? `${u.customer_name || 'mijoz'}${u.customer_phone ? ` · ${u.customer_phone}` : ''} · ${dmy(u.sold_on)} · kafolat ${u.warranty_until ? dmy(u.warranty_until) : '—'} gacha${expired ? ' (tugagan)' : ''}`
        : `kirim ${dmy(u.received_on)} · kafolat ${u.warranty_months} oy`}{u.open_claim ? ' · ochiq murojaat' : ''}</small>
    </button>
  );
}

function UnitSheet({ id, manage, onClose }: { id: string; manage: boolean; onClose: () => void }) {
  const refresh = useInvalidate();
  const q = useQuery({ queryKey: ['sn-unit', id], queryFn: () => api<UnitFull>(`/v1/sn/units/${id}`) });
  const [complaint, setComplaint] = useState('');
  const [msg, setMsg] = useState('');
  const u = q.data;
  const claim = useMutation({ mutationFn: () => post('/v1/wc/claims', { serial: u!.serial, complaint: complaint.trim() }), onSuccess: () => { setComplaint(''); setMsg('Murojaat qabul qilindi'); refresh(); }, onError: (e) => setMsg(errText(e)) });
  const setStatus = useMutation({ mutationFn: (s: 'in_stock' | 'defective') => post(`/v1/sn/units/${id}/status`, { status: s }), onSuccess: refresh, onError: (e) => setMsg(errText(e)) });
  return (
    <div className="sheet" onClick={onClose}>
      <div className="card order-sheet proj-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="row"><h2 className="num" style={{ margin: 0, fontSize: 18 }}>{u?.serial ?? '…'}</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        {u && (
          <>
            <small className="muted">{u.product} · {USTATUS[u.status]} · kirim {dmy(u.received_on)}{u.note ? ` · ${u.note}` : ''}</small>
            {u.status === 'sold' && u.sold_on && (
              <>
                <div className="proj-sum">
                  <div><small>Mijoz</small><b>{u.customer_name || '—'}</b></div>
                  <div><small>Sotilgan</small><b className="num">{dmy(u.sold_on)}</b></div>
                  <div><small>Kafolat</small><b className={`num ${u.in_warranty ? '' : 'error'}`}>{u.warranty_until ? dmy(u.warranty_until) : '—'}</b></div>
                </div>
                <span className={`badge ${u.in_warranty ? 'badge-ok' : 'badge-bad'}`} style={{ display: 'table', marginTop: 4 }}>{u.in_warranty ? 'Kafolat amalda' : 'Kafolat tugagan — ta\'mir pullik'}</span>
                {u.customer_phone && <small><a href={`tel:${u.customer_phone}`}>{u.customer_phone}</a>{u.price ? <span className="muted"> · {som(u.price)}</span> : null}</small>}
                {!u.claims.some((c) => c.status !== 'closed') && (
                  <form className="proj-costform" onSubmit={(e) => { e.preventDefault(); claim.mutate(); }}>
                    <b><Wrench size={16} aria-hidden /> Kafolat murojaati</b>
                    <textarea className="input" rows={2} placeholder="Nosozlik: ekran o'chib qoladi" value={complaint} onChange={(e) => setComplaint(e.target.value)} aria-label="Nosozlik" />
                    <button className="btn btn-primary" disabled={claim.isPending || !complaint.trim()}>Qabul qilish</button>
                  </form>
                )}
              </>
            )}
            {manage && u.status !== 'sold' && (
              <div className="cats">{u.status === 'in_stock'
                ? <button className="btn btn-ghost" onClick={() => { if (confirm('Nuqsonli deb belgilansinmi? (sotib bo\'lmaydi)')) setStatus.mutate('defective'); }}>Nuqsonli deb belgilash</button>
                : <button className="btn btn-ghost" onClick={() => setStatus.mutate('in_stock')}>Omborga qaytarish</button>}</div>
            )}
            {msg && <p className="muted" role="status">{msg}</p>}
            {u.claims.length > 0 && <h4 className="bk-h">Murojaatlar tarixi</h4>}
            {u.claims.map((c) => (
              <div key={c.id} className="hd-comment"><small className="muted">№{c.number} · {dmy(c.created_at)} · {CSTATUS[c.status]}{c.outcome ? ` · ${OUTCOME[c.outcome]}` : ''}{c.in_warranty ? ' · kafolatda' : ''}{c.cost ? ` · ${som(c.cost)}` : ''}</small>
                <span>{c.complaint}{c.resolution ? <small className="muted"> → {c.resolution}</small> : null}{c.new_serial ? <small className="muted"> (yangi: {c.new_serial})</small> : null}</span></div>
            ))}
          </>
        )}
      </div>
    </div>
  );
}

function SellTab() {
  const refresh = useInvalidate();
  const [scan, setScan] = useState('');
  const [items, setItems] = useState<Unit[]>([]);
  const [cust, setCust] = useState({ name: '', phone: '+998' });
  const [pay, setPay] = useState('naqd');
  const [msg, setMsg] = useState('');
  const [done, setDone] = useState('');
  const [key, setKey] = useState(() => crypto.randomUUID());
  useEffect(() => { setKey(crypto.randomUUID()); }, [items, cust, pay]);
  const add = async () => {
    const s = scan.trim().toUpperCase();
    if (!s) return;
    setMsg(''); setDone('');
    if (items.some((i) => i.serial === s)) { setScan(''); return; }
    try {
      const found = (await api<Unit[]>(`/v1/sn/units?${new URLSearchParams({ q: s, status: 'in_stock' })}`)).filter((u) => u.serial === s || u.serial.endsWith(s));
      if (found.length === 1) { setItems([...items, found[0]!]); setScan(''); } else setMsg(found.length ? `${found.length} ta mos keldi — to'liq raqamni yozing` : 'Omborda bunday IMEI yo\'q');
    } catch (e) { setMsg(errText(e)); }
  };
  const products = useQuery({ queryKey: ['sn-products', ''], enabled: items.length > 0, queryFn: () => api<Product[]>('/v1/sn/products') });
  const priceOf = (pid: string) => products.data?.find((p) => p.id === pid)?.sell_price;
  const phoneOk = /^\+998\d{9}$/.test(cust.phone);
  const sell = useMutation({
    mutationFn: () => post<{ total: number }>('/v1/sn/sell', { serials: items.map((i) => i.serial), payment_type: pay,
      ...(cust.name.trim() || phoneOk ? { customer: { ...(cust.name.trim() ? { name: cust.name.trim() } : {}), ...(phoneOk ? { phone: cust.phone } : {}) } } : {}) }, key),
    onSuccess: (r) => { setDone(`Sotildi: ${som(r.total)}. Kafolat mijoz telefoni bilan ham topiladi.`); setItems([]); setCust({ name: '', phone: '+998' }); refresh(); },
    onError: (e) => setMsg(errText(e)),
  });
  const total = items.reduce((s, i) => s + (priceOf(i.product_id) ?? 0), 0);
  return (
    <div className="card acc-newacc">
      <b>IMEI'ni skanerlang yoki yozing</b>
      <form className="proj-add" onSubmit={(e) => { e.preventDefault(); void add(); }}>
        <input className="input num" autoFocus placeholder="356000000000011" value={scan} onChange={(e) => setScan(e.target.value)} aria-label="IMEI" />
        <button className="btn">Qo'shish</button>
      </form>
      {items.map((i) => (
        <div key={i.serial} className="row proj-line"><span><b className="num">{i.serial}</b> <small className="muted">{i.product} · kafolat {i.warranty_months} oy</small></span>
          <span className="toolbar"><b className="num">{priceOf(i.product_id) !== undefined ? som(priceOf(i.product_id)!) : '…'}</b>
            <button className="btn btn-ghost btn-icon" aria-label="Olib tashlash" onClick={() => setItems(items.filter((x) => x.serial !== i.serial))}><X size={16} /></button></span></div>
      ))}
      {items.length > 0 && (
        <>
          <div className="svc-two">
            <div className="field"><label htmlFor="scn">Mijoz ismi</label><input id="scn" className="input" value={cust.name} onChange={(e) => setCust({ ...cust, name: e.target.value })} /></div>
            <div className="field"><label htmlFor="scp">Telefon (kafolat uchun)</label><input id="scp" className="input num" inputMode="tel" value={cust.phone} onChange={(e) => setCust({ ...cust, phone: e.target.value })} /></div>
          </div>
          <div className="pays">{Object.entries({ ...PAY, nasiya: 'Nasiya' }).map(([k, v]) => <button key={k} type="button" className="btn chip" aria-pressed={pay === k} onClick={() => setPay(k)}>{v}</button>)}</div>
          <button className="btn btn-success" disabled={sell.isPending || (pay === 'nasiya' && (!phoneOk || !cust.name.trim()))} onClick={() => sell.mutate()}>Sotish: {som(total)}</button>
          {pay === 'nasiya' && (!phoneOk || !cust.name.trim()) && <small className="muted">Nasiyaga — mijoz ismi va telefoni kerak.</small>}
        </>
      )}
      {msg && <p className="error" role="alert">{msg}</p>}
      {done && <p className="muted" role="status">{done}</p>}
    </div>
  );
}

function Claims() {
  const [closed, setClosed] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const list = useQuery({ queryKey: ['wc-claims', closed], queryFn: () => api<ClaimRow[]>(`/v1/wc/claims${closed ? '?closed=1' : ''}`) });
  const cur = list.data?.find((c) => c.id === open);
  return (
    <>
      <div className="toolbar" style={{ marginBottom: 8 }}>
        <button className="btn chip" aria-pressed={!closed} onClick={() => setClosed(false)}>Ochiq</button>
        <button className="btn chip" aria-pressed={closed} onClick={() => setClosed(true)}>Topshirilgan</button>
      </div>
      {list.data?.length === 0 && <Empty icon={ShieldCheck} title="Murojaat yo'q">Mijoz kelsa: "Qidiruv" → IMEI → "Kafolat murojaati".</Empty>}
      {list.data?.map((c) => (
        <button key={c.id} className="card hd-row" onClick={() => setOpen(c.id)}>
          <span className="row"><b>№{c.number} · {c.product}</b><span className={`badge ${c.status === 'closed' ? 'badge-ok' : 'badge-warn'}`}>{CSTATUS[c.status]}{c.outcome ? ` · ${OUTCOME[c.outcome]}` : ''}</span></span>
          <small>{c.complaint}</small>
          <small className="muted"><span className="num">{c.serial}</span> · {c.customer_name || 'mijoz'}{c.customer_phone ? ` · ${c.customer_phone}` : ''} · {dmy(c.created_at)} · {c.in_warranty ? 'kafolatda' : 'kafolat tugagan'}</small>
        </button>
      ))}
      {cur && <ClaimSheet c={cur} onClose={() => setOpen(null)} />}
    </>
  );
}

function ClaimSheet({ c, onClose }: { c: ClaimRow; onClose: () => void }) {
  const refresh = useInvalidate();
  const [outcome, setOutcome] = useState<Outcome>('repaired');
  const [resolution, setResolution] = useState(c.resolution);
  const [newSerial, setNewSerial] = useState('');
  const [cost, setCost] = useState('');
  const [pay, setPay] = useState('naqd');
  const [msg, setMsg] = useState('');
  const paid = !c.in_warranty || outcome === 'rejected';
  const status = useMutation({ mutationFn: (b: object) => post(`/v1/wc/claims/${c.id}/status`, b), onSuccess: () => { refresh(); onClose(); }, onError: (e) => setMsg(errText(e)) });
  const close = () => status.mutate({ status: 'closed', outcome, resolution: resolution.trim(), ...(outcome === 'replaced' ? { new_serial: newSerial.trim() } : {}),
    ...(paid && num(cost) > 0 ? { cost: Math.round(num(cost)), payment_type: pay } : {}) });
  return (
    <div className="sheet" onClick={onClose}>
      <div className="card order-sheet proj-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>Murojaat №{c.number}</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        <small className="muted">{c.product} · <span className="num">{c.serial}</span> · {c.customer_name || 'mijoz'}{c.customer_phone && <> · <a href={`tel:${c.customer_phone}`}>{c.customer_phone}</a></>}</small>
        <span className={`badge ${c.in_warranty ? 'badge-ok' : 'badge-bad'}`} style={{ display: 'table', marginTop: 4 }}>{c.in_warranty ? 'Kafolatda — bepul' : 'Kafolat tugagan — pullik'}</span>
        <p style={{ margin: '4px 0' }}>{c.complaint}</p>
        {c.status === 'closed' ? (
          <small className="muted">{OUTCOME[c.outcome!]}{c.resolution ? ` · ${c.resolution}` : ''}{c.new_serial ? ` · yangi IMEI ${c.new_serial}` : ''}{c.cost ? ` · ${som(c.cost)}` : ''}</small>
        ) : (
          <>
            <div className="cats">
              {c.status === 'received' && <button className="btn" onClick={() => status.mutate({ status: 'in_repair' })}>Ta'mirga berildi</button>}
              {c.status === 'in_repair' && <button className="btn" onClick={() => status.mutate({ status: 'ready', resolution: resolution.trim() })}>Tayyor — mijozga xabar</button>}
            </div>
            <form className="proj-costform" onSubmit={(e) => { e.preventDefault(); close(); }}>
              <b>Mijozga topshirish</b>
              <div className="pays">{(Object.keys(OUTCOME) as Outcome[]).map((k) => <button key={k} type="button" className="btn chip" aria-pressed={outcome === k} onClick={() => setOutcome(k)}>{OUTCOME[k]}</button>)}</div>
              <textarea className="input" rows={2} placeholder="Nima qilindi: zaryad porti almashtirildi" value={resolution} onChange={(e) => setResolution(e.target.value)} aria-label="Natija" />
              {outcome === 'replaced' && <input className="input num" placeholder="Yangi dona IMEI (omborda)" value={newSerial} onChange={(e) => setNewSerial(e.target.value)} aria-label="Yangi IMEI" />}
              {paid && (
                <div className="proj-add">
                  <input className="input num" inputMode="numeric" style={{ maxWidth: 160 }} placeholder="Ta'mir narxi" value={cost} onChange={(e) => setCost(e.target.value)} aria-label="Ta'mir narxi" />
                  <div className="pays">{Object.entries(PAY).map(([k, v]) => <button key={k} type="button" className="btn chip" aria-pressed={pay === k} onClick={() => setPay(k)}>{v}</button>)}</div>
                </div>
              )}
              <button className="btn btn-success" disabled={status.isPending || (outcome === 'replaced' && newSerial.trim().length < 3)}>Topshirildi</button>
            </form>
          </>
        )}
        {msg && <p className="error" role="alert">{msg}</p>}
      </div>
    </div>
  );
}

function Receive() {
  const refresh = useInvalidate();
  const [q, setQ] = useState('');
  const [pid, setPid] = useState('');
  const [months, setMonths] = useState('12');
  const [text, setText] = useState('');
  const [msg, setMsg] = useState('');
  const products = useQuery({ queryKey: ['sn-products', q.trim()], queryFn: () => api<Product[]>(`/v1/sn/products${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ''}`) });
  const serials = [...new Set(text.split(/[\s,;]+/).map((s) => s.trim().toUpperCase()).filter(Boolean))];
  const p = products.data?.find((x) => x.id === pid);
  const save = useMutation({ mutationFn: () => post<{ count: number }>('/v1/sn/receive', { product_id: pid, serials, warranty_months: Math.round(num(months) || 0) }),
    onSuccess: (r) => { setMsg(`${r.count} ta IMEI ro'yxatga olindi`); setText(''); refresh(); }, onError: (e) => setMsg(errText(e)) });
  return (
    <div className="card acc-newacc">
      <b>Tovar</b>
      <label className="search" style={{ display: 'flex' }}><Search size={17} aria-hidden /><input className="input" placeholder="Tovar nomi yoki kodi" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Tovar qidirish" /></label>
      <div className="cats">{products.data?.slice(0, 12).map((x) => (
        <button key={x.id} type="button" className="btn chip" aria-pressed={pid === x.id} onClick={() => setPid(x.id)}>{x.name} <small className="muted">· {x.serials}/{x.stock} IMEI</small></button>
      ))}</div>
      {p && <small className="muted">Omborda {p.stock} dona, IMEI bilan {p.serials} ta. IMEI soni qoldiqdan oshmasin — avval "Kirim" qiling.</small>}
      <div className="field"><label htmlFor="snm">Kafolat, oy</label><input id="snm" className="input num" style={{ maxWidth: 90 }} inputMode="numeric" value={months} onChange={(e) => setMonths(e.target.value)} /></div>
      <div className="field"><label htmlFor="sns">IMEI'lar — har biri yangi qatorda (skaner bilan ketma-ket)</label>
        <textarea id="sns" className="input num" rows={6} value={text} onChange={(e) => setText(e.target.value)} /></div>
      <button className="btn btn-primary" disabled={save.isPending || !pid || serials.length === 0} onClick={() => save.mutate()}>{serials.length ? `${serials.length} ta IMEI'ni saqlash` : 'Saqlash'}</button>
      {msg && <p className="muted" role="status">{msg}</p>}
    </div>
  );
}
