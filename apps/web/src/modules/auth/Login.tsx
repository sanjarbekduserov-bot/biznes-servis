import { useEffect, useState, type FormEvent } from 'react';
import type { AuthResult } from '@biznes/schemas';
import { PinLogin } from '@biznes/schemas';
import { ApiError, api, post } from '../../shared/api/client';
import { useAuth } from '../../shared/auth';
import { deviceId, deviceName } from '../../shared/device';
import { BrandMark, GirihPattern } from '../../shared/Brand';

const LAST_TENANT = 'biznes.tenant';

export function Login() {
  const setAuth = useAuth((s) => s.set);
  const [tenant, setTenant] = useState(() => { try { return localStorage.getItem(LAST_TENANT) ?? ''; } catch { return ''; } });
  const [phone, setPhone] = useState('+998');
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [signup, setSignup] = useState<{ enabled: boolean; trial_days: number } | null>(null);
  useEffect(() => { api<{ enabled: boolean; trial_days: number }>('/v1/signup/info').then(setSignup).catch(() => setSignup(null)); }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError('');
    const parsed = PinLogin.safeParse({
      tenant: tenant.trim().toLowerCase(), phone: phone.replace(/\s/g, ''), pin,
      device_id: deviceId(), device_name: deviceName(),
    });
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? "Ma'lumot noto'g'ri"); return; }
    setBusy(true);
    try {
      const r = await post<AuthResult>('/v1/auth/pin', parsed.data);
      try { localStorage.setItem(LAST_TENANT, parsed.data.tenant); } catch { /* shaxsiy rejim */ }
      setAuth(r);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Server bilan aloqa yo'q");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login">
      <aside className="login-art" aria-hidden="true">
        <GirihPattern />
        <p className="big">Savdo, qarz, xodim va mijoz — bitta daftarda.</p>
        <blockquote>Internet uzilsa ham kassa ishlaydi. Kechqurun hisobot Telegram'ga o'zi keladi.</blockquote>
      </aside>
      <main className="login-form">
        <div className="login-mark"><BrandMark size={36} /> Biznes</div>
        <h1>Kirish</h1>
        <p className="muted" style={{ margin: '0 0 22px' }}>Do'kon kodi va telefon raqamingiz bilan kiring.</p>
        <form onSubmit={submit} noValidate>
          <div className="field">
            <label htmlFor="t">Do'kon kodi</label>
            <input id="t" className="input" value={tenant} onChange={(e) => setTenant(e.target.value)}
              autoCapitalize="none" autoComplete="organization" placeholder="masalan: dokon-chilonzor" />
          </div>
          <div className="field">
            <label htmlFor="p">Telefon</label>
            <input id="p" className="input" inputMode="tel" autoComplete="tel" value={phone}
              onChange={(e) => setPhone(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="pin">PIN</label>
            <input id="pin" className="input" inputMode="numeric" type="password" autoComplete="current-password"
              maxLength={6} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
              style={{ letterSpacing: pin ? '0.4em' : undefined }} />
          </div>
          {error && <p className="error" role="alert">{error}</p>}
          <button className="btn btn-primary" style={{ width: '100%', minHeight: 52, marginTop: 6 }} disabled={busy}>
            {busy ? 'Tekshirilmoqda…' : 'Kirish'}
          </button>
        </form>
        <p className="muted" style={{ fontSize: 13.5, marginTop: 24 }}>Kodni yoki PIN'ni unutgan bo'lsangiz, do'kon egasiga murojaat qiling.</p>
        {signup?.enabled && <a className="btn" style={{ width: '100%', marginTop: 8 }} href="#/royxat">Yangi do'kon ochish — {signup.trial_days} kun bepul</a>}
      </main>
    </div>
  );
}
