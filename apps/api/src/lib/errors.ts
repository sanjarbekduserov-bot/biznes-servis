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
  if (e?.code === '23514' || e?.code === '22P02' || e?.code === '22003') {
    // CHECK, noto'g'ri format, son chegaradan tashqari — foydalanuvchi ma'lumoti xato
    return new AppError(400, 'validation', undefined, { constraint: e.constraint });
  }
  return err;
}
