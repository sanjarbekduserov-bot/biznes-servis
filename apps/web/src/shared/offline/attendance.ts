import { create } from 'zustand';
import { ApiError, post } from '../api/client';
import { all, del, put } from './idb';
import { isTemporaryError } from './sales';

// Davomatning oflayn navbati (TZ 2.0, 4.3: oflaynda sotuv va davomat ishlaydi).
// "Keldim" bosilgan vaqt `at` sifatida saqlanadi — kech yuborilsa ham vaqt to'g'ri qoladi.
export interface QueuedMark { type: 'att'; key: string; body: { action: 'in' | 'out'; at: string; employee_id?: string } }

export const useAttendanceQueue = create<{ pending: QueuedMark[]; refresh: () => Promise<void> }>((set) => ({
  pending: [],
  refresh: async () => set({ pending: (await all<QueuedMark>('kv')).filter((x) => x?.type === 'att') }),
}));

export async function markAttendance(action: 'in' | 'out', employeeId?: string): Promise<{ queued: boolean }> {
  const item: QueuedMark = {
    type: 'att', key: crypto.randomUUID(),
    body: { action, at: new Date().toISOString(), ...(employeeId ? { employee_id: employeeId } : {}) },
  };
  try {
    await post('/v1/attendance', item.body, item.key, 8_000);
    return { queued: false };
  } catch (e) {
    if (!isTemporaryError(e)) throw e;
    await put('kv', `att:${item.key}`, item);
    await useAttendanceQueue.getState().refresh();
    return { queued: true };
  }
}

let running = false;
export async function syncAttendance(): Promise<string[]> {
  if (running || !navigator.onLine) return [];
  running = true;
  const errors: string[] = [];
  try {
    const items = (await all<QueuedMark>('kv')).filter((x) => x?.type === 'att')
      .sort((a, b) => a.body.at.localeCompare(b.body.at));
    for (const it of items) {
      try {
        await post('/v1/attendance', it.body, it.key);
      } catch (e) {
        // Vaqtinchalik xato yoki sessiya tugagan — belgi navbatda qoladi, keyinroq yuboriladi
        if (isTemporaryError(e) || (e instanceof ApiError && e.status === 401)) break;
        errors.push(e instanceof ApiError ? e.message : 'Xato');   // masalan, allaqachon belgilangan
      }
      await del('kv', `att:${it.key}`);
    }
  } finally {
    running = false;
    await useAttendanceQueue.getState().refresh();
  }
  return errors;
}

let started = false;
export function startAttendanceSync() {
  if (started) return;
  started = true;
  void useAttendanceQueue.getState().refresh();
  window.addEventListener('online', () => void syncAttendance());
  setInterval(() => void syncAttendance(), 30_000);
  void syncAttendance();
}
