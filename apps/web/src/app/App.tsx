import { useEffect, useState, type ReactElement } from 'react';
import { useAuth } from '../shared/auth';
import { refresh, post } from '../shared/api/client';
import { startSync, useOffline } from '../shared/offline/sales';
import { startAttendanceSync } from '../shared/offline/attendance';
import { Login } from '../modules/auth/Login';
import { Kassa } from '../modules/shop/Kassa';
import { Dashboard } from '../modules/shop/Dashboard';
import { Products } from '../modules/shop/Products';
import { Purchase } from '../modules/shop/Purchase';
import { Debts } from '../modules/shop/Debts';
import { Reports } from '../modules/shop/Reports';
import { Settings } from '../modules/settings/Settings';
import { MyAttendance } from '../modules/staff/MyAttendance';
import { Staff } from '../modules/staff/Staff';
import { Crm } from '../modules/crm/Crm';
import { Billing } from '../modules/billing/Billing';
import { daysLeft, useTenant } from '../shared/tenant';
import { AdminApp } from '../modules/admin/Admin';
import { BranchPicker } from '../modules/settings/Branches';

// Oddiy hash-marshrutlash (TZ 4.1 dagi TanStack Router'ga keyinroq o'tiladi).
// module — do'konda yoqilgan bo'lsa ko'rinadi (tenants.modules).
interface Route { path: string; title: string; short: string; perm: string; module?: string; el: ReactElement }
const ROUTES: Route[] = [
  { path: '#/', title: 'Bosh sahifa', short: 'Bosh', perm: 'report.read', module: 'shop', el: <Dashboard /> },
  { path: '#/kassa', title: 'Kassa', short: 'Kassa', perm: 'sale.create', module: 'shop', el: <Kassa /> },
  { path: '#/davomat', title: 'Davomat', short: 'Davomat', perm: 'attendance.self', module: 'staff', el: <MyAttendance /> },
  { path: '#/crm', title: 'CRM', short: 'CRM', perm: 'crm.read', module: 'crm', el: <Crm /> },
  { path: '#/tovarlar', title: 'Tovarlar', short: 'Tovar', perm: 'product.read', module: 'shop', el: <Products /> },
  { path: '#/kirim', title: 'Kirim', short: 'Kirim', perm: 'purchase.create', module: 'shop', el: <Purchase /> },
  { path: '#/qarzlar', title: 'Qarzlar', short: 'Qarz', perm: 'debt.read', module: 'shop', el: <Debts /> },
  { path: '#/hisobot', title: 'Hisobotlar', short: 'Hisobot', perm: 'report.read', module: 'shop', el: <Reports /> },
  { path: '#/xodimlar', title: 'Xodimlar', short: 'Xodim', perm: 'staff.read', module: 'staff', el: <Staff /> },
  { path: '#/obuna', title: 'Obuna', short: 'Obuna', perm: 'billing.manage', el: <Billing /> },
  { path: '#/sozlamalar', title: 'Sozlamalar', short: 'Sozlama', perm: '', el: <Settings /> },
];
const MOBILE_SLOTS = 4;   // telefonda pastki menyuda 4 ta bo'lim + "Menyu"

function useHash() {
  const [h, setH] = useState(location.hash || '#/');
  useEffect(() => {
    const on = () => setH(location.hash || '#/');
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return h;
}

export function App() {
  const { token, user, can, clear } = useAuth();
  const [booting, setBooting] = useState(true);
  const [online, setOnline] = useState(navigator.onLine);
  const pending = useOffline((s) => s.pending);
  const hash = useHash();

  const tenant = useTenant(Boolean(token));
  useEffect(() => { void refresh().finally(() => setBooting(false)); }, []);
  useEffect(() => { if (token) startSync(); }, [token]);
  useEffect(() => { if (token && tenant.data?.modules.includes('staff')) startAttendanceSync(); }, [token, tenant.data]);
  useEffect(() => {
    const on = () => setOnline(navigator.onLine);
    window.addEventListener('online', on); window.addEventListener('offline', on);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', on); };
  }, []);

  // Super-admin paneli: /#/admin (alohida kalit bilan, do'kon kirishisiz)
  if (hash.startsWith('#/admin')) return <AdminApp />;
  if (booting) return <div className="content"><div className="skeleton" /></div>;
  if (!token || !user) return <Login />;

  // Modullar yuklanmaguncha faqat ruxsat bo'yicha (oflaynda ham menyu ishlasin)
  const modules = tenant.data?.modules;
  const allowed = ROUTES.filter((r) => (!r.perm || can(r.perm)) && (!r.module || !modules || modules.includes(r.module))
    // Boshqaruvchi davomatni "Xodimlar → Bugun" da belgilaydi; "Davomat" — xodimning o'z ekrani
    && !(r.path === '#/davomat' && can('staff.read')));
  const many = allowed.length > MOBILE_SLOTS + 1;
  const route = hash === '#/menyu' && many ? null : allowed.find((r) => r.path === hash) ?? allowed[0];
  const left = daysLeft(tenant.data?.subscription_until ?? null);

  return (
    <div className="shell">
      <header className="topbar">
        <h1>{route?.title ?? 'Menyu'}</h1>
        <BranchPicker />
        <span className="muted only-desktop-inline">{user.name}</span>
        <button className="btn" onClick={async () => { await post('/v1/auth/logout', {}).catch(() => {}); clear(); }}>Chiqish</button>
      </header>
      <main className="content">
        {!online && <div className="banner" role="status">Internet yo'q. Sotuvlar saqlanadi va ulanish tiklanganda yuboriladi{pending ? ` (${pending} ta kutmoqda)` : ''}.</div>}
        {tenant.data?.status === 'readonly' && (
          <div className="banner banner-bad" role="alert">Obuna muddati tugagan: faqat ko'rish mumkin. {can('billing.manage') ? <a href="#/obuna">To'lash</a> : "Do'kon egasiga ayting."}</div>
        )}
        {tenant.data?.status === 'active' && left !== null && left <= 3 && can('billing.manage') && (
          <div className="banner" role="status">{left >= 0 ? `Obuna ${left} kundan keyin tugaydi.` : `Obuna ${-left} kun oldin tugagan — ${7 + left} kundan keyin faqat ko'rish rejimi.`} <a href="#/obuna">Uzaytirish</a></div>
        )}
        {route ? route.el : many && hash === '#/menyu' ? <Menu routes={allowed} /> : <p>Sizga ochiq bo'lim yo'q.</p>}
      </main>
      <nav className="bottomnav" aria-label="Asosiy menyu">
        {allowed.map((r, i) => (
          <a key={r.path} href={r.path} className={many && i >= MOBILE_SLOTS ? 'nav-extra' : undefined}
            aria-current={route?.path === r.path ? 'page' : undefined}>
            <span className="only-mobile">{r.short}</span><span className="nav-full">{r.title}</span></a>
        ))}
        {many && <a href="#/menyu" className="nav-more" aria-current={!route ? 'page' : undefined}>Menyu</a>}
      </nav>
    </div>
  );
}

// Telefonda pastki menyuga sig'magan bo'limlar
function Menu({ routes }: { routes: Route[] }) {
  return (
    <div className="menu-grid">
      {routes.map((r) => <a key={r.path} href={r.path} className="card">{r.title}</a>)}
    </div>
  );
}
