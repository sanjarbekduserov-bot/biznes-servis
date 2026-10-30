import type pg from 'pg';
import { TelegramClient } from './telegram.js';

export interface EventJob {
  outbox_id: string;
  tenant_id: string;
  payload: Record<string, unknown>;
}

// Har bir hodisa uchun ishlov. Hammasi idempotent bo'lishi shart (TZ 9.6, 6-qoida):
// qayta urinishda natija o'zgarmaydi.
export async function handle(db: pg.Pool, topic: string, job: EventJob, tg?: TelegramClient): Promise<void> {
  // Har qanday o'zgarish — mijozning Sheets fayllari yangilanish navbatiga (TZ 3.2)
  await db.query('SELECT sheets_touch($1)', [job.tenant_id]);
  switch (topic) {
    case 'sale.created':
    case 'sale.cancelled':
    case 'sale.returned': {
      const day = job.payload.day as string;
      await db.query('SELECT refresh_daily_stats($1, $2::date)', [job.tenant_id, day]);
      return;
    }
    case 'device.pending': {
      // Egasiga: yangi qurilma tasdiq kutmoqda (TZ 6.2)
      if (!tg?.enabled) return;
      const { rows } = await db.query<{ chat_id: string; user_name: string }>(
        `SELECT c.chat_id::text, u.name AS user_name
         FROM telegram_chats c JOIN users u ON u.tenant_id = c.tenant_id AND u.id = $2
         WHERE c.tenant_id = $1`, [job.tenant_id, job.payload.user_id]);
      for (const r of rows) {
        await tg.send(Number(r.chat_id),
          `Yangi qurilmadan kirish so'raldi: <b>${r.user_name.replace(/[<>&]/g, '')}</b>. Ilovada Sozlamalar → Qurilmalar bo'limida tasdiqlang.`);
      }
      return;
    }
    case 'billing.paid': {
      if (!tg?.enabled) return;
      const { rows } = await db.query<{ chat_id: string }>('SELECT chat_id::text FROM telegram_chats WHERE tenant_id = $1', [job.tenant_id]);
      for (const r of rows) {
        await tg.send(Number(r.chat_id), `To'lov qabul qilindi ✅ Obuna ${Number(job.payload.months)} oyga uzaytirildi. Rahmat!`);
      }
      return;
    }
    default:
      // Noma'lum hodisa — xato emas: yangi API versiyasi eski worker bilan ishlay olsin.
      return;
  }
}
