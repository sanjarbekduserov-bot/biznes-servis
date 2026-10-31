import { useEffect, useState } from 'react';
import { Barcode, Printer, Search, Wand2, X } from 'lucide-react';
import { useMutation, useQuery } from '@tanstack/react-query';
import type { Product } from '@biznes/schemas';
import { ApiError, api, post } from '../../shared/api/client';
import { useAuth } from '../../shared/auth';
import { som } from '../../shared/format';
import { barcodeSvg } from '../../shared/barcode';
import { Empty } from '../../shared/ui/kit';

// Yorliq chop etish (027): tovar nomi, narxi va shtrix-kodi. Termoprinter (bitta yorliq — bitta sahifa) yoki A4 varaq (3 × 8).
interface Row { product_id: string; name: string; unit: string; price: number; barcode: string | null; copies: string }
const SIZES = {
  t58: { label: '58 × 40 mm', w: 58, h: 40, sheet: false },
  t40: { label: '40 × 30 mm', w: 40, h: 30, sheet: false },
  t30: { label: '30 × 20 mm', w: 30, h: 20, sheet: false },
  a4: { label: 'A4 varaq, 24 ta (70 × 37 mm)', w: 70, h: 37.1, sheet: true },
} as const;
type Size = keyof typeof SIZES;
const WEIGHT = new Set(['kg', 'litr', 'metr']);
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const fromProduct = (p: Product, copies = 1): Row => ({ product_id: p.id, name: p.name, unit: p.unit, price: p.sell_price, barcode: p.barcodes[0] ?? null, copies: String(copies) });
const SAVED = 'biznes.labels';

function labelHtml(r: Row, o: { name: boolean; price: boolean; digits: boolean; size: Size }) {
  const small = SIZES[o.size].h <= 20;
  return `<div class="lbl">${o.name ? `<div class="nm">${esc(r.name)}</div>` : ''}${o.price
    ? `<div class="pr">${esc(som(r.price))}${WEIGHT.has(r.unit) ? `<small>/${esc(r.unit)}</small>` : ''}</div>` : ''}<div class="bc">${barcodeSvg(r.barcode!, { text: o.digits && !small })}</div></div>`;
}
function printCss(size: Size) {
  const s = SIZES[size];
  const lbl = `.lbl{width:${s.w}mm;height:${s.h}mm;box-sizing:border-box;padding:${s.h <= 20 ? 1 : 2}mm ${s.h <= 20 ? 1.5 : 2.5}mm;display:flex;flex-direction:column;overflow:hidden;font-family:Arial,sans-serif;color:#000}
.nm{font-size:${s.h <= 20 ? 6.5 : s.h <= 30 ? 8 : 9}pt;font-weight:600;line-height:1.15;max-height:2.3em;overflow:hidden}
.pr{font-size:${s.h <= 20 ? 9 : s.h <= 30 ? 12 : 14}pt;font-weight:800;margin:.3mm 0}.pr small{font-size:.6em;font-weight:600}
.bc{flex:1;min-height:0;display:flex}.bc svg{width:100%;height:100%}`;
  return s.sheet
    ? `@page{size:A4;margin:0}body{margin:0}.sheet{display:grid;grid-template-columns:repeat(3,70mm);grid-auto-rows:37.1mm;padding:0 0 0 0;width:210mm;height:297mm;page-break-after:always}${lbl}`
    : `@page{size:${s.w}mm ${s.h}mm;margin:0}body{margin:0}.lbl{page-break-after:always}${lbl}`;
}

export function Labels() {
  const can = useAuth((s) => s.can);
  const [rows, setRows] = useState<Row[]>(() => { try { return JSON.parse(localStorage.getItem(SAVED) ?? '[]') as Row[]; } catch { return []; } });
  const [size, setSize] = useState<Size>(() => { try { return (localStorage.getItem(`${SAVED}.size`) as Size) || 't58'; } catch { return 't58'; } });
  const [opt, setOpt] = useState({ name: true, price: true, digits: true });
  const [q, setQ] = useState('');
  const [msg, setMsg] = useState('');
  useEffect(() => { try { localStorage.setItem(SAVED, JSON.stringify(rows)); localStorage.setItem(`${SAVED}.size`, size); } catch { /* shaxsiy rejim */ } }, [rows, size]);
  // Kirimdan kelganda: #/yorliqlar?purchase=<id> — kelgan miqdoricha (tarozi tovariga 1 ta)
  const purchase = new URLSearchParams(location.hash.split('?')[1] ?? '').get('purchase');
  const fromPurchase = useQuery({ queryKey: ['labels-purchase', purchase], enabled: Boolean(purchase), staleTime: Infinity,
    queryFn: () => api<{ items: { product_id: string; name: string; unit: string; sell_price: number; qty: number; barcodes: string[] }[] }>(`/v1/labels/purchase/${purchase}`) });
  useEffect(() => {
    if (!fromPurchase.data) return;
    setRows(fromPurchase.data.items.map((i) => ({ product_id: i.product_id, name: i.name, unit: i.unit, price: i.sell_price, barcode: i.barcodes[0] ?? null,
      copies: String(WEIGHT.has(i.unit) ? 1 : Math.max(1, Math.ceil(i.qty))) })));
    history.replaceState(null, '', '#/yorliqlar');
  }, [fromPurchase.data]);
  const found = useQuery({ queryKey: ['products', 'labels', q], enabled: q.trim().length >= 2,
    queryFn: () => api<{ items: Product[] }>(`/v1/products?sellable=1&limit=8&q=${encodeURIComponent(q.trim())}`) });
  const gen = useMutation({
    mutationFn: () => post<{ product_id: string; code: string }[]>('/v1/products/barcodes/generate', { product_ids: rows.filter((r) => !r.barcode).map((r) => r.product_id) }),
    onSuccess: (res) => { const m = new Map(res.map((x) => [x.product_id, x.code])); setRows(rows.map((r) => (r.barcode ? r : { ...r, barcode: m.get(r.product_id) ?? null }))); setMsg(`${res.length} ta tovarga shtrix-kod berildi`); },
    onError: (e) => setMsg(e instanceof ApiError ? e.message : "Aloqa yo'q"),
  });
  const ready = rows.filter((r) => r.barcode && Number(r.copies) > 0);
  const noCode = rows.filter((r) => !r.barcode);
  const total = ready.reduce((s, r) => s + Math.min(500, Math.floor(Number(r.copies))), 0);

  function print() {
    const labels = ready.flatMap((r) => Array.from({ length: Math.min(500, Math.floor(Number(r.copies))) }, () => labelHtml(r, { ...opt, size })));
    const body = SIZES[size].sheet
      ? Array.from({ length: Math.ceil(labels.length / 24) }, (_, i) => `<div class="sheet">${labels.slice(i * 24, i * 24 + 24).join('')}</div>`).join('')
      : labels.join('');
    const w = window.open('', '_blank', 'width=520,height=720');
    if (!w) { setMsg("Brauzer yangi oynani to'sdi — ruxsat bering"); return; }
    w.document.open();
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Yorliqlar</title><style>${printCss(size)}</style></head><body>${body}</body></html>`);
    w.document.close();
    w.onload = () => { w.focus(); w.print(); };
    setTimeout(() => { try { w.focus(); w.print(); } catch { /* yopilgan */ } }, 600);
  }

  const set = (i: number, v: string) => setRows(rows.map((r, j) => (j === i ? { ...r, copies: v } : r)));
  return (
    <>
      <div className="card lbl-opts">
        <div className="cats">{(Object.keys(SIZES) as Size[]).map((k) => (
          <button key={k} className="btn chip" aria-pressed={size === k} onClick={() => setSize(k)}>{SIZES[k].label}</button>
        ))}</div>
        <div className="cats">
          {([['name', 'Nomi'], ['price', 'Narxi'], ['digits', 'Kod raqamlari']] as const).map(([k, v]) => (
            <label key={k} className="lbl-chk"><input type="checkbox" checked={opt[k]} onChange={(e) => setOpt({ ...opt, [k]: e.target.checked })} /> {v}</label>
          ))}
        </div>
        <small className="muted">Termoprinterda (Xprinter, Godex…) chop etish oynasida qog'oz o'lchamini yorliq o'lchamiga, chetlarni "Yo'q" qiling.</small>
      </div>
      <div className="toolbar" style={{ margin: '12px 0' }}>
        <label className="search" style={{ flex: 1 }}><Search size={17} aria-hidden />
          <input className="input" placeholder="Tovar qo'shish: nomi, kodi yoki shtrix-kodi" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Tovar qidirish" /></label>
        {rows.length > 0 && <button className="btn btn-ghost" onClick={() => setRows([])}>Tozalash</button>}
        <button className="btn btn-primary" disabled={total === 0} onClick={print}><Printer size={18} aria-hidden />Chop etish{total ? ` (${total})` : ''}</button>
      </div>
      {q.trim().length >= 2 && <div className="cats">{found.data?.items.filter((p) => !rows.some((r) => r.product_id === p.id)).map((p) => (
        <button key={p.id} className="btn chip" onClick={() => { setRows([...rows, fromProduct(p)]); setQ(''); }}>{p.name} <small className="muted">{som(p.sell_price)}</small></button>
      ))}</div>}
      {noCode.length > 0 && (
        <div className="banner" role="status">{noCode.length} ta tovarning shtrix-kodi yo'q — ular chop etilmaydi.
          {can('product.write') ? <button className="btn btn-ghost" disabled={gen.isPending} onClick={() => gen.mutate()}><Wand2 size={16} aria-hidden />Shtrix-kod yaratish</button>
            : " Do'kon egasidan so'rang."}</div>
      )}
      {msg && <p className="muted">{msg}</p>}
      {rows.length === 0 && <Empty icon={Barcode} title="Yorliq uchun tovar tanlang">Qidiruvdan tovar qo'shing yoki Kirim bo'limida "Yorliq chop etish" tugmasini bosing.</Empty>}
      {rows.length > 0 && (
        <div className="lbl-grid">
          {rows.map((r, i) => (
            <div key={r.product_id} className={`card lbl-row${r.barcode ? '' : ' off'}`}>
              <div className="lbl-prev" style={{ aspectRatio: `${SIZES[size].w} / ${SIZES[size].h}` }}>
                {r.barcode
                  ? <div className="lbl-in" dangerouslySetInnerHTML={{ __html: labelHtml(r, { ...opt, size }) }} />
                  : <span className="muted">shtrix-kod yo'q</span>}
              </div>
              <div className="row">
                <label className="lbl-copies">Nusxa <input className="input num" inputMode="numeric" value={r.copies} onChange={(e) => set(i, e.target.value)} aria-label={`${r.name}: nusxa soni`} /></label>
                <button className="btn btn-ghost btn-icon" aria-label={`${r.name} ni olib tashlash`} onClick={() => setRows(rows.filter((_, j) => j !== i))}><X size={16} /></button>
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
