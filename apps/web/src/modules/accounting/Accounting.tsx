import { Fragment, useEffect, useState } from 'react';
import { Landmark, Lock, Plus, Scale, Search, TrendingUp, Undo2, Wallet, X } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api, post } from '../../shared/api/client';
import { useAuth } from '../../shared/auth';
import { som, somShort } from '../../shared/format';
import { Empty, Kpi, Tabs } from '../../shared/ui/kit';

// Moliya-buxgalteriya (023): hisobotlar (foyda-zarar, balans, oborot-saldo), provodkalar jurnali, hisoblar rejasi.
type Kind = 'A' | 'P' | 'AP';
interface Account { code: string; name: string; kind: Kind; archived: boolean; std: boolean; balance: number }
interface TurnRow { code: string; name: string; kind: Kind; opening: number; turn_dt: number; turn_ct: number; closing: number }
interface Line { code: string; name: string; amount: number }
interface Pnl {
  revenue: Line[]; cost: Line[]; gross: number; other_income: Line[]; expenses: Line[]; operating: number;
  fin_income: Line[]; fin_expense: Line[]; before_tax: number; tax: Line[]; net: number;
}
interface Balance { assets_long: Line[]; assets_current: Line[]; assets: number; equity: Line[]; liabilities: Line[]; passive: number }
interface EntryLine { dt: string; ct: string; amount: number; note: string }
interface Entry { id: string; number: number; day: string; memo: string; reversal_of: string | null; reversed_by: string | null; created_by_name: string; lines: EntryLine[] }
interface AutoLine { day: string; source: string; label: string; dt: string; ct: string; amount: number; count: number }
interface Journal { entries: Entry[]; auto: AutoLine[]; locked_until: string | null }
interface Card {
  account: { code: string; name: string; kind: Kind }; opening: number; debit: number; credit: number; closing: number;
  lines: { day: string; label: string; corr: string; debit: number; credit: number; count: number }[];
}

const KIND: Record<Kind, string> = { A: 'aktiv', P: 'passiv', AP: 'aktiv-passiv' };
const dmy = (d: string) => d.slice(0, 10).split('-').reverse().join('.');
const num = (s: string) => Number(s.replace(/\s/g, '').replace(',', '.'));
const errText = (e: unknown) => (e instanceof ApiError ? e.message : "Aloqa yo'q");
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
// Saldo: musbat — debet, manfiy — kredit
const saldo = (n: number) => (n === 0 ? '—' : `${som(Math.abs(n))} ${n > 0 ? 'Dt' : 'Kt'}`);
const useInvalidate = () => {
  const qc = useQueryClient();
  return () => { for (const k of ['acc-journal', 'acc-turnover', 'acc-pnl', 'acc-balance', 'acc-accounts', 'acc-card']) void qc.invalidateQueries({ queryKey: [k] }); };
};

type Range = { from: string; to: string };
function presets(): Record<string, Range> {
  const d = new Date(), y = d.getFullYear(), m = d.getMonth();
  return {
    "Shu oy": { from: iso(new Date(y, m, 1)), to: iso(d) },
    "O'tgan oy": { from: iso(new Date(y, m - 1, 1)), to: iso(new Date(y, m, 0)) },
    'Shu chorak': { from: iso(new Date(y, m - (m % 3), 1)), to: iso(d) },
    'Shu yil': { from: iso(new Date(y, 0, 1)), to: iso(d) },
  };
}
function PeriodBar({ range, onChange, single }: { range: Range; onChange: (r: Range) => void; single?: boolean }) {
  const ps = presets();
  return (
    <div className="toolbar acc-period">
      {!single && <span className="cats">{Object.entries(ps).map(([k, v]) => (
        <button key={k} className="btn chip" aria-pressed={v.from === range.from && v.to === range.to} onClick={() => onChange(v)}>{k}</button>
      ))}</span>}
      {!single && <input type="date" className="input" value={range.from} max={range.to} onChange={(e) => e.target.value && onChange({ ...range, from: e.target.value })} aria-label="Davr boshi" />}
      {!single && <span className="muted">—</span>}
      <input type="date" className="input" value={range.to} min={single ? undefined : range.from} onChange={(e) => e.target.value && onChange({ ...range, to: e.target.value })}
        aria-label={single ? 'Sana' : 'Davr oxiri'} />
    </div>
  );
}

// ---------------------------------------------------------------- moliyaviy hisobotlar

export function AccReports() {
  const [tab, setTab] = useState<'pnl' | 'balance' | 'turnover'>('pnl');
  const [range, setRange] = useState<Range>(() => presets()['Shu oy']!);
  const [card, setCard] = useState<string | null>(null);
  const q = new URLSearchParams(range).toString();
  const pnl = useQuery({ queryKey: ['acc-pnl', q], queryFn: () => api<Pnl>(`/v1/acc/pnl?${q}`) });
  const bal = useQuery({ queryKey: ['acc-balance', range.to], queryFn: () => api<Balance>(`/v1/acc/balance?on=${range.to}`) });
  const tv = useQuery({ queryKey: ['acc-turnover', q], enabled: tab === 'turnover', queryFn: () => api<TurnRow[]>(`/v1/acc/turnover?${q}`) });
  const p = pnl.data, b = bal.data;
  const cash = b ? b.assets_current.filter((l) => l.code.startsWith('50') || l.code.startsWith('51') || l.code.startsWith('52')).reduce((s, l) => s + l.amount, 0) : undefined;
  return (
    <>
      <div className="kpis2">
        <Kpi icon={TrendingUp} tone="info" label="Sotishdan daromad" value={p ? somShort(p.revenue.reduce((s, l) => s + l.amount, 0)) : '—'} hint={p ? `yalpi foyda ${somShort(p.gross)}` : undefined} />
        <Kpi icon={Landmark} tone={p && p.net < 0 ? 'bad' : 'ok'} label="Sof foyda" value={p ? somShort(p.net) : '—'} hint="tanlangan davr uchun" />
        <Kpi icon={Wallet} tone="violet" label="Pul mablag'lari" value={cash !== undefined ? somShort(cash) : '—'} hint={`kassa va schyotlar, ${dmy(range.to)}`} />
        <Kpi icon={Scale} tone="info" label="Balans jami" value={b ? somShort(b.assets) : '—'} hint={b && b.assets !== b.passive ? 'aktiv ≠ passiv!' : 'aktiv = passiv'} />
      </div>
      <PeriodBar range={range} onChange={setRange} single={tab === 'balance'} />
      <Tabs value={tab} onChange={setTab} items={[{ id: 'pnl', label: 'Foyda va zarar' }, { id: 'balance', label: 'Balans' }, { id: 'turnover', label: 'Oborot-saldo' }]} />
      {tab === 'pnl' && p && (
        <div className="card acc-report">
          <h3>Moliyaviy natijalar to'g'risida hisobot <small className="muted">{dmy(range.from)} — {dmy(range.to)}</small></h3>
          <Section title="Sotishdan sof tushum" lines={p.revenue} onCode={setCard} />
          <Section title="Sotilgan mahsulot (tovar, xizmat) tannarxi" lines={p.cost} minus onCode={setCard} />
          <Total label="Yalpi foyda" value={p.gross} />
          <Section title="Davr xarajatlari" lines={p.expenses} minus onCode={setCard} />
          <Section title="Boshqa operatsion daromadlar" lines={p.other_income} onCode={setCard} />
          <Total label="Asosiy faoliyat foydasi" value={p.operating} />
          <Section title="Moliyaviy daromadlar" lines={p.fin_income} onCode={setCard} />
          <Section title="Moliyaviy xarajatlar" lines={p.fin_expense} minus onCode={setCard} />
          <Total label="Soliq to'lagungacha foyda" value={p.before_tax} />
          <Section title="Foyda solig'i" lines={p.tax} minus onCode={setCard} />
          <Total label="Sof foyda (zarar)" value={p.net} big />
        </div>
      )}
      {tab === 'balance' && b && (
        <div className="acc-two">
          <div className="card acc-report">
            <h3>Aktiv <small className="muted">{dmy(range.to)} holatiga</small></h3>
            <Section title="I. Uzoq muddatli aktivlar" lines={b.assets_long} onCode={setCard} />
            <Section title="II. Joriy aktivlar" lines={b.assets_current} onCode={setCard} />
            <Total label="Balans aktivi" value={b.assets} big />
          </div>
          <div className="card acc-report">
            <h3>Passiv</h3>
            <Section title="I. O'z mablag'lari manbalari" lines={b.equity} onCode={setCard} />
            <Section title="II. Majburiyatlar" lines={b.liabilities} onCode={setCard} />
            <Total label="Balans passivi" value={b.passive} big />
          </div>
        </div>
      )}
      {tab === 'turnover' && (
        <div className="card table-wrap">
          <table className="table acc-tv">
            <thead><tr><th>Hisob</th><th className="num">Boshida</th><th className="num">Debet oboroti</th><th className="num">Kredit oboroti</th><th className="num">Oxirida</th></tr></thead>
            <tbody>
              {tv.data?.map((r) => (
                <tr key={r.code} onClick={() => setCard(r.code)} className="acc-click">
                  <td><b className="num">{r.code}</b> {r.name}</td>
                  <td className="num">{saldo(r.opening)}</td><td className="num">{r.turn_dt ? som(r.turn_dt) : '—'}</td>
                  <td className="num">{r.turn_ct ? som(r.turn_ct) : '—'}</td><td className="num"><b>{saldo(r.closing)}</b></td>
                </tr>
              ))}
              {tv.data && (
                <tr className="acc-total"><td>Jami</td><td />
                  <td className="num">{som(tv.data.reduce((s, r) => s + r.turn_dt, 0))}</td>
                  <td className="num">{som(tv.data.reduce((s, r) => s + r.turn_ct, 0))}</td><td /></tr>
              )}
            </tbody>
          </table>
          {tv.data?.length === 0 && <Empty icon={Scale} title="Bu davrda provodka yo'q" />}
        </div>
      )}
      <small className="muted acc-note">Provodkalar sotuv, kirim, to'lov va xarajatlardan avtomatik tuziladi; boshqa amallarni (asosiy vosita, kredit, boshlang'ich qoldiq)
        "Provodkalar jurnali"da qo'lda yozing. Hisoblar rejasi BHMS 21 asosida soddalashtirilgan.</small>
      {card && <CardSheet code={card} range={range} onClose={() => setCard(null)} />}
    </>
  );
}

function Section({ title, lines, minus, onCode }: { title: string; lines: Line[]; minus?: boolean; onCode: (c: string) => void }) {
  return (
    <div className="acc-sec">
      <div className="row"><span>{title}</span><b className="num">{lines.length ? `${minus ? '(' : ''}${som(lines.reduce((s, l) => s + l.amount, 0))}${minus ? ')' : ''}` : '—'}</b></div>
      {lines.map((l) => (
        <button key={l.code || l.name} type="button" className="row acc-sub" disabled={!l.code} onClick={() => l.code && onCode(l.code)}>
          <span className="muted">{l.code && <span className="num">{l.code} </span>}{l.name}</span><span className="num">{som(l.amount)}</span>
        </button>
      ))}
    </div>
  );
}
const Total = ({ label, value, big }: { label: string; value: number; big?: boolean }) => (
  <div className={`row acc-tot${big ? ' big' : ''}`}><b>{label}</b><b className={`num ${value < 0 ? 'error' : ''}`}>{som(value)}</b></div>
);

function CardSheet({ code, range, onClose }: { code: string; range: Range; onClose: () => void }) {
  const [r, setR] = useState(range);
  const q = useQuery({ queryKey: ['acc-card', code, r.from, r.to], queryFn: () => api<Card>(`/v1/acc/card?${new URLSearchParams({ code, ...r })}`) });
  const c = q.data;
  return (
    <div className="sheet" onClick={onClose}>
      <div className="card order-sheet proj-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>{c ? `${c.account.code} · ${c.account.name}` : code}</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        <PeriodBar range={r} onChange={setR} />
        {c && (
          <>
            <div className="proj-sum">
              <div><small>Boshida</small><b className="num">{saldo(c.opening)}</b></div>
              <div><small>Debet oboroti</small><b className="num">{som(c.debit)}</b></div>
              <div><small>Kredit oboroti</small><b className="num">{som(c.credit)}</b></div>
              <div><small>Oxirida</small><b className="num">{saldo(c.closing)}</b></div>
            </div>
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Sana</th><th>Mazmuni</th><th>Qarama-qarshi hisob</th><th className="num">Debet</th><th className="num">Kredit</th></tr></thead>
                <tbody>{c.lines.map((l, i) => (
                  <tr key={i}><td className="num">{dmy(l.day)}</td><td>{l.label}{l.count > 1 ? <small className="muted"> · {l.count} ta</small> : null}</td>
                    <td className="num">{l.corr}</td><td className="num">{l.debit ? som(l.debit) : ''}</td><td className="num">{l.credit ? som(l.credit) : ''}</td></tr>
                ))}</tbody>
              </table>
            </div>
            {c.lines.length === 0 && <small className="muted">Bu davrda harakat yo'q.</small>}
          </>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- provodkalar jurnali

export function AccJournal() {
  const can = useAuth((s) => s.can);
  const write = can('accounting.write');
  const refresh = useInvalidate();
  const [range, setRange] = useState<Range>(() => presets()['Shu oy']!);
  const [showAuto, setShowAuto] = useState(true);
  const [add, setAdd] = useState(false);
  const [error, setError] = useState('');
  const q = new URLSearchParams(range).toString();
  const j = useQuery({ queryKey: ['acc-journal', q], queryFn: () => api<Journal>(`/v1/acc/journal?${q}`) });
  const reverse = useMutation({
    mutationFn: (id: string) => post(`/v1/acc/entries/${id}/reverse`, { day: iso(new Date()) }),
    onSuccess: () => { setError(''); refresh(); }, onError: (e) => setError(errText(e)),
  });
  const lock = useMutation({
    mutationFn: (until: string | null) => post('/v1/acc/lock', { until }),
    onSuccess: () => { setError(''); refresh(); }, onError: (e) => setError(errText(e)),
  });
  const data = j.data;
  const days = [...new Set([...(data?.entries ?? []).map((e) => e.day), ...(showAuto ? (data?.auto ?? []).map((a) => a.day) : [])])].sort().reverse();
  const lastMonthEnd = iso(new Date(new Date().getFullYear(), new Date().getMonth(), 0));
  return (
    <>
      <PeriodBar range={range} onChange={setRange} />
      <div className="toolbar" style={{ marginBottom: 12 }}>
        <button className="btn chip" aria-pressed={showAuto} onClick={() => setShowAuto(!showAuto)}>Avtomatik provodkalar</button>
        <span className="muted acc-lock"><Lock size={15} aria-hidden /> {data?.locked_until ? `Davr ${dmy(data.locked_until)} gacha yopilgan` : 'Yopilgan davr yo\'q'}</span>
        {write && <button className="btn btn-ghost" disabled={lock.isPending}
          onClick={() => { if (confirm(`${dmy(lastMonthEnd)} gacha bo'lgan davr yopilsinmi? Bu kunlarga qo'lda yozib bo'lmaydi.`)) lock.mutate(lastMonthEnd); }}>O'tgan oygacha yopish</button>}
        {can('tenant.manage') && data?.locked_until && <button className="btn btn-ghost" onClick={() => { if (confirm('Davr qayta ochilsinmi?')) lock.mutate(null); }}>Ochish</button>}
        {write && <button className="btn btn-primary" onClick={() => setAdd(true)}><Plus size={18} aria-hidden />Provodka</button>}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {data && days.length === 0 && <Empty icon={Scale} title="Bu davrda provodka yo'q">Sotuv, kirim va xarajatlar shu yerda avtomatik ko'rinadi.</Empty>}
      {days.map((d) => (
        <section key={d} className="card bk-day">
          <h3>{dmy(d)}</h3>
          {(data?.entries ?? []).filter((e) => e.day === d).map((e) => (
            <div key={e.id} className={`acc-entry${e.reversed_by || e.reversal_of ? ' off' : ''}`}>
              <div className="row"><span><b>№{e.number}</b> {e.memo} <small className="muted">· {e.created_by_name}{e.reversed_by ? ' · storno qilingan' : ''}</small></span>
                {write && !e.reversed_by && !e.reversal_of && <button className="btn btn-ghost" style={{ minHeight: 32 }} disabled={reverse.isPending}
                  onClick={() => { if (confirm(`№${e.number} storno qilinsinmi? Teskari yozuv bugungi sana bilan yoziladi.`)) reverse.mutate(e.id); }}><Undo2 size={15} aria-hidden />Storno</button>}</div>
              {e.lines.map((l, i) => <PairRow key={i} dt={l.dt} ct={l.ct} amount={l.amount} label={l.note} />)}
            </div>
          ))}
          {showAuto && (data?.auto ?? []).filter((a) => a.day === d).map((a, i) => (
            <PairRow key={`a${i}`} dt={a.dt} ct={a.ct} amount={a.amount} label={`${a.label}${a.count > 1 ? ` · ${a.count} ta` : ''}`} auto />
          ))}
        </section>
      ))}
      {add && <EntrySheet onClose={() => setAdd(false)} lockedUntil={data?.locked_until ?? null} />}
    </>
  );
}

const PairRow = ({ dt, ct, amount, label, auto }: { dt: string; ct: string; amount: number; label?: string; auto?: boolean }) => (
  <div className={`acc-pair${auto ? ' auto' : ''}`}>
    <span className="num">Dt <b>{dt}</b></span><span className="num">Kt <b>{ct}</b></span>
    <span className="muted acc-pair-l">{label}</span><b className="num">{som(amount)}</b>
  </div>
);

function EntrySheet({ onClose, lockedUntil }: { onClose: () => void; lockedUntil: string | null }) {
  const refresh = useInvalidate();
  const accounts = useQuery({ queryKey: ['acc-accounts'], queryFn: () => api<Account[]>('/v1/acc/accounts') });
  const [day, setDay] = useState(() => iso(new Date()));
  const [memo, setMemo] = useState('');
  const [lines, setLines] = useState([{ dt: '', ct: '', amount: '', note: '' }]);
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [error, setError] = useState('');
  useEffect(() => { setKey(crypto.randomUUID()); }, [day, memo, lines]);
  const active = (accounts.data ?? []).filter((a) => !a.archived);
  const valid = memo.trim() && lines.every((l) => l.dt && l.ct && l.dt !== l.ct && num(l.amount) > 0);
  const save = useMutation({
    mutationFn: () => post('/v1/acc/entries', { day, memo: memo.trim(),
      lines: lines.map((l) => ({ dt: l.dt, ct: l.ct, amount: Math.round(num(l.amount)), ...(l.note.trim() ? { note: l.note.trim() } : {}) })) }, key),
    onSuccess: () => { refresh(); onClose(); }, onError: (e) => setError(errText(e)),
  });
  const set = (i: number, k: 'dt' | 'ct' | 'amount' | 'note', v: string) => setLines(lines.map((l, j) => (j === i ? { ...l, [k]: v } : l)));
  const pick = (i: number, k: 'dt' | 'ct', label: string) => (
    <select className="input" value={lines[i]![k]} onChange={(e) => set(i, k, e.target.value)} aria-label={label}>
      <option value="">{label}</option>
      {active.map((a) => <option key={a.code} value={a.code}>{a.code} · {a.name}</option>)}
    </select>
  );
  const total = lines.reduce((s, l) => s + (num(l.amount) || 0), 0);
  // Tez-tez uchraydigan provodkalar
  const templates: [string, string, string][] = [
    ["Ta'sischi ustav kapitaliga pul kiritdi", '5010', '8330'], ['Kassadan bankka topshirildi', '5110', '5010'],
    ['Asosiy vosita sotib olindi', '0160', '5110'], ['Bank krediti olindi', '5110', '6810'], ['Ish haqi hisoblandi', '9420', '6710'],
  ];
  return (
    <div className="sheet" onClick={onClose}>
      <form className="card order-sheet proj-sheet" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <div className="row"><h2 style={{ margin: 0, fontSize: 18 }}>Yangi provodka</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Yopish" onClick={onClose}><X size={20} /></button></div>
        <div className="cats">{templates.map(([m, dt, ct]) => (
          <button key={m} type="button" className="btn chip" onClick={() => { setMemo(m); setLines([{ dt, ct, amount: lines[0]!.amount, note: '' }]); }}>{m}</button>
        ))}</div>
        <div className="svc-two">
          <div className="field"><label htmlFor="ad">Sana</label><input id="ad" type="date" className="input" value={day} min={lockedUntil ?? undefined} onChange={(e) => setDay(e.target.value)} /></div>
          <div className="field"><label htmlFor="am">Mazmuni</label><input id="am" className="input" required value={memo} onChange={(e) => setMemo(e.target.value)} placeholder="Ish haqi hisoblandi (oktabr)" /></div>
        </div>
        {lines.map((l, i) => (
          <div key={i} className="acc-line">
            {pick(i, 'dt', 'Debet')}{pick(i, 'ct', 'Kredit')}
            <input className="input num" inputMode="numeric" placeholder="Summa" value={l.amount} onChange={(e) => set(i, 'amount', e.target.value)} aria-label="Summa" />
            <input className="input" placeholder="Izoh" value={l.note} onChange={(e) => set(i, 'note', e.target.value)} aria-label="Izoh" />
            {lines.length > 1 && <button type="button" className="btn btn-ghost btn-icon" aria-label="Qatorni o'chirish" onClick={() => setLines(lines.filter((_, j) => j !== i))}><X size={16} /></button>}
          </div>
        ))}
        <div className="row">
          <button type="button" className="btn btn-ghost" disabled={lines.length >= 50} onClick={() => setLines([...lines, { dt: '', ct: '', amount: '', note: '' }])}><Plus size={16} aria-hidden />Qator</button>
          <b className="num">{som(total)}</b>
        </div>
        {lockedUntil && <small className="muted">Davr {dmy(lockedUntil)} gacha yopilgan — undan keyingi sanani tanlang.</small>}
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn btn-primary" style={{ width: '100%' }} disabled={save.isPending || !valid}>{save.isPending ? 'Saqlanmoqda…' : 'Yozish'}</button>
      </form>
    </div>
  );
}

// ---------------------------------------------------------------- hisoblar rejasi

const SECTIONS: [string, string][] = [
  ['0', 'Uzoq muddatli aktivlar'], ['1', 'Tovar-moddiy zaxiralar'], ['2', 'Ishlab chiqarish va tovarlar'], ['3', 'Kelgusi davr xarajatlari'],
  ['4', 'Debitorlar'], ['5', 'Pul mablag\'lari'], ['6', 'Joriy majburiyatlar'], ['7', 'Uzoq muddatli majburiyatlar'],
  ['8', 'O\'z mablag\'lari'], ['9', 'Daromadlar va xarajatlar'],
];
export function AccAccounts() {
  const can = useAuth((s) => s.can);
  const write = can('accounting.write');
  const refresh = useInvalidate();
  const accounts = useQuery({ queryKey: ['acc-accounts'], queryFn: () => api<Account[]>('/v1/acc/accounts') });
  const [q, setQ] = useState('');
  const [card, setCard] = useState<string | null>(null);
  const [nf, setNf] = useState({ code: '', name: '', kind: 'A' as Kind });
  const [error, setError] = useState('');
  const add = useMutation({
    mutationFn: () => post('/v1/acc/accounts', { code: nf.code.trim(), name: nf.name.trim(), kind: nf.kind }),
    onSuccess: () => { setError(''); setNf({ code: '', name: '', kind: 'A' }); refresh(); }, onError: (e) => setError(errText(e)),
  });
  const arch = useMutation({
    mutationFn: (a: Account) => api(`/v1/acc/accounts/${a.code}`, { method: 'PATCH', body: JSON.stringify({ archived: !a.archived }) }),
    onSuccess: refresh, onError: (e) => setError(errText(e)),
  });
  const list = (accounts.data ?? []).filter((a) => !q.trim() || a.code.startsWith(q.trim()) || a.name.toLowerCase().includes(q.trim().toLowerCase()));
  const range = presets()['Shu oy']!;
  return (
    <>
      <div className="toolbar" style={{ marginBottom: 12 }}>
        <label className="search" style={{ flex: 1 }}><Search size={17} aria-hidden />
          <input className="input" placeholder="Hisob kodi yoki nomi" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Hisob qidirish" /></label>
      </div>
      <div className="card table-wrap">
        <table className="table">
          <thead><tr><th>Kod</th><th>Hisob nomi</th><th>Turi</th><th className="num">Bugungi qoldiq</th>{write && <th />}</tr></thead>
          <tbody>
            {SECTIONS.map(([s, title]) => {
              const rows = list.filter((a) => a.code.startsWith(s));
              if (!rows.length) return null;
              return (
                <Fragment key={s}>
                  <tr className="acc-group"><td colSpan={write ? 5 : 4}>{title}</td></tr>
                  {rows.map((a) => (
                    <tr key={a.code} className={`acc-click${a.archived ? ' off' : ''}`} onClick={() => setCard(a.code)}>
                      <td className="num"><b>{a.code}</b></td><td>{a.name}{!a.std && <small className="muted"> · o'z hisobingiz</small>}</td>
                      <td><small className="muted">{KIND[a.kind]}</small></td><td className="num">{saldo(a.balance)}</td>
                      {write && <td>{!a.std && <button className="btn btn-ghost" style={{ minHeight: 30 }} onClick={(e) => { e.stopPropagation(); arch.mutate(a); }}>
                        {a.archived ? 'Tiklash' : 'Arxivga'}</button>}</td>}
                    </tr>
                  ))}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      {write && (
        <form className="card acc-newacc" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
          <b>O'z hisobingizni qo'shish</b>
          <small className="muted">Masalan: 5011 — "Kassa: 2-filial", 6011 — "Ta'minotchi: Coca-Cola". Kod 4 xonali, standart kodlardan farqli.</small>
          <div className="proj-add">
            <input className="input num" style={{ maxWidth: 90 }} inputMode="numeric" maxLength={4} placeholder="Kod" value={nf.code} onChange={(e) => setNf({ ...nf, code: e.target.value })} aria-label="Hisob kodi" />
            <input className="input" placeholder="Nomi" value={nf.name} onChange={(e) => setNf({ ...nf, name: e.target.value })} aria-label="Hisob nomi" />
            <select className="input" style={{ maxWidth: 150 }} value={nf.kind} onChange={(e) => setNf({ ...nf, kind: e.target.value as Kind })} aria-label="Hisob turi">
              {(Object.keys(KIND) as Kind[]).map((k) => <option key={k} value={k}>{KIND[k]}</option>)}
            </select>
            <button className="btn btn-primary" disabled={add.isPending || !/^\d{4}$/.test(nf.code.trim()) || !nf.name.trim()}><Plus size={17} aria-hidden />Qo'shish</button>
          </div>
          {error && <p className="error" role="alert">{error}</p>}
        </form>
      )}
      {card && <CardSheet code={card} range={range} onClose={() => setCard(null)} />}
    </>
  );
}
