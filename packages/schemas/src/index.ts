// Backend va frontend uchun umumiy sxemalar (TZ 2.0, 4.1: bir xil validatsiya ikki tomonda).
import { z } from 'zod';

export const Phone = z.string().regex(/^\+998\d{9}$/, "Telefon +998XXXXXXXXX ko'rinishida bo'lsin");
export const Pin = z.string().regex(/^\d{4,6}$/, "PIN 4–6 ta raqam");
export const Slug = z.string().regex(/^[a-z0-9-]{3,40}$/, "Do'kon kodi: kichik lotin harflari, raqam, '-'");
export const Uuid = z.string().uuid();
export const Money = z.number().int().nonnegative().max(1_000_000_000_000);
export const Qty = z.number().positive().max(1_000_000);
export const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const PaymentType = z.enum(['naqd', 'karta', 'click_payme', 'nasiya']);
export type PaymentType = z.infer<typeof PaymentType>;
export const Unit = z.enum(['dona', 'kg', 'litr', 'metr', 'quti']);
export const Role = z.enum(['owner', 'manager', 'cashier', 'crm_manager', 'staff']);
export type Role = z.infer<typeof Role>;

// ---- kirish
export const PinLogin = z.object({
  tenant: Slug,
  phone: Phone,
  pin: Pin,
  device_id: Uuid.optional(),
  device_name: z.string().max(80).optional(),
});
export type PinLogin = z.infer<typeof PinLogin>;

export const GoogleLogin = z.object({ id_token: z.string().min(20).max(4096) });

export const AuthResult = z.object({
  access_token: z.string(),
  expires_in: z.number(),
  user: z.object({ id: Uuid, name: z.string(), role: Role, tenant_id: Uuid, permissions: z.array(z.string()) }),
});
export type AuthResult = z.infer<typeof AuthResult>;

// ---- tovar
export const ProductCreate = z.object({
  code: z.string().trim().min(1).max(40),
  name: z.string().trim().min(1).max(200),
  category: z.string().max(80).default(''),
  unit: Unit.default('dona'),
  buy_price: Money.default(0),
  sell_price: Money,
  min_stock: z.number().nonnegative().default(0),
  initial_stock: z.number().nonnegative().default(0),
  barcodes: z.array(z.string().regex(/^[0-9A-Za-z-]{4,64}$/)).max(20).default([]),
});
export type ProductCreate = z.infer<typeof ProductCreate>;

export const Product = z.object({
  id: Uuid, code: z.string(), name: z.string(), category: z.string(), unit: Unit,
  buy_price: z.number(), sell_price: z.number(), min_stock: z.number(), stock: z.number(),
  barcodes: z.array(z.string()),
});
export type Product = z.infer<typeof Product>;

// ---- sotuv
export const CustomerRef = z.union([
  z.object({ id: Uuid }),
  z.object({ name: z.string().trim().min(1).max(120), phone: Phone.optional() }),
]);

export const SaleCreate = z.object({
  payment_type: PaymentType,
  items: z.array(z.object({ product_id: Uuid, qty: Qty })).min(1).max(200),
  customer: CustomerRef.optional(),
  due_date: IsoDate.optional(),
  offline_created_at: z.string().datetime({ offset: true }).optional(),
}).refine((s) => s.payment_type !== 'nasiya' || !!s.customer, {
  message: 'Nasiya uchun mijoz kerak', path: ['customer'],
});
export type SaleCreate = z.infer<typeof SaleCreate>;

export const SaleResult = z.object({
  id: Uuid, total: z.number(), profit: z.number(), payment_type: PaymentType,
  customer_id: Uuid.nullable(), due_date: z.string().nullable(), created_at: z.string(),
  replayed: z.boolean().optional(),
});
export type SaleResult = z.infer<typeof SaleResult>;

export const SaleCancel = z.object({ reason: z.string().trim().min(2).max(300) });

// ---- kirim
export const PurchaseCreate = z.object({
  payment_type: PaymentType,
  supplier_id: Uuid.optional(),
  supplier: z.string().max(120).default(''),
  supplier_phone: Phone.optional(),
  due_date: IsoDate.optional(),
  items: z.array(z.object({ product_id: Uuid, qty: Qty, buy_price: Money })).min(1).max(500),
});
export type PurchaseCreate = z.infer<typeof PurchaseCreate>;

// ---- to'lov
export const PaymentCreate = z.object({
  customer_id: Uuid,
  amount: Money.refine((v) => v > 0, "Summa 0 dan katta bo'lsin"),
  method: z.enum(['naqd', 'karta', 'click_payme']),
  note: z.string().max(300).default(''),
});
export type PaymentCreate = z.infer<typeof PaymentCreate>;

// ---- hisobot
export const Dashboard = z.object({
  day: z.string(), revenue: z.number(), profit: z.number(), sales_count: z.number(),
  by_payment: z.record(z.string(), z.number()), low_stock: z.number(),
});
export type Dashboard = z.infer<typeof Dashboard>;

// ---- 2-bosqich: tovarni tahrirlash, inventarizatsiya
export const ProductUpdate = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  category: z.string().max(80).optional(),
  unit: Unit.optional(),
  buy_price: Money.optional(),
  sell_price: Money.optional(),
  min_stock: z.number().nonnegative().optional(),
  archived: z.boolean().optional(),
}).refine((v) => Object.keys(v).length > 0, "Kamida bitta maydon o'zgarsin");
export type ProductUpdate = z.infer<typeof ProductUpdate>;

export const Barcode = z.string().regex(/^[0-9A-Za-z-]{4,64}$/);
export const StockAdjust = z.object({
  actual_stock: z.number().nonnegative().max(100_000_000),
  reason: z.string().trim().min(2).max(300),
});

// ---- yetkazib beruvchiga to'lov
export const SupplierPaymentCreate = z.object({
  supplier_id: Uuid,
  amount: Money.refine((v) => v > 0, "Summa 0 dan katta bo'lsin"),
  method: z.enum(['naqd', 'karta', 'click_payme']),
  note: z.string().max(300).default(''),
});

// ---- foydalanuvchilar
export const UserCreate = z.object({
  name: z.string().trim().min(1).max(120),
  phone: Phone,
  role: Role,
  pin: Pin,
});
export const UserUpdate = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  role: Role.optional(),
  status: z.enum(['active', 'disabled']).optional(),
  pin: Pin.optional(),
}).refine((v) => Object.keys(v).length > 0, "Kamida bitta maydon o'zgarsin");

// ---- sozlamalar
export const SettingsUpdate = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  timezone: z.string().max(60).optional(),
  nasiya_days: z.number().int().min(0).max(365).optional(),
  payable_days: z.number().int().min(0).max(365).optional(),
  report_hour: z.number().int().min(0).max(23).optional(),
  reminder_hour: z.number().int().min(0).max(23).optional(),
});

// ---- admin
export const TenantCreate = z.object({
  slug: Slug,
  name: z.string().trim().min(1).max(120),
  plan: z.enum(['pilot', 'start', 'biznes', 'pro']).default('pilot'),
  modules: z.array(z.enum(['shop', 'staff', 'crm'])).min(1).default(['shop']),
  subscription_until: IsoDate.optional(),
  owner: z.object({ name: z.string().trim().min(1).max(120), phone: Phone, pin: Pin }),
});
export type TenantCreate = z.infer<typeof TenantCreate>;

// ---- xato formati (TZ 3.5)
export const ApiError = z.object({ code: z.string(), message: z.string(), details: z.unknown().optional() });
export type ApiError = z.infer<typeof ApiError>;
