import { useState } from 'react';
import { Ban, Printer, ReceiptText, Undo2, X } from 'lucide-react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { PaymentType } from '@biznes/schemas';
import { ApiError, api, post } from '../../shared/api/client';
import { useAuth } from '../../shared/auth';
import { qty, som } from '../../shared/format';
import { Empty, PageBar, Tabs } from '../../shared/ui/kit';
import { ShiftHistory } from './Shift';
import { isWeighed, weighedLabel } from './weight';
import { DocActivity } from '../../shared/DocActivity';
import { ExportButton } from '../../shared/ui/ExportButton';

export const PAY_LABEL: Record<PaymentType, string> = { naqd: 'Naqd', karta: 'Karta', click_payme: 'Click', nasiya: 'Nasiya' };
const WHOLE = new Set(['dona', 'quti']);
const todayIso = () => new Date().toLocaleDateString('sv-SE');
const time = (iso: string) => new Date(iso).toLocaleTimeString('uz-UZ', { hour: '2-digit', minute: '2-digit' });
const dateTime = (iso: string) => `${new Date(iso).toLocaleDateString('uz-UZ')} ${time(iso)}`;

export interface ReceiptItem { product_id?: string; name: string; unit: string; qty: number; returned_qty?: number; price: number; amount: number }
export interface ReceiptData {
  id?: string; tenant_name: string; created_at: string; cashier_name?: string; customer_name?: string | null;
  payment_type: PaymentType; items: ReceiptItem[]; discount: number; total: number; returned?: number; service?: number;
  due_date?: string | null; status?: 'done' | 'cancelled'; cancel_reason?: string | null; offline?: boolean;
  usd_cash?: number | null; usd_rate?: number | null;   // 053: dollar bilan to'langan qismi
}
interface SaleRow { id: string; created_at: string; payment_type: PaymentType; total: number; discount: number; returned: number;
  status: 'done' | 'cancelled'; customer_name: string | null; cashier_name: string }

// Chek: ekranda ko'rinadi va "Chop etish" bilan 58 mm printerga chiqadi (boshqa hammasi yashiriladi).
export function Receipt({ r }: { r: ReceiptData }) {
  const gross = r.items.reduce((s, i) => s + i.amount, 0);
  return (
    <div className="receipt">
      <div className="receipt-head"><b>{r.tenant_name}</b><span>{dateTime(r.created_at)}</span>
        {r.id && <span>Chek № {r.id.slice(-8).toUpperCase()}</span>}
        {r.cashier_name && <span>Kassir: {r.cashier_name}</span>}</div>
      {r.status === 'cancelled' && <p className="receipt-stamp">BEKOR QILINGAN{r.cancel_reason ? `: ${r.cancel_reason}` : ''}</p>}
      <table>
        <tbody>
          {r.items.map((i, n) => (
            <tr key={n}>
              <td>{i.name}<br /><small className="num">{isWeighed(i.unit) ? weighedLabel(i.unit, i.qty) : `${qty(i.qty)} ${i.unit}`} × {som(i.price)}
                {i.returned_qty ? ` · qaytarildi ${qty(i.returned_qty)}` : ''}</small></td>
              <td className="r num">{som(i.amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <dl>
        {(r.discount > 0 || (r.service ?? 0) > 0) && <><dt>Summa</dt><dd className="num">{som(gross)}</dd></>}
        {r.discount > 0 && <><dt>Chegirma</dt><dd className="num">−{som(r.discount)}</dd></>}
        {r.service ? <><dt>Xizmat haqi</dt><dd className="num">{som(r.service)}</dd></> : null}
        {r.returned ? <><dt>Qaytarilgan</dt><dd className="num">{som(r.returned)}</dd></> : null}
        <dt><b>Jami</b></dt><dd className="num"><b>{som(r.total)}</b></dd>
        <dt>To'lov</dt><dd>{PAY_LABEL[r.payment_type]}</dd>
        {r.usd_cash && r.usd_rate ? <>
          <dt>Dollar</dt><dd className="num">${r.usd_cash} × {som(r.usd_rate)}</dd>
          {Math.round(r.usd_cash * r.usd_rate) > r.total
            ? <><dt>Qaytim</dt><dd className="num">{som(Math.round(r.usd_cash * r.usd_rate) - r.total)}</dd></>
            : Math.round(r.usd_cash * r.usd_rate) < r.total ? <><dt>So'mda</dt><dd className="num">{som(r.total - Math.round(r.usd_cash * r.usd_rate))}</dd></> : null}
        </> : null}
        {r.customer_name && <><dt>Mijoz</dt><dd>{r.customer_name}</dd></>}
        {r.payment_type === 'nasiya' && r.due_date && <><dt>Muddat</dt><dd className="num">{r.due_date.split('-').reverse().join('.')}</dd></>}
      </dl>
      {r.offline && <p className="muted receipt-note">Internet yo'q: sotuv saqlandi, ulanish tiklanganda yuboriladi.</p>}
      <p className="receipt-note">Xaridingiz uchun rahmat!</p>
    </div>
  );
}

// Sotuvdan keyin chiqadigan chek oynasi
export function ReceiptSheet({ r, onClose }: { r: ReceiptData; onClose: () => void }) {
  return (
    <div className="sheet" onClick={onClose}>
      <div className="card" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Chek">
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>Chek</h2>
          <button className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        <Receipt r={r} />
        <div className="toolbar" style={{ marginTop: 14 }}>
          <button className="btn" onClick={() => window.print()}><Printer size={18} aria-hidden />Chop etish</button>
          <button className="btn btn-primary" style={{ flex: 1 }} onClick={onClose}>Yangi sotuv</button>
        </div>
      </div>
    </div>
  );
}

// Sotuvlar ro'yxati (TZ 6.3): kun bo'yicha, kursor bilan; bosilsa — chek, qaytarish, bekor qilish.
export function Sales() {
  const can = useAuth((s) => s.can);
  const [tab, setTab] = useState<'sales' | 'shifts'>(location.hash.includes('tab=shifts') ? 'shifts' : 'sales');
  if (!can('report.read')) return <SalesList />;
  return (
    <>
      <Tabs value={tab} onChange={setTab} items={[{ id: 'sales', label: 'Sotuvlar' }, { id: 'shifts', label: 'Smenalar' }]} />
      <div style={{ marginTop: 12 }}>{tab === 'sales' ? <SalesList /> : <ShiftHistory />}</div>
    </>
  );
}

function SalesList() {
  const [day, setDay] = useState(todayIso());
  const [open, setOpen] = useState<string | null>(null);
  const q = useInfiniteQuery({
    queryKey: ['sales', day],
    queryFn: ({ pageParam }) => api<SaleRow[]>(`/v1/sales?day=${day}&limit=50${pageParam ? `&before=${pageParam}` : ''}`),
    initialPageParam: '',
    getNextPageParam: (last) => (last.length === 50 ? last.at(-1)!.id : undefined),
  });
  const [pf, setPf] = useState<PaymentType | 'cancelled' | ''>('');
  const match = (s: SaleRow) => (pf === '' ? true : pf === 'cancelled' ? s.status === 'cancelled' : s.status === 'done' && s.payment_type === pf);
  const rows = (q.data?.pages.flat() ?? []).filter(match);
  const done = rows.filter((s) => s.status === 'done');
  const sum = done.reduce((s, r) => s + r.total, 0);
  const exportRows = async () => {
    const all: SaleRow[] = [];
    let before = '';
    for (;;) {
      const page = await api<SaleRow[]>(`/v1/sales?day=${day}&limit=50${before ? `&before=${before}` : ''}`);
      all.push(...page);
      if (page.length < 50 || all.length >= 5000) break;
      before = page.at(-1)!.id;
    }
    return {
      cols: [{ title: 'Vaqt', width: 8 }, { title: 'Chek №', width: 11 }, { title: 'Kassir' }, { title: 'Mijoz' }, { title: "To'lov", width: 10 },
        { title: 'Chegirma', type: 'money' as const }, { title: 'Qaytarilgan', type: 'money' as const }, { title: 'Jami', type: 'money' as const }, { title: 'Holat', width: 10 }],
      rows: all.filter(match).map((s) => [time(s.created_at), s.id.slice(-8).toUpperCase(), s.cashier_name, s.customer_name, PAY_LABEL[s.payment_type],
        s.discount || null, s.returned || null, s.status === 'done' ? s.total : null, s.status === 'done' ? 'Sotildi' : 'Bekor']),
    };
  };
  return (
    <>
      <PageBar actions={<input type="date" className="input" aria-label="Kun" value={day} max={todayIso()}
        onChange={(e) => e.target.value && setDay(e.target.value)} />}>
        <span className="muted">{done.length} ta sotuv · <b className="num">{som(sum)}</b>{q.hasNextPage ? ' (yana bor)' : ''}</span>
      </PageBar>
      <div className="toolbar">
        {([['', 'Hammasi'], ['naqd', 'Naqd'], ['karta', 'Karta'], ['click_payme', 'Click'], ['nasiya', 'Nasiya'], ['cancelled', 'Bekor']] as const).map(([k, l]) => (
          <button key={k} className="btn chip" aria-pressed={pf === k} onClick={() => setPf(k)}>{l}</button>
        ))}
        <ExportButton file={`sotuvlar_${day}`} sheet={`Sotuvlar ${day}`} load={exportRows} />
      </div>
      {q.isLoading && <div className="card"><div className="skeleton" style={{ height: 160 }} /></div>}
      {q.error && <p className="error">{(q.error as Error).message}</p>}
      {q.data && rows.length === 0 && <Empty icon={ReceiptText} title="Bu kunda sotuv yo'q" />}
      <div className="list">
        {rows.map((s) => (
          <button key={s.id} className="card sale-row" onClick={() => setOpen(s.id)}>
            <span className="num muted">{time(s.created_at)}</span>
            <span className="who">{s.customer_name ?? PAY_LABEL[s.payment_type]}
              <small>{s.cashier_name}{s.customer_name ? ` · ${PAY_LABEL[s.payment_type]}` : ''}</small></span>
            <span className="r">
              <b className={`num${s.status === 'cancelled' ? ' strike' : ''}`}>{som(s.total)}</b>
              {s.status === 'cancelled' ? <small className="badge badge-bad">Bekor</small>
                : s.returned > 0 ? <small className="badge badge-warn">Qaytarilgan</small>
                : s.discount > 0 ? <small className="muted">chegirma {som(s.discount)}</small> : null}
            </span>
          </button>
        ))}
      </div>
      {q.hasNextPage && (
        <button className="btn" style={{ width: '100%', marginTop: 10 }} disabled={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>
          {q.isFetchingNextPage ? 'Yuklanmoqda…' : "Yana ko'rsatish"}</button>
      )}
      {open && <SaleSheet id={open} onClose={() => setOpen(null)} />}
    </>
  );
}

type SaleDetail = Omit<ReceiptData, 'items'> & { id: string; status: 'done' | 'cancelled'; items: (ReceiptItem & { product_id: string })[] };

function SaleSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const qc = useQueryClient();
  const can = useAuth((s) => s.can);
  const [mode, setMode] = useState<'view' | 'return' | 'cancel'>('view');
  const [reason, setReason] = useState('');
  const [back, setBack] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [returnKey] = useState(() => crypto.randomUUID());
  const s = useQuery({ queryKey: ['sale', id], queryFn: () => api<SaleDetail>(`/v1/sales/${id}`) });
  const refresh = () => {
    for (const k of ['sale', 'sales', 'products', 'dashboard', 'debts', 'reports']) void qc.invalidateQueries({ queryKey: [k] });
  };
  const act = useMutation({
    mutationFn: async () => {
      if (mode === 'cancel') return post(`/v1/sales/${id}/cancel`, { reason: reason.trim() });
      const items = Object.entries(back).map(([product_id, v]) => ({ product_id, qty: Number(v.replace(',', '.')) }))
        .filter((i) => i.qty > 0);
      if (items.length === 0) throw new ApiError(400, 'validation', 'Qaytariladigan miqdorni kiriting');
      return post(`/v1/sales/${id}/return`, { reason: reason.trim(), items }, returnKey);
    },
    onSuccess: () => { refresh(); setMode('view'); setBack({}); setReason(''); setError(''); },
    onError: (e) => setError(e instanceof ApiError ? e.message : 'Xato'),
  });
  const d = s.data;
  const canAll = can('sale.read_all');   // izoh va fayllar (054) — sotuvlarni ko'ra oladigan
  const canFix = can('sale.cancel') && d?.status === 'done';
  return (
    <div className="sheet" onClick={onClose}>
      <div className="card" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Sotuv">
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>Sotuv</h2>
          <button className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        {s.isLoading && <div className="skeleton" style={{ height: 200 }} />}
        {s.error && <p className="error">{(s.error as Error).message}</p>}
        {d && mode === 'view' && (
          <>
            <Receipt r={d} />
            <div className="toolbar" style={{ marginTop: 14 }}>
              <button className="btn" onClick={() => window.print()}><Printer size={18} aria-hidden />Chop etish</button>
              {canFix && <button className="btn" onClick={() => setMode('return')}><Undo2 size={18} aria-hidden />Qaytarish</button>}
              {canFix && <button className="btn btn-danger" onClick={() => setMode('cancel')}><Ban size={18} aria-hidden />Bekor qilish</button>}
            </div>
            {canAll && <DocActivity entity="sale" id={id} />}
          </>
        )}
        {d && mode !== 'view' && (
          <form onSubmit={(e) => { e.preventDefault(); act.mutate(); }}>
            {mode === 'return' ? (
              <>
                <p className="muted">Mijoz qaytargan miqdorni kiriting. Tovar omborga qaytadi, sotuv summasi kamayadi.</p>
                {d.items.filter((i) => i.qty > 0).map((i) => (
                  <div key={i.product_id} className="field">
                    <label htmlFor={`r-${i.product_id}`}>{i.name} <small className="muted num">(sotilgan {qty(i.qty)} {i.unit})</small></label>
                    <input id={`r-${i.product_id}`} className="input" inputMode={WHOLE.has(i.unit) ? 'numeric' : 'decimal'} placeholder="0"
                      value={back[i.product_id] ?? ''} onChange={(e) => setBack({ ...back, [i.product_id]: e.target.value })} />
                  </div>
                ))}
              </>
            ) : <p>Sotuv to'liq bekor qilinadi: barcha tovarlar omborga qaytadi{d.payment_type === 'nasiya' ? ', mijoz qarzi kamayadi' : ''}.</p>}
            <div className="field"><label htmlFor="rr">Sababi</label>
              <input id="rr" className="input" required minLength={2} value={reason} onChange={(e) => setReason(e.target.value)}
                placeholder={mode === 'return' ? 'masalan: yaroqsiz' : "masalan: kassir adashdi"} /></div>
            {error && <p className="error" role="alert">{error}</p>}
            <div className="toolbar">
              <button type="button" className="btn" onClick={() => { setMode('view'); setError(''); }}>Orqaga</button>
              <button className={`btn ${mode === 'cancel' ? 'btn-danger' : 'btn-primary'}`} style={{ flex: 1 }} disabled={act.isPending}>
                {act.isPending ? 'Saqlanmoqda…' : mode === 'cancel' ? 'Bekor qilish' : 'Qaytarish'}</button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
