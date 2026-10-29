import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { PaymentCreate } from '@biznes/schemas';
import { callFn, withTenant } from '../lib/db.js';
import { ctxOf, idemKey } from '../lib/ctx.js';

export async function debtRoutes(app: FastifyInstance) {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const { db } = app.deps;

  // Bizga qarzdor mijozlar: muddati o'tganlar birinchi (TZ 1.0, 6.1 "Qarzlar").
  r.get('/debts', { preHandler: app.needs('debt.read') }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query(
      `WITH n AS (
         SELECT customer_id, sum(total) AS total, min(due_date) AS due_date, max(created_at) AS last_sale
         FROM sales WHERE payment_type = 'nasiya' AND status = 'done' GROUP BY customer_id
       ), p AS (
         SELECT customer_id, sum(amount) AS paid, max(created_at) AS last_payment FROM payments GROUP BY customer_id
       ), tz AS (SELECT (now() AT TIME ZONE timezone)::date AS today FROM tenants WHERE id = app_tenant())
       SELECT c.id AS customer_id, c.name, c.phone, n.total, coalesce(p.paid, 0) AS paid,
              n.total - coalesce(p.paid, 0) AS balance, n.due_date,
              (n.due_date - tz.today) AS days_left, p.last_payment
       FROM n JOIN customers c ON c.id = n.customer_id
       LEFT JOIN p ON p.customer_id = n.customer_id
       CROSS JOIN tz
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
}
