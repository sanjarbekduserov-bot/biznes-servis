import { create } from 'zustand';
import type { AuthResult } from '@biznes/schemas';
import { del, get, put } from './offline/idb';

// Access token faqat xotirada (TZ 6.2). Refresh token — HttpOnly cookie, JS uni ko'rmaydi.
// Oflayn kirish: oxirgi foydalanuvchi profili (tokensiz: ism, rol, ruxsatlar) qurilmada saqlanadi.
// Ilova internetsiz ochilsa, shu profil bilan kassa ishlaydi (sotuvlar navbatga tushadi);
// internet qaytgach cookie orqali haqiqiy sessiya tiklanadi. Chiqish yoki sessiya tugashi profilni o'chiradi.
const OFFLINE_KEY = 'auth:last';
const OFFLINE_DAYS = 7;
interface Saved { user: AuthResult['user']; saved_at: number }

interface AuthState {
  token: string | null;
  user: AuthResult['user'] | null;
  offline: boolean;                    // profil keshdan, token yo'q
  set: (r: AuthResult) => void;
  clear: () => void;
  restoreOffline: () => Promise<boolean>;
  can: (perm: string) => boolean;
}

export const useAuth = create<AuthState>((set, get_) => ({
  token: null,
  user: null,
  offline: false,
  set: (r) => {
    set({ token: r.access_token, user: r.user, offline: false });
    void put<Saved>('kv', OFFLINE_KEY, { user: r.user, saved_at: Date.now() });
  },
  clear: () => {
    set({ token: null, user: null, offline: false });
    void del('kv', OFFLINE_KEY);
  },
  restoreOffline: async () => {
    const s = await get<Saved>('kv', OFFLINE_KEY).catch(() => undefined);
    if (!s?.user || Date.now() - s.saved_at > OFFLINE_DAYS * 86_400_000) return false;
    set({ token: null, user: s.user, offline: true });
    return true;
  },
  can: (perm) => !!get_().user?.permissions.includes(perm),
}));
