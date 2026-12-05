import { useMemo, useState, type FormEvent } from 'react';
import { INDUSTRIES, MODULES as MODULE_REGISTRY, type IndustryId, type ModuleId } from '@biznes/schemas';
import { QueryClient, QueryClientProvider, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BASE } from '../../shared/api/client';
import { Activity, Banknote, CalendarClock, LogOut, Search, Store } from 'lucide-react';
import { som, somShort } from '../../shared/format';
import { BrandMark } from '../../shared/Brand';
import { Avatar, Kpi } from '../../shared/ui/kit';

// Super-admin paneli (TZ 2.0, 2.2 va 3.5): barcha do'konlar, yangi do'kon, modullar, tarif, obuna muddati, bloklash.
// Kirish — ADMIN_API_KEY. Kalit faqat shu brauzer oynasida (sessionStorage) turadi, oyna yopilsa o'chadi.
interface Tenant {
  id: string; slug: string; name: string; plan: string; status: 'active' | 'readonly' | 'blocked';
  modules: string[]; subscription_until: string | null; created_at: string;
  users: number; last_sale_at: string | null; paid_total: number;
}

const KEY = 'biznes.admin';
const readKey = () => { try { return sessionStorage.getItem(KEY) ?? ''; } catch { return ''; } };
const PLANS = { pilot: 'Pilot', start: 'Start', biznes: 'Biznes', pro: 'Pro' } as const;
const STATUS = { active: 'Faol', readonly: "Faqat o'qish", blocked: 'Bloklangan' } as const;
// Modullar va sohalar — umumiy reestrdan (packages/schemas)
const MODULES = Object.fromEntries(Object.entries(MODULE_REGISTRY).map(([k, v]) => [k, v.name])) as Record<ModuleId, string>;

class AdminError extends Error {}

async function adminApi<T>(key: string, path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${BASE}/v1/admin${path}`, {
    ...init,
    headers: { 'x-admin-key': key, ...(init.body ? { 'content-type': 'application/json' } : {}) },
    signal: AbortSignal.timeout(15_000),
  });
  const body = await res.json().catch(() => null) as { message?: string } | null;
  if (!res.ok) throw new AdminError(res.status === 403 ? "Kalit noto'g'ri" : body?.message ?? 'Xato');
  return body as T;
}

const client = new QueryClient({ defaultOptions: { queries: { retry: false, networkMode: 'always' }, mutations: { networkMode: 'always' } } });

export function AdminApp() {
  return <QueryClientProvider client={client}><AdminInner /></QueryClientProvider>;
}

function AdminInner() {
  const [key, setKey] = useState(readKey);
  if (!key) return <AdminLogin onKey={(k) => { try { sessionStorage.setItem(KEY, k); } catch { /* xususiy rejim */ } setKey(k); }} />;
  return <Panel adminKey={key} onLogout={() => { try { sessionStorage.removeItem(KEY); } catch { /* */ } client.clear(); setKey(''); }} />;
}

function AdminLogin({ onKey }: { onKey: (k: string) => void }) {
  const [k, setK] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError('');
    try { await adminApi(k, '/tenants'); onKey(k); } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  }
  return (
    <main className="content" style={{ maxWidth: 420, paddingTop: '12vh' }}>
      <form className="card" onSubmit={submit} style={{ padding: 28 }}>
        <BrandMark size={44} />
        <h1 className="display" style={{ margin: '16px 0 6px', fontSize: 24 }}>Super-admin</h1>
        <p className="muted" style={{ marginTop: 0 }}>Barcha do'konlarni boshqarish paneli.</p>
        <div className="field"><label htmlFor="ak">Admin kaliti</label>
          <input id="ak" className="input" type="password" autoComplete="off" value={k} onChange={(e) => setK(e.target.value)} /></div>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn btn-primary" style={{ width: '100%' }} disabled={busy || k.length < 8}>Kirish</button>
        <p className="muted" style={{ marginBottom: 0 }}><a href="#/">Ilovaga qaytish</a></p>
      </form>
    </main>
  );
}

function Panel({ adminKey, onLogout }: { adminKey: string; onLogout: () => void }) {
  const q = useQuery({ queryKey: ['admin-tenants'], queryFn: () => adminApi<Tenant[]>(adminKey, '/tenants') });
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'all' | 'expiring' | 'readonly' | 'pilot'>('all');
  const [edit, setEdit] = useState<Tenant | null>(null);
  const [creating, setCreating] = useState(false);
  const today = new Date().toLocaleDateString('sv-SE');
  const in7 = new Date(Date.now() + 7 * 86_400_000).toLocaleDateString('sv-SE');

  const list = useMemo(() => (q.data ?? []).filter((t) => {
    const s = search.trim().toLowerCase();
    if (s && !t.name.toLowerCase().includes(s) && !t.slug.includes(s)) return false;
    if (filter === 'expiring') return t.subscription_until !== null && t.subscription_until <= in7;
    if (filter === 'readonly') return t.status !== 'active';
    if (filter === 'pilot') return t.plan === 'pilot';
    return true;
  }), [q.data, search, filter, in7]);

  const all = q.data ?? [];
  const active = all.filter((t) => t.status === 'active').length;
  const paid = all.reduce((s, t) => s + Number(t.paid_total), 0);
  const expiring = all.filter((t) => t.subscription_until && t.subscription_until <= in7 && t.subscription_until >= today).length;

  return (
    <div className="shell admin-shell" style={{ gridTemplateColumns: '1fr' }}>
      <header className="topbar" style={{ gridColumn: 1 }}>
        <BrandMark size={32} />
        <h1>Super-admin</h1>
        <button className="btn" onClick={onLogout}><LogOut size={17} aria-hidden />Chiqish</button>
      </header>
      <main className="content" style={{ gridColumn: 1 }}>
        <div className="kpis2">
          <Kpi icon={Store} tone="info" label="Do'konlar" value={all.length} hint={`${all.filter((t) => t.plan === 'pilot').length} ta pilot`} />
          <Kpi icon={Activity} tone="ok" label="Faol" value={active} hint={all.length ? `${Math.round((active / all.length) * 100)}%` : undefined} />
          <Kpi icon={CalendarClock} tone="warn" label="7 kunda tugaydi" value={expiring} onClick={() => setFilter('expiring')} />
          <Kpi icon={Banknote} tone="violet" label="Jami to'lovlar" value={somShort(paid)} />
        </div>
        <div className="toolbar">
          <label className="search"><Search size={18} aria-hidden />
            <input className="input" placeholder="Nomi yoki kodi…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Qidirish" /></label>
          <button className="btn btn-primary" onClick={() => setCreating(true)}>+ Yangi do'kon</button>
        </div>
        <div className="tabs" style={{ overflowX: 'auto' }}>
          {([['all', 'Hammasi'], ['expiring', 'Tugayapti'], ['readonly', 'Faol emas'], ['pilot', 'Pilot']] as const).map(([k, l]) => (
            <button key={k} className="btn chip" aria-pressed={filter === k} onClick={() => setFilter(k)}>{l}</button>
          ))}
        </div>
        {q.error && <p className="error">{(q.error as Error).message}</p>}
        {q.isLoading && <div className="skeleton" style={{ height: 120 }} />}
        <div className="list">
          {list.map((t) => {
            const late = t.subscription_until && t.subscription_until < today;
            return (
              <button key={t.id} className="card tenant-row" onClick={() => setEdit(t)}>
                <Avatar name={t.name} size={42} />
                <span style={{ minWidth: 0 }}>
                  <strong>{t.name}</strong> <small className="muted">· {t.slug}</small>{' '}
                  <span className={`pill ${t.status === 'active' ? 't-ok' : t.status === 'readonly' ? 't-warn' : 't-bad'}`}>{STATUS[t.status]}</span><br />
                  <small className="muted">
                    {PLANS[t.plan as keyof typeof PLANS] ?? t.plan} · {t.modules.map((m) => MODULES[m as keyof typeof MODULES] ?? m).join(', ')}
                    {' · '}{t.users} foydalanuvchi
                    {t.last_sale_at ? ` · oxirgi sotuv ${new Date(t.last_sale_at).toLocaleDateString('uz-UZ')}` : ' · sotuv yo\'q'}
                  </small>
                </span>
                <span style={{ textAlign: 'right' }}>
                  <span className={late ? 'error' : 'muted'}>{t.subscription_until ? `${t.subscription_until} gacha` : 'muddatsiz'}</span><br />
                  <small className="muted num">{som(Number(t.paid_total))}</small>
                </span>
              </button>
            );
          })}
          {!q.isLoading && list.length === 0 && <p className="muted">Topilmadi.</p>}
        </div>
      </main>
      {edit && <EditTenant adminKey={adminKey} t={edit} onClose={() => setEdit(null)} />}
      {creating && <CreateTenant adminKey={adminKey} onClose={() => setCreating(false)} />}
    </div>
  );
}

function addMonths(from: string | null, n: number): string {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const base = from && new Date(`${from}T00:00:00`) > today ? new Date(`${from}T00:00:00`) : today;
  base.setMonth(base.getMonth() + n);
  return base.toLocaleDateString('sv-SE');
}

function EditTenant({ adminKey, t, onClose }: { adminKey: string; t: Tenant; onClose: () => void }) {
  const qc = useQueryClient();
  const [plan, setPlan] = useState(t.plan);
  const [status, setStatus] = useState(t.status);
  const [modules, setModules] = useState<string[]>(t.modules);
  const [until, setUntil] = useState(t.subscription_until ?? '');
  const [error, setError] = useState('');
  const save = useMutation({
    mutationFn: () => adminApi(adminKey, `/tenants/${t.id}`, { method: 'PATCH',
      body: JSON.stringify({ plan, status, modules, subscription_until: until || null }) }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['admin-tenants'] }); onClose(); },
    onError: (e) => setError((e as Error).message),
  });
  const toggle = (m: string) => setModules((x) => (x.includes(m) ? x.filter((y) => y !== m) : [...x, m]));
  return (
    <div className="sheet" onClick={onClose}>
      <form className="card" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <h2 style={{ marginTop: 0, fontSize: 18 }}>{t.name}</h2>
        <p className="muted">Kod: {t.slug} · qo'shilgan {new Date(t.created_at).toLocaleDateString('uz-UZ')}</p>
        <div className="field"><label htmlFor="tp">Tarif</label>
          <select id="tp" className="input" value={plan} onChange={(e) => setPlan(e.target.value)}>
            {Object.entries(PLANS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select></div>
        <div className="field"><span className="muted" style={{ fontSize: 13 }}>Modullar</span>
          <div className="pays" style={{ gridTemplateColumns: 'repeat(3, 1fr)', margin: 0 }}>
            {Object.entries(MODULES).map(([k, v]) => (
              <button type="button" key={k} className="btn chip" aria-pressed={modules.includes(k)} onClick={() => toggle(k)}>{v}</button>
            ))}
          </div></div>
        <div className="field"><label htmlFor="tu">Obuna muddati</label>
          <input id="tu" type="date" className="input" value={until} onChange={(e) => setUntil(e.target.value)} />
          <div className="toolbar" style={{ marginTop: 6 }}>
            {[1, 3, 12].map((n) => <button type="button" key={n} className="btn" onClick={() => setUntil(addMonths(until || null, n))}>+{n} oy</button>)}
            <button type="button" className="btn" onClick={() => setUntil('')}>Muddatsiz</button>
          </div></div>
        <div className="field"><label htmlFor="ts">Holat</label>
          <select id="ts" className="input" value={status} onChange={(e) => setStatus(e.target.value as Tenant['status'])}>
            {Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          {status === 'blocked' && <small className="error">Bloklangan do'kon tizimga kira olmaydi.</small>}</div>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="toolbar">
          <button className="btn btn-primary" disabled={save.isPending || modules.length === 0}>Saqlash</button>
          <button type="button" className="btn" onClick={onClose}>Bekor</button>
        </div>
      </form>
    </div>
  );
}

function CreateTenant({ adminKey, onClose }: { adminKey: string; onClose: () => void }) {
  const qc = useQueryClient();
  const [error, setError] = useState('');
  const [done, setDone] = useState<{ slug: string; phone: string } | null>(null);
  const create = useMutation({
    mutationFn: (body: Record<string, unknown>) => adminApi(adminKey, '/tenants', { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: (_r, body) => {
      void qc.invalidateQueries({ queryKey: ['admin-tenants'] });
      setDone({ slug: String(body.slug), phone: String((body.owner as { phone: string }).phone) });
    },
    onError: (e) => setError((e as Error).message),
  });
  if (done) {
    return (
      <div className="sheet" onClick={onClose}>
        <div className="card" onClick={(e) => e.stopPropagation()}>
          <h2 style={{ marginTop: 0, fontSize: 18 }}>Do'kon yaratildi ✅</h2>
          <p>Mijozga yuboring: do'kon kodi <strong>{done.slug}</strong>, telefon <strong>{done.phone}</strong> va siz bergan PIN.</p>
          <button className="btn btn-primary" onClick={onClose}>Yopish</button>
        </div>
      </div>
    );
  }
  return (
    <div className="sheet" onClick={onClose}>
      <form className="card" onClick={(e) => e.stopPropagation()} onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const plan = String(f.get('plan'));
        setError('');
        create.mutate({
          slug: String(f.get('slug')).trim().toLowerCase(),
          name: String(f.get('name')).trim(),
          plan,
          // Pilot: Biznes tarifi bepul, 3 oy (TZ 2.3)
          // Soha shabloni: modullar sohadan (server ham shu ro'yxatni qo'llaydi)
          industry: String(f.get('industry')) as IndustryId,
          modules: [...INDUSTRIES[String(f.get('industry')) as IndustryId].modules],
          subscription_until: addMonths(null, plan === 'pilot' ? 3 : 1),
          owner: { name: String(f.get('owner')).trim(), phone: String(f.get('phone')).replace(/[\s()-]/g, ''), pin: String(f.get('pin')) },
        });
      }}>
        <h2 style={{ marginTop: 0, fontSize: 18 }}>Yangi do'kon</h2>
        <div className="field"><label htmlFor="cn">Do'kon nomi</label><input id="cn" name="name" className="input" required /></div>
        <div className="field"><label htmlFor="cs">Kod (kirishda yoziladi)</label>
          <input id="cs" name="slug" className="input" required pattern="[a-z0-9\-]{3,40}" placeholder="masalan: dokon-chilonzor" autoCapitalize="none" /></div>
        <div className="field"><label htmlFor="cin">Soha</label>
          <select id="cin" name="industry" className="input" defaultValue="shop">
            {Object.entries(INDUSTRIES).map(([k, v]) => <option key={k} value={k}>{v.name}</option>)}
          </select></div>
        <div className="field"><label htmlFor="cpl">Tarif</label>
          <select id="cpl" name="plan" className="input" defaultValue="pilot">
            <option value="pilot">Pilot — 3 oy bepul, hamma modul</option>
            <option value="start">Start — 1 oy</option>
            <option value="biznes">Biznes — 1 oy</option>
          </select></div>
        <div className="field"><label htmlFor="co">Egasining ismi</label><input id="co" name="owner" className="input" required /></div>
        <div className="field"><label htmlFor="cph">Egasining telefoni</label><input id="cph" name="phone" className="input" inputMode="tel" defaultValue="+998" required /></div>
        <div className="field"><label htmlFor="cpin">Boshlang'ich PIN (4–6 raqam)</label><input id="cpin" name="pin" className="input" inputMode="numeric" pattern="\d{4,6}" required /></div>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="toolbar">
          <button className="btn btn-primary" disabled={create.isPending}>Yaratish</button>
          <button type="button" className="btn" onClick={onClose}>Bekor</button>
        </div>
      </form>
    </div>
  );
}
