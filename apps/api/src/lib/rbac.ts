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
  // restoran (015): buyurtma (ofitsiant), oshxona (oshpaz), stollar va retseptlar (boshqaruv)
  'restaurant.order', 'restaurant.kitchen', 'restaurant.manage',
  // xizmat ko'rsatish (016): navbat va ish buyurtmalari; ustalar va ulush (boshqaruv)
  'service.order', 'service.manage',
  // ulgurji savdo (017): buyurtma (agent), narx turlari va qarz limiti (boshqaruv)
  'wholesale.order', 'wholesale.manage',
  // ishlab chiqarish (019): texnologik karta va buyurtmalar
  'production.manage',
  // o'quv markazi (020): jurnal (o'qituvchi — o'z guruhlari), to'lov qabul qilish, guruh va o'quvchilar (boshqaruv)
  'education.teach', 'education.payment', 'education.manage',
  // loyihalar (021): prorab — o'z obyektlari (vazifa, xarajat); boshqaruv — hammasi, shartnoma va to'lovlar
  'projects.work', 'projects.manage',
  // buxgalteriya firmasi (022): buxgalter — o'z korxonalari va vazifalari; boshqaruv — hammasi, abonent to'lovi
  'bookkeeping.work', 'bookkeeping.manage',
  // moliya-buxgalteriya (023): hisobotlarni ko'rish; provodka, hisob, davrni yopish
  'accounting.read', 'accounting.write',
  // aksiyalar va bonus (025): aksiyalarni yaratish, mijozga qo'lda ball
  'promo.manage',
  // tijorat takliflari (030)
  'quote.manage',
  // a'zolik (034): qabul (kirish, a'zo, abonement sotish), boshqaruv (tariflar, bekor qilish)
  'membership.desk', 'membership.manage',
  // mehmonxona (035), klinika (036), ijara (037)
  'hotel.desk', 'hotel.manage', 'clinic.desk', 'clinic.doctor', 'clinic.manage', 'rental.manage',
  // yetkazib berish (038): dispetcher va kuryer; IMEI va kafolat (039); transport (040): boshqaruv va haydovchi
  'delivery.manage', 'delivery.courier', 'warranty.desk', 'warranty.manage', 'fleet.manage', 'fleet.driver',
  // to'yxona (041), turizm (042), texnik xizmat (043): boshqaruv va usta
  'events.manage', 'travel.manage', 'maintenance.manage', 'maintenance.work',
  // muddatli to'lov (044): shartnoma — boshqaruv, to'lov qabul — kassir ham; lombard (045); fermer (046)
  'installment.manage', 'installment.pay', 'pawn.manage', 'farm.manage',
  // avtoyuvish (047), TSJ (048), kir yuvish (049): qabul (kassir) va boshqaruv
  'carwash.desk', 'carwash.manage', 'hoa.manage', 'laundry.desk', 'laundry.manage',
  // soatlik klub (059), avtoturargoh (060), bog'cha (061)
  'timeclub.desk', 'timeclub.manage', 'parking.desk', 'parking.manage', 'kindergarten.manage', 'kindergarten.pay', 'kindergarten.teach',
  // avtoservis (062), buyurtma sexi (063), suv yetkazish (064)
  'autoservice.desk', 'autoservice.manage', 'autoservice.work', 'atelier.desk', 'atelier.manage', 'atelier.work', 'water.desk', 'water.manage', 'water.courier',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const ROLE_PERMS: Record<Role, readonly Permission[]> = {
  owner: PERMISSIONS,
  // Boshqaruvchi: egasidek, lekin obuna va do'kon sozlamalarisiz (TZ 2.2)
  manager: PERMISSIONS.filter((p) => p !== 'tenant.manage' && p !== 'billing.manage'),
  cashier: ['product.read', 'sale.create', 'debt.read', 'payment.create', 'attendance.self', 'expense.create', 'restaurant.order', 'service.order', 'wholesale.order', 'education.payment', 'membership.desk', 'delivery.manage', 'warranty.desk', 'installment.pay', 'carwash.desk', 'laundry.desk', 'timeclub.desk', 'parking.desk', 'kindergarten.pay', 'autoservice.desk', 'atelier.desk', 'water.desk'],
  crm_manager: ['product.read', 'debt.read', 'crm.read', 'crm.write', 'attendance.self'],
  staff: ['attendance.self'],
  waiter: ['product.read', 'sale.create', 'restaurant.order', 'attendance.self', 'debt.read', 'payment.create'],
  cook: ['product.read', 'restaurant.kitchen', 'attendance.self'],
  master: ['product.read', 'service.order', 'sale.create', 'autoservice.work', 'atelier.work', 'attendance.self'],
  agent: ['product.read', 'wholesale.order', 'debt.read', 'payment.create', 'attendance.self'],
  teacher: ['education.teach', 'kindergarten.teach', 'attendance.self'],
  foreman: ['projects.work', 'product.read', 'attendance.self'],
  bookkeeper: ['bookkeeping.work', 'attendance.self'],
  accountant: ['accounting.read', 'accounting.write', 'report.read', 'attendance.self'],
  receptionist: ['membership.desk', 'hotel.desk', 'clinic.desk', 'product.read', 'sale.create', 'crm.read', 'crm.write', 'attendance.self'],
  doctor: ['clinic.doctor', 'attendance.self'],
  courier: ['delivery.courier', 'water.courier', 'attendance.self'],
  driver: ['fleet.driver', 'attendance.self'],
  technician: ['maintenance.work', 'attendance.self'],
};

export function permissionsFor(role: Role, extra: readonly string[] = []): Permission[] {
  const set = new Set<Permission>(ROLE_PERMS[role]);
  for (const p of extra) if ((PERMISSIONS as readonly string[]).includes(p)) set.add(p as Permission);
  return [...set].sort();
}
