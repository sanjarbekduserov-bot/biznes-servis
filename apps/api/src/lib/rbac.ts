import type { Role } from '@biznes/schemas';

// Ruxsatlar rol + amal ko'rinishida (TZ 2.2, 6.3). Tekshiruv faqat serverda.
export const PERMISSIONS = [
  'product.read', 'product.write',
  'sale.create', 'sale.cancel', 'sale.read_all',
  'purchase.create',
  'payment.create', 'debt.read',
  'report.read',
  'user.manage', 'audit.read', 'tenant.manage',
  // 3-bosqich
  'attendance.self', 'staff.read', 'staff.manage',
  'crm.read', 'crm.write',
  'billing.manage',
  'import.run',
  // kassa smenasi va xarajatlar (013)
  'expense.create',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const ROLE_PERMS: Record<Role, readonly Permission[]> = {
  owner: PERMISSIONS,
  // Boshqaruvchi: egasidek, lekin obuna va do'kon sozlamalarisiz (TZ 2.2)
  manager: PERMISSIONS.filter((p) => p !== 'tenant.manage' && p !== 'billing.manage'),
  cashier: ['product.read', 'sale.create', 'debt.read', 'payment.create', 'attendance.self', 'expense.create'],
  crm_manager: ['product.read', 'debt.read', 'crm.read', 'crm.write', 'attendance.self'],
  staff: ['attendance.self'],
};

export function permissionsFor(role: Role, extra: readonly string[] = []): Permission[] {
  const set = new Set<Permission>(ROLE_PERMS[role]);
  for (const p of extra) if ((PERMISSIONS as readonly string[]).includes(p)) set.add(p as Permission);
  return [...set].sort();
}
