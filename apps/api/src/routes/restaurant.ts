import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { RecipeSet, RestItemStatus, RestOrderAdd, RestOrderOpen, RestOrderPay, RestTableSave, Uuid } from '@biznes/schemas';
import { callFn, withTenant } from '../lib/db.js';
import { ctxOf, idemKey } from '../lib/ctx.js';
import { AppError } from '../lib/errors.js';

// Restoran/kafe moduli (015): zal, buyurtma, oshxona, to'lov, retsept. Mantiq bazada (rest_* funksiyalari).
export async function restaurantRoutes(app: FastifyInstance) {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const { db } = app.deps;
  const order = app.needsModule('restaurant', 'restaurant.order');
  const kitchen = app.needsModule('restaurant', 'restaurant.kitchen');
  const manage = app.needsModule('restaurant', 'restaurant.manage');
  const IdParam = z.object({ id: Uuid });

  // Zal: stollar (joriy filial) va ochiq buyurtmalar (stolsizlari — olib ketish)
  r.get('/rest/hall', { preHandler: order }, async (req) => withTenant(db, ctxOf(req), async (tx) => {
    const orders = (await tx.query(
      `SELECT o.id, o.number, o.table_id, o.guests, o.opened_at, o.note, u.name AS waiter_name,
              coalesce(sum(round(i.qty * i.price)) FILTER (WHERE i.status <> 'cancelled'), 0)::bigint AS total,
              count(*) FILTER (WHERE i.status = 'ready')::int AS ready,
              count(*) FILTER (WHERE i.status IN ('new', 'cooking'))::int AS cooking
       FROM rest_orders o
       JOIN users u ON u.tenant_id = o.tenant_id AND u.id = o.waiter_id
       LEFT JOIN rest_order_items i ON i.tenant_id = o.tenant_id AND i.order_id = o.id
       WHERE o.status = 'open' AND (NOT branch_scoped() OR o.branch_id = current_branch())
       GROUP BY o.tenant_id, o.id, u.name ORDER BY o.opened_at`)).rows;
    const tables = (await tx.query(
      `SELECT id, name, zone, seats, sort FROM rest_tables
       WHERE NOT archived AND (NOT branch_scoped() OR branch_id = current_branch()) ORDER BY zone, sort, name`)).rows;
    return { tables, orders };
  }));

  r.post('/rest/tables', { preHandler: manage, schema: { body: RestTableSave } }, async (req, reply) => {
    if (!req.body.name) throw new AppError(400, 'validation', 'Stol nomini yozing');
    return reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'rest_save_table', req.body)));
  });
  r.patch('/rest/tables/:id', { preHandler: manage, schema: { params: IdParam, body: RestTableSave } }, async (req) =>
    withTenant(db, ctxOf(req), (tx) => callFn(tx, 'rest_save_table', { ...req.body, id: req.params.id })));

  r.post('/rest/orders', { preHandler: order, schema: { body: RestOrderOpen } }, async (req, reply) =>
    reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'rest_order_open', req.body))));

  r.get('/rest/orders/:id', { preHandler: order, schema: { params: IdParam } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => {
      const o = (await tx.query(
        `SELECT o.id, o.number, o.table_id, t.name AS table_name, o.guests, o.note, o.status, o.opened_at, o.sale_id,
                u.name AS waiter_name
         FROM rest_orders o JOIN users u ON u.tenant_id = o.tenant_id AND u.id = o.waiter_id
         LEFT JOIN rest_tables t ON t.tenant_id = o.tenant_id AND t.id = o.table_id
         WHERE o.id = $1`, [req.params.id])).rows[0];
      if (!o) throw new AppError(404, 'order_not_found');
      const items = (await tx.query(
        `SELECT i.id, i.product_id, p.name, p.unit, i.qty, i.price, i.note, i.status, i.created_at
         FROM rest_order_items i JOIN products p ON p.tenant_id = i.tenant_id AND p.id = i.product_id
         WHERE i.order_id = $1 ORDER BY i.created_at, i.id`, [req.params.id])).rows;
      const service_pct = (await tx.query("SELECT tenant_setting_int('service_pct', 0) AS v")).rows[0].v as number;
      return { ...o, items, service_pct };
    }));

  r.post('/rest/orders/:id/items', { preHandler: order, schema: { params: IdParam, body: RestOrderAdd } }, async (req) =>
    withTenant(db, ctxOf(req), (tx) => callFn(tx, 'rest_order_add', { ...req.body, order_id: req.params.id })));

  // Holat: cooking/ready — oshxona; served/cancelled — ofitsiant
  r.post('/rest/items/:id/status', {
    preHandler: async (req) => {
      const s = (req.body as { status?: string } | undefined)?.status;
      await (s === 'cooking' || s === 'ready' ? kitchen : order)(req);
    },
    schema: { params: IdParam, body: RestItemStatus },
  }, async (req) => withTenant(db, ctxOf(req), async (tx) =>
    (await tx.query('SELECT rest_item_set($1, $2) AS r', [req.params.id, req.body.status])).rows[0].r));

  r.post('/rest/orders/:id/pay', {
    preHandler: app.needsModule('restaurant', 'restaurant.order', 'sale.create'),
    schema: { params: IdParam, body: RestOrderPay },
  }, async (req) => {
    const key = idemKey(req);
    return withTenant(db, ctxOf(req), (tx) => callFn(tx, 'rest_order_pay', { ...req.body, order_id: req.params.id, idempotency_key: key }));
  });

  r.post('/rest/orders/:id/cancel', {
    preHandler: order,
    schema: { params: IdParam, body: z.object({ reason: z.string().trim().min(2).max(300) }) },
  }, async (req) => withTenant(db, ctxOf(req), async (tx) =>
    (await tx.query('SELECT rest_order_cancel($1, $2) AS r', [req.params.id, req.body.reason])).rows[0].r));

  // Oshxona ekrani: ochiq buyurtmalardagi tayyorlanishi kerak va tayyor qatorlar
  r.get('/rest/kitchen', { preHandler: kitchen }, async (req) => withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `SELECT o.id, o.number, t.name AS table_name, o.opened_at,
            jsonb_agg(jsonb_build_object('id', i.id, 'name', p.name, 'unit', p.unit, 'qty', i.qty, 'note', i.note,
              'status', i.status, 'created_at', i.created_at) ORDER BY i.created_at, i.id) AS items
     FROM rest_orders o
     JOIN rest_order_items i ON i.tenant_id = o.tenant_id AND i.order_id = o.id AND i.status IN ('new', 'cooking', 'ready')
     JOIN products p ON p.tenant_id = i.tenant_id AND p.id = i.product_id
     LEFT JOIN rest_tables t ON t.tenant_id = o.tenant_id AND t.id = o.table_id
     WHERE o.status = 'open' AND (NOT branch_scoped() OR o.branch_id = current_branch())
     GROUP BY o.tenant_id, o.id, t.name ORDER BY min(i.created_at) LIMIT 100`)).rows));

  // Retsept: masalliqlar va tannarx
  r.get('/products/:id/recipe', { preHandler: app.needs('product.read'), schema: { params: IdParam } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => {
      const p = (await tx.query('SELECT track_stock, round(product_unit_cost(id)) AS cost FROM products WHERE id = $1', [req.params.id])).rows[0];
      if (!p) throw new AppError(404, 'product_not_found');
      const items = (await tx.query(
        `SELECT r.ingredient_id, i.name, i.unit, r.qty, i.buy_price FROM recipe_items r
         JOIN products i ON i.tenant_id = r.tenant_id AND i.id = r.ingredient_id
         WHERE r.product_id = $1 ORDER BY i.name`, [req.params.id])).rows;
      return { track_stock: p.track_stock, cost: Number(p.cost), items };
    }));
  r.put('/products/:id/recipe', { preHandler: app.needs('product.write'), schema: { params: IdParam, body: RecipeSet } }, async (req) =>
    withTenant(db, ctxOf(req), (tx) => callFn(tx, 'set_recipe', { ...req.body, id: req.params.id })));
}
