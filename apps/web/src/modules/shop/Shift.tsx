import { useState } from 'react';
import { LockKeyhole, Printer, Wallet, X } from 'lucide-react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api, post } from '../../shared/api/client';
import { dayShort, som } from '../../shared/format';
import { Empty } from '../../shared/ui/kit';
import { ExpenseSheet } from './Expenses';
import { PAY_LABEL } from './Sales';

// Kassa smenasi (ERPNext: POS Opening/Closing Entry): ochishda kassadagi naqd, yopishda sanalgan naqd.
interface Summary {
  opening_cash: number; sales: Record<string, number>; sales_count: number; payments: Record<string, number>;
  cash_refunds: number; cash_expenses: number; expenses: number; expected_cash: number;
}
interface Current { shift: { id: string; opened_at: string; opening_cash: number; summary: Summary } | null }
interface Closed { id: string; opened_at: string; closed_at: string; opening_cash: number; closing_cash: number; expected_cash: number;
  difference: number; summary: Summary; note: string; user_name?: string; branch_name?: string }

const time = (iso: string) => new Date(iso).toLocaleTimeString('uz-UZ', { hour: '2-digit', minute: '2-digit' });
const dateTime = (iso: string) => `${new Date(iso).toLocaleDateString('uz-UZ')} ${time(iso)}`;
const toInt = (v: string) => Math.round(Number(v.replace(/\s/g, '')) || 0);

export function useShift() {
  return useQuery({ queryKey: ['shift'], queryFn: () => api<Current>('/v1/shifts/current'), staleTime: 15_000, retry: false });
}

// Kassa tepasidagi qator: smena holati, "Xarajat", ochish/yopish
export function ShiftBar() {
  const s = useShift();
  const [dialog, setDialog] = useState<'open' | 'close' | 'expense' | null>(null);
  const [closed, setClosed] = useState<Closed | null>(null);
  if (s.isError || !s.data) return null;                 // oflayn yoki yuklanmoqda — kassaga xalal bermaydi
  const sh = s.data.shift;
  return (
    <>
      {sh ? (
        <div className="shiftbar" role="status">
          <span><b>Smena</b> {time(sh.opened_at)} dan · kassada <b className="num">{som(sh.summary.expected_cash)}</b></span>
          <button className="btn btn-ghost" onClick={() => setDialog('expense')}><Wallet size={16} aria-hidden />Xarajat</button>
          <button className="btn" onClick={() => setDialog('close')}><LockKeyhole size={16} aria-hidden />Smenani yopish</button>
        </div>
      ) : (
        <div className="banner" role="status">
          <span style={{ flex: 1 }}>Smena ochilmagan. Kassadagi pulni sanab, smenani oching — kun oxirida farq ko'rinadi.</span>
          <button className="btn btn-primary" onClick={() => setDialog('open')}>Smenani ochish</button>
        </div>
      )}
      {dialog === 'open' && <OpenSheet onClose={() => setDialog(null)} />}
      {dialog === 'expense' && <ExpenseSheet onClose={() => setDialog(null)} />}
      {dialog === 'close' && sh && <CloseSheet id={sh.id} summary={sh.summary} onClose={() => setDialog(null)}
        onClosed={(c) => { setDialog(null); setClosed(c); }} />}
      {closed && <ZReport s={closed} onClose={() => setClosed(null)} />}
    </>
  );
}

function OpenSheet({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const [cash, setCash] = useState('');
  const [error, setError] = useState('');
  const open = useMutation({
    mutationFn: () => post('/v1/shifts/open', { opening_cash: toInt(cash) }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['shift'] }); onClose(); },
    onError: (e) => setError(e instanceof ApiError ? e.message : "Internet yo'q: smenani ochish uchun aloqa kerak"),
  });
  return (
    <div className="sheet" onClick={onClose}>
      <form className="card" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); open.mutate(); }}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>Smenani ochish</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        <p className="muted">Kassadagi naqd pulni sanang va yozing (maydalash uchun qoldirilgan pul).</p>
        <div className="field"><label htmlFor="so">Kassadagi naqd (so'm)</label>
          <input id="so" className="input num" inputMode="numeric" autoFocus placeholder="0" value={cash} onChange={(e) => setCash(e.target.value)} /></div>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn btn-primary" style={{ width: '100%' }} disabled={open.isPending}>{open.isPending ? 'Ochilmoqda…' : 'Smenani ochish'}</button>
      </form>
    </div>
  );
}

function Lines({ s }: { s: Summary }) {
  const rows: [string, number, boolean?][] = [
    ["Boshlang'ich naqd", s.opening_cash],
    ['Naqd sotuv', s.sales.naqd ?? 0],
    ['Qarz to\'lovi (naqd)', s.payments.naqd ?? 0],
    ['Qaytarilgan (naqd)', -s.cash_refunds],
    ['Xarajat (naqd)', -s.cash_expenses],
  ];
  return (
    <dl className="cart-sum z-lines">
      {rows.filter(([, v], i) => i === 0 || v !== 0).map(([k, v]) => <Row key={k} k={k} v={v} />)}
      <dt><b>Kassada bo'lishi kerak</b></dt><dd className="num"><b>{som(s.expected_cash)}</b></dd>
    </dl>
  );
}
const Row = ({ k, v }: { k: string; v: number }) => <><dt>{k}</dt><dd className="num">{v < 0 ? `−${som(-v)}` : som(v)}</dd></>;

function CloseSheet({ id, summary, onClose, onClosed }: { id: string; summary: Summary; onClose: () => void; onClosed: (c: Closed) => void }) {
  const qc = useQueryClient();
  const [cash, setCash] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const counted = toInt(cash);
  const diff = counted - summary.expected_cash;
  const close = useMutation({
    mutationFn: () => post<Closed>(`/v1/shifts/${id}/close`, { closing_cash: counted, ...(note.trim() ? { note: note.trim() } : {}) }),
    onSuccess: (c) => { void qc.invalidateQueries({ queryKey: ['shift'] }); void qc.invalidateQueries({ queryKey: ['shifts'] }); onClosed(c); },
    onError: (e) => setError(e instanceof ApiError ? e.message : "Internet yo'q: smenani yopish uchun aloqa kerak"),
  });
  return (
    <div className="sheet" onClick={onClose}>
      <form className="card" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); close.mutate(); }}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>Smenani yopish</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        <Lines s={summary} />
        <div className="field" style={{ marginTop: 12 }}><label htmlFor="sc">Sanalgan naqd (so'm)</label>
          <input id="sc" className="input num" inputMode="numeric" autoFocus required placeholder="0" value={cash} onChange={(e) => setCash(e.target.value)} /></div>
        {cash !== '' && (
          <p className={`z-diff ${diff < 0 ? 'bad' : diff > 0 ? 'warn' : 'ok'}`} role="status">
            {diff === 0 ? 'Farq yo\'q — hammasi joyida' : diff < 0 ? `Kamomad: ${som(-diff)}` : `Ortiqcha: ${som(diff)}`}</p>
        )}
        {diff !== 0 && cash !== '' && (
          <div className="field"><label htmlFor="sn">Izoh (farq sababi)</label>
            <input id="sn" className="input" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} /></div>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn btn-primary" style={{ width: '100%' }} disabled={close.isPending || cash === ''}>
          {close.isPending ? 'Yopilmoqda…' : 'Smenani yopish'}</button>
      </form>
    </div>
  );
}

// Z-hisobot: yopilgan smena natijasi (chop etish mumkin)
function ZReport({ s, onClose }: { s: Closed; onClose: () => void }) {
  return (
    <div className="sheet" onClick={onClose}>
      <div className="card" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Smena hisoboti">
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>Smena hisoboti</h2>
          <button className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        <ShiftDetail s={s} />
        <div className="toolbar" style={{ marginTop: 14 }}>
          <button className="btn" onClick={() => window.print()}><Printer size={18} aria-hidden />Chop etish</button>
          <button className="btn btn-primary" style={{ flex: 1 }} onClick={onClose}>Tayyor</button>
        </div>
      </div>
    </div>
  );
}

function ShiftDetail({ s }: { s: Closed }) {
  const pays = Object.entries(s.summary.sales);
  return (
    <div className="receipt">
      <div className="receipt-head">{s.user_name && <b>{s.user_name}</b>}
        <span>{dateTime(s.opened_at)} — {time(s.closed_at)}</span>{s.branch_name && <span>{s.branch_name}</span>}</div>
      <dl>
        {pays.map(([k, v]) => <Row key={k} k={`Sotuv: ${PAY_LABEL[k as keyof typeof PAY_LABEL] ?? k}`} v={v} />)}
        <dt>Sotuvlar soni</dt><dd className="num">{s.summary.sales_count}</dd>
        {s.summary.expenses > 0 && <Row k="Xarajatlar (jami)" v={s.summary.expenses} />}
      </dl>
      <Lines s={s.summary} />
      <dl>
        <dt>Sanalgan</dt><dd className="num">{som(s.closing_cash)}</dd>
        <dt><b>Farq</b></dt><dd className={`num z-diff ${s.difference < 0 ? 'bad' : s.difference > 0 ? 'warn' : 'ok'}`}>
          <b>{s.difference === 0 ? '0' : s.difference < 0 ? `−${som(-s.difference)}` : `+${som(s.difference)}`}</b></dd>
      </dl>
      {s.note && <p className="receipt-note">{s.note}</p>}
    </div>
  );
}

// Smenalar tarixi (egasi): kim, qachon, farq
export function ShiftHistory() {
  const [open, setOpen] = useState<Closed | null>(null);
  const q = useInfiniteQuery({
    queryKey: ['shifts'],
    queryFn: ({ pageParam }) => api<(Closed & { closed_at: string | null })[]>(`/v1/shifts${pageParam ? `?before=${pageParam}` : ''}`),
    initialPageParam: '',
    getNextPageParam: (last) => (last.length === 50 ? last.at(-1)!.id : undefined),
  });
  const rows = q.data?.pages.flat() ?? [];
  return (
    <>
      {q.isLoading && <div className="card"><div className="skeleton" style={{ height: 120 }} /></div>}
      {q.data && rows.length === 0 && <Empty icon={LockKeyhole} title="Smenalar yo'q">Kassir kassada "Smenani ochish" ni bossin.</Empty>}
      <div className="list">
        {rows.map((s) => (
          <button key={s.id} className="card sale-row" disabled={!s.closed_at} onClick={() => s.closed_at && setOpen(s)}>
            <span className="num muted">{dayShort(new Date(s.opened_at).toLocaleDateString('sv-SE'))}</span>
            <span className="who">{s.user_name}<small>{time(s.opened_at)} — {s.closed_at ? time(s.closed_at) : 'ochiq'}{s.branch_name ? ` · ${s.branch_name}` : ''}</small></span>
            <span className="r">
              {s.closed_at ? <>
                <b className="num">{som(s.closing_cash)}</b>
                <small className={`badge ${s.difference < 0 ? 'badge-bad' : s.difference > 0 ? 'badge-warn' : 'badge-ok'}`}>
                  {s.difference === 0 ? 'farq yo\'q' : s.difference < 0 ? `−${som(-s.difference)}` : `+${som(s.difference)}`}</small>
              </> : <small className="badge badge-ok">Ochiq</small>}
            </span>
          </button>
        ))}
      </div>
      {q.hasNextPage && <button className="btn" style={{ width: '100%', marginTop: 10 }} onClick={() => void q.fetchNextPage()}>Yana ko'rsatish</button>}
      {open && <ZReport s={open} onClose={() => setOpen(null)} />}
    </>
  );
}
