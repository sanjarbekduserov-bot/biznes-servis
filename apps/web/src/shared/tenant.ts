import { useQuery } from '@tanstack/react-query';
import { api } from './api/client';

// Do'kon (tenant) holati: modullar, obuna. Menyular va ogohlantirish shu asosda.
export interface TenantInfo {
  name: string; slug: string; plan: string; status: 'active' | 'readonly' | 'blocked';
  timezone: string; modules: string[]; subscription_until: string | null;
  settings: { nasiya_days: number; payable_days: number; report_hour: number; reminder_hour: number; work_days?: number; max_discount_pct?: number; service_pct?: number; bonus_pct?: number; bonus_max_pct?: number; leave_days?: number;
    debt_template?: string; pay_card?: string; contact_phone?: string };
}

export function useTenant(enabled = true) {
  return useQuery({
    queryKey: ['settings'],
    queryFn: () => api<TenantInfo>('/v1/settings'),
    enabled,
    staleTime: 60_000,
  });
}

// Obuna tugashiga necha kun qoldi (mahalliy kun bo'yicha); muddat yo'q bo'lsa null.
export function daysLeft(until: string | null): number | null {
  if (!until) return null;
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const end = new Date(`${until}T00:00:00`);
  return Math.round((end.getTime() - today.getTime()) / 86_400_000);
}
