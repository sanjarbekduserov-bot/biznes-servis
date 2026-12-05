import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { IsoDate, SvcMasterSave, SvcOrderPay, SvcOrderSave, SvcOrderStatus, Uuid } from '@biznes/schemas';
import { callFn, withTenant } from '../lib/db.js';
import { ctxOf, idemKey } from '../lib/ctx.js';
import { AppError } from '../lib/errors.js';

// Xizmat ko'rsatish (016): navbat/bron, ish buyurtmasi, ustalar. Mantiq bazada (svc_* funksiyalari).
export async function serviceRoutes(app: FastifyInstance) {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const { db } = app.deps;
  const order = app.needsModule('services', 'service.order');
  const manage = app.needsModule('services', 'service.manage');
  const IdParam = z.object({ id: Uuid });

  const ORDER = `
    SELECT o.id, o.number, o.kind, o.status, o.start_at, o.end_at, o.item, o.problem, o.note, o.created_at, o.closed_at, o.sale_id,
           o.customer_id, c.name AS customer_name, c.phone AS customer_phone, o.master_id, m.name AS master_name,
           coalesce((SELECT jsonb_agg(jsonb_build_object('product_id', i.product_id, 'name', p.name, 'unit', p.unit, 'qty', i.qty,
                       'price', i.price, 'service', NOT p.track_stock, 'duration_min', p.duration_min) ORDER BY i.line_no)
                     FROM svc_order_items i JOIN products p ON p.tenant_id = i.tenant_id AND p.id = i.product_id
                     WHERE i.tenant_id = o.tenant_id AND i.order_id = o.id), '[]'::jsonb) AS items
    FROM svc_orders o
    JOIN customers c ON c.tenant_id = o.tenant_id AND c.id = o.customer_id
    LEFT JOIN users m ON m.tenant_id = o.tenant_id AND m.id = o.master_id`;

  // Navbat: kun bo'yicha (bekor qilinganlar ham, kulrang ko'rinadi). Ish buyurtmalari: yopilmaganlar + oxirgi 7 kunda yopilganlar.
  r.get('/svc/orders', {
    preHandler: order,
    schema: { querystring: z.object({ kind: z.enum(['booking', 'repair']), day: IsoDate.optional() }) },
  }, async (req) => withTenant(db, ctxOf(req), async (tx) => {
    if (req.query.kind === 'booking') {
      return (await tx.query(
        `${ORDER}
         CROSS JOIN (SELECT timezone FROM tenants WHERE id = app_tenant()) tz
         WHERE o.kind = 'booking' AND (NOT branch_scoped() OR o.branch_id = current_branch())
           AND o.start_at >= (coalesce($1::date, (now() AT TIME ZONE tz.timezone)::date)::timestamp AT TIME ZONE tz.timezone)
           AND o.start_at < ((coalesce($1::date, (now() AT TIME ZONE tz.timezone)::date) + 1)::timestamp AT TIME ZONE tz.timezone)
         ORDER BY o.start_at LIMIT 100`, [req.query.day ?? null])).rows;
    }
    return (await tx.query(
      `${ORDER}
       WHERE o.kind = 'repair' AND (NOT branch_scoped() OR o.branch_id = current_branch())
         AND (o.status NOT IN ('done', 'cancelled') OR o.closed_at > now() - interval '7 days')
       ORDER BY o.created_at DESC LIMIT 100`)).rows;
  }));

  r.get('/svc/orders/:id', { preHandler: order, schema: { params: IdParam } }, async (req) => {
    const row = await withTenant(db, ctxOf(req), async (tx) => (await tx.query(`${ORDER} WHERE o.id = $1`, [req.params.id])).rows[0]);
    if (!row) throw new AppError(404, 'order_not_found');
    return row;
  });

  r.post('/svc/orders', { preHandler: order, schema: { body: SvcOrderSave } }, async (req, reply) => {
    if (!req.body.kind) throw new AppError(400, 'validation', 'Turi kerak: navbat yoki ish buyurtmasi');
    return reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'svc_order_save', req.body)));
  });
  r.patch('/svc/orders/:id', { preHandler: order, schema: { params: IdParam, body: SvcOrderSave } }, async (req) =>
    withTenant(db, ctxOf(req), (tx) => callFn(tx, 'svc_order_save', { ...req.body, id: req.params.id })));

  r.post('/svc/orders/:id/status', { preHandler: order, schema: { params: IdParam, body: SvcOrderStatus } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query('SELECT svc_order_status($1, $2) AS r', [req.params.id, req.body.status])).rows[0].r));

  r.post('/svc/orders/:id/pay', {
    preHandler: app.needsModule('services', 'service.order', 'sale.create'),
    schema: { params: IdParam, body: SvcOrderPay },
  }, async (req) => {
    const key = idemKey(req);
    return withTenant(db, ctxOf(req), (tx) => callFn(tx, 'svc_order_pay', { ...req.body, id: req.params.id, idempotency_key: key }));
  });

  // Ustalar: ro'yxat (navbat uchun hamma ko'radi), ulushni boshqaruv belgilaydi
  r.get('/svc/masters', { preHandler: order }, async (req) => withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `SELECT m.user_id, u.name, u.role, m.pct, m.active FROM svc_masters m
     JOIN users u ON u.tenant_id = m.tenant_id AND u.id = m.user_id WHERE u.status = 'active' ORDER BY NOT m.active, u.name`)).rows));
  r.post('/svc/masters', { preHandler: manage, schema: { body: SvcMasterSave } }, async (req) =>
    withTenant(db, ctxOf(req), (tx) => callFn(tx, 'svc_save_master', req.body)));

  // Ustalar daromadi (davr, ko'pi bilan 1 yil)
  r.get('/svc/masters/report', {
    preHandler: manage,
    schema: { querystring: z.object({ from: IsoDate, to: IsoDate }) },
  }, async (req) => {
    if (req.query.to < req.query.from) throw new AppError(400, 'invalid_period');
    return withTenant(db, ctxOf(req), async (tx) => (await tx.query(
      'SELECT svc_master_report($1::date, LEAST($2::date, $1::date + 366)) AS r', [req.query.from, req.query.to])).rows[0].r);
  });

  // Xizmat ma'lumoti: davomiyligi va qoldig'i yuritilmasin
  r.put('/products/:id/service', {
    preHandler: app.needs('product.write'),
    schema: { params: IdParam, body: z.object({ duration_min: z.number().int().min(0).max(1440).optional(), track_stock: z.boolean().optional() }) },
  }, async (req) => withTenant(db, ctxOf(req), (tx) => callFn(tx, 'set_service_info', { ...req.body, id: req.params.id })));
}
