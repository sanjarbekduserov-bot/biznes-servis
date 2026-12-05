import { useState, type ReactElement } from 'react';
import { BellRing, Building2, FileUp, Send, Sheet, Store, Users as UsersIcon, UtensilsCrossed, type LucideIcon } from 'lucide-react';
import { DEFAULT_TEMPLATE } from '../../shared/reminder';
import { Avatar } from '../../shared/ui/kit';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api, post } from '../../shared/api/client';
import { useAuth } from '../../shared/auth';
import { phoneFmt } from '../../shared/format';
import { ROLE_LABELS } from '@biznes/schemas';
import { RestaurantSettings } from '../restaurant/RestSettings';

import { useTenant, type TenantInfo as Tenant } from '../../shared/tenant';
import { ImportCard } from '../import/Import';
import { BranchesCard, UserBranchSelect } from './Branches';
interface User { id: string; name: string; phone: string; role: string; status: string; locked: boolean; branch_id: string | null }
interface Device { id: string; name: string; approved: boolean; user_name: string; created_at: string }

const ROLES: Record<string, string> = ROLE_LABELS;

// Sozlamalar: do'kon, foydalanuvchilar, qurilmalar, Telegram (TZ 2.0, 2.2 va 6.2; TZ 1.0, 6.6).
export function Settings() {
  const can = useAuth((s) => s.can);
  const modules = useTenant().data?.modules ?? [];
  const sections: { id: string; title: string; icon: LucideIcon; show: boolean; el: ReactElement }[] = [
    { id: 'dokon', title: "Do'kon", icon: Store, show: true, el: <ShopSettings canEdit={can('tenant.manage')} /> },
    { id: 'eslatma', title: 'Qarz eslatmasi', icon: BellRing, show: can('tenant.manage'), el: <ReminderSettings /> },
    { id: 'foydalanuvchilar', title: 'Foydalanuvchilar', icon: UsersIcon, show: can('user.manage'), el: <><PendingDevices /><Users /></> },
    { id: 'restoran', title: 'Restoran', icon: UtensilsCrossed, show: can('restaurant.manage') && modules.includes('restaurant'), el: <RestaurantSettings /> },
    { id: 'filiallar', title: 'Filiallar', icon: Building2, show: can('tenant.manage'), el: <BranchesCard /> },
    { id: 'telegram', title: 'Telegram', icon: Send, show: can('tenant.manage'), el: <Telegram /> },
    { id: 'import', title: 'Eski fayldan yuklash', icon: FileUp, show: can('import.run'), el: <ImportCard /> },
    { id: 'sheets', title: 'Google Sheets', icon: Sheet, show: can('tenant.manage'), el: <SheetsSettings /> },
  ];
  const shown = sections.filter((x) => x.show);
  return (
    <div className="settings">
      <nav className="set-nav" aria-label="Sozlamalar bo'limlari">
        {shown.map((x) => {
          const Icon = x.icon;
          return <a key={x.id} href={`#/sozlamalar`} onClick={(e) => { e.preventDefault(); document.getElementById(`s-${x.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }}>
            <Icon size={18} aria-hidden />{x.title}</a>;
        })}
      </nav>
      <div className="set-body">
        {shown.map((x) => <div key={x.id} id={`s-${x.id}`} className="set-sec">{x.el}</div>)}
      </div>
    </div>
  );
}

function ShopSettings({ canEdit }: { canEdit: boolean }) {
  const qc = useQueryClient();
  const t = useQuery({ queryKey: ['settings'], queryFn: () => api<Tenant>('/v1/settings') });
  const [msg, setMsg] = useState('');
  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) => api('/v1/settings', { method: 'PATCH', body: JSON.stringify(body) }),
    onSuccess: () => { setMsg('Saqlandi'); void qc.invalidateQueries({ queryKey: ['settings'] }); },
    onError: (e) => setMsg(e instanceof ApiError ? e.message : 'Xato'),
  });
  if (!t.data) return <div className="card"><div className="skeleton" /></div>;
  const s = t.data.settings;
  return (
    <form className="card" onSubmit={(e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      const num = (k: string) => Number(f.get(k));
      save.mutate({ name: String(f.get('name')), nasiya_days: num('nasiya_days'), payable_days: num('payable_days'),
        report_hour: num('report_hour'), reminder_hour: num('reminder_hour'), max_discount_pct: num('max_discount_pct'),
        ...(f.get('work_days') ? { work_days: num('work_days') } : {}) });
    }}>
      <h2 style={{ marginTop: 0, fontSize: 17 }}>Do'kon</h2>
      <p className="muted">Kod: <strong>{t.data.slug}</strong> · Tarif: {t.data.plan}</p>
      <fieldset disabled={!canEdit} style={{ border: 0, padding: 0, margin: 0 }}>
        <div className="field"><label htmlFor="sn">Nomi</label><input id="sn" name="name" className="input" defaultValue={t.data.name} /></div>
        <div className="field"><label htmlFor="sd">Nasiya muddati (kun)</label><input id="sd" name="nasiya_days" type="number" min={0} max={365} className="input" defaultValue={s.nasiya_days} /></div>
        <div className="field"><label htmlFor="sp">Yetkazib beruvchiga to'lov muddati (kun)</label><input id="sp" name="payable_days" type="number" min={0} max={365} className="input" defaultValue={s.payable_days} /></div>
        <div className="field"><label htmlFor="sx">Kassir chegirmasi, ko'pi bilan (%)</label><input id="sx" name="max_discount_pct" type="number" min={0} max={100} className="input" defaultValue={s.max_discount_pct ?? 10} />
          <small className="muted">Egasi va boshqaruvchi uchun cheklov yo'q</small></div>
        <div className="field"><label htmlFor="sr">Kechki hisobot soati</label><input id="sr" name="report_hour" type="number" min={0} max={23} className="input" defaultValue={s.report_hour} /></div>
        <div className="field"><label htmlFor="sm">Qarz eslatmasi soati</label><input id="sm" name="reminder_hour" type="number" min={0} max={23} className="input" defaultValue={s.reminder_hour} /></div>
        {t.data.modules.includes('staff') && (
          <div className="field"><label htmlFor="sw">Oydagi ish kunlari (oylik hisobi uchun)</label>
            <input id="sw" name="work_days" type="number" min={1} max={31} className="input" defaultValue={s.work_days ?? 26} /></div>
        )}
        {canEdit && <button className="btn btn-primary" disabled={save.isPending}>Saqlash</button>}
      </fieldset>
      {msg && <p role="status">{msg}</p>}
    </form>
  );
}

// Qarz eslatmasi (056): mijozga yuboriladigan matn shabloni, to'lov kartasi va aloqa telefoni (qarz holati sahifasida ko'rinadi)
function ReminderSettings() {
  const qc = useQueryClient();
  const t = useQuery({ queryKey: ['settings'], queryFn: () => api<Tenant>('/v1/settings') });
  const [msg, setMsg] = useState('');
  const save = useMutation({
    mutationFn: (body: Record<string, string>) => api('/v1/settings/texts', { method: 'PUT', body: JSON.stringify(body) }),
    onSuccess: () => { setMsg('Saqlandi'); void qc.invalidateQueries({ queryKey: ['settings'] }); void qc.invalidateQueries({ queryKey: ['tenant'] }); },
    onError: (e) => setMsg(e instanceof ApiError ? e.message : 'Xato'),
  });
  if (!t.data) return <div className="card"><div className="skeleton" /></div>;
  const s = t.data.settings;
  return (
    <form className="card" onSubmit={(e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      save.mutate({ debt_template: String(f.get('debt_template') ?? ''), pay_card: String(f.get('pay_card') ?? ''), contact_phone: String(f.get('contact_phone') ?? '') });
    }}>
      <h2 style={{ marginTop: 0, fontSize: 17 }}>Qarz eslatmasi</h2>
      <p className="muted">Qarzlar → qo'ng'iroqcha tugmasi: mijozga SMS, Telegram yoki WhatsApp orqali tayyor matn. Matnda mijozning qarz
        holati sahifasiga havola bo'ladi — u yerda qarz, xaridlar, to'lovlar va karta raqamingiz ko'rinadi.</p>
      <div className="field"><label htmlFor="rt">Matn shabloni (bo'sh — standart)</label>
        <textarea id="rt" name="debt_template" className="input" rows={4} maxLength={600} defaultValue={s.debt_template ?? ''} placeholder={DEFAULT_TEMPLATE} />
        <small className="muted">So'zlar: {'{ism}'} {'{qarz}'} {'{muddat}'} {'{dokon}'} {'{havola}'} {'{karta}'} {'{telefon}'}</small></div>
      <div className="field"><label htmlFor="rc">To'lov uchun karta raqami (ixtiyoriy)</label>
        <input id="rc" name="pay_card" className="input num" inputMode="numeric" maxLength={23} placeholder="8600 1234 5678 9012" defaultValue={s.pay_card ?? ''} /></div>
      <div className="field"><label htmlFor="rp">Aloqa telefoni (ixtiyoriy)</label>
        <input id="rp" name="contact_phone" className="input num" inputMode="tel" placeholder="+998901234567" defaultValue={s.contact_phone ?? ''} /></div>
      <button className="btn btn-primary" disabled={save.isPending}>Saqlash</button>
      {msg && <p role="status">{msg}</p>}
    </form>
  );
}

function PendingDevices() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['devices-pending'], queryFn: () => api<Device[]>('/v1/devices?pending=1'), refetchInterval: 30_000 });
  const decide = useMutation({
    mutationFn: ({ id, ok }: { id: string; ok: boolean }) => post(`/v1/devices/${id}/${ok ? 'approve' : 'reject'}`, {}),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['devices-pending'] }),
  });
  if (!q.data?.length) return null;
  return (
    <div className="card" style={{ borderColor: 'var(--warning)' }}>
      <h2 style={{ marginTop: 0, fontSize: 17 }}>Tasdiq kutayotgan qurilmalar</h2>
      {q.data.map((d) => (
        <div key={d.id} className="row" style={{ marginBottom: 8 }}>
          <span><strong>{d.user_name}</strong> — {d.name || 'Qurilma'}<br /><small className="muted">{new Date(d.created_at).toLocaleString('uz-UZ')}</small></span>
          <span style={{ display: 'flex', gap: 6 }}>
            <button className="btn btn-primary" onClick={() => decide.mutate({ id: d.id, ok: true })}>Tasdiqlash</button>
            <button className="btn" onClick={() => decide.mutate({ id: d.id, ok: false })}>Rad etish</button>
          </span>
        </div>
      ))}
    </div>
  );
}

function Users() {
  const qc = useQueryClient();
  const isOwner = useAuth((s) => s.user?.role === 'owner');
  const q = useQuery({ queryKey: ['users'], queryFn: () => api<User[]>('/v1/users') });
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState('');
  const create = useMutation({
    mutationFn: (b: Record<string, string>) => post('/v1/users', b),
    onSuccess: () => { setAdding(false); setError(''); void qc.invalidateQueries({ queryKey: ['users'] }); },
    onError: (e) => setError(e instanceof ApiError ? e.message : 'Xato'),
  });
  const toggle = useMutation({
    mutationFn: (u: User) => api(`/v1/users/${u.id}`, { method: 'PATCH',
      body: JSON.stringify({ status: u.status === 'active' ? 'disabled' : 'active' }) }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['users'] }),
    onError: (e) => setError(e instanceof ApiError ? e.message : 'Xato'),
  });
  return (
    <div className="card">
      <div className="row"><h2 style={{ margin: 0, fontSize: 17 }}>Foydalanuvchilar</h2>
        <button className="btn" onClick={() => setAdding(!adding)}>{adding ? 'Yopish' : "+ Qo'shish"}</button></div>
      {adding && (
        <form style={{ marginTop: 12 }} onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          create.mutate({ name: String(f.get('name')), phone: String(f.get('phone')).replace(/\s/g, ''),
            role: String(f.get('role')), pin: String(f.get('pin')) });
        }}>
          <div className="field"><label htmlFor="un">Ism</label><input id="un" name="name" className="input" required /></div>
          <div className="field"><label htmlFor="up">Telefon</label><input id="up" name="phone" className="input" inputMode="tel" defaultValue="+998" required /></div>
          <div className="field"><label htmlFor="ur">Rol</label>
            <select id="ur" name="role" className="input" defaultValue="cashier">
              {Object.entries(ROLES).filter(([k]) => isOwner || k !== 'owner').map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select></div>
          <div className="field"><label htmlFor="upin">PIN (4–6 raqam)</label><input id="upin" name="pin" className="input" inputMode="numeric" pattern="\d{4,6}" required /></div>
          <button className="btn btn-primary" disabled={create.isPending}>Saqlash</button>
        </form>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="user-list">
        {q.data?.map((u) => (
          <div key={u.id} className="user-row" style={{ opacity: u.status === 'active' ? 1 : 0.6 }}>
            <div className="who2">
              <Avatar name={u.name} size={38} />
              <span><b>{u.name}</b><small className="num">{phoneFmt(u.phone)}</small></span>
            </div>
            <span className="user-tags">
              <span className={`pill ${u.role === 'owner' ? 't-info' : 'plain'}`}>{ROLES[u.role] ?? u.role}</span>
              {u.locked && <span className="pill t-warn">bloklangan</span>}
              {u.status !== 'active' && <span className="pill t-bad">o'chirilgan</span>}
            </span>
            <span className="user-acts">
              {u.role !== 'owner' && <UserBranchSelect userId={u.id} value={u.branch_id} />}
              {(isOwner || u.role !== 'owner') && (
                <button className="btn" onClick={() => toggle.mutate(u)}>{u.status === 'active' ? "O'chirish" : 'Yoqish'}</button>
              )}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function Telegram() {
  const [code, setCode] = useState<string | null>(null);
  const chats = useQuery({ queryKey: ['tg-chats'], queryFn: () => api<{ chat_id: string; title: string }[]>('/v1/telegram/chats') });
  const get = useMutation({
    mutationFn: () => post<{ code: string }>('/v1/telegram/link-code', {}),
    onSuccess: (r) => setCode(r.code),
  });
  return (
    <div className="card">
      <h2 style={{ marginTop: 0, fontSize: 17 }}>Telegram</h2>
      {chats.data?.length ? <p>Ulangan: {chats.data.map((c) => c.title || c.chat_id).join(', ')}</p>
        : <p className="muted">Kechki hisobot va qarz eslatmalari Telegram'ga keladi.</p>}
      {code ? (
        <p>Botga yuboring: <code style={{ fontSize: 18 }}>/start {code}</code><br /><small className="muted">Kod 10 daqiqa amal qiladi.</small></p>
      ) : <button className="btn btn-primary" onClick={() => get.mutate()} disabled={get.isPending}>Telegramni ulash</button>}
    </div>
  );
}

interface SheetLink { module: 'shop' | 'staff' | 'crm'; spreadsheet_id: string; dirty: boolean; last_synced_at: string | null; last_error: string | null }
const MODULE_NAMES = { shop: "Do'kon", staff: 'Xodimlar', crm: 'CRM' } as const;

// Google Sheets nusxasi (TZ 2.0, 3.2): har modul uchun o'z fayli, avtomatik yangilanadi.
function SheetsSettings() {
  const qc = useQueryClient();
  const tenant = useQuery({ queryKey: ['settings'], queryFn: () => api<Tenant>('/v1/settings') });
  const q = useQuery({ queryKey: ['sheets'], queryFn: () => api<{ service_email: string | null; links: SheetLink[] }>('/v1/sheets'), refetchInterval: 30_000 });
  const [error, setError] = useState('');
  const done = () => { setError(''); void qc.invalidateQueries({ queryKey: ['sheets'] }); };
  const fail = (e: unknown) => setError(e instanceof ApiError ? e.message : 'Xato');
  const link = useMutation({
    mutationFn: ({ module, url }: { module: string; url: string }) => api(`/v1/sheets/${module}`, { method: 'PUT', body: JSON.stringify({ url }) }),
    onSuccess: done, onError: fail,
  });
  const unlink = useMutation({ mutationFn: (m: string) => api(`/v1/sheets/${m}`, { method: 'DELETE' }), onSuccess: done, onError: fail });
  const sync = useMutation({ mutationFn: (m: string) => post(`/v1/sheets/${m}/sync`, {}), onSuccess: done, onError: fail });
  if (!q.data || !tenant.data) return null;
  if (!q.data.service_email) return null;   // serverda Google ulanmagan
  const modules = tenant.data.modules.filter((m): m is SheetLink['module'] => m in MODULE_NAMES);
  return (
    <div className="card">
      <h2 style={{ marginTop: 0, fontSize: 17 }}>Google Sheets nusxasi</h2>
      <p className="muted">Ma'lumotlaringiz o'z Google Sheets faylingizga avtomatik ko'chiriladi (bir necha daqiqada).
        Faylni yarating, <strong>Ulashish</strong> → <code>{q.data.service_email}</code> ni <strong>Muharrir</strong> qilib qo'shing va havolani shu yerga qo'ying.</p>
      {error && <p className="error" role="alert">{error}</p>}
      {modules.map((m) => {
        const l = q.data.links.find((x) => x.module === m);
        return (
          <form key={m} style={{ borderTop: '1px solid var(--border)', paddingTop: 12, marginTop: 12 }} onSubmit={(e) => {
            e.preventDefault();
            link.mutate({ module: m, url: String(new FormData(e.currentTarget).get('url')) });
          }}>
            <strong>{MODULE_NAMES[m]}</strong>
            {l ? (
              <>
                <p style={{ margin: '4px 0' }}>
                  <a href={`https://docs.google.com/spreadsheets/d/${l.spreadsheet_id}`} target="_blank" rel="noreferrer">Faylni ochish</a>
                  {' · '}{l.last_error ? <span className="error">{l.last_error}</span>
                    : l.last_synced_at ? <span className="muted">yangilandi {new Date(l.last_synced_at).toLocaleString('uz-UZ', { dateStyle: 'short', timeStyle: 'short' })}</span>
                    : <span className="muted">birinchi yangilash kutilmoqda…</span>}
                </p>
                <div className="toolbar">
                  <button type="button" className="btn" onClick={() => sync.mutate(m)} disabled={sync.isPending}>Hozir yangilash</button>
                  <button type="button" className="btn" onClick={() => unlink.mutate(m)}>Uzish</button>
                </div>
              </>
            ) : (
              <div className="toolbar" style={{ marginTop: 6 }}>
                <input name="url" className="input" placeholder="https://docs.google.com/spreadsheets/d/…" aria-label={`${MODULE_NAMES[m]} fayli havolasi`} required />
                <button className="btn btn-primary" disabled={link.isPending}>Ulash</button>
              </div>
            )}
          </form>
        );
      })}
    </div>
  );
}
