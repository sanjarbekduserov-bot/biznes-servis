import type { ReactNode } from 'react';
import { ArrowDownRight, ArrowUpRight, Inbox, type LucideIcon } from 'lucide-react';
import { initials } from '../Brand';

export type Tone = 'info' | 'ok' | 'warn' | 'bad' | 'violet';

// Ismdan doimiy rang: bir odam har joyda bir xil rangda
const AVATAR_TONES: Tone[] = ['info', 'ok', 'warn', 'violet', 'bad'];
export function toneOf(name: string): Tone {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return AVATAR_TONES[h % AVATAR_TONES.length]!;
}

export function Avatar({ name, size = 40, tone }: { name: string; size?: number; tone?: Tone }) {
  return (
    <span className={`av t-${tone ?? toneOf(name)}`} style={{ width: size, height: size, fontSize: Math.round(size * 0.36) }} aria-hidden>
      {initials(name)}
    </span>
  );
}

// KPI kartasi: belgi, nom, katta qiymat, o'zgarish yoki izoh
export function Kpi({ icon: Icon, label, value, tone = 'info', delta, hint, onClick }: {
  icon: LucideIcon; label: string; value: ReactNode; tone?: Tone; delta?: number | null; hint?: ReactNode; onClick?: () => void;
}) {
  const body = (
    <>
      <span className={`kpi2-ic t-${tone}`}><Icon size={20} strokeWidth={2} aria-hidden /></span>
      <span className="kpi2-label">{label}</span>
      <span className="kpi2-value num">{value}</span>
      {(delta !== undefined && delta !== null) || hint ? (
        <span className="kpi2-foot">
          {delta !== undefined && delta !== null && (
            <span className={delta >= 0 ? 'delta-up' : 'delta-down'}>
              {delta >= 0 ? <ArrowUpRight size={14} aria-hidden /> : <ArrowDownRight size={14} aria-hidden />}{Math.abs(delta)}%
            </span>
          )}
          {hint && <span className="muted">{hint}</span>}
        </span>
      ) : null}
    </>
  );
  return onClick
    ? <button type="button" className="card kpi2" onClick={onClick}>{body}</button>
    : <div className="card kpi2">{body}</div>;
}

// Halqa (foiz): davomat, konversiya
export function Ring({ value, size = 64, stroke = 8, tone = 'ok', label }: { value: number; size?: number; stroke?: number; tone?: Tone; label?: ReactNode }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(100, value));
  return (
    <span className="ring" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--surface-2)" strokeWidth={stroke} />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" className={`ring-v t-${tone}`} strokeWidth={stroke} strokeLinecap="round"
          strokeDasharray={`${(v / 100) * c} ${c}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} />
      </svg>
      <span className="ring-label num">{label ?? `${Math.round(v)}%`}</span>
    </span>
  );
}

// Bo'sh holat: nima qilish kerakligini aytadi
export function Empty({ icon: Icon = Inbox, title, children }: { icon?: LucideIcon; title: string; children?: ReactNode }) {
  return (
    <div className="empty2">
      <span className="empty2-ic"><Icon size={26} aria-hidden /></span>
      <b>{title}</b>
      {children && <span className="muted">{children}</span>}
    </div>
  );
}

// Sahifa sarlavhasi ostidagi qism: chapda yorliqlar, o'ngda amallar
export function PageBar({ children, actions }: { children?: ReactNode; actions?: ReactNode }) {
  return <div className="pagebar"><div className="pagebar-l">{children}</div>{actions && <div className="pagebar-r">{actions}</div>}</div>;
}

export function Tabs<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: { id: T; label: ReactNode }[] }) {
  return (
    <div className="tabs" role="tablist">
      {items.map((t) => (
        <button key={t.id} role="tab" className="btn chip" aria-pressed={value === t.id} aria-selected={value === t.id} onClick={() => onChange(t.id)}>{t.label}</button>
      ))}
    </div>
  );
}
