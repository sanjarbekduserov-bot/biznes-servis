import type { AuthResult } from '@biznes/schemas';
import { useAuth } from '../auth';

const BASE = (import.meta.env.VITE_API_URL as string | undefined) ?? 'http://localhost:8080';

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) {
    super(message);
  }
}

let refreshing: Promise<boolean> | null = null;

// Bir vaqtda bir nechta 401 kelsa ham refresh faqat bir marta chaqiriladi
// (aks holda server "token_reused" deb sessiyani yopadi).
export function refresh(): Promise<boolean> {
  refreshing ??= (async () => {
    try {
      const res = await fetch(`${BASE}/v1/auth/refresh`, { method: 'POST', credentials: 'include' });
      if (!res.ok) { useAuth.getState().clear(); return false; }
      useAuth.getState().set((await res.json()) as AuthResult);
      return true;
    } catch {
      return false;
    } finally {
      setTimeout(() => { refreshing = null; }, 0);
    }
  })();
  return refreshing;
}

export async function api<T>(path: string, init: RequestInit & { idempotencyKey?: string } = {}, retry = true): Promise<T> {
  const token = useAuth.getState().token;
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (init.idempotencyKey) headers.set('Idempotency-Key', init.idempotencyKey);
  const res = await fetch(`${BASE}${path}`, { ...init, headers, credentials: 'include' });
  if (res.status === 401 && retry && !path.startsWith('/v1/auth/')) {
    if (await refresh()) return api<T>(path, init, false);
  }
  const body = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) {
    throw new ApiError(res.status, body?.code ?? 'internal', body?.message ?? 'Xato', body?.details);
  }
  return body as T;
}

export const post = <T>(path: string, data: unknown, idempotencyKey?: string) =>
  api<T>(path, { method: 'POST', body: JSON.stringify(data), idempotencyKey });
