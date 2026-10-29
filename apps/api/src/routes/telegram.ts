import { timingSafeEqual, createHash } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import type { Role } from '@biznes/schemas';
import { withTenant } from '../lib/db.js';
import { ctxOf } from '../lib/ctx.js';
import { AppError } from '../lib/errors.js';
import { permissionsFor } from '../lib/rbac.js';
import { TelegramClient, dayReportText, debtsText, lowStockText, esc,
  type DayReport, type DebtRow, type LowRow } from '../lib/telegram.js';

interface Update {
  message?: { text?: string; chat: { id: number; title?: string; first_name?: string } };
}

export async function telegramRoutes(app: FastifyInstance) {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const { db, config } = app.deps;
  const tg = new TelegramClient(config.TELEGRAM_BOT_TOKEN);

  // Egasi ilovada "Telegramni ulash" ni bosadi → 6 xonali kod.
  r.post('/link-code', { preHandler: app.needs('tenant.manage') }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query('SELECT telegram_link_code() AS r')).rows[0].r));

  r.get('/chats', { preHandler: app.needs('tenant.manage') }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query(
      'SELECT chat_id::text AS chat_id, title, notify, created_at FROM telegram_chats ORDER BY created_at')).rows));

  const checkSecret = async (req: FastifyRequest) => {
    const got = req.headers['x-telegram-bot-api-secret-token'];
    if (!config.TELEGRAM_WEBHOOK_SECRET || typeof got !== 'string') throw new AppError(403, 'forbidden');
    const a = createHash('sha256').update(got).digest();
    const b = createHash('sha256').update(config.TELEGRAM_WEBHOOK_SECRET).digest();
    if (!timingSafeEqual(a, b)) throw new AppError(403, 'forbidden');
  };

  // Telegram webhook. Har doim 200 qaytaramiz (aks holda Telegram qayta-qayta yuboradi).
  app.post('/webhook', {
    preHandler: checkSecret,
    config: { rateLimit: { max: 120, timeWindow: '1 minute' } },
  }, async (req) => {
    const msg = (req.body as Update)?.message;
    const text = msg?.text?.trim();
    if (!msg || !text) return { ok: true };
    const chatId = msg.chat.id;
    const reply = (t: string) => tg.send(chatId, t).catch((e) => req.log.warn({ err: e }, 'telegram javob xatosi'));

    try {
      const [cmd, ...args] = text.split(/\s+/);
      const command = (cmd ?? '').split('@')[0]!.toLowerCase();

      if (command === '/start') {
        const code = args[0] ?? '';
        if (!/^\d{6}$/.test(code)) {
          await reply("Salom! Do'koningizni ulash uchun ilovada <b>Sozlamalar → Telegramni ulash</b> ni bosing va kodni shu yerga yuboring: <code>/start 123456</code>");
          return { ok: true };
        }
        const { rows } = await db.query('SELECT telegram_link($1, $2, $3) AS r',
          [code, chatId, msg.chat.title ?? msg.chat.first_name ?? '']);
        const res = rows[0].r as { ok: boolean; tenant_name?: string };
        await reply(res.ok
          ? `✅ <b>${esc(res.tenant_name)}</b> ulandi. Har kuni kechqurun hisobot keladi.\nBuyruqlar: /bugun /qarzlar /qoldiq`
          : "Kod noto'g'ri yoki muddati o'tgan. Ilovadan yangi kod oling.");
        return { ok: true };
      }

      const { rows } = await db.query('SELECT * FROM telegram_chat_owner($1)', [chatId]);
      const owner = rows[0] as { tenant_id: string; user_id: string; role: Role; status: string; tenant_status: string } | undefined;
      if (!owner || owner.status !== 'active' || owner.tenant_status === 'blocked') {
        await reply("Bu chat hech qaysi do'konga ulanmagan. Ilovadan kod oling va <code>/start KOD</code> yuboring.");
        return { ok: true };
      }
      const perms = permissionsFor(owner.role);
      const ctx = { tenantId: owner.tenant_id, userId: owner.user_id };

      switch (command) {
        case '/bugun': {
          if (!perms.includes('report.read')) break;
          const rep = await withTenant(db, ctx, async (tx) => (await tx.query(
            `SELECT report_day(app_tenant(), (now() AT TIME ZONE timezone)::date) AS r FROM tenants WHERE id = app_tenant()`,
          )).rows[0].r as DayReport);
          await reply(dayReportText(rep));
          return { ok: true };
        }
        case '/qarzlar': {
          if (!perms.includes('debt.read')) break;
          const rows2 = await withTenant(db, ctx, async (tx) => (await tx.query(
            `SELECT debts_due(app_tenant(), (now() AT TIME ZONE timezone)::date + 3650) AS r FROM tenants WHERE id = app_tenant()`,
          )).rows[0].r as DebtRow[]);
          await reply(debtsText(rows2));
          return { ok: true };
        }
        case '/qoldiq': {
          if (!perms.includes('product.read')) break;
          const q = args.join(' ').trim();
          if (!q) {
            const low = await withTenant(db, ctx, async (tx) =>
              (await tx.query('SELECT low_stock_list(app_tenant()) AS r')).rows[0].r as LowRow[]);
            await reply(lowStockText(low));
            return { ok: true };
          }
          const found = await withTenant(db, ctx, async (tx) => (await tx.query(
            `SELECT name, stock, unit FROM products WHERE NOT archived AND name ILIKE '%' || $1 || '%'
             ORDER BY name LIMIT 10`, [q.slice(0, 60)])).rows as { name: string; stock: number; unit: string }[]);
          await reply(found.length ? found.map((p) => `• ${esc(p.name)} — <b>${p.stock}</b> ${esc(p.unit)}`).join('\n')
            : `«${esc(q)}» topilmadi.`);
          return { ok: true };
        }
        case '/stop': {
          await db.query('SELECT telegram_unlink($1)', [chatId]);
          await reply("Chat do'kondan uzildi.");
          return { ok: true };
        }
        default:
          await reply('Buyruqlar: /bugun — bugungi savdo, /qarzlar — qarzdorlar, /qoldiq [nom] — qoldiq, /stop — uzish');
          return { ok: true };
      }
      await reply("Bu buyruq uchun ruxsatingiz yo'q.");
    } catch (e) {
      req.log.error({ err: e }, 'telegram webhook xatosi');
      await reply("Xatolik yuz berdi. Birozdan keyin urinib ko'ring.");
    }
    return { ok: true };
  });
}
