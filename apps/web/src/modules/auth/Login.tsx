import { useState, type FormEvent } from 'react';
import type { AuthResult } from '@biznes/schemas';
import { PinLogin } from '@biznes/schemas';
import { ApiError, post } from '../../shared/api/client';
import { useAuth } from '../../shared/auth';
import { deviceId, deviceName } from '../../shared/device';

const LAST_TENANT = 'biznes.tenant';

export function Login() {
  const setAuth = useAuth((s) => s.set);
  const [tenant, setTenant] = useState(() => { try { return localStorage.getItem(LAST_TENANT) ?? ''; } catch { return ''; } });
  const [phone, setPhone] = useState('+998');
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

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
    <main className="content" style={{ maxWidth: 420, paddingTop: '12vh' }}>
      <form className="card" onSubmit={submit} noValidate>
        <h1 style={{ marginTop: 0, fontSize: 22 }}>Kirish</h1>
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
            maxLength={6} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} />
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn btn-primary" style={{ width: '100%' }} disabled={busy}>
          {busy ? 'Tekshirilmoqda…' : 'Kirish'}
        </button>
      </form>
    </main>
  );
}
