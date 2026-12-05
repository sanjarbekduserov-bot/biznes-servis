import { ArrowRight, Check, Circle, Rocket, X } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { onboardingSteps } from '@biznes/schemas';
import { api, post } from '../../shared/api/client';
import { useTenant } from '../../shared/tenant';
import { Ring } from '../../shared/ui/kit';

// Boshlang'ich yo'riqnoma (057): sohaga qarab qadamlar. Belgi qo'lda qo'yilmaydi — ish qilingach o'zi bajarilgan bo'ladi.
interface Status { hidden: boolean; done: Record<string, boolean> }

function useOnboarding() {
  const modules = useTenant().data?.modules;
  const q = useQuery({ queryKey: ['onboarding'], queryFn: () => api<Status>('/v1/onboarding'), staleTime: 30_000, enabled: !!modules, retry: false });
  const steps = onboardingSteps(modules ?? []).map((s) => ({ ...s, ok: !!q.data?.done[s.key] }));
  const main = steps.filter((s) => !s.optional);
  const next = main.find((s) => !s.ok) ?? null;
  return { ready: !!q.data, hidden: !!q.data?.hidden, steps, main, next, doneN: main.filter((s) => s.ok).length };
}

function useHide() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (hidden: boolean) => post('/v1/onboarding/hide', { hidden }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['onboarding'] }) });
}

// Har sahifa tepasidagi kichik lavha: keyingi qadam. Asosiy qadamlar tugagach ko'rinmaydi.
export function OnboardingBanner() {
  const o = useOnboarding();
  const hide = useHide();
  if (!o.ready || o.hidden || !o.next) return null;
  return (
    <div className="banner onb-banner" role="status">
      <Rocket size={18} aria-hidden />
      <span style={{ flex: 1 }}><b>Boshlash: {o.doneN}/{o.main.length}.</b> Keyingi qadam: {o.next.title}</span>
      <a className="btn btn-primary" href={o.next.path}>O'tish</a>
      <a className="btn btn-ghost" href="#/boshlash">Hammasi</a>
      <button className="btn btn-ghost btn-icon" aria-label="Yo'riqnomani yashirish" onClick={() => hide.mutate(true)}><X size={18} /></button>
    </div>
  );
}

export function Onboarding() {
  const o = useOnboarding();
  const hide = useHide();
  if (!o.ready) return <div className="card"><div className="skeleton" style={{ height: 160 }} /></div>;
  const pct = o.main.length ? Math.round((o.doneN / o.main.length) * 100) : 100;
  const groups = [...new Set(o.steps.map((s) => s.module))];
  return (
    <>
      <div className="card onb-head">
        <Ring value={pct} label={`${pct}%`} />
        <div className="onb-head-text">
          <h2 style={{ margin: 0, fontSize: 18 }}>{o.next ? "Ishni boshlash uchun bir necha qadam" : 'Asosiy qadamlar bajarildi!'}</h2>
          <p className="muted" style={{ margin: '4px 0 0' }}>{o.next
            ? `${o.doneN} / ${o.main.length} bajarildi. Ish qilingach belgi o'zi qo'yiladi.`
            : "Do'kon ishga tayyor. Qolganlari ixtiyoriy — vaqtingiz bo'lganda qiling."}</p>
        </div>
        {o.next && <a className="btn btn-primary" href={o.next.path}>Davom etish<ArrowRight size={17} aria-hidden /></a>}
      </div>
      {groups.map((g) => (
        <section key={g} className="card" style={{ marginTop: 12 }}>
          <h3 style={{ margin: '0 0 8px', fontSize: 15 }}>{g}</h3>
          <ul className="onb-steps">
            {o.steps.filter((s) => s.module === g).map((s) => (
              <li key={`${s.module}-${s.key}`} className={s.ok ? 'done' : undefined}>
                <span className="onb-mark" aria-hidden>{s.ok ? <Check size={16} /> : <Circle size={16} />}</span>
                <span className="onb-text"><b>{s.title}</b>{s.optional && <span className="pill plain" style={{ marginLeft: 6 }}>ixtiyoriy</span>}
                  <small className="muted">{s.hint}</small></span>
                {s.ok ? <span className="pill t-ok">Bajarildi</span> : <a className="btn" href={s.path}>O'tish</a>}
              </li>
            ))}
          </ul>
        </section>
      ))}
      <p className="muted" style={{ marginTop: 12 }}>
        {o.hidden
          ? <>Yuqoridagi eslatma yashirilgan. <button className="btn btn-ghost" onClick={() => hide.mutate(false)}>Qayta ko'rsatish</button></>
          : <>Tepadagi eslatma kerak emasmi? <button className="btn btn-ghost" onClick={() => hide.mutate(true)}>Yashirish</button></>}
      </p>
    </>
  );
}
