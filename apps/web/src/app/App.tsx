import { useEffect, useState } from 'react';
import { useAuth } from '../shared/auth';
import { refresh, post } from '../shared/api/client';
import { Login } from '../modules/auth/Login';
import { Kassa } from '../modules/shop/Kassa';
import { Dashboard } from '../modules/shop/Dashboard';

// Oddiy hash-marshrutlash. Ekranlar ko'paygach (2-bosqich) TanStack Router'ga o'tiladi (TZ 4.1).
const ROUTES = [
  { path: '#/', title: 'Bosh sahifa', perm: 'report.read', el: <Dashboard /> },
  { path: '#/kassa', title: 'Kassa', perm: 'sale.create', el: <Kassa /> },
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
  const hash = useHash();

  // Sahifa yangilanganda refresh cookie orqali sessiyani tiklash
  useEffect(() => { void refresh().finally(() => setBooting(false)); }, []);
  useEffect(() => {
    const on = () => setOnline(navigator.onLine);
    window.addEventListener('online', on); window.addEventListener('offline', on);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', on); };
  }, []);

  if (booting) return <div className="content"><div className="skeleton" /></div>;
  if (!token || !user) return <Login />;

  const allowed = ROUTES.filter((r) => can(r.perm));
  const route = allowed.find((r) => r.path === hash) ?? allowed[0];

  return (
    <div className="shell">
      <header className="topbar">
        <h1>{route?.title ?? 'Biznes'}</h1>
        <span className="muted">{user.name}</span>
        <button className="btn" onClick={async () => { await post('/v1/auth/logout', {}).catch(() => {}); clear(); }}>Chiqish</button>
      </header>
      <main className="content">
        {!online && <div className="banner" role="status">Internet yo'q. Sotuvlar ulanish tiklanganda yuboriladi (2-bosqich).</div>}
        {route ? route.el : <p>Sizga ochiq bo'lim yo'q.</p>}
      </main>
      <nav className="bottomnav" aria-label="Asosiy menyu">
        {allowed.map((r) => (
          <a key={r.path} href={r.path} aria-current={route?.path === r.path ? 'page' : undefined}>{r.title}</a>
        ))}
      </nav>
    </div>
  );
}
