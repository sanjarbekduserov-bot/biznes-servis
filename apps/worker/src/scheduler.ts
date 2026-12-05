import type pg from 'pg';
import { TelegramClient, dayReportText, debtsText, expiringText, lowStockText,
  type DayReport, type DebtRow, type ExpRow, type LowRow } from './telegram.js';

type Kind = 'report' | 'debts' | 'low_stock';

// Har 5 daqiqada: vaqti kelgan (mijoz vaqt mintaqasida) do'konlarga Telegram xabarlari.
// Bir kunda bir marta: avval telegram_sends'ga belgi (faqat bitta worker nusxasi yutadi),
// yuborish muvaffaqiyatsiz bo'lsa — belgi o'chiriladi va keyingi aylanishda qayta uriniladi.
export async function runTelegramSchedule(db: pg.Pool, tg: TelegramClient, appUrl: string, log = console): Promise<void> {
  if (!tg.enabled) return;
  for (const kind of ['report', 'debts', 'low_stock'] as Kind[]) {
    const { rows } = await db.query<{ tenant_id: string; day: string; chat_ids: string[] }>(
      'SELECT tenant_id, day::text, chat_ids::text[] FROM telegram_due($1)', [kind]);
    for (const t of rows) {
      const first = (await db.query('SELECT telegram_mark_sent($1, $2, $3::date) AS ok', [t.tenant_id, kind, t.day])).rows[0].ok;
      if (!first) continue;
      try {
        const text = await buildText(db, kind, t.tenant_id, t.day);
        if (text) {
          for (const chat of t.chat_ids) await tg.send(Number(chat), text, appUrl);
        }
      } catch (e) {
        log.error(`telegram ${kind} ${t.tenant_id}:`, (e as Error).message);
        await db.query('DELETE FROM telegram_sends WHERE tenant_id = $1 AND kind = $2 AND day = $3::date',
          [t.tenant_id, kind, t.day]);
      }
    }
  }
}

async function buildText(db: pg.Pool, kind: Kind, tenant: string, day: string): Promise<string | null> {
  if (kind === 'report') {
    const r = (await db.query('SELECT report_day($1, $2::date) AS r', [tenant, day])).rows[0].r as DayReport;
    return dayReportText(r);
  }
  if (kind === 'debts') {
    const rows = (await db.query('SELECT debts_due($1, $2::date) AS r', [tenant, day])).rows[0].r as DebtRow[];
    return rows.length ? debtsText(rows) : null;     // qarz bo'lmasa — xabar yo'q
  }
  // Ertalabki ombor xabari: kam qolganlar + muddati 3 kun ichida tugaydiganlar
  const rows = (await db.query('SELECT low_stock_list($1) AS r', [tenant])).rows[0].r as LowRow[];
  const exp = (await db.query('SELECT expiring_goods($1, 3) AS r', [tenant])).rows[0].r as ExpRow[];
  const parts = [rows.length ? lowStockText(rows) : '', exp.length ? expiringText(exp) : ''].filter(Boolean);
  return parts.length ? parts.join('\n\n') : null;
}
