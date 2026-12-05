import { create } from 'zustand';
import type { SaleCreate } from '@biznes/schemas';
import { ApiError, api } from '../api/client';
import { useBranch } from '../branch';
import { all, del, put } from './idb';

// Oflayn sotuv navbati (TZ 2.0, 4.3). Har sotuv o'z Idempotency-Key'i bilan saqlanadi:
// ulanish tiklanganda qayta yuborilsa ham serverda bitta sotuv bo'ladi.
// branch — sotuv qilingan paytdagi filial tanlovi (keyin tanlov o'zgarsa ham sotuv o'sha filialga yoziladi)
export interface QueuedSale { key: string; body: SaleCreate; created_at: string; label: string; total: number; branch?: string }
export interface ReviewSale extends QueuedSale { error: string }

interface OfflineState {
  pending: number;
  review: ReviewSale[];
  syncing: boolean;
  refresh: () => Promise<void>;
}
export const useOffline = create<OfflineState>((set) => ({
  pending: 0, review: [], syncing: false,
  refresh: async () => {
    set({ pending: (await all<QueuedSale>('outbox')).length, review: await all<ReviewSale>('review') });
  },
}));

export async function enqueueSale(s: QueuedSale) {
  await put('outbox', s.key, { ...s, branch: s.branch ?? useBranch.getState().id });
  await useOffline.getState().refresh();
}

// Vaqtinchalik xatomi (keyinroq qayta yuborish kerak) yoki server haqiqatan rad etdimi.
// Vaqtinchalik: javob kelmadi, vaqt tugadi (408), juda ko'p so'rov (429), server xatosi (5xx,
// masalan yangilanish paytida 502). Bunday sotuv navbatda qoladi, "Ko'rib chiqish"ga tushmaydi.
export const isTemporaryError = (e: unknown) =>
  !(e instanceof ApiError) || e.status === 408 || e.status === 429 || e.status >= 500;

let running = false;
export async function syncSales(): Promise<void> {
  if (running || !navigator.onLine) return;
  running = true;
  useOffline.setState({ syncing: true });
  try {
    const items = (await all<QueuedSale>('outbox')).sort((a, b) => a.created_at.localeCompare(b.created_at));
    for (const s of items) {
      try {
        // Tana o'zgarmasdan yuboriladi (offline_created_at allaqachon ichida) — aks holda server
        // birinchi urinish yetib borgan bo'lsa idempotency_mismatch deydi.
        await api('/v1/sales', {
          method: 'POST', body: JSON.stringify(s.body), idempotencyKey: s.key,
          ...(s.branch ? { headers: { 'X-Branch-Id': s.branch } } : {}),
        });
        await del('outbox', s.key);
      } catch (e) {
        if (isTemporaryError(e)) break;               // yana uzildi yoki server band — keyinroq
        if (e instanceof ApiError && e.status === 401) break;
        // Server rad etdi (masalan, qoldiq yetmadi) — "Ko'rib chiqish kerak" ro'yxatiga
        await put('review', s.key, { ...s, error: e instanceof ApiError ? e.message : 'Xato' });
        await del('outbox', s.key);
      }
    }
  } finally {
    running = false;
    useOffline.setState({ syncing: false });
    await useOffline.getState().refresh();
  }
}

export async function dismissReview(key: string) {
  await del('review', key);
  await useOffline.getState().refresh();
}

// Ilova ishga tushganda: online bo'lganda va har 30 soniyada sinxronlash.
let started = false;
export function startSync() {
  if (started) return;
  started = true;
  void useOffline.getState().refresh();
  window.addEventListener('online', () => void syncSales());
  setInterval(() => void syncSales(), 30_000);
  void syncSales();
}
