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
            (SELECT count(*) FROM purchase_items i WHERE i.purchase_id = p.id) AS lines,
            coalesce((SELECT sum(c.amount) FROM landed_costs c WHERE c.purchase_id = p.id AND c.cancelled_at IS NULL), 0) AS landed
     FROM purchases p CROSS JOIN d
     WHERE p.created_at >= (d.day::timestamp AT TIME ZONE d.timezone)
       AND p.created_at <  ((d.day + 1)::timestamp AT TIME ZONE d.timezone)
     ORDER BY p.created_at DESC LIMIT $2`,
    [req.query.day ?? null, req.query.limit],
  )).rows));

  // Kirim xarajati (058): yo'l haqi, bojxona — tovarlarga taqsimlanib tannarxni oshiradi
  const Pur = z.object({ id: z.string().uuid() });
  const Split = z.enum(['amount', 'qty']);
  r.get('/purchases/:id/landed', { preHandler: app.needs('purchase.create'), schema: { params: Pur } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query(
      `SELECT c.id, c.kind, c.amount, c.method, c.split, c.to_stock, c.to_cogs, c.note, c.created_at, c.cancelled_at, u.name AS user_name
       FROM landed_costs c LEFT JOIN users u ON u.tenant_id = c.tenant_id AND u.id = c.user_id
       WHERE c.purchase_id = $1 ORDER BY c.created_at DESC`, [req.params.id])).rows));

  // Saqlashdan oldin ko'rsatish: qaysi tovar qancha qimmatlashadi
  r.get('/purchases/:id/landed/preview', {
    preHandler: app.needs('purchase.create'),
    schema: { params: Pur, querystring: z.object({ amount: z.coerce.number().int().positive().max(100_000_000_000), split: Split.default('amount') }) },
  }, async (req) => withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `SELECT a.*, pr.sell_price FROM landed_alloc($1, $2, $3) a JOIN products pr ON pr.id = a.product_id`,
    [req.params.id, req.query.amount, req.query.split])).rows));

  r.post('/purchases/:id/landed', {
    preHandler: app.needs('purchase.create'),
    schema: { params: Pur, body: z.object({ kind: z.enum(['transport', 'bojxona', 'yuklash', 'boshqa']), amount: z.number().int().positive().max(100_000_000_000),
      method: z.enum(['naqd', 'karta', 'click_payme']), split: Split.default('amount'), note: z.string().max(300).optional() }) },
  }, async (req, reply) => {
    const key = idemKey(req);
    const res = await withTenant(db, ctxOf(req), (tx) =>
      callFn<{ id: string; replayed?: boolean }>(tx, 'landed_add', { ...req.body, purchase_id: req.params.id, idempotency_key: key }));
    return reply.status(res.replayed ? 200 : 201).send(res);
  });

  r.post('/landed/:id/cancel', { preHandler: app.needs('purchase.create'), schema: { params: Pur } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query('SELECT landed_cancel($1) AS r', [req.params.id])).rows[0].r));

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
