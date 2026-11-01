import type { AuthResult } from '@biznes/schemas';
import { useAuth } from '../auth';
import { useBranch } from '../branch';

export const BASE = (import.meta.env.VITE_API_URL as string | undefined) ?? 'http://localhost:8080';

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) {
    super(message);
  }
}

let refreshing: Promise<boolean> | null = null;

// Bir vaqtda bir nechta 401 kelsa ham refresh faqat bir marta chaqiriladi
// (aks holda server "token_reused" deb sessiyani yopadi).
// Server javob bermasa (internet yo'q) va hali kirilmagan bo'lsa — oxirgi profil bilan oflayn rejim.
export function refresh(): Promise<boolean> {
  refreshing ??= (async () => {
    try {
      const res = await fetch(`${BASE}/v1/auth/refresh`, { method: 'POST', credentials: 'include', signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (res.status >= 500) throw new Error('server');      // vaqtinchalik — sessiyani yopmaymiz
      if (!res.ok) { useAuth.getState().clear(); return false; }
      useAuth.getState().set((await res.json()) as AuthResult);
      return true;
    } catch {
      if (!useAuth.getState().user) await useAuth.getState().restoreOffline();
      return false;
    } finally {
      setTimeout(() => { refreshing = null; }, 0);
    }
  })();
  return refreshing;
}

// Javob kelmasa so'rov shu vaqtdan keyin to'xtatiladi. Sekin yoki "osilib qolgan" internetda
// sotuv kutib qolmasdan oflayn navbatga tushadi (Idempotency-Key tufayli takror yuborish xavfsiz).
const TIMEOUT_MS = 10_000;

export async function api<T>(path: string, init: RequestInit & { idempotencyKey?: string; timeoutMs?: number } = {}, retry = true): Promise<T> {
  const token = useAuth.getState().token;
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const branch = useBranch.getState().id;
  if (branch && !headers.has('X-Branch-Id')) headers.set('X-Branch-Id', branch);
  const { idempotencyKey, timeoutMs = TIMEOUT_MS, ...rest } = init;
  if (idempotencyKey) headers.set('Idempotency-Key', idempotencyKey);
  const res = await fetch(`${BASE}${path}`, {
    ...rest, headers, credentials: 'include', signal: rest.signal ?? AbortSignal.timeout(timeoutMs),
  });
  if (res.status === 401 && retry && !path.startsWith('/v1/auth/')) {
    if (await refresh()) return api<T>(path, init, false);
  }
  const body = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) {
    throw new ApiError(res.status, body?.code ?? 'internal', body?.message ?? 'Xato', body?.details);
  }
  return body as T;
}

export const post = <T>(path: string, data: unknown, idempotencyKey?: string, timeoutMs?: number) =>
  api<T>(path, { method: 'POST', body: JSON.stringify(data), idempotencyKey, timeoutMs });

// Fayl (rasm, PDF…) — tokenli so'rov, javob Blob sifatida
export async function apiBlob(path: string, retry = true): Promise<Blob> {
  const token = useAuth.getState().token;
  const res = await fetch(`${BASE}${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {}, credentials: 'include',
    signal: AbortSignal.timeout(30_000) });
  if (res.status === 401 && retry && (await refresh())) return apiBlob(path, false);
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new ApiError(res.status, body?.code ?? 'internal', body?.message ?? 'Xato', body?.details);
  }
  return res.blob();
}
