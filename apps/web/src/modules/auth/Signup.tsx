import { useEffect, useState, type FormEvent } from 'react';
import type { AuthResult, IndustryId } from '@biznes/schemas';
import { INDUSTRIES, MODULES, SignupCreate } from '@biznes/schemas';
import { ApiError, api, post } from '../../shared/api/client';
import { useAuth } from '../../shared/auth';
import { deviceId, deviceName } from '../../shared/device';
import { BrandMark, GirihPattern } from '../../shared/Brand';
import { toSlug } from '../../shared/slug';

// Mijozning o'zi ro'yxatdan o'tishi (/#/royxat): 1) soha → 2) do'kon va egasi → do'kon ochiladi va darhol kiradi.
const LAST_TENANT = 'biznes.tenant';
export function Signup() {
  const setAuth = useAuth((s) => s.set);
  const [industry, setIndustry] = useState<IndustryId | null>(null);
  const [f, setF] = useState({ name: '', slug: '', owner: '', phone: '+998', pin: '', pin2: '', website: '' });
  const [slugTouched, setSlugTouched] = useState(false);
  const [free, setFree] = useState<boolean | null>(null);
  const [info, setInfo] = useState<{ enabled: boolean; trial_days: number } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => { api<{ enabled: boolean; trial_days: number }>('/v1/signup/info').then(setInfo).catch(() => setInfo({ enabled: true, trial_days: 14 })); }, []);
  useEffect(() => { if (!slugTouched) setF((x) => ({ ...x, slug: toSlug(x.name) })); }, [f.name, slugTouched]);
  // Kod bo'shligini yozib bo'lgach tekshirish
  useEffect(() => {
    setFree(null);
    if (!/^[a-z0-9-]{3,40}$/.test(f.slug)) return;
    const t = setTimeout(() => { api<{ free: boolean }>(`/v1/signup/slug?slug=${encodeURIComponent(f.slug)}`).then((r) => setFree(r.free)).catch(() => setFree(null)); }, 400);
    return () => clearTimeout(t);
  }, [f.slug]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError('');
    if (f.pin !== f.pin2) { setError("PIN'lar bir xil emas"); return; }
    const parsed = SignupCreate.safeParse({ industry, name: f.name, slug: f.slug, owner: { name: f.owner, phone: f.phone.replace(/\s/g, ''), pin: f.pin },
      ...(f.website ? { website: f.website } : {}) });
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? "Ma'lumot noto'g'ri"); return; }
    setBusy(true);
    try {
      const r = await post<{ tenant: string }>('/v1/signup', parsed.data);
      const auth = await post<AuthResult>('/v1/auth/pin', { tenant: r.tenant, phone: parsed.data.owner.phone, pin: f.pin, device_id: deviceId(), device_name: deviceName() });
      try { localStorage.setItem(LAST_TENANT, r.tenant); } catch { /* shaxsiy rejim */ }
      location.hash = '#/boshlash';   // yangi do'kon — yo'riqnomadan boshlaydi
      setAuth(auth);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Server bilan aloqa yo'q");
    } finally {
      setBusy(false);
    }
  }

  const days = info?.trial_days ?? 14;
  return (
    <div className={`login${industry ? '' : ' wide'}`}>
      <aside className="login-art" aria-hidden="true">
        <GirihPattern />
        <p className="big">{days} kun bepul sinab ko'ring.</p>
        <blockquote>Kassa, ombor, qarzlar, xodimlar va hisobotlar — sohangizga moslangan holda, bir daqiqada.</blockquote>
      </aside>
      <main className="login-form">
        <div className="login-mark"><BrandMark size={36} /> Biznes</div>
        {info && !info.enabled ? (
          <>
            <h1>Ro'yxatdan o'tish yopiq</h1>
            <p className="muted">Hozircha yangi do'konni biz ochib beramiz. Biz bilan bog'laning.</p>
            <a className="btn" href="#/">Kirish sahifasiga</a>
          </>
        ) : !industry ? (
          <>
            <h1>Biznesingiz qaysi sohada?</h1>
            <p className="muted" style={{ margin: '0 0 18px' }}>Tanlagan sohangizga kerakli bo'limlar o'zi yoqiladi. Keyin sozlamada o'zgartirish mumkin.</p>
            <div className="signup-grid">
              {(Object.keys(INDUSTRIES) as IndustryId[]).map((k) => (
                <button key={k} type="button" className="card signup-card" onClick={() => setIndustry(k)}>
                  <b>{INDUSTRIES[k].name}</b>
                  <small className="muted">{INDUSTRIES[k].modules.map((m) => MODULES[m].name).join(' · ')}</small>
                </button>
              ))}
            </div>
            <p className="muted" style={{ fontSize: 13.5, marginTop: 20 }}>Do'koningiz bormi? <a href="#/">Kirish</a></p>
          </>
        ) : (
          <>
            <h1>Do'kon ochish</h1>
            <p className="muted" style={{ margin: '0 0 18px' }}>{INDUSTRIES[industry].name} · <button type="button" className="btn-link" onClick={() => setIndustry(null)}>boshqa soha</button></p>
            <form onSubmit={submit} noValidate>
              <div className="field"><label htmlFor="sn">Do'kon (biznes) nomi</label>
                <input id="sn" className="input" autoFocus placeholder="Shifo dorixonasi" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
              <div className="field"><label htmlFor="ss">Do'kon kodi — kirishda yoziladi</label>
                <input id="ss" className="input num" autoCapitalize="none" value={f.slug} onChange={(e) => { setSlugTouched(true); setF({ ...f, slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '') }); }} />
                {f.slug.length >= 3 && free !== null && <small className={free ? 'muted' : 'error'}>{free ? "✓ Bo'sh" : "Band — boshqasini yozing (masalan, oxiriga tuman nomi)"}</small>}</div>
              <div className="field"><label htmlFor="so">Ismingiz</label>
                <input id="so" className="input" autoComplete="name" value={f.owner} onChange={(e) => setF({ ...f, owner: e.target.value })} /></div>
              <div className="field"><label htmlFor="sp">Telefon</label>
                <input id="sp" className="input" inputMode="tel" autoComplete="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></div>
              <div className="svc-two">
                <div className="field"><label htmlFor="spin">PIN (4–6 raqam)</label>
                  <input id="spin" className="input" inputMode="numeric" type="password" autoComplete="new-password" maxLength={6} value={f.pin} onChange={(e) => setF({ ...f, pin: e.target.value.replace(/\D/g, '') })} /></div>
                <div className="field"><label htmlFor="spin2">PIN yana bir bor</label>
                  <input id="spin2" className="input" inputMode="numeric" type="password" autoComplete="new-password" maxLength={6} value={f.pin2} onChange={(e) => setF({ ...f, pin2: e.target.value.replace(/\D/g, '') })} /></div>
              </div>
              {/* Botlar uchun yashirin maydon — odam ko'rmaydi */}
              <input className="hp-field" tabIndex={-1} autoComplete="off" aria-hidden="true" value={f.website} onChange={(e) => setF({ ...f, website: e.target.value })} name="website" />
              {error && <p className="error" role="alert">{error}</p>}
              <button className="btn btn-primary" style={{ width: '100%', minHeight: 52, marginTop: 6 }} disabled={busy || free === false}>
                {busy ? 'Ochilmoqda…' : `Do'konni ochish — ${days} kun bepul`}</button>
            </form>
            <p className="muted" style={{ fontSize: 13.5, marginTop: 16 }}>Do'kon kodi, telefon va PIN'ni yozib qo'ying — kassir va xodimlarni keyin "Sozlamalar"da qo'shasiz.</p>
          </>
        )}
      </main>
    </div>
  );
}
