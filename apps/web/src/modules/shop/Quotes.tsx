import { useEffect, useState } from 'react';
import { FileText, Plus, Printer, Search, Send, X } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { PaymentType, Product } from '@biznes/schemas';
import { ApiError, api, post } from '../../shared/api/client';
import { qty, som, somShort } from '../../shared/format';
import { Empty, Kpi } from '../../shared/ui/kit';
import { DocActivity } from '../../shared/DocActivity';

// Tijorat takliflari (030): mijozga narx taklifi → chop etish / yuborish → qabul → sotuvga aylantirish.
type Status = 'draft' | 'sent' | 'accepted' | 'rejected' | 'converted';
interface Row { id: string; number: number; customer_name: string; customer_phone: string; valid_until: string; status: Status; created_at: string; total: number; lines: number; expired: boolean }
interface Item { product_id: string; name: string; code: string; unit: string; stock: number; sell_price: number; qty: number; price: number }
interface Quote extends Row { note: string; tenant_name: string; created_by_name: string; customer_id: string | null; sale_id: string | null; items: Item[] }
type Line = { product_id: string; name: string; unit: string; list: number; qty: string; price: string };

const STATUS: Record<Status, string> = { draft: 'Qoralama', sent: 'Yuborildi', accepted: 'Qabul qilindi', rejected: 'Rad etildi', converted: 'Sotildi' };
const BADGE: Record<Status, string> = { draft: 'badge-warn', sent: 'badge-warn', accepted: 'badge-ok', rejected: 'badge-bad', converted: 'badge-ok' };
const PAYS: { id: PaymentType; label: string }[] = [{ id: 'naqd', label: 'Naqd' }, { id: 'karta', label: 'Karta' }, { id: 'click_payme', label: 'Click/Payme' }, { id: 'nasiya', label: 'Nasiya' }];
const dmy = (d: string) => d.slice(0, 10).split('-').reverse().join('.');
const num = (s: string) => Number(s.replace(/\s/g, '').replace(',', '.'));
const errText = (e: unknown) => (e instanceof ApiError ? e.message : "Aloqa yo'q");
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const useInvalidate = () => {
  const qc = useQueryClient();
  return () => { for (const k of ['quotes', 'quote', 'products']) void qc.invalidateQueries({ queryKey: [k] }); };
};

function quoteText(q: Quote) {
  return [`Tijorat taklifi №${q.number} — ${q.tenant_name}`, `Kimga: ${q.customer_name}`, '',
    ...q.items.map((i, n) => `${n + 1}. ${i.name} — ${qty(i.qty)} ${i.unit} × ${som(i.price)} = ${som(Math.round(i.qty * i.price))}`), '',
    `Jami: ${som(q.total)}`, `Taklif ${dmy(q.valid_until)} gacha amal qiladi.`, q.note].filter((x) => x !== undefined).join('\n').trim();
}
function printQuote(q: Quote) {
  const w = window.open('', '_blank', 'width=800,height=900');
  if (!w) return;
  const rows = q.items.map((i, n) => `<tr><td>${n + 1}</td><td>${esc(i.name)}</td><td class="r">${qty(i.qty)} ${esc(i.unit)}</td><td class="r">${som(i.price)}</td><td class="r">${som(Math.round(i.qty * i.price))}</td></tr>`).join('');
  w.document.open();
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Tijorat taklifi №${q.number}</title><style>
    body{font:14px/1.5 Arial,sans-serif;color:#111;margin:32px}h1{font-size:20px;margin:0 0 4px}table{width:100%;border-collapse:collapse;margin:16px 0}
    th,td{border:1px solid #bbb;padding:6px 8px;text-align:left}th{background:#f2f2f2}.r{text-align:right}.tot{font-size:16px;font-weight:700;text-align:right}
    .muted{color:#555}@page{margin:16mm}</style></head><body>
    <h1>${esc(q.tenant_name)}</h1><div class="muted">Tijorat taklifi №${q.number} · ${dmy(q.created_at)}</div>
    <p><b>Kimga:</b> ${esc(q.customer_name)}${q.customer_phone ? ` · ${esc(q.customer_phone)}` : ''}</p>
    <table><thead><tr><th>№</th><th>Nomi</th><th class="r">Miqdori</th><th class="r">Narxi</th><th class="r">Summasi</th></tr></thead><tbody>${rows}</tbody></table>
    <div class="tot">Jami: ${som(q.total)}</div>
    <p>Taklif <b>${dmy(q.valid_until)}</b> gacha amal qiladi.</p>${q.note ? `<p>${esc(q.note)}</p>` : ''}
    <p class="muted" style="margin-top:40px">Mas'ul: ${esc(q.created_by_name)} ____________________</p></body></html>`);
  w.document.close();
  w.onload = () => { w.focus(); w.print(); };
}

export function Quotes() {
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [edit, setEdit] = useState<Quote | 'new' | null>(null);
  const list = useQuery({ queryKey: ['quotes', all], queryFn: () => api<Row[]>(`/v1/quotes${all ? '' : '?open=1'}`) });
  const rows = list.data ?? [];
  const live = rows.filter((r) => ['draft', 'sent', 'accepted'].includes(r.status) && !r.expired);
  return (
    <>
      <div className="kpis2">
        <Kpi icon={FileText} tone="info" label="Ochiq takliflar" value={list.data ? live.length : '—'} hint={list.data ? `jami ${somShort(live.reduce((s, r) => s + r.total, 0))}` : undefined} />
        <Kpi icon={Send} tone="ok" label="Qabul qilingan" value={list.data ? rows.filter((r) => r.status === 'accepted').length : '—'} hint="sotuvga aylantirish kutilmoqda" />
      </div>
      <div className="toolbar" style={{ marginBottom: 12 }}>
        <button className="btn chip" aria-pressed={!all} onClick={() => setAll(false)}>Ochiq</button>
        <button className="btn chip" aria-pressed={all} onClick={() => setAll(true)}>Hammasi</button>
        <span style={{ flex: 1 }} />
        <button className="btn btn-primary" onClick={() => setEdit('new')}><Plus size={18} aria-hidden />Taklif</button>
      </div>
      {list.data?.length === 0 && <Empty icon={FileText} title="Taklif yo'q">Mijozga narx taklifi: tovarlar, kelishilgan narx, amal qilish muddati — chop eting yoki Telegram'da yuboring.</Empty>}
      <div className="proj-grid">
        {rows.map((r) => (
          <button key={r.id} className={`card proj-card${r.expired ? ' late' : ''}`} onClick={() => setOpen(r.id)}>
            <span className="row"><b>№{r.number} · {r.customer_name}</b><span className={`badge ${BADGE[r.status]}`}>{STATUS[r.status]}</span></span>
            <small className="muted">{dmy(r.created_at)} · {r.lines} ta tovar{r.customer_phone ? ` · ${r.customer_phone}` : ''}</small>
            <span className="row"><b className="num">{som(r.total)}</b><small className={r.expired ? 'error' : 'muted'}>{r.expired ? 'muddati o\'tgan' : `${dmy(r.valid_until)} gacha`}</small></span>
          </button>
        ))}
      </div>
      {open && <QuoteSheet id={open} onClose={() => setOpen(null)} onEdit={(q) => { setOpen(null); setEdit(q); }} />}
      {edit && <EditSheet quote={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onSaved={(id) => { setEdit(null); setOpen(id); }} />}
    </>
  );
}

function QuoteSheet({ id, onClose, onEdit }: { id: string; onClose: () => void; onEdit: (q: Quote) => void }) {
  const refresh = useInvalidate();
  const q = useQuery({ queryKey: ['quote', id], queryFn: () => api<Quote>(`/v1/quotes/${id}`) });
  const [pay, setPay] = useState<PaymentType>('karta');
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [msg, setMsg] = useState('');
  useEffect(() => { setKey(crypto.randomUUID()); }, [pay]);
  const status = useMutation({ mutationFn: (s: 'sent' | 'accepted' | 'rejected') => post(`/v1/quotes/${id}/status`, { status: s }),
    onSuccess: () => { setMsg(''); refresh(); }, onError: (e) => setMsg(errText(e)) });
  const convert = useMutation({ mutationFn: () => post<{ total: number }>(`/v1/quotes/${id}/convert`, { payment_type: pay }, key),
    onSuccess: (r) => { setMsg(`Sotuv yozildi: ${som(r.total)}`); refresh(); }, onError: (e) => setMsg(errText(e)) });
  const o = q.data;
  const share = () => o && window.open(`https://t.me/share/url?url=${encodeURIComponent(' ')}&text=${encodeURIComponent(quoteText(o))}`, '_blank', 'noopener');
  const short = o ? o.items.filter((i) => i.stock < i.qty) : [];
  return (
    <div className="sheet" onClick={onClose}>
      <div className="card order-sheet proj-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>{o ? `Taklif №${o.number} · ${o.customer_name}` : '…'}</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        {o && (
          <>
            <small className="muted"><span className={`badge ${BADGE[o.status]}`}>{STATUS[o.status]}</span> {dmy(o.created_at)} · {o.created_by_name}
              {o.customer_phone && <> · <a href={`tel:${o.customer_phone}`}>{o.customer_phone}</a></>} · {o.expired ? <span className="error">muddati o'tgan</span> : `${dmy(o.valid_until)} gacha`}</small>
            <div className="table-wrap"><table className="table">
              <thead><tr><th>Tovar</th><th className="num">Miqdor</th><th className="num">Narx</th><th className="num">Summa</th></tr></thead>
              <tbody>{o.items.map((i) => (
                <tr key={i.product_id}><td>{i.name}{i.price < i.sell_price && <small className="muted"> (chakana {som(i.sell_price)})</small>}</td>
                  <td className="num">{qty(i.qty)} {i.unit}</td><td className="num">{som(i.price)}</td><td className="num">{som(Math.round(i.qty * i.price))}</td></tr>
              ))}</tbody>
            </table></div>
            <div className="row"><span className="muted">{o.note}</span><b className="num">Jami: {som(o.total)}</b></div>
            <div className="cats">
              {['draft', 'sent'].includes(o.status) && <button className="btn" onClick={() => onEdit(o)}>Tahrirlash</button>}
              <button className="btn" onClick={() => printQuote(o)}><Printer size={16} aria-hidden />Chop etish</button>
              <button className="btn" onClick={() => { share(); if (o.status === 'draft') status.mutate('sent'); }}><Send size={16} aria-hidden />Telegram</button>
              {['draft', 'rejected'].includes(o.status) && <button className="btn" onClick={() => status.mutate('sent')}>Yuborildi</button>}
              {['draft', 'sent'].includes(o.status) && <button className="btn btn-success" onClick={() => status.mutate('accepted')}>Mijoz rozi</button>}
              {['draft', 'sent'].includes(o.status) && <button className="btn btn-ghost" onClick={() => status.mutate('rejected')}>Rad etdi</button>}
            </div>
            {['sent', 'accepted'].includes(o.status) && (
              <div className="proj-costform">
                <b>Sotuvga aylantirish</b>
                <div className="pays">{PAYS.map((p) => <button key={p.id} type="button" className="btn chip" aria-pressed={pay === p.id} onClick={() => setPay(p.id)}>{p.label}</button>)}</div>
                {short.length > 0 && <small className="error">Omborda yetmaydi: {short.map((i) => `${i.name} (${qty(i.stock)} ${i.unit})`).join(', ')}</small>}
                <button className="btn btn-success" disabled={convert.isPending || short.length > 0} onClick={() => convert.mutate()}>{convert.isPending ? 'Saqlanmoqda…' : `Sotish: ${som(o.total)}`}</button>
              </div>
            )}
            {msg && <small className={msg.startsWith('Sotuv') ? 'muted' : 'error'}>{msg}</small>}
            <DocActivity entity="quote" id={o.id} />
          </>
        )}
      </div>
    </div>
  );
}

function EditSheet({ quote, onClose, onSaved }: { quote: Quote | null; onClose: () => void; onSaved: (id: string) => void }) {
  const refresh = useInvalidate();
  const [f, setF] = useState({ name: quote?.customer_name ?? '', phone: quote?.customer_phone || '+998', valid: quote?.valid_until ?? '', note: quote?.note ?? '' });
  const [lines, setLines] = useState<Line[]>(quote ? quote.items.map((i) => ({ product_id: i.product_id, name: i.name, unit: i.unit, list: i.sell_price, qty: String(i.qty), price: String(i.price) })) : []);
  const [q, setQ] = useState('');
  const [error, setError] = useState('');
  const found = useQuery({ queryKey: ['products', 'quote', q], enabled: q.trim().length >= 2,
    queryFn: () => api<{ items: Product[] }>(`/v1/products?sellable=1&limit=8&q=${encodeURIComponent(q.trim())}`) });
  const save = useMutation({
    mutationFn: () => {
      const body = { customer_id: quote?.customer_id ?? null, customer_name: f.name.trim(), customer_phone: /^\+998\d{9}$/.test(f.phone) ? f.phone : '',
        ...(f.valid ? { valid_until: f.valid } : {}), note: f.note.trim(),
        items: lines.map((l) => ({ product_id: l.product_id, qty: num(l.qty), price: Math.round(num(l.price) || 0) })) };
      return quote ? api<{ id: string }>(`/v1/quotes/${quote.id}`, { method: 'PUT', body: JSON.stringify(body) }) : post<{ id: string }>('/v1/quotes', body);
    },
    onSuccess: (r) => { refresh(); onSaved(r.id); }, onError: (e) => setError(errText(e)),
  });
  const set = (i: number, k: 'qty' | 'price', v: string) => setLines(lines.map((l, j) => (j === i ? { ...l, [k]: v } : l)));
  const total = lines.reduce((s, l) => s + Math.round((num(l.qty) || 0) * (num(l.price) || 0)), 0);
  const valid = f.name.trim() && lines.length > 0 && lines.every((l) => num(l.qty) > 0 && num(l.price) >= 0);
  return (
    <div className="sheet" onClick={onClose}>
      <form className="card order-sheet proj-sheet" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>{quote ? `Taklif №${quote.number}: tahrirlash` : 'Yangi tijorat taklifi'}</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        <div className="svc-two">
          <div className="field"><label htmlFor="qn">Mijoz (korxona yoki shaxs)</label><input id="qn" className="input" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
          <div className="field"><label htmlFor="qp">Telefon</label><input id="qp" className="input num" inputMode="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></div>
        </div>
        <div className="po-lines">{lines.map((l, i) => (
          <div key={l.product_id} className="po-line">
            <span className="who"><b>{l.name}</b><small className="muted">chakana {som(l.list)} / {l.unit}</small></span>
            <input className="input num" inputMode="decimal" value={l.qty} onChange={(e) => set(i, 'qty', e.target.value)} aria-label={`${l.name} miqdori`} />
            <input className="input num" inputMode="numeric" value={l.price} onChange={(e) => set(i, 'price', e.target.value)} aria-label={`${l.name} narxi`} />
            <button type="button" className="btn btn-ghost btn-icon" aria-label={`${l.name} ni olib tashlash`} onClick={() => setLines(lines.filter((_, j) => j !== i))}><X size={16} /></button>
          </div>
        ))}</div>
        <label className="search"><Search size={17} aria-hidden />
          <input className="input" placeholder="Tovar qo'shish" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Tovar qidirish" /></label>
        {q.trim().length >= 2 && <div className="cats">{found.data?.items.filter((p) => !lines.some((l) => l.product_id === p.id)).map((p) => (
          <button key={p.id} type="button" className="btn chip" onClick={() => { setLines([...lines, { product_id: p.id, name: p.name, unit: p.unit, list: p.sell_price, qty: '1', price: String(p.sell_price) }]); setQ(''); }}>
            {p.name} <small className="muted">{som(p.sell_price)}</small></button>
        ))}</div>}
        <div className="svc-two">
          <div className="field"><label htmlFor="qv">Amal qilish muddati</label><input id="qv" type="date" className="input" value={f.valid} onChange={(e) => setF({ ...f, valid: e.target.value })} />
            {!f.valid && !quote && <small className="muted">bo'sh — 14 kun</small>}</div>
          <div className="field"><label htmlFor="qno">Izoh (shartlar)</label><input id="qno" className="input" placeholder="Yetkazib berish bepul, 50% oldindan" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></div>
        </div>
        <div className="row"><span className="muted">{lines.length} ta tovar · narx chakanadan yuqori bo'lmasin</span><b className="num">{som(total)}</b></div>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn btn-primary" style={{ width: '100%' }} disabled={save.isPending || !valid}>{save.isPending ? 'Saqlanmoqda…' : 'Saqlash'}</button>
      </form>
    </div>
  );
}
