import { useEffect, useState } from 'react';
import { Copy, Phone } from 'lucide-react';
import { BASE } from '../../shared/api/client';
import { som } from '../../shared/format';

// Mijozning qarz holati (056): kirishsiz, eslatmadagi havola bilan ochiladi (#/qarz/<token>).
interface Statement {
  shop: string; contact_phone: string | null; pay_card: string | null; customer: string; balance: number; due_date: string | null; today: string;
  debits: { day: string; amount: number; kind: 'sale' | 'opening'; due_date: string | null }[];
  payments: { day: string; amount: number }[];
}
const dmy = (d: string) => d.slice(0, 10).split('-').reverse().join('.');

export function DebtStatement({ token }: { token: string }) {
  const [s, setS] = useState<Statement | null>(null);
  const [err, setErr] = useState('');
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    fetch(`${BASE}/v1/public/debt/${encodeURIComponent(token)}`, { signal: AbortSignal.timeout(15_000) })
      .then(async (r) => {
        if (r.status === 404 || r.status === 400) throw new Error("Havola eskirgan yoki noto'g'ri. Do'kondan yangisini so'rang.");
        if (!r.ok) throw new Error("Hozir ochilmadi — birozdan keyin qayta urinib ko'ring.");
        setS((await r.json()) as Statement);
      })
      .catch((e: Error) => setErr(e.name === 'TimeoutError' || e.name === 'TypeError' ? "Internet yo'q yoki server javob bermadi." : e.message));
  }, [token]);
  const overdue = s?.due_date && s.due_date < s.today;
  const rows = s ? [...s.debits.map((d) => ({ day: d.day, text: d.kind === 'opening' ? "Boshlang'ich qarz" : 'Nasiyaga xarid', amount: d.amount })),
    ...s.payments.map((p) => ({ day: p.day, text: "To'lov", amount: -p.amount }))].sort((a, b) => b.day.localeCompare(a.day)) : [];
  return (
    <main className="content" style={{ maxWidth: 520, margin: '0 auto', padding: 16 }}>
      {!s && !err && <div className="card"><div className="skeleton" style={{ height: 160 }} /></div>}
      {err && <div className="card"><h1 style={{ fontSize: 20, marginTop: 0 }}>Qarz holati</h1><p className="error" role="alert">{err}</p></div>}
      {s && (
        <>
          <div className="card">
            <p className="muted" style={{ margin: 0 }}>{s.shop}</p>
            <h1 style={{ fontSize: 20, margin: '4px 0 12px' }}>{s.customer}, qarzingiz</h1>
            <div className="num" style={{ fontSize: 32, fontWeight: 700, color: s.balance > 0 ? (overdue ? 'var(--danger)' : 'var(--text)') : 'var(--success)' }}>
              {s.balance > 0 ? som(s.balance) : "Qarz yo'q"}</div>
            {s.due_date && <p className={overdue ? 'error' : 'muted'} style={{ margin: '6px 0 0' }}>
              To'lov muddati: {dmy(s.due_date)}{overdue ? " — muddati o'tgan" : ''}</p>}
            {s.balance > 0 && s.pay_card && (
              <div style={{ marginTop: 16 }}>
                <small className="muted">Karta orqali to'lash</small>
                <div className="row" style={{ gap: 8 }}>
                  <b className="num" style={{ fontSize: 18 }}>{s.pay_card}</b>
                  <button className="btn" onClick={() => { void navigator.clipboard?.writeText(s.pay_card!.replace(/\s/g, '')).then(() => setCopied(true)); }}>
                    <Copy size={16} aria-hidden />{copied ? 'Nusxa olindi' : 'Nusxa'}</button>
                </div>
                <small className="muted">To'lagach do'konga xabar bering — qarzingizdan ayiriladi.</small>
              </div>
            )}
            {s.contact_phone && <a className="btn btn-primary" style={{ marginTop: 16, width: '100%' }} href={`tel:${s.contact_phone}`}>
              <Phone size={18} aria-hidden />Do'konga qo'ng'iroq: {s.contact_phone}</a>}
          </div>
          {rows.length > 0 && (
            <div className="card" style={{ marginTop: 12 }}>
              <h2 style={{ fontSize: 16, marginTop: 0 }}>Harakatlar</h2>
              <table className="table">
                <tbody>{rows.map((r, i) => (
                  <tr key={i}><td className="muted num">{dmy(r.day)}</td><td>{r.text}</td>
                    <td className="num" style={{ textAlign: 'right', color: r.amount < 0 ? 'var(--success)' : undefined }}>{r.amount < 0 ? `−${som(-r.amount)}` : som(r.amount)}</td></tr>
                ))}</tbody>
              </table>
            </div>
          )}
          <p className="muted" style={{ textAlign: 'center', fontSize: 12 }}>Ma'lumot {dmy(s.today)} holatiga</p>
        </>
      )}
    </main>
  );
}
