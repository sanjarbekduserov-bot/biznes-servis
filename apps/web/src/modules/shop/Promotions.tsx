import { useState } from 'react';
import { BadgePercent, Gift, Plus, Search, Tag, X } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Product, Promotion } from '@biznes/schemas';
import { ApiError, api, post } from '../../shared/api/client';
import { useAuth } from '../../shared/auth';
import { useTenant } from '../../shared/tenant';
import { som } from '../../shared/format';
import { Empty, Kpi } from '../../shared/ui/kit';

// Aksiyalar va bonus ball (025): "N + M", foizli chegirma, chek summasidan chegirma; bonus dasturi sozlamasi.
type Kind = Promotion['kind'];
type Promo = Promotion & { used_30d: number };
const KIND: Record<Kind, string> = { percent: 'Foizli chegirma', bundle: 'N ta olsa M tasi bepul', threshold: 'Chek summasidan chegirma' };
const dmy = (d: string) => d.slice(0, 10).split('-').reverse().join('.');
const num = (s: string) => Number(s.replace(/\s/g, '').replace(',', '.'));
const errText = (e: unknown) => (e instanceof ApiError ? e.message : "Aloqa yo'q");
const today = () => new Date().toLocaleDateString('sv-SE');

function describe(p: Promotion, names: Map<string, string>) {
  const rule = p.kind === 'percent' ? `−${p.percent}%` : p.kind === 'bundle' ? `${p.buy_qty} + ${p.free_qty} bepul` : `${som(p.min_total!)} dan −${p.percent}%`;
  const scope = p.kind === 'threshold' ? 'butun chekka'
    : p.product_ids.length ? p.product_ids.map((id) => names.get(id) ?? 'tovar').slice(0, 3).join(', ') + (p.product_ids.length > 3 ? ` va yana ${p.product_ids.length - 3}` : '')
    : p.category ? `toifa: ${p.category}` : 'barcha tovarlar';
  return `${rule} · ${scope}`;
}
const status = (p: Promotion) => !p.active ? 'O\'chiq' : p.ends_on && p.ends_on < today() ? 'Tugagan' : p.starts_on && p.starts_on > today() ? 'Kutilmoqda' : 'Faol';

export function Promotions() {
  const can = useAuth((s) => s.can);
  const refresh = useQueryClient();
  const list = useQuery({ queryKey: ['promotions-admin'], queryFn: () => api<Promo[]>('/v1/promotions') });
  const products = useQuery({ queryKey: ['products', 'promo-names'], queryFn: () => api<{ items: Product[] }>('/v1/products?limit=100') });
  const [edit, setEdit] = useState<Promo | 'new' | null>(null);
  const names = new Map((products.data?.items ?? []).map((p) => [p.id, p.name]));
  const active = (list.data ?? []).filter((p) => status(p) === 'Faol');
  const toggle = useMutation({
    mutationFn: (p: Promo) => api(`/v1/promotions/${p.id}`, { method: 'PATCH', body: JSON.stringify({ active: !p.active }) }),
    onSuccess: () => { for (const k of ['promotions-admin', 'promotions']) void refresh.invalidateQueries({ queryKey: [k] }); },
  });
  return (
    <>
      <div className="kpis2">
        <Kpi icon={BadgePercent} tone="info" label="Faol aksiyalar" value={list.data ? active.length : '—'} hint="hozir kassada ishlayapti" />
        <Kpi icon={Tag} tone="violet" label="30 kunda qo'llandi" value={list.data ? list.data.reduce((s, p) => s + p.used_30d, 0) : '—'} hint="aksiyali sotuvlar" />
      </div>
      {can('tenant.manage') && <BonusCard />}
      <div className="toolbar" style={{ margin: '12px 0' }}>
        <h3 style={{ margin: 0, flex: 1, fontSize: 16 }}>Aksiyalar</h3>
        <button className="btn btn-primary" onClick={() => setEdit('new')}><Plus size={18} aria-hidden />Aksiya</button>
      </div>
      {list.data?.length === 0 && <Empty icon={BadgePercent} title="Aksiya yo'q">Masalan: «Cola 2 + 1», «Non −10%», «200 000 so'mdan xarid — 5% chegirma».</Empty>}
      <div className="proj-grid">
        {list.data?.map((p) => {
          const st = status(p);
          return (
            <div key={p.id} className={`card proj-card${st === 'Faol' ? '' : ' promo-off'}`}>
              <span className="row"><b>{p.name}</b><span className={`badge ${st === 'Faol' ? 'badge-ok' : 'badge-warn'}`}>{st}</span></span>
              <small className="muted">{KIND[p.kind]}</small>
              <span>{describe(p, names)}</span>
              <small className="muted">{p.starts_on || p.ends_on ? `${p.starts_on ? dmy(p.starts_on) : '…'} — ${p.ends_on ? dmy(p.ends_on) : '…'}` : 'muddatsiz'} · 30 kunda {p.used_30d} ta sotuv</small>
              <span className="toolbar">
                <button className="btn btn-ghost" onClick={() => setEdit(p)}>Tahrirlash</button>
                <button className="btn btn-ghost" disabled={toggle.isPending} onClick={() => toggle.mutate(p)}>{p.active ? "O'chirish" : 'Yoqish'}</button>
              </span>
            </div>
          );
        })}
      </div>
      <small className="muted" style={{ display: 'block', marginTop: 10 }}>Har bir tovarga eng foydali bitta aksiya qo'llanadi, chek summasidan chegirma — ustiga.
        Ulgurji narx turi tanlangan sotuvda aksiya ishlamaydi.</small>
      {edit && <EditSheet promo={edit === 'new' ? null : edit} names={names} onClose={() => setEdit(null)} />}
    </>
  );
}

function BonusCard() {
  const qc = useQueryClient();
  const tenant = useTenant();
  const s = tenant.data?.settings;
  const [f, setF] = useState<{ pct: string; max: string } | null>(null);
  const v = f ?? { pct: String(s?.bonus_pct ?? 0), max: String(s?.bonus_max_pct ?? 50) };
  const [msg, setMsg] = useState('');
  const save = useMutation({
    mutationFn: () => api('/v1/settings', { method: 'PATCH', body: JSON.stringify({ bonus_pct: Math.round(num(v.pct) || 0), bonus_max_pct: Math.round(num(v.max) || 0) }) }),
    onSuccess: () => { setMsg('Saqlandi'); setF(null); void qc.invalidateQueries({ queryKey: ['settings'] }); }, onError: (e) => setMsg(errText(e)),
  });
  const on = (s?.bonus_pct ?? 0) > 0;
  return (
    <form className="card promo-bonus" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
      <span className="row"><b><Gift size={17} aria-hidden /> Bonus dasturi</b><span className={`badge ${on ? 'badge-ok' : 'badge-warn'}`}>{on ? 'Yoqilgan' : "O'chiq"}</span></span>
      <small className="muted">Kassada mijoz telefonini kiritsangiz, xariddan ball yig'iladi (1 ball = 1 so'm). Keyingi xaridda ball bilan to'lash mumkin.
        Nasiya sotuvdan ball yig'ilmaydi. 0% — dastur o'chiq.</small>
      <div className="proj-add">
        <label className="promo-num">Xariddan <input className="input num" inputMode="numeric" value={v.pct} onChange={(e) => { setF({ ...v, pct: e.target.value }); setMsg(''); }} aria-label="Bonus foizi" /> % ball</label>
        <label className="promo-num">Chekning <input className="input num" inputMode="numeric" value={v.max} onChange={(e) => { setF({ ...v, max: e.target.value }); setMsg(''); }} aria-label="Ball bilan to'lash chegarasi" /> % gacha ball bilan</label>
        <button className="btn btn-primary" disabled={save.isPending || f === null}>Saqlash</button>
        {msg && <small className={msg === 'Saqlandi' ? 'muted' : 'error'}>{msg}</small>}
      </div>
    </form>
  );
}

function EditSheet({ promo, names, onClose }: { promo: Promo | null; names: Map<string, string>; onClose: () => void }) {
  const qc = useQueryClient();
  const [kind, setKind] = useState<Kind>(promo?.kind ?? 'percent');
  const [f, setF] = useState({
    name: promo?.name ?? '', percent: promo?.percent ? String(promo.percent) : '', buy: promo?.buy_qty ? String(promo.buy_qty) : '2',
    free: promo?.free_qty ? String(promo.free_qty) : '1', min: promo?.min_total ? String(promo.min_total) : '',
    category: promo?.category ?? '', starts_on: promo?.starts_on ?? '', ends_on: promo?.ends_on ?? '',
  });
  const [scope, setScope] = useState<'all' | 'category' | 'products'>(promo?.product_ids.length ? 'products' : promo?.category ? 'category' : 'all');
  const [ids, setIds] = useState<string[]>(promo?.product_ids ?? []);
  const [q, setQ] = useState('');
  const [error, setError] = useState('');
  const found = useQuery({ queryKey: ['products', 'promo', q], enabled: q.trim().length >= 2,
    queryFn: () => api<{ items: Product[] }>(`/v1/products?limit=8&q=${encodeURIComponent(q.trim())}`) });
  const cats = useQuery({ queryKey: ['products', 'promo-cats'], queryFn: async () =>
    [...new Set((await api<{ items: Product[] }>('/v1/products?limit=100')).items.map((p) => p.category).filter(Boolean))].sort() });
  const [picked, setPicked] = useState(() => new Map(ids.map((id) => [id, names.get(id) ?? 'tovar'])));
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const save = useMutation({
    mutationFn: () => {
      const body = {
        name: f.name.trim(), starts_on: f.starts_on || null, ends_on: f.ends_on || null,
        percent: kind === 'bundle' ? null : Math.round(num(f.percent)),
        buy_qty: kind === 'bundle' ? Math.round(num(f.buy)) : null, free_qty: kind === 'bundle' ? Math.round(num(f.free)) : null,
        min_total: kind === 'threshold' ? Math.round(num(f.min)) : null,
        product_ids: kind !== 'threshold' && scope === 'products' ? ids : [],
        category: kind !== 'threshold' && scope === 'category' ? f.category.trim() : '',
      };
      return promo ? api(`/v1/promotions/${promo.id}`, { method: 'PATCH', body: JSON.stringify(body) }) : post('/v1/promotions', { ...body, kind });
    },
    onSuccess: () => { for (const k of ['promotions-admin', 'promotions']) void qc.invalidateQueries({ queryKey: [k] }); onClose(); },
    onError: (e) => setError(errText(e)),
  });
  const valid = f.name.trim() && (kind === 'bundle' ? num(f.buy) >= 1 && num(f.free) >= 1 : num(f.percent) >= 1 && num(f.percent) <= 100)
    && (kind !== 'threshold' || num(f.min) > 0) && (kind === 'threshold' || scope !== 'products' || ids.length > 0) && (kind === 'threshold' || scope !== 'category' || f.category.trim());
  return (
    <div className="sheet" onClick={onClose}>
      <form className="card order-sheet" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>{promo ? `${promo.name}: tahrirlash` : 'Yangi aksiya'}</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        {!promo && (
          <div className="cats">{(Object.keys(KIND) as Kind[]).map((k) => (
            <button key={k} type="button" className="btn chip" aria-pressed={kind === k} onClick={() => setKind(k)}>{KIND[k]}</button>
          ))}</div>
        )}
        <div className="field"><label htmlFor="pn">Nomi (chekda ko'rinadi)</label>
          <input id="pn" className="input" required value={f.name} onChange={set('name')}
            placeholder={kind === 'bundle' ? 'Cola 2 + 1' : kind === 'percent' ? 'Sut mahsulotlari −10%' : '200 000 dan −5%'} /></div>
        {kind === 'bundle' && (
          <div className="svc-two">
            <div className="field"><label htmlFor="pb">Nechta olsa</label><input id="pb" className="input num" inputMode="numeric" value={f.buy} onChange={set('buy')} /></div>
            <div className="field"><label htmlFor="pf">Nechtasi bepul</label><input id="pf" className="input num" inputMode="numeric" value={f.free} onChange={set('free')} /></div>
          </div>
        )}
        {kind !== 'bundle' && (
          <div className="svc-two">
            <div className="field"><label htmlFor="pp">Chegirma, %</label><input id="pp" className="input num" inputMode="numeric" value={f.percent} onChange={set('percent')} /></div>
            {kind === 'threshold' && <div className="field"><label htmlFor="pm">Chek summasi, kamida (so'm)</label><input id="pm" className="input num" inputMode="numeric" value={f.min} onChange={set('min')} /></div>}
          </div>
        )}
        {kind === 'bundle' && num(f.buy) >= 1 && num(f.free) >= 1 && (
          <small className="muted">Masalan, {Math.round(num(f.buy)) + Math.round(num(f.free))} ta olsa — {Math.round(num(f.free))} tasi bepul; {2 * (Math.round(num(f.buy)) + Math.round(num(f.free)))} ta olsa — {2 * Math.round(num(f.free))} tasi.</small>
        )}
        {kind !== 'threshold' && (
          <div className="field"><span>Qaysi tovarlarga</span>
            <div className="cats">
              {([['all', 'Barchasiga'], ['category', 'Toifaga'], ['products', 'Tanlangan tovarlarga']] as const).map(([k, v]) => (
                <button key={k} type="button" className="btn chip" aria-pressed={scope === k} onClick={() => setScope(k)}>{v}</button>
              ))}
            </div>
            {scope === 'category' && (
              <select className="input" value={f.category} onChange={set('category')} aria-label="Toifa">
                <option value="">— toifa —</option>
                {(cats.data ?? []).map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            )}
            {scope === 'products' && (
              <>
                <div className="cats">{ids.map((id) => (
                  <button key={id} type="button" className="btn chip" aria-pressed onClick={() => setIds(ids.filter((x) => x !== id))}>{picked.get(id) ?? 'tovar'} <X size={13} aria-hidden /></button>
                ))}</div>
                <label className="search"><Search size={17} aria-hidden />
                  <input className="input" placeholder="Tovar qidirish" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Tovar qidirish" /></label>
                {q.trim().length >= 2 && <div className="cats">{found.data?.items.filter((p) => !ids.includes(p.id)).map((p) => (
                  <button key={p.id} type="button" className="btn chip" onClick={() => { setIds([...ids, p.id]); setPicked(new Map(picked).set(p.id, p.name)); setQ(''); }}>
                    {p.name} <small className="muted">{som(p.sell_price)}</small></button>
                ))}</div>}
              </>
            )}
          </div>
        )}
        <div className="svc-two">
          <div className="field"><label htmlFor="ps">Boshlanishi</label><input id="ps" type="date" className="input" value={f.starts_on} onChange={set('starts_on')} /></div>
          <div className="field"><label htmlFor="pe">Tugashi</label><input id="pe" type="date" className="input" value={f.ends_on} min={f.starts_on || undefined} onChange={set('ends_on')} /></div>
        </div>
        <small className="muted">Sana bo'sh bo'lsa — muddatsiz.</small>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn btn-primary" style={{ width: '100%' }} disabled={save.isPending || !valid}>{save.isPending ? 'Saqlanmoqda…' : 'Saqlash'}</button>
      </form>
    </div>
  );
}
