import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { CustomerTerms, PriceListSave, PricesSet, Uuid, WsOrderDeliver, WsOrderSave, WsOrderStatus } from '@biznes/schemas';
import { callFn, withTenant } from '../lib/db.js';
import { ctxOf, idemKey } from '../lib/ctx.js';
import { AppError } from '../lib/errors.js';

// Ulgurji savdo (017): narx turlari, mijoz shartlari (narx turi, qarz limiti), buyurtma → yig'ish → yetkazish.
// Agent faqat o'z buyurtmalarini ko'radi; boshqaruv (wholesale.manage) — hammasini.
export async function wholesaleRoutes(app: FastifyInstance) {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const { db } = app.deps;
  const order = app.needsModule('wholesale', 'wholesale.order');
  const manage = app.needsModule('wholesale', 'wholesale.manage');
  const IdParam = z.object({ id: Uuid });

  // ---- narx turlari
  r.get('/ws/price-lists', { preHandler: order }, async (req) => withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `SELECT l.id, l.name, (SELECT count(*)::int FROM price_list_items i WHERE i.tenant_id = l.tenant_id AND i.list_id = l.id) AS items,
            (SELECT count(*)::int FROM customers c WHERE c.tenant_id = l.tenant_id AND c.price_list_id = l.id) AS customers
     FROM price_lists l WHERE NOT l.archived ORDER BY l.name`)).rows));
  r.post('/ws/price-lists', { preHandler: manage, schema: { body: PriceListSave } }, async (req, reply) => {
    if (!req.body.name) throw new AppError(400, 'validation', 'Nomini yozing');
    return reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'ws_save_price_list', req.body)));
  });
  r.patch('/ws/price-lists/:id', { preHandler: manage, schema: { params: IdParam, body: PriceListSave } }, async (req) =>
    withTenant(db, ctxOf(req), (tx) => callFn(tx, 'ws_save_price_list', { ...req.body, id: req.params.id })));

  // Narx turidagi narxlar: barcha tovarlar (qidiruv bilan), ro'yxatdagi narx yoki null
  r.get('/ws/price-lists/:id/prices', {
    preHandler: order,
    schema: { params: IdParam, querystring: z.object({ q: z.string().max(100).optional() }) },
  }, async (req) => withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `SELECT p.id AS product_id, p.code, p.name, p.unit, p.category, p.buy_price, p.sell_price, i.price
     FROM products p LEFT JOIN price_list_items i ON i.tenant_id = p.tenant_id AND i.list_id = $1 AND i.product_id = p.id
     WHERE NOT p.archived AND ($2::text IS NULL OR p.name ILIKE '%' || $2 || '%' OR p.code = $2)
     ORDER BY p.category, p.name LIMIT 500`, [req.params.id, req.query.q ?? null])).rows));
  r.put('/ws/price-lists/:id/prices', { preHandler: manage, schema: { params: IdParam, body: PricesSet } }, async (req) =>
    withTenant(db, ctxOf(req), (tx) => callFn(tx, 'ws_set_prices', { ...req.body, list_id: req.params.id })));

  // ---- mijozlar: narx turi, limit, qarz
  r.get('/ws/customers', {
    preHandler: order,
    schema: { querystring: z.object({ q: z.string().max(100).optional() }) },
  }, async (req) => withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `SELECT c.id, c.name, c.phone, c.price_list_id, l.name AS price_list_name, c.credit_limit, customer_balance(c.id) AS balance
     FROM customers c LEFT JOIN price_lists l ON l.tenant_id = c.tenant_id AND l.id = c.price_list_id
     WHERE ($1::text IS NULL OR c.name ILIKE '%' || $1 || '%' OR c.phone LIKE '%' || $1 || '%')
     ORDER BY (c.price_list_id IS NULL), c.name LIMIT 100`, [req.query.q ?? null])).rows));
  r.put('/ws/customers/:id/terms', { preHandler: manage, schema: { params: IdParam, body: CustomerTerms } }, async (req) =>
    withTenant(db, ctxOf(req), (tx) => callFn(tx, 'ws_set_customer_terms', { ...req.body, customer_id: req.params.id })));

  // ---- buyurtmalar
  const ORDER = `
    SELECT o.id, o.number, o.status, o.deliver_on, o.address, o.note, o.created_at, o.closed_at, o.sale_id,
           o.customer_id, c.name AS customer_name, c.phone AS customer_phone, l.name AS price_list_name,
           c.credit_limit, customer_balance(c.id) AS balance, o.agent_id, u.name AS agent_name,
           coalesce((SELECT sum(round(i.qty * i.price)) FROM ws_order_items i WHERE i.tenant_id = o.tenant_id AND i.order_id = o.id), 0)::bigint AS total,
           coalesce((SELECT jsonb_agg(jsonb_build_object('product_id', i.product_id, 'name', p.name, 'unit', p.unit, 'qty', i.qty,
                       'price', i.price, 'stock', p.stock) ORDER BY i.line_no)
                     FROM ws_order_items i JOIN products p ON p.tenant_id = i.tenant_id AND p.id = i.product_id
                     WHERE i.tenant_id = o.tenant_id AND i.order_id = o.id), '[]'::jsonb) AS items
    FROM ws_orders o
    JOIN customers c ON c.tenant_id = o.tenant_id AND c.id = o.customer_id
    LEFT JOIN price_lists l ON l.tenant_id = c.tenant_id AND l.id = c.price_list_id
    JOIN users u ON u.tenant_id = o.tenant_id AND u.id = o.agent_id`;
  const own = (perms: string[]) => !perms.includes('wholesale.manage');

  // Ochiq buyurtmalar + oxirgi 7 kunda yopilganlar
  r.get('/ws/orders', { preHandler: order }, async (req) => withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `${ORDER}
     WHERE (o.status IN ('new', 'packing') OR o.closed_at > now() - interval '7 days')
       AND (NOT $1 OR o.agent_id = app_user_id()) AND (NOT branch_scoped() OR o.branch_id = current_branch())
     ORDER BY o.deliver_on NULLS LAST, o.created_at DESC LIMIT 100`, [own(req.auth!.perms)])).rows));

  r.get('/ws/orders/:id', { preHandler: order, schema: { params: IdParam } }, async (req) => {
    const row = await withTenant(db, ctxOf(req), async (tx) =>
      (await tx.query(`${ORDER} WHERE o.id = $1 AND (NOT $2 OR o.agent_id = app_user_id())`, [req.params.id, own(req.auth!.perms)])).rows[0]);
    if (!row) throw new AppError(404, 'order_not_found');
    return row;
  });

  r.post('/ws/orders', { preHandler: order, schema: { body: WsOrderSave } }, async (req, reply) =>
    reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'ws_order_save', req.body))));
  r.patch('/ws/orders/:id', { preHandler: order, schema: { params: IdParam, body: WsOrderSave } }, async (req) =>
    withTenant(db, ctxOf(req), (tx) => callFn(tx, 'ws_order_save', { ...req.body, id: req.params.id })));
  r.post('/ws/orders/:id/status', { preHandler: order, schema: { params: IdParam, body: WsOrderStatus } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query('SELECT ws_order_status($1, $2) AS r', [req.params.id, req.body.status])).rows[0].r));

  // Yetkazildi: sotuv (ombordagi tovar kamayadi). Kassir yoki boshqaruv — agent emas (pul va ombor javobgarligi).
  r.post('/ws/orders/:id/deliver', {
    preHandler: app.needsModule('wholesale', 'wholesale.order', 'sale.create'),
    schema: { params: IdParam, body: WsOrderDeliver },
  }, async (req) => {
    const key = idemKey(req);
    return withTenant(db, ctxOf(req), (tx) => callFn(tx, 'ws_order_deliver', { ...req.body, id: req.params.id, idempotency_key: key }));
  });
}
