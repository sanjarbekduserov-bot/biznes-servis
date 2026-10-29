import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Bell, CalendarClock, CornerDownLeft, Package, PackageOpen, Search, UserX, Wallet, type LucideIcon,
} from 'lucide-react';
import type { Product } from '@biznes/schemas';
import { api } from '../shared/api/client';
import { useAuth } from '../shared/auth';
import { useTenant } from '../shared/tenant';
import { som, somShort, qty } from '../shared/format';
import { Avatar, type Tone } from '../shared/ui/kit';

interface Debt { customer_id: string; name: string; phone: string | null; balance: number; days_left: number | null }
interface Att { employee_id: string; name: string; state: 'absent' | 'present' | 'left'; late_min: number }
interface CrmToday { tasks: { overdue: boolean }[]; orders: { overdue: boolean }[] }
interface Employee { id: string; name: string; position: string; phone: string | null }
interface Contact { id: string; name: string; phone: string | null; company: string }

export interface Alert { id: string; tone: Tone; icon: LucideIcon; title: string; sub: string; href: string; n: number }

// Diqqat talab qiladigan narsalar: bosh sahifa va qo'ng'iroqcha bir xil manbadan
export function useAlerts(): { items: Alert[]; ready: boolean } {
  const can = useAuth((s) => s.can);
  const modules = useTenant().data?.modules ?? [];
  const shop = modules.includes('shop');
  const low = useQuery({ queryKey: ['products', 'low-dash'], queryFn: () => api<{ items: Product[] }>('/v1/products?low=1&limit=5'), enabled: shop && can('product.read'), refetchInterval: 300_000 });
  const debts = useQuery({ queryKey: ['debts', 'in'], queryFn: () => api<Debt[]>('/v1/debts'), enabled: shop && can('debt.read'), refetchInterval: 300_000 });
  const att = useQuery({ queryKey: ['attendance-day'], queryFn: () => api<Att[]>('/v1/attendance'), enabled: can('staff.read') && modules.includes('staff'), refetchInterval: 300_000 });
  const crm = useQuery({ queryKey: ['crm-today'], queryFn: () => api<CrmToday>('/v1/crm/today'), enabled: can('crm.read') && modules.includes('crm'), refetchInterval: 120_000 });

  const items: Alert[] = [];
  const l = low.data?.items ?? [];
  if (l.length) items.push({ id: 'low', tone: 'warn', icon: PackageOpen, title: 'Kam qolgan tovarlar', n: l.length, href: '#/tovarlar?low=1',
    sub: l.slice(0, 3).map((p) => `${p.name} (${qty(p.stock)})`).join(', ') });
  const over = (debts.data ?? []).filter((x) => x.days_left !== null && x.days_left < 0);
  if (over.length) items.push({ id: 'debts', tone: 'bad', icon: Wallet, title: "Muddati o'tgan qarzlar", n: over.length, href: '#/qarzlar',
    sub: `${somShort(over.reduce((s, x) => s + x.balance, 0))} so'm` });
  const absent = (att.data ?? []).filter((x) => x.state === 'absent');
  if (absent.length) items.push({ id: 'absent', tone: 'warn', icon: UserX, title: 'Bugun kelmagan', n: absent.length, href: '#/xodimlar',
    sub: absent.slice(0, 3).map((x) => x.name).join(', ') });
  const tasks = crm.data ? crm.data.tasks.length + crm.data.orders.length : 0;
  const overdueTasks = crm.data ? [...crm.data.tasks, ...crm.data.orders].filter((x) => x.overdue).length : 0;
  if (tasks) items.push({ id: 'crm', tone: overdueTasks ? 'bad' : 'info', icon: CalendarClock, title: 'CRM: bugungi ishlar', n: tasks, href: '#/crm',
    sub: overdueTasks ? `${overdueTasks} tasining muddati o'tgan` : 'Bugun bajarilishi kerak' });
  return { items, ready: !low.isLoading && !debts.isLoading };
}

export function Notifications() {
  const { items } = useAlerts();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', close); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, [open]);
  const total = items.reduce((s, x) => s + x.n, 0);
  return (
    <div className="notif" ref={ref}>
      <button className="btn btn-ghost btn-icon top-icon" aria-label={`Bildirishnomalar${total ? `: ${total}` : ''}`} aria-expanded={open} onClick={() => setOpen(!open)}>
        <Bell size={20} />{total > 0 && <span className="notif-dot num">{total > 99 ? '99+' : total}</span>}
      </button>
      {open && (
        <div className="pop" role="dialog" aria-label="Bildirishnomalar">
          <div className="pop-head"><b>Diqqat talab qiladi</b>{total > 0 && <span className="pill t-bad">{total}</span>}</div>
          {items.length === 0 ? <p className="muted" style={{ padding: '8px 16px 16px', margin: 0 }}>Hammasi joyida. Yangi xabar yo'q.</p> : (
            <div className="attn pop-list">
              {items.map((a) => {
                const Icon = a.icon;
                return (
                  <a key={a.id} href={a.href} onClick={() => setOpen(false)}>
                    <span className={`ic ${a.tone}`}><Icon size={19} aria-hidden /></span>
                    <span>{a.title}<small>{a.sub}</small></span>
                    <span className="n num">{a.n}</span>
                  </a>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

interface Hit { id: string; group: string; icon?: LucideIcon; avatar?: string; title: string; sub?: ReactNode; href: string }
interface Page { path: string; title: string; icon: LucideIcon }

// Umumiy qidiruv (Ctrl+K): bo'limlar, tovarlar, mijozlar, xodimlar, qarzdorlar
export function GlobalSearch({ pages }: { pages: Page[] }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const on = (e: globalThis.KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setOpen(true); }
      if (e.key === '/' && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement)) { e.preventDefault(); setOpen(true); }
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, []);
  return (
    <>
      <button className="searchbtn" onClick={() => setOpen(true)} aria-label="Qidirish">
        <Search size={18} aria-hidden /><span className="sb-text">Qidirish: tovar, mijoz, xodim…</span><kbd className="sb-kbd">Ctrl K</kbd>
      </button>
      {open && <Palette pages={pages} onClose={() => setOpen(false)} />}
    </>
  );
}

function useDebounced(v: string, ms = 220) {
  const [d, setD] = useState(v);
  useEffect(() => { const t = setTimeout(() => setD(v), ms); return () => clearTimeout(t); }, [v, ms]);
  return d;
}

function Palette({ pages, onClose }: { pages: Page[]; onClose: () => void }) {
  const can = useAuth((s) => s.can);
  const modules = useTenant().data?.modules ?? [];
  const [text, setText] = useState('');
  const [sel, setSel] = useState(0);
  const q = useDebounced(text.trim());
  const needle = q.toLowerCase();
  const on = q.length >= 2;
  const products = useQuery({ queryKey: ['search-products', q], queryFn: () => api<{ items: Product[] }>(`/v1/products?q=${encodeURIComponent(q)}&limit=5`),
    enabled: on && modules.includes('shop') && can('product.read') });
  const contacts = useQuery({ queryKey: ['search-contacts', q], queryFn: () => api<{ items: Contact[] }>(`/v1/crm/contacts?q=${encodeURIComponent(q)}&limit=5`),
    enabled: on && modules.includes('crm') && can('crm.read') });
  const employees = useQuery({ queryKey: ['employees', false], queryFn: () => api<Employee[]>('/v1/employees'), enabled: modules.includes('staff') && can('staff.read') });
  const debts = useQuery({ queryKey: ['debts', 'in'], queryFn: () => api<Debt[]>('/v1/debts'), enabled: modules.includes('shop') && can('debt.read') });

  const hits = useMemo<Hit[]>(() => {
    const out: Hit[] = [];
    const match = (s: string) => s.toLowerCase().includes(needle);
    for (const p of pages) if (!needle || match(p.title)) out.push({ id: `p${p.path}`, group: "Bo'limlar", icon: p.icon, title: p.title, href: p.path });
    if (!on) return out.slice(0, 8);
    for (const p of products.data?.items ?? []) out.push({ id: `t${p.id}`, group: 'Tovarlar', icon: Package, title: p.name,
      sub: <>{som(p.sell_price)} · qoldiq {qty(p.stock)} {p.unit}</>, href: `#/tovarlar?q=${encodeURIComponent(p.name)}` });
    for (const c of contacts.data?.items ?? []) out.push({ id: `c${c.id}`, group: 'Mijozlar (CRM)', avatar: c.name, title: c.name,
      sub: [c.company, c.phone].filter(Boolean).join(' · '), href: `#/crm?contact=${c.id}` });
    for (const e of (employees.data ?? []).filter((x) => match(`${x.name} ${x.position} ${x.phone ?? ''}`)).slice(0, 5))
      out.push({ id: `e${e.id}`, group: 'Xodimlar', avatar: e.name, title: e.name, sub: e.position, href: '#/xodimlar?tab=list' });
    for (const d of (debts.data ?? []).filter((x) => match(`${x.name} ${x.phone ?? ''}`)).slice(0, 5))
      out.push({ id: `d${d.customer_id}`, group: 'Qarzdorlar', avatar: d.name, title: d.name, sub: <>qarz {som(d.balance)}</>, href: '#/qarzlar' });
    return out;
  }, [pages, needle, on, products.data, contacts.data, employees.data, debts.data]);

  useEffect(() => { setSel(0); }, [needle]);
  const go = (h: Hit) => { location.hash = h.href.slice(1); onClose(); };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') onClose();
    else if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => Math.min(hits.length - 1, s + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => Math.max(0, s - 1)); }
    else if (e.key === 'Enter' && hits[sel]) { e.preventDefault(); go(hits[sel]!); }
  };
  const loading = on && (products.isFetching || contacts.isFetching);
  let last = '';
  return (
    <div className="palette-scrim" onClick={onClose}>
      <div className="palette" role="dialog" aria-label="Qidiruv" onClick={(e) => e.stopPropagation()}>
        <label className="palette-input">
          <Search size={20} aria-hidden />
          <input autoFocus value={text} onChange={(e) => setText(e.target.value)} onKeyDown={onKey}
            placeholder="Tovar, mijoz, xodim yoki bo'lim nomi" aria-label="Qidiruv so'zi" />
          <kbd onClick={onClose}>Esc</kbd>
        </label>
        <div className="palette-list" role="listbox">
          {hits.map((h, i) => {
            const head = h.group !== last ? h.group : null;
            last = h.group;
            const Icon = h.icon;
            return (
              <div key={h.id}>
                {head && <div className="palette-group">{head}</div>}
                <button role="option" aria-selected={i === sel} className="palette-item" onMouseEnter={() => setSel(i)} onClick={() => go(h)}>
                  {h.avatar ? <Avatar name={h.avatar} size={32} /> : Icon && <span className="pi-ic"><Icon size={17} aria-hidden /></span>}
                  <span className="pi-text"><b>{h.title}</b>{h.sub && <small>{h.sub}</small>}</span>
                  {i === sel && <CornerDownLeft size={16} className="muted" aria-hidden />}
                </button>
              </div>
            );
          })}
          {on && !loading && hits.length === 0 && <p className="muted" style={{ padding: '18px 16px', margin: 0 }}>"{q}" bo'yicha hech narsa topilmadi.</p>}
          {loading && <p className="muted" style={{ padding: '10px 16px', margin: 0 }}>Qidirilmoqda…</p>}
          {!on && <p className="palette-hint">Kamida 2 harf yozing. Masalan: <b>non</b>, <b>Kafe</b>, <b>Jasur</b></p>}
        </div>
      </div>
    </div>
  );
}
