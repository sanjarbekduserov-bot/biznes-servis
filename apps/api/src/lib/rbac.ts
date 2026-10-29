import type { Role } from '@biznes/schemas';

// Ruxsatlar rol + amal ko'rinishida (TZ 2.2, 6.3). Tekshiruv faqat serverda.
export const PERMISSIONS = [
  'product.read', 'product.write',
  'sale.create', 'sale.cancel', 'sale.read_all',
  'purchase.create',
  'payment.create', 'debt.read',
  'report.read',
  'user.manage', 'audit.read', 'tenant.manage',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const ROLE_PERMS: Record<Role, readonly Permission[]> = {
  owner: PERMISSIONS,
  manager: PERMISSIONS.filter((p) => p !== 'tenant.manage'),
  cashier: ['product.read', 'sale.create', 'debt.read', 'payment.create'],
  crm_manager: ['product.read', 'debt.read'],
  staff: [],
};

export function permissionsFor(role: Role, extra: readonly string[] = []): Permission[] {
  const set = new Set<Permission>(ROLE_PERMS[role]);
  for (const p of extra) if ((PERMISSIONS as readonly string[]).includes(p)) set.add(p as Permission);
  return [...set].sort();
}
