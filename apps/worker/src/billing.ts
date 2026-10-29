import type pg from 'pg';
import type { TelegramClient } from './telegram.js';

// Har soatda (TZ 2.3): obunasi tugaganiga 7 kundan oshganlar — "faqat o'qish";
// tugashiga 3 kun qolgan yoki imtiyoz davridagilarga kuniga bir marta Telegram eslatma.
// Sheets fayllari kuniga bir marta to'liq yangilanadi.
export async function runBillingDaily(db: pg.Pool, tg: TelegramClient, appUrl: string, log = console): Promise<void> {
  const expired = (await db.query('SELECT billing_expire() AS n')).rows[0].n as number;
  if (expired) log.log(`obuna: ${expired} ta mijoz faqat o'qish rejimiga o'tdi`);
  await db.query('SELECT sheets_daily_refresh()');

  if (!tg.enabled || new Date().getUTCHours() < 5) return;     // Toshkent vaqti bilan 10:00 dan keyin
  const today = new Date().toISOString().slice(0, 10);
  const { rows } = await db.query<{ tenant_id: string; days_left: number; chat_ids: string[] }>(
    'SELECT tenant_id, days_left, chat_ids::text[] FROM billing_due_warnings()');
  for (const r of rows) {
    const first = (await db.query('SELECT telegram_mark_sent($1, $2, $3::date) AS ok', [r.tenant_id, 'billing', today])).rows[0].ok;
    if (!first) continue;
    const text = r.days_left >= 0
      ? `Obunangiz ${r.days_left} kundan keyin tugaydi. Ilovada "Obuna" bo'limida Click yoki Payme orqali uzaytiring.`
      : `Obunangiz ${-r.days_left} kun oldin tugagan. ${7 + r.days_left} kundan keyin ilova faqat ko'rish rejimiga o'tadi (ma'lumot saqlanadi). "Obuna" bo'limida to'lang.`;
    try {
      for (const chat of r.chat_ids) await tg.send(Number(chat), text, `${appUrl}/#/obuna`);
    } catch (e) {
      log.error('obuna eslatmasi:', (e as Error).message);
      await db.query('DELETE FROM telegram_sends WHERE tenant_id = $1 AND kind = $2 AND day = $3::date', [r.tenant_id, 'billing', today]);
    }
  }
}
