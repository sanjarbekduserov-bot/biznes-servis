import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { IsoDate, PurchaseCreate, SupplierPaymentCreate } from '@biznes/schemas';
import { callFn, withTenant } from '../lib/db.js';
import { ctxOf, idemKey } from '../lib/ctx.js';

export async function purchaseRoutes(app: FastifyInstance) {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const { db } = app.deps;

  r.post('/purchases', {
    preHandler: app.needs('purchase.create'),
    schema: { body: PurchaseCreate },
  }, async (req, reply) => {
    const key = idemKey(req);
    const res = await withTenant(db, ctxOf(req), (tx) =>
      callFn<{ id: string; total: number; replayed?: boolean }>(tx, 'create_purchase', { ...req.body, idempotency_key: key }));
    return reply.status(res.replayed ? 200 : 201).send(res);
  });

  r.get('/purchases', {
    preHandler: app.needs('purchase.create'),
    schema: { querystring: z.object({ day: IsoDate.optional(), limit: z.coerce.number().int().min(1).max(100).default(50) }) },
  }, async (req) => withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `WITH d AS (SELECT coalesce($1::date, (now() AT TIME ZONE timezone)::date) AS day, timezone
                FROM tenants WHERE id = app_tenant())
     SELECT p.id, p.created_at, p.supplier, p.supplier_id, p.payment_type, p.due_date, p.total,
            (SELECT count(*) FROM purchase_items i WHERE i.purchase_id = p.id) AS lines
     FROM purchases p CROSS JOIN d
     WHERE p.created_at >= (d.day::timestamp AT TIME ZONE d.timezone)
       AND p.created_at <  ((d.day + 1)::timestamp AT TIME ZONE d.timezone)
     ORDER BY p.created_at DESC LIMIT $2`,
    [req.query.day ?? null, req.query.limit],
  )).rows));

  r.get('/suppliers', { preHandler: app.needs('purchase.create') }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query(
      'SELECT id, name, phone FROM suppliers ORDER BY lower(name) LIMIT 500')).rows));

  // Bizning qarzlarimiz (yetkazib beruvchilarga), muddati yaqinlari birinchi.
  r.get('/payables', { preHandler: app.needs('debt.read', 'purchase.create') }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query(
      `WITH n AS (
         SELECT supplier_id, sum(total) AS total, min(due_date) AS due_date
         FROM purchases WHERE payment_type = 'nasiya' AND supplier_id IS NOT NULL GROUP BY supplier_id
       ), p AS (
         SELECT supplier_id, sum(amount) AS paid, max(created_at) AS last_payment
         FROM (SELECT supplier_id, amount, created_at FROM supplier_payments
               -- 051: qarzdan ayirilgan qaytarishlar ham to'lovdek
               UNION ALL SELECT supplier_id, total, created_at FROM purchase_returns WHERE refund_method = 'nasiya') x
         GROUP BY supplier_id
       ), tz AS (SELECT (now() AT TIME ZONE timezone)::date AS today FROM tenants WHERE id = app_tenant())
       SELECT s.id AS supplier_id, s.name, s.phone, n.total, coalesce(p.paid, 0) AS paid,
              n.total - coalesce(p.paid, 0) AS balance, n.due_date, (n.due_date - tz.today) AS days_left,
              p.last_payment
       FROM n JOIN suppliers s ON s.id = n.supplier_id
       LEFT JOIN p ON p.supplier_id = n.supplier_id CROSS JOIN tz
       WHERE n.total - coalesce(p.paid, 0) > 0
       ORDER BY n.due_date NULLS LAST LIMIT 500`)).rows));

  r.post('/supplier-payments', {
    preHandler: app.needs('payment.create', 'purchase.create'),
    schema: { body: SupplierPaymentCreate },
  }, async (req, reply) => {
    const key = idemKey(req);
    const res = await withTenant(db, ctxOf(req), (tx) =>
      callFn<{ id: string; balance: number; replayed?: boolean }>(tx, 'add_supplier_payment', { ...req.body, idempotency_key: key }));
    return reply.status(res.replayed ? 200 : 201).send(res);
  });
}
