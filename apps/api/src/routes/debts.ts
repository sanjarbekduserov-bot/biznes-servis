import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { PaymentCreate } from '@biznes/schemas';
import { callFn, withTenant, inSeq } from '../lib/db.js';
import { ctxOf, idemKey } from '../lib/ctx.js';
import { AppError } from '../lib/errors.js';

export async function debtRoutes(app: FastifyInstance) {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const { db } = app.deps;

  // Bizga qarzdor mijozlar: muddati o'tganlar birinchi (TZ 1.0, 6.1 "Qarzlar").
  r.get('/debts', { preHandler: app.needs('debt.read') }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query(
      `WITH n AS (
         SELECT customer_id, sum(total) AS total, min(due_date) AS due_date, max(created_at) AS last_sale
         FROM nasiya_debits GROUP BY customer_id
       ), p AS (
         SELECT customer_id, sum(amount) AS paid, max(created_at) AS last_payment FROM payments GROUP BY customer_id
       ), tz AS (SELECT (now() AT TIME ZONE timezone)::date AS today FROM tenants WHERE id = app_tenant())
       SELECT c.id AS customer_id, c.name, c.phone, n.total, coalesce(p.paid, 0) AS paid,
              n.total - coalesce(p.paid, 0) AS balance, n.due_date,
              (n.due_date - tz.today) AS days_left, p.last_payment,
              rm.created_at AS last_reminder_at, rm.channel AS last_reminder_channel, rm.n AS reminders
       FROM n JOIN customers c ON c.id = n.customer_id
       LEFT JOIN p ON p.customer_id = n.customer_id
       CROSS JOIN tz
       -- 056: oxirgi eslatma (takror bezovta qilmaslik uchun)
       LEFT JOIN LATERAL (SELECT d.created_at, d.channel, count(*) OVER () AS n FROM debt_reminders d
                          WHERE d.customer_id = n.customer_id ORDER BY d.created_at DESC LIMIT 1) rm ON true
       WHERE n.total - coalesce(p.paid, 0) > 0
       ORDER BY n.due_date NULLS LAST
       LIMIT 500`,
    )).rows));

  r.post('/payments', {
    preHandler: app.needs('payment.create'),
    schema: { body: PaymentCreate },
  }, async (req, reply) => {
    const key = idemKey(req);
    const res = await withTenant(db, ctxOf(req), (tx) =>
      callFn<{ id: string; balance: number; replayed?: boolean }>(tx, 'add_payment', { ...req.body, idempotency_key: key }));
    return reply.status(res.replayed ? 200 : 201).send(res);
  });

  // Mijoz kartasi: nasiya sotuvlari va to'lovlar tarixi.
  r.get('/customers/:id', {
    preHandler: app.needs('debt.read'),
    schema: { params: z.object({ id: z.string().uuid() }) },
  }, async (req) => withTenant(db, ctxOf(req), async (tx) => {
    const c = (await tx.query('SELECT id, name, phone, created_at FROM customers WHERE id = $1', [req.params.id])).rows[0];
    if (!c) throw new AppError(404, 'customer_not_found');
    const [sales, payments, bal] = await inSeq([
      () => tx.query(`SELECT id, created_at, total, due_date, status, 'sale' AS kind FROM sales
                WHERE customer_id = $1 AND payment_type = 'nasiya'
                UNION ALL
                SELECT id, created_at, amount, due_date, 'done', 'opening' FROM opening_debts WHERE customer_id = $1
                ORDER BY created_at DESC LIMIT 100`, [req.params.id]),
      () => tx.query(`SELECT id, created_at, amount, method, note FROM payments
                WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 100`, [req.params.id]),
      () => tx.query('SELECT customer_balance($1) AS b', [req.params.id]),
    ]);
    return { ...c, balance: bal.rows[0].b, sales: sales.rows, payments: payments.rows };
  }));

  // ---- qarz eslatmasi (056)
  const Cust = z.object({ id: z.string().uuid() });
  // Eslatma yuborildi (kassir telefonidan SMS/Telegram/WhatsApp) — jurnalga
  r.post('/debts/:id/remind', {
    preHandler: app.needs('debt.read'),
    schema: { params: Cust, body: z.object({ channel: z.enum(['sms', 'telegram', 'whatsapp', 'call', 'copy']), text: z.string().max(1000).optional() }) },
  }, async (req, reply) => reply.status(201).send(await withTenant(db, ctxOf(req), (tx) =>
    callFn(tx, 'debt_reminder_log', { customer_id: req.params.id, ...req.body }))));

  r.get('/debts/:id/reminders', {
    preHandler: app.needs('debt.read'),
    schema: { params: Cust },
  }, async (req) => withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `SELECT d.created_at, d.channel, d.balance, u.name AS user_name
     FROM debt_reminders d LEFT JOIN users u ON u.tenant_id = d.tenant_id AND u.id = d.user_id
     WHERE d.customer_id = $1 ORDER BY d.created_at DESC LIMIT 50`, [req.params.id])).rows));

  // Mijozning qarz holati havolasi (kirishsiz sahifa uchun token; 128 bit tasodifiy)
  r.post('/debts/:id/link', {
    preHandler: app.needs('debt.read'),
    schema: { params: Cust, body: z.object({ renew: z.boolean().optional() }) },
  }, async (req) => withTenant(db, ctxOf(req), async (tx) => ({
    token: (await tx.query('SELECT debt_link_get($1, $2, $3) AS t',
      [req.params.id, randomBytes(16).toString('base64url'), req.body.renew === true])).rows[0].t as string,
  })));
}
