import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { IsoDate, SaleCancel, SaleCreate, SaleResult } from '@biznes/schemas';
import { callFn, withTenant } from '../lib/db.js';
import { ctxOf, idemKey } from '../lib/ctx.js';

export async function saleRoutes(app: FastifyInstance) {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const { db } = app.deps;

  // Sotuv (TZ 3.3): bitta tranzaksiya, qoldiq qulf ostida tekshiriladi; Idempotency-Key majburiy.
  r.post('/sales', {
    preHandler: app.needs('sale.create'),
    schema: { body: SaleCreate, response: { 201: SaleResult, 200: SaleResult } },
  }, async (req, reply) => {
    const key = idemKey(req);
    const res = await withTenant(db, ctxOf(req), (tx) =>
      callFn<z.infer<typeof SaleResult>>(tx, 'create_sale', { ...req.body, idempotency_key: key }));
    return reply.status(res.replayed ? 200 : 201).send(res);
  });

  r.post('/sales/:id/cancel', {
    preHandler: app.needs('sale.cancel'),
    schema: { params: z.object({ id: z.string().uuid() }), body: SaleCancel },
  }, async (req) => withTenant(db, ctxOf(req), async (tx) =>
    (await tx.query('SELECT cancel_sale($1, $2) AS r', [req.params.id, req.body.reason])).rows[0].r));

  // Kunlik sotuvlar ro'yxati. Kassir faqat o'zinikini ko'radi (TZ 6.3).
  r.get('/sales', {
    preHandler: app.needs('sale.create'),
    schema: {
      querystring: z.object({ day: IsoDate.optional(), limit: z.coerce.number().int().min(1).max(100).default(50) }),
    },
  }, async (req) => {
    const ctx = ctxOf(req);
    const all = req.auth!.perms.includes('sale.read_all');
    return withTenant(db, ctx, async (tx) => (await tx.query(
      `WITH tz AS (SELECT timezone FROM tenants WHERE id = app_tenant()),
            d AS (SELECT coalesce($1::date, (now() AT TIME ZONE tz.timezone)::date) AS day, tz.timezone FROM tz)
       SELECT s.id, s.created_at, s.payment_type, s.total, s.profit, s.status, s.customer_id,
              c.name AS customer_name, u.name AS cashier_name
       FROM sales s
       CROSS JOIN d
       JOIN users u ON u.tenant_id = s.tenant_id AND u.id = s.cashier_id
       LEFT JOIN customers c ON c.tenant_id = s.tenant_id AND c.id = s.customer_id
       WHERE s.created_at >= (d.day::timestamp AT TIME ZONE d.timezone)
         AND s.created_at <  ((d.day + 1)::timestamp AT TIME ZONE d.timezone)
         AND ($2 OR s.cashier_id = app_user_id())
       ORDER BY s.created_at DESC
       LIMIT $3`,
      [req.query.day ?? null, all, req.query.limit],
    )).rows);
  });
}
