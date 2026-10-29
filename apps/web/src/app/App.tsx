import { useEffect, useState } from 'react';
import { useAuth } from '../shared/auth';
import { refresh, post } from '../shared/api/client';
import { startSync, useOffline } from '../shared/offline/sales';
import { Login } from '../modules/auth/Login';
import { Kassa } from '../modules/shop/Kassa';
import { Dashboard } from '../modules/shop/Dashboard';
import { Products } from '../modules/shop/Products';
import { Purchase } from '../modules/shop/Purchase';
import { Debts } from '../modules/shop/Debts';
import { Settings } from '../modules/settings/Settings';

// Oddiy hash-marshrutlash (TZ 4.1 dagi TanStack Router'ga keyinroq o'tiladi).
const ROUTES = [
  { path: '#/', title: 'Bosh sahifa', short: 'Bosh', perm: 'report.read', el: <Dashboard /> },
  { path: '#/kassa', title: 'Kassa', short: 'Kassa', perm: 'sale.create', el: <Kassa /> },
  { path: '#/tovarlar', title: 'Tovarlar', short: 'Tovar', perm: 'product.read', el: <Products /> },
  { path: '#/kirim', title: 'Kirim', short: 'Kirim', perm: 'purchase.create', el: <Purchase /> },
  { path: '#/qarzlar', title: 'Qarzlar', short: 'Qarz', perm: 'debt.read', el: <Debts /> },
  { path: '#/sozlamalar', title: 'Sozlamalar', short: 'Sozlama', perm: '', el: <Settings /> },
] as const;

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

  useEffect(() => { void refresh().finally(() => setBooting(false)); }, []);
  useEffect(() => { if (token) startSync(); }, [token]);
  useEffect(() => {
    const on = () => setOnline(navigator.onLine);
    window.addEventListener('online', on); window.addEventListener('offline', on);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', on); };
  }, []);

  if (booting) return <div className="content"><div className="skeleton" /></div>;
  if (!token || !user) return <Login />;

  const allowed = ROUTES.filter((r) => !r.perm || can(r.perm));
  const route = allowed.find((r) => r.path === hash) ?? allowed[0];

  return (
    <div className="shell">
      <header className="topbar">
        <h1>{route?.title ?? 'Biznes'}</h1>
        <span className="muted">{user.name}</span>
        <button className="btn" onClick={async () => { await post('/v1/auth/logout', {}).catch(() => {}); clear(); }}>Chiqish</button>
      </header>
      <main className="content">
        {!online && <div className="banner" role="status">Internet yo'q. Sotuvlar saqlanadi va ulanish tiklanganda yuboriladi{pending ? ` (${pending} ta kutmoqda)` : ''}.</div>}
        {route ? route.el : <p>Sizga ochiq bo'lim yo'q.</p>}
      </main>
      <nav className="bottomnav" aria-label="Asosiy menyu">
        {allowed.map((r) => (
          <a key={r.path} href={r.path} aria-current={route?.path === r.path ? 'page' : undefined}>
            <span className="only-mobile">{r.short}</span><span className="nav-full">{r.title}</span></a>
        ))}
      </nav>
    </div>
  );
}
