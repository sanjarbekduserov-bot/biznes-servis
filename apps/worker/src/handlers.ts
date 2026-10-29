import type pg from 'pg';

export interface EventJob {
  outbox_id: string;
  tenant_id: string;
  payload: Record<string, unknown>;
}

// Har bir hodisa uchun ishlov. Hammasi idempotent bo'lishi shart (TZ 9.6, 6-qoida):
// qayta urinishda natija o'zgarmaydi.
export async function handle(db: pg.Pool, topic: string, job: EventJob): Promise<void> {
  switch (topic) {
    case 'sale.created':
    case 'sale.cancelled': {
      const day = job.payload.day as string;
      await db.query('SELECT refresh_daily_stats($1, $2::date)', [job.tenant_id, day]);
      // 2-bosqich: Google Sheets nusxasi va Telegram "kam qoldiq" xabari shu yerga qo'shiladi.
      return;
    }
    case 'purchase.created':
    case 'payment.created':
    case 'product.changed':
      // 2-bosqich: Sheets nusxasi (bir mijoz uchun o'zgarishlar guruhlab yuboriladi, TZ 3.2).
      return;
    default:
      // Noma'lum hodisa — xato emas: yangi API versiyasi eski worker bilan ishlay olsin.
      return;
  }
}
