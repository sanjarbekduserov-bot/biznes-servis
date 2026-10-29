import { create } from 'zustand';
import { useQuery } from '@tanstack/react-query';
import { api } from './api/client';
import { useAuth } from './auth';

// Filial tanlovi (TZ 2.3). '' — barcha filiallar (egasi uchun jami ko'rinish; sotuv asosiy filialga yoziladi).
// Tanlov shu brauzerda eslab qolinadi; filialga biriktirilgan xodimda tanlov yo'q — server o'z filialini ishlatadi.
const KEY = 'biznes.branch';
const read = () => { try { return localStorage.getItem(KEY) ?? ''; } catch { return ''; } };

export const useBranch = create<{ id: string; set: (id: string) => void }>((set) => ({
  id: read(),
  set: (id) => { try { localStorage.setItem(KEY, id); } catch { /* shaxsiy rejim */ } set({ id }); },
}));

export interface Branch { id: string; name: string; address: string; is_main: boolean; archived: boolean; users: number }
export interface BranchesInfo { items: Branch[]; current: string; fixed: string | null }

export function useBranches() {
  const token = useAuth((s) => s.token);
  const q = useQuery({ queryKey: ['branches'], queryFn: () => api<BranchesInfo>('/v1/branches'), enabled: Boolean(token), staleTime: 60_000 });
  const active = (q.data?.items ?? []).filter((b) => !b.archived);
  return {
    ...q,
    active,
    multi: active.length > 1,
    fixed: q.data?.fixed ?? null,
    currentName: active.find((b) => b.id === q.data?.current)?.name ?? '',
  };
}
