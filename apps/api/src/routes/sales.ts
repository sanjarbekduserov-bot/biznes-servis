import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { IsoDate, SaleCancel, SaleCreate, SaleResult, SaleReturn } from '@biznes/schemas';
import { callFn, withTenant } from '../lib/db.js';
import { ctxOf, idemKey } from '../lib/ctx.js';
import { AppError } from '../lib/errors.js';

export async function saleRoutes(app: FastifyInstance) {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const { db } = app.deps;

  // Sotuv (TZ 3.3): bitta tranzaksiya, qoldiq qulf ostida tekshiriladi; Idempotency-Key majburiy.
  r.post('/sales', {
    preHandler: app.needs('sale.create'),
    schema: { body: SaleCreate, response: { 201: SaleResult, 200: SaleResult } },
  }, async (req, reply) => {
    const key = idemKey(req);
    const { usd, ...body } = req.body;
    const res = await withTenant(db, ctxOf(req), async (tx) => {
      const sale = await callFn<z.infer<typeof SaleResult>>(tx, body.prescription ? 'pharm_create_sale' : 'create_sale', { ...body, idempotency_key: key });
      if (!usd) return sale;
      // Dollar qismi — o'sha tranzaksiyada (xato bo'lsa sotuv ham bekor bo'ladi; takror so'rovda o'sha qiymat — xatosiz)
      const u = await callFn<{ usd_cash: number; usd_rate: number; change: number }>(tx, 'sale_set_usd', { sale_id: sale.id, usd_cash: usd.cash, usd_rate: usd.rate });
      return { ...sale, usd_cash: Number(u.usd_cash), usd_rate: Number(u.usd_rate), usd_change: Number(u.change) };
    });
    return reply.status(res.replayed ? 200 : 201).send(res);
  });

  r.post('/sales/:id/cancel', {
    preHandler: app.needs('sale.cancel'),
    schema: { params: z.object({ id: z.string().uuid() }), body: SaleCancel },
  }, async (req) => withTenant(db, ctxOf(req), async (tx) =>
    (await tx.query('SELECT cancel_sale($1, $2) AS r', [req.params.id, req.body.reason])).rows[0].r));

  // Qisman qaytarish: ayrim tovarlar omborga qaytadi, sotuv summasi kamayadi.
  r.post('/sales/:id/return', {
    preHandler: app.needs('sale.cancel'),
    schema: { params: z.object({ id: z.string().uuid() }), body: SaleReturn },
  }, async (req) => {
    const key = idemKey(req);
    return withTenant(db, ctxOf(req), (tx) =>
      callFn(tx, 'return_sale', { ...req.body, sale_id: req.params.id, idempotency_key: key }));
  });

  // Bitta sotuv: chek va qaytarish uchun qatorlar bilan. Kassir faqat o'zinikini ko'radi.
  r.get('/sales/:id', {
    preHandler: app.needs('sale.create'),
    schema: { params: z.object({ id: z.string().uuid() }) },
  }, async (req) => {
    const all = req.auth!.perms.includes('sale.read_all');
    const row = await withTenant(db, ctxOf(req), async (tx) => (await tx.query(
      `SELECT s.id, s.created_at, s.payment_type, s.total, s.discount, s.service, s.returned, s.profit, s.status, s.cancel_reason,
              s.due_date, s.usd_cash::float8 AS usd_cash, s.usd_rate::float8 AS usd_rate, c.name AS customer_name, u.name AS cashier_name, t.name AS tenant_name,
              coalesce((SELECT jsonb_agg(jsonb_build_object('product_id', i.product_id, 'name', p.name, 'unit', p.unit,
                          'qty', i.qty, 'returned_qty', i.returned_qty, 'price', i.price, 'amount', i.amount) ORDER BY i.line_no)
                        FROM sale_items i JOIN products p ON p.tenant_id = i.tenant_id AND p.id = i.product_id
                        WHERE i.tenant_id = s.tenant_id AND i.sale_id = s.id), '[]'::jsonb) AS items
       FROM sales s
       JOIN tenants t ON t.id = s.tenant_id
       JOIN users u ON u.tenant_id = s.tenant_id AND u.id = s.cashier_id
       LEFT JOIN customers c ON c.tenant_id = s.tenant_id AND c.id = s.customer_id
       WHERE s.id = $1 AND ($2 OR s.cashier_id = app_user_id())`,
      [req.params.id, all])).rows[0]);
    if (!row) throw new AppError(404, 'sale_not_found');
    return row;
  });

  // Kunlik sotuvlar ro'yxati. Kassir faqat o'zinikini ko'radi (TZ 6.3).
  // before — oldingi sahifaning oxirgi sotuvi (kursor); filial tanlangan bo'lsa — faqat shu filial.
  r.get('/sales', {
    preHandler: app.needs('sale.create'),
    schema: {
      querystring: z.object({
        day: IsoDate.optional(), limit: z.coerce.number().int().min(1).max(100).default(50), before: z.string().uuid().optional(),
      }),
    },
  }, async (req) => {
    const ctx = ctxOf(req);
    const all = req.auth!.perms.includes('sale.read_all');
    return withTenant(db, ctx, async (tx) => (await tx.query(
      `WITH tz AS (SELECT timezone FROM tenants WHERE id = app_tenant()),
            d AS (SELECT coalesce($1::date, (now() AT TIME ZONE tz.timezone)::date) AS day, tz.timezone FROM tz)
       SELECT s.id, s.created_at, s.payment_type, s.total, s.discount, s.returned, s.profit, s.status, s.customer_id,
              c.name AS customer_name, u.name AS cashier_name
       FROM sales s
       CROSS JOIN d
       JOIN users u ON u.tenant_id = s.tenant_id AND u.id = s.cashier_id
       LEFT JOIN customers c ON c.tenant_id = s.tenant_id AND c.id = s.customer_id
       WHERE s.created_at >= (d.day::timestamp AT TIME ZONE d.timezone)
         AND s.created_at <  ((d.day + 1)::timestamp AT TIME ZONE d.timezone)
         AND ($2 OR s.cashier_id = app_user_id())
         AND (NOT branch_scoped() OR s.branch_id = current_branch())
         AND ($4::uuid IS NULL OR (s.created_at, s.id) < (SELECT b.created_at, b.id FROM sales b WHERE b.id = $4::uuid))
       ORDER BY s.created_at DESC, s.id DESC
       LIMIT $3`,
      [req.query.day ?? null, all, req.query.limit, req.query.before ?? null],
    )).rows);
  });
}
