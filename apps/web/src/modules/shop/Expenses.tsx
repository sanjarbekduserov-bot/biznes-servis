import { Fragment, useState } from 'react';
import { Plus, Wallet, X } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ExpenseCategory } from '@biznes/schemas';
import { ApiError, api, post } from '../../shared/api/client';
import { useAuth } from '../../shared/auth';
import { useTenant } from '../../shared/tenant';
import { som } from '../../shared/format';
import { Empty, PageBar } from '../../shared/ui/kit';
import { ExportButton } from '../../shared/ui/ExportButton';

export const CATEGORY: Record<ExpenseCategory, string> = {
  ijara: 'Ijara', kommunal: 'Kommunal', maosh: 'Maosh', transport: 'Transport', soliq: 'Soliq', xojalik: "Xo'jalik", boshqa: 'Boshqa',
};
const METHOD: Record<string, string> = { naqd: 'Naqd (kassadan)', karta: 'Karta', click_payme: 'Click' };
interface Expense { id: string; day: string; category: ExpenseCategory; amount: number; method: string; note: string;
  cancelled_at: string | null; user_id: string; user_name: string }
interface ExpenseList { items: Expense[]; totals: { total: number; by_category: Partial<Record<ExpenseCategory, number>> } | null }

const monthStart = (m: string) => `${m}-01`;
const monthEnd = (m: string) => new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0).toLocaleDateString('sv-SE');
const thisMonth = () => new Date().toLocaleDateString('sv-SE').slice(0, 7);

// Xarajat qo'shish oynasi (kassadan ham ochiladi). Naqd xarajat smena kassasidan ayiriladi.
export function ExpenseSheet({ onClose, onSaved }: { onClose: () => void; onSaved?: () => void }) {
  const qc = useQueryClient();
  const [category, setCategory] = useState<ExpenseCategory>('transport');
  // Moliya moduli Xodimlar bo'limidagi oylik to'lovlarini o'zi provodka qiladi — xarajatga qayta yozilsa, ikki marta hisoblanadi
  const mods = useTenant().data?.modules ?? [];
  const salaryAuto = mods.includes('staff') && mods.includes('accounting');
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('naqd');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const save = useMutation({
    mutationFn: () => post('/v1/expenses', { category, amount: Number(amount.replace(/\s/g, '')), method, note: note.trim() }),
    onSuccess: () => {
      for (const k of ['expenses', 'shift', 'reports']) void qc.invalidateQueries({ queryKey: [k] });
      onSaved?.(); onClose();
    },
    onError: (e) => setError(e instanceof ApiError ? e.message : 'Xato'),
  });
  return (
    <div className="sheet" onClick={onClose}>
      <form className="card" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>Xarajat</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        <div className="field"><span className="muted" style={{ fontSize: 13 }}>Turi</span>
          <div className="pays" style={{ gridTemplateColumns: 'repeat(4, 1fr)', margin: 0 }} role="group" aria-label="Xarajat turi">
            {(Object.keys(CATEGORY) as ExpenseCategory[]).map((c) => (
              <button type="button" key={c} className="btn chip" aria-pressed={category === c} onClick={() => setCategory(c)}>{CATEGORY[c]}</button>
            ))}
          </div>
          {category === 'maosh' && salaryAuto && <small className="muted">Xodimlar bo'limida to'langan oylikni bu yerga qayta yozmang — u moliya hisobotlariga o'zi tushadi.</small>}
        </div>
        <div className="field"><label htmlFor="xa">Summa (so'm)</label>
          <input id="xa" className="input num" inputMode="numeric" autoFocus required value={amount} onChange={(e) => setAmount(e.target.value)} /></div>
        <div className="field"><label htmlFor="xm">Qayerdan to'landi</label>
          <select id="xm" className="input" value={method} onChange={(e) => setMethod(e.target.value)}>
            {Object.entries(METHOD).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select></div>
        <div className="field"><label htmlFor="xn">Izoh</label>
          <input id="xn" className="input" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} placeholder="masalan: taksi, svet puli" /></div>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn btn-primary" style={{ width: '100%' }} disabled={save.isPending || !(Number(amount.replace(/\s/g, '')) > 0)}>
          {save.isPending ? 'Saqlanmoqda…' : 'Saqlash'}</button>
      </form>
    </div>
  );
}

// Xarajatlar bo'limi: oy bo'yicha ro'yxat, toifalar, qo'shish, bekor qilish.
export function Expenses() {
  const qc = useQueryClient();
  const { can, user } = useAuth();
  const [month, setMonth] = useState(thisMonth());
  const [adding, setAdding] = useState(false);
  const q = useQuery({
    queryKey: ['expenses', month],
    queryFn: () => api<ExpenseList>(`/v1/expenses?from=${monthStart(month)}&to=${monthEnd(month)}`),
  });
  const cancel = useMutation({
    mutationFn: (id: string) => post(`/v1/expenses/${id}/cancel`, {}),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['expenses'] }); void qc.invalidateQueries({ queryKey: ['reports'] }); },
  });
  const today = new Date().toLocaleDateString('sv-SE');
  const items = q.data?.items ?? [];
  const active = items.filter((e) => !e.cancelled_at);
  const total = q.data?.totals?.total ?? active.reduce((s, e) => s + e.amount, 0);
  const cats = Object.entries(q.data?.totals?.by_category ?? {}).sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0));
  return (
    <>
      <PageBar actions={<>
        <input type="month" className="input" aria-label="Oy" value={month} max={thisMonth()} onChange={(e) => e.target.value && setMonth(e.target.value)} />
        <ExportButton file={`xarajatlar_${month}`} sheet={`Xarajatlar ${month}`} load={() => ({
          cols: [{ title: 'Sana', type: 'date' as const }, { title: 'Turi' }, { title: 'Summa', type: 'money' as const }, { title: "To'lov", width: 10 },
            { title: 'Izoh', width: 36 }, { title: 'Kim', width: 18 }],
          rows: active.map((e) => [e.day, CATEGORY[e.category], e.amount, e.method, e.note, (e as { user_name?: string }).user_name ?? '']),
        })} />
        <button className="btn btn-primary" onClick={() => setAdding(true)}><Plus size={18} aria-hidden />Xarajat</button>
      </>}>
        <span className="muted">Jami: <b className="num">{som(total)}</b></span>
      </PageBar>
      {cats.length > 0 && (
        <div className="card" style={{ marginBottom: 12 }}>
          <dl className="cart-sum" style={{ marginTop: 0, fontSize: 15 }}>
            {cats.map(([k, v]) => <Fragment key={k}><dt>{k === 'kirim_xarajati' ? 'Kirim xarajati (sotilgan tovar)' : CATEGORY[k as ExpenseCategory]}</dt><dd className="num">{som(v ?? 0)}</dd></Fragment>)}
          </dl>
        </div>
      )}
      {q.isLoading && <div className="card"><div className="skeleton" style={{ height: 120 }} /></div>}
      {q.error && <p className="error">{(q.error as Error).message}</p>}
      {q.data && items.length === 0 && <Empty icon={Wallet} title="Bu oyda xarajat yo'q">Ijara, kommunal, transport — hammasini yozing: sof foyda to'g'ri chiqadi.</Empty>}
      <div className="list">
        {items.map((e) => {
          const mayCancel = !e.cancelled_at && (can('report.read') || (e.user_id === user?.id && e.day === today));
          return (
            <div key={e.id} className="card sale-row" style={{ cursor: 'default' }}>
              <span className="num muted">{e.day.slice(8)}.{e.day.slice(5, 7)}</span>
              <span className="who">{CATEGORY[e.category]}<small>{[e.note, e.user_name, METHOD[e.method]?.split(' ')[0]].filter(Boolean).join(' · ')}</small></span>
              <span className="r">
                <b className={`num${e.cancelled_at ? ' strike' : ''}`}>{som(e.amount)}</b>
                {e.cancelled_at ? <small className="badge badge-bad">Bekor</small>
                  : mayCancel && <button className="btn btn-ghost" style={{ minHeight: 32, padding: '2px 8px', fontSize: 13 }}
                      disabled={cancel.isPending} onClick={() => { if (confirm('Xarajat bekor qilinsinmi?')) cancel.mutate(e.id); }}>Bekor qilish</button>}
              </span>
            </div>
          );
        })}
      </div>
      {adding && <ExpenseSheet onClose={() => setAdding(false)} />}
    </>
  );
}
