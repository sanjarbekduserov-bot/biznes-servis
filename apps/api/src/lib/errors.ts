// Bitta xato formati: {code, message, details} (TZ 3.5).
// Baza funksiyalari xatoni SQLSTATE P0001, MESSAGE=kod, DETAIL=JSON bilan qaytaradi.

export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message?: string,
    public readonly details?: unknown,
  ) {
    super(message ?? MESSAGES[code] ?? code);
  }
}

// Foydalanuvchiga ko'rinadigan matnlar (o'zbek). Frontend o'z lug'atidan ham tarjima qila oladi.
export const MESSAGES: Record<string, string> = {
  unauthorized: 'Tizimga kiring',
  invalid_credentials: "Do'kon kodi, telefon yoki PIN noto'g'ri",
  account_locked: "Ko'p marta noto'g'ri PIN kiritildi. Birozdan keyin urinib ko'ring",
  account_disabled: "Foydalanuvchi o'chirilgan",
  tenant_blocked: "Do'kon bloklangan. Administratorga murojaat qiling",
  token_expired: 'Sessiya tugadi, qayta kiring',
  token_reused: 'Xavfsizlik uchun sessiya yopildi, qayta kiring',
  forbidden: "Bu amal uchun ruxsatingiz yo'q",
  not_found: 'Topilmadi',
  validation: "Ma'lumot noto'g'ri",
  idempotency_key_required: 'Idempotency-Key sarlavhasi kerak',
  idempotency_mismatch: "Shu kalit boshqa so'rov bilan ishlatilgan",
  no_context: 'Sessiya konteksti yo\'q',
  tenant_not_found: "Do'kon topilmadi",
  tenant_readonly: "Obuna muddati tugagan: faqat ko'rish mumkin",
  invalid_payment_type: "To'lov turi noto'g'ri",
  items_required: 'Kamida bitta tovar tanlang',
  items_count: "Tovarlar soni ko'p",
  invalid_qty: "Miqdor noto'g'ri",
  invalid_item: "Qator noto'g'ri",
  product_not_found: 'Tovar topilmadi',
  product_code_taken: 'Bu tovar kodi band',
  barcode_taken: 'Bu shtrix-kod boshqa tovarga biriktirilgan',
  insufficient_stock: 'Omborda yetarli emas',
  customer_required: 'Nasiya uchun mijoz kerak',
  customer_name_required: 'Mijoz ismini yozing',
  customer_not_found: 'Mijoz topilmadi',
  sale_not_found: 'Sotuv topilmadi',
  sale_already_cancelled: 'Sotuv allaqachon bekor qilingan',
  reason_required: 'Sababini yozing',
  invalid_amount: "Summa noto'g'ri",
  overpayment: "To'lov qarzdan ko'p",
  slug_taken: "Bu do'kon kodi band",
  rate_limited: "Juda ko'p so'rov. Birozdan keyin urinib ko'ring",
  invalid_setting: "Sozlama qiymati noto'g'ri",
  barcode_not_found: 'Shtrix-kod topilmadi',
  supplier_required: 'Nasiya kirim uchun yetkazib beruvchini yozing',
  supplier_not_found: 'Yetkazib beruvchi topilmadi',
  forbidden_role: "Bu rolni faqat do'kon egasi bera oladi",
  phone_taken: 'Bu telefon raqamli foydalanuvchi bor',
  last_owner: "Do'konda kamida bitta faol egasi qolishi kerak",
  user_not_found: 'Foydalanuvchi topilmadi',
  device_pending: "Bu qurilma hali tasdiqlanmagan. Do'kon egasidan tasdiqlashni so'rang",
  device_required: 'Qurilma ID kerak',
  device_conflict: 'Qurilma ID boshqa foydalanuvchiga tegishli',
  device_not_found: 'Qurilma topilmadi',
  module_disabled: "Bu modul yoqilmagan. Obuna bo'limida yoqing",
  employee_not_found: 'Xodim topilmadi',
  employee_exists: 'Bu xodim (telefon yoki foydalanuvchi) allaqachon bor',
  employee_not_linked: "Siz xodimlar ro'yxatiga bog'lanmagansiz. Boshqaruvchiga murojaat qiling",
  already_checked_in: '"Keldim" bugun allaqachon belgilangan',
  not_checked_in: '"Keldim" belgilanmagan',
  invalid_time: "Vaqt noto'g'ri (oxirgi 48 soat ichida bo'lishi kerak)",
  invalid_action: "Amal noto'g'ri",
  contact_not_found: 'Mijoz topilmadi',
  order_not_found: 'Buyurtma topilmadi',
  version_conflict: "Buyurtmani kimdir hozirgina o'zgartirdi. Sahifa yangilandi, qayta urinib ko'ring",
  due_required: 'Vazifa uchun muddat kerak',
  plan_not_found: 'Tarif topilmadi',
  invoice_not_found: "To'lov hisobi topilmadi",
  billing_disabled: "Onlayn to'lov hali ulanmagan",
  branch_not_found: 'Filial topilmadi',
  branch_exists: 'Bu nomli filial bor',
  branch_has_stock: "Filialda tovar qoldig'i bor: avval boshqa filialga ko'chiring",
  main_branch: "Asosiy filialni arxivlab bo'lmaydi",
  same_branch: "Bir filialning o'ziga ko'chirib bo'lmaydi",
  invalid_period: "Davr noto'g'ri (ko'pi bilan 1 yil)",
  code_required: 'Tovar kodi kerak',
  name_required: 'Tovar nomi kerak',
  price_required: 'Sotuv narxi kerak',
  already_imported: "Bu mijozning boshlang'ich qarzi avval yuklangan",
  invalid_sheet: "Google Sheets havolasi noto'g'ri",
  qty_whole: "Donali tovar faqat butun son bilan sotiladi",
  due_date_past: "Muddat bugundan oldin bo'lishi mumkin emas",
  invalid_discount: "Chegirma sotuv summasidan oshmasin",
  discount_too_big: "Chegirma ruxsat etilgan foizdan katta. Do'kon egasidan so'rang",
  return_too_much: "Sotilgandan ko'p qaytarib bo'lmaydi",
  return_all: "Hamma tovar qaytarilsa — sotuvni bekor qiling",
  shift_not_found: 'Smena topilmadi',
  shift_already_open: 'Sizda ochiq smena bor',
  shift_closed: 'Smena allaqachon yopilgan',
  expense_not_found: 'Xarajat topilmadi',
  invalid_pack: "Qadoq hajmi noto'g'ri (kamida 1)",
  try_again: "Qayta urinib ko'ring",
  internal: "Kutilmagan xato. Qayta urinib ko'ring",
};

const STATUS: Record<string, number> = {
  no_context: 401,
  tenant_not_found: 404,
  product_not_found: 404,
  customer_not_found: 404,
  sale_not_found: 404,
  tenant_readonly: 403,
  insufficient_stock: 409,
  product_code_taken: 409,
  barcode_taken: 409,
  sale_already_cancelled: 409,
  slug_taken: 409,
  idempotency_mismatch: 422,
  overpayment: 422,
  supplier_not_found: 404,
  user_not_found: 404,
  device_not_found: 404,
  barcode_not_found: 404,
  forbidden_role: 403,
  device_pending: 403,
  phone_taken: 409,
  device_conflict: 409,
  last_owner: 409,
  module_disabled: 403,
  employee_not_found: 404,
  employee_exists: 409,
  employee_not_linked: 409,
  already_checked_in: 409,
  not_checked_in: 409,
  contact_not_found: 404,
  order_not_found: 404,
  version_conflict: 409,
  invoice_not_found: 404,
  billing_disabled: 503,
  branch_not_found: 404,
  branch_exists: 409,
  branch_has_stock: 409,
  main_branch: 409,
  discount_too_big: 403,
  return_too_much: 409,
  return_all: 409,
  shift_not_found: 404,
  shift_already_open: 409,
  shift_closed: 409,
  expense_not_found: 404,
  not_found: 404,
  forbidden: 403,
};

type PgError = { code?: string; message?: string; detail?: string; constraint?: string };

// Baza xatosini AppError'ga aylantiradi; boshqa xatolarni o'zgarishsiz qaytaradi.
export function fromDb(err: unknown): unknown {
  const e = err as PgError;
  if (e?.code === 'P0001' && e.message) {
    let details: unknown;
    try { details = e.detail ? JSON.parse(e.detail) : undefined; } catch { details = undefined; }
    return new AppError(STATUS[e.message] ?? 400, e.message, undefined, details);
  }
  if (e?.code === '23514' || e?.code === '22P02' || e?.code === '22003' || e?.code === '22007' || e?.code === '22008') {
    // CHECK, noto'g'ri format, son chegaradan tashqari — foydalanuvchi ma'lumoti xato
    return new AppError(400, 'validation', undefined, { constraint: e.constraint });
  }
  return err;
}
