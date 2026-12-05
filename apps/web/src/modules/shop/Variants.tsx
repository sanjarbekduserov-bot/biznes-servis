import { useState } from 'react';
import { DollarSign, Layers, Plus, X } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Product } from '@biznes/schemas';
import { ApiError, api, post } from '../../shared/api/client';
import { qty, som } from '../../shared/format';

// Variantlar va dollar narx (052, ERPNext Item Variants / Currency Exchange):
// shablon tovar (Futbolka) → variantlar (Futbolka — M / Oq), har biri o'z qoldig'i va shtrix-kodi bilan; shablon sotilmaydi.
// Dollar narx: kurs kiritilsa so'mdagi narx o'zi qayta hisoblanadi (yaxlitlab).
interface Rate { day: string; rate: number; round_to: number; user_name: string | null }
interface RateRes { current: Rate | null; history: Rate[]; priced: number }

const num = (s: string) => Number(s.replace(/\s/g, '').replace(',', '.'));
const errText = (e: unknown) => (e instanceof ApiError ? e.message : "Aloqa yo'q");
const ROUNDS = [1, 10, 100, 500, 1000] as const;
// Oxirgi kurs brauzerda saqlanadi — internetsiz kassada ham dollar qabul qilinadi (server 30 kungacha qabul qiladi)
const RATE_KEY = 'usd-rate';
const loadRate = (): RateRes | null => { try { return JSON.parse(localStorage.getItem(RATE_KEY) ?? 'null') as RateRes | null; } catch { return null; } };
export const useUsdRate = () => useQuery({ queryKey: ['usd-rate'], staleTime: 60_000, retry: false,
  queryFn: async () => {
    try {
      const r = await api<RateRes>('/v1/currency/usd');
      try { localStorage.setItem(RATE_KEY, JSON.stringify({ ...r, history: r.history.slice(0, 1) })); } catch { /* xotira yopiq */ }
      return r;
    } catch (e) {
      const c = loadRate();
      if (c && !(e instanceof ApiError && e.status < 500)) return c;
      throw e;
    }
  } });
// Belgilar nom bo'yicha tartibda (bazadagi variant nomi bilan bir xil)
const attrList = (a: Record<string, string> | undefined) => Object.keys(a ?? {}).sort().map((k) => [k, a![k]!] as const);
const toUzs = (usd: number, r: Rate) => Math.round((usd * r.rate) / r.round_to) * r.round_to;

// Tovarlar sahifasidagi "$ kurs" tugmasi va oynasi
export function UsdRateButton({ canWrite }: { canWrite: boolean }) {
  const q = useUsdRate();
  const [open, setOpen] = useState(false);
  const cur = q.data?.current;
  if (!canWrite && !cur) return null;
  return (
    <>
      <button className="btn chip" onClick={() => setOpen(true)} aria-label="Dollar kursi"><DollarSign size={16} aria-hidden />{cur ? `${som(cur.rate)}` : 'Kurs'}</button>
      {open && <UsdRateSheet data={q.data} canWrite={canWrite} onClose={() => setOpen(false)} />}
    </>
  );
}

function UsdRateSheet({ data, canWrite, onClose }: { data: RateRes | undefined; canWrite: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const [rate, setRate] = useState(data?.current ? String(data.current.rate) : '');
  const [round, setRound] = useState<number>(data?.current?.round_to ?? 1000);
  const [msg, setMsg] = useState('');
  const save = useMutation({
    mutationFn: () => post<{ repriced: number }>('/v1/currency/usd', { rate: num(rate), round_to: round }),
    onSuccess: (r) => {
      setMsg(r.repriced ? `Saqlandi. ${r.repriced} ta tovar narxi yangilandi.` : 'Saqlandi.');
      void qc.invalidateQueries({ queryKey: ['usd-rate'] });
      void qc.invalidateQueries({ queryKey: ['products-admin'] });
      void qc.invalidateQueries({ queryKey: ['products'] });
    },
    onError: (e) => setMsg(errText(e)),
  });
  return (
    <div className="sheet" onClick={onClose}>
      <form className="card" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); if (num(rate) > 0) save.mutate(); }}>
        <h2 style={{ marginTop: 0, fontSize: 18 }}>Dollar kursi</h2>
        <p className="muted">Dollarda narxi yozilgan tovarlar ({data?.priced ?? 0} ta) kurs o'zgarganda so'mda qayta narxlanadi.
          Kursni bankdan yoki o'zingiz sotadigan kursdan yozing.</p>
        {canWrite && <>
          <div className="field"><label htmlFor="ur">1 $ = so'm</label><input id="ur" className="input num" inputMode="decimal" placeholder="12 800" value={rate} onChange={(e) => setRate(e.target.value)} /></div>
          <div className="field"><label htmlFor="uro">Narxni yaxlitlash</label>
            <select id="uro" className="input" value={round} onChange={(e) => setRound(Number(e.target.value))}>
              {ROUNDS.map((r) => <option key={r} value={r}>{r === 1 ? 'yaxlitlamaslik' : `${som(r)} gacha`}</option>)}
            </select></div>
        </>}
        {msg && <p className={msg.startsWith('Saqlandi') ? 'muted' : 'error'} role="status">{msg}</p>}
        {(data?.history.length ?? 0) > 0 && (
          <table className="table" style={{ marginBottom: 12 }}>
            <thead><tr><th>Sana</th><th className="num">Kurs</th><th>Kim</th></tr></thead>
            <tbody>{data!.history.slice(0, 7).map((h) => (
              <tr key={h.day}><td>{h.day.slice(8, 10)}.{h.day.slice(5, 7)}</td><td className="num">{som(h.rate)}</td><td className="muted">{h.user_name ?? ''}</td></tr>
            ))}</tbody>
          </table>
        )}
        <div className="toolbar">
          {canWrite && <button className="btn btn-primary" disabled={save.isPending || !(num(rate) > 0)}>Saqlash</button>}
          <button type="button" className="btn" onClick={onClose}>Yopish</button>
        </div>
      </form>
    </div>
  );
}

// Tovar oynasida: dollardagi narx
export function UsdPriceField({ product, onChanged }: { product: Product; onChanged: () => void }) {
  const rate = useUsdRate().data?.current;
  const [v, setV] = useState(product.usd_price ? String(product.usd_price) : '');
  const [msg, setMsg] = useState('');
  const save = useMutation({
    mutationFn: () => post<{ sell_price: number }>(`/v1/products/${product.id}/usd`, { usd_price: v.trim() ? num(v) : null }),
    onSuccess: (r) => { setMsg(v.trim() ? `Saqlandi: sotuv narxi ${som(r.sell_price)}` : "Dollar narx o'chirildi"); onChanged(); },
    onError: (e) => setMsg(errText(e)),
  });
  const changed = (v.trim() ? num(v) : null) !== (product.usd_price ?? null);
  return (
    <div className="field">
      <label htmlFor="pusd">Dollarda narx ($) — ixtiyoriy</label>
      <div className="toolbar" style={{ margin: 0 }}>
        <input id="pusd" className="input num" inputMode="decimal" placeholder={rate ? `kurs ${som(rate.rate)}` : 'avval kursni kiriting'} value={v} onChange={(e) => { setV(e.target.value); setMsg(''); }} />
        <button type="button" className="btn" disabled={!changed || save.isPending || (v.trim() !== '' && !(num(v) > 0))} onClick={() => save.mutate()}>Saqlash</button>
      </div>
      {msg ? <small className={msg.startsWith('Saqlandi') || msg.startsWith('Dollar') ? 'muted' : 'error'}>{msg}</small>
        : rate && num(v) > 0 ? <small className="muted">≈ {som(toUzs(num(v), rate))} — kurs o'zgarsa narx o'zi yangilanadi</small>
        : <small className="muted">Tovar dollarda olinsa, narxni dollarda yozing — kurs o'zgarsa so'mdagisi o'zi yangilanadi.</small>}
    </div>
  );
}

// Tovar oynasida: variantlar (shablon) yoki "bu variant" belgisi
export function VariantsPanel({ product, onChanged }: { product: Product; onChanged: () => void }) {
  const qc = useQueryClient();
  const isTemplate = !!product.has_variants;
  const list = useQuery({ queryKey: ['variants', product.id], enabled: isTemplate,
    queryFn: () => api<Product[]>(`/v1/products/${product.id}/variants`) });
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<{ name: string; values: string }[] | null>(null);
  const [msg, setMsg] = useState('');
  // Mavjud variantlardan belgilar ro'yxati
  const existing = () => {
    const m = new Map<string, string[]>();
    for (const v of list.data ?? []) for (const [k, val] of attrList(v.attrs)) {
      const a = m.get(k) ?? []; if (!a.includes(val)) a.push(val); m.set(k, a);
    }
    return m.size ? [...m].map(([name, vals]) => ({ name, values: vals.join(', ') })) : [{ name: 'Rang', values: '' }, { name: "O'lcham", values: '' }];
  };
  const r = rows ?? (open ? existing() : []);
  const setRow = (i: number, k: 'name' | 'values', val: string) => setRows(r.map((x, j) => (j === i ? { ...x, [k]: val } : x)));
  const make = useMutation({
    mutationFn: () => {
      const attributes: Record<string, string[]> = {};
      for (const x of r) {
        const vals = [...new Set(x.values.split(',').map((s) => s.trim()).filter(Boolean))];
        if (x.name.trim() && vals.length) attributes[x.name.trim()] = vals;
      }
      if (!Object.keys(attributes).length) throw new Error('Kamida bitta belgi va qiymat yozing');
      return post<{ created: number; variants: number }>(`/v1/products/${product.id}/variants`, { attributes });
    },
    onSuccess: (res) => {
      setMsg(`${res.created} ta yangi variant yaratildi (jami ${res.variants}).`);
      setOpen(false); setRows(null);
      void qc.invalidateQueries({ queryKey: ['variants', product.id] });
      onChanged();
    },
    onError: (e) => setMsg(e instanceof ApiError || e instanceof Error ? e.message : 'Xato'),
  });

  if (product.variant_of) {
    return <p className="banner"><Layers size={16} aria-hidden /> Variant: {attrList(product.attrs).map(([k, v]) => `${k} — ${v}`).join(', ')}</p>;
  }
  if (!isTemplate && product.stock !== 0 && !open) return null;
  return (
    <fieldset className="pack-fields">
      <legend className="muted"><Layers size={14} aria-hidden /> Variantlar (rang, o'lcham…)</legend>
      {isTemplate && list.data && (
        <table className="table">
          <thead><tr><th>Variant</th><th className="num">Narx</th><th className="num">Qoldiq</th></tr></thead>
          <tbody>{list.data.map((v) => (
            <tr key={v.id}><td>{attrList(v.attrs).map(([, x]) => x).join(' / ')}<small className="muted"> · {v.code}</small></td>
              <td className="num">{som(v.sell_price)}</td><td className={`num ${v.stock <= 0 ? 'muted' : ''}`}>{qty(v.stock)}</td></tr>
          ))}</tbody>
        </table>
      )}
      {!isTemplate && !open && <small className="muted">Bitta tovarning rangi yoki o'lchami bo'lsa — variantlarga ajrating. Har variantning o'z qoldig'i bo'ladi, kassada variant tanlanadi.</small>}
      {open && (
        <>
          <small className="muted">Qiymatlarni vergul bilan yozing. Barcha birikmalar yaratiladi; bori takrorlanmaydi.</small>
          {r.map((x, i) => (
            <div key={i} className="toolbar" style={{ margin: '6px 0' }}>
              <input className="input" style={{ maxWidth: 130 }} placeholder="Belgi" value={x.name} onChange={(e) => setRow(i, 'name', e.target.value)} aria-label={`Belgi ${i + 1}`} />
              <input className="input" placeholder="Oq, Qora, Ko'k" value={x.values} onChange={(e) => setRow(i, 'values', e.target.value)} aria-label={`Qiymatlar ${i + 1}`} />
              {r.length > 1 && <button type="button" className="btn btn-ghost btn-icon" onClick={() => setRows(r.filter((_, j) => j !== i))} aria-label="Belgini olib tashlash"><X size={16} /></button>}
            </div>
          ))}
          {r.length < 3 && <button type="button" className="btn btn-ghost" onClick={() => setRows([...r, { name: '', values: '' }])}><Plus size={16} aria-hidden />Belgi</button>}
        </>
      )}
      {msg && <small className={msg.includes('yaratildi') ? 'muted' : 'error'} role="status">{msg}</small>}
      <div className="toolbar" style={{ marginBottom: 0 }}>
        {open
          ? <><button type="button" className="btn btn-primary" disabled={make.isPending} onClick={() => make.mutate()}>Variantlarni yaratish</button>
              <button type="button" className="btn" onClick={() => { setOpen(false); setRows(null); }}>Bekor</button></>
          : <button type="button" className="btn" onClick={() => { setOpen(true); setMsg(''); }}>{isTemplate ? "Variant qo'shish" : 'Variantlarga ajratish'}</button>}
      </div>
    </fieldset>
  );
}
