import { create } from 'zustand';
import type { AuthResult } from '@biznes/schemas';

// Access token faqat xotirada (TZ 6.2). Refresh token — HttpOnly cookie, JS uni ko'rmaydi.
interface AuthState {
  token: string | null;
  user: AuthResult['user'] | null;
  set: (r: AuthResult) => void;
  clear: () => void;
  can: (perm: string) => boolean;
}

export const useAuth = create<AuthState>((set, get) => ({
  token: null,
  user: null,
  set: (r) => set({ token: r.access_token, user: r.user }),
  clear: () => set({ token: null, user: null }),
  can: (perm) => !!get().user?.permissions.includes(perm),
}));
