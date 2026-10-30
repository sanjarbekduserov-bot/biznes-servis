import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { ProdBomSet, ProdOrderComplete, ProdOrderSave, ProdOrderStatus, Uuid } from '@biznes/schemas';
import { callFn, withTenant } from '../lib/db.js';
import { ctxOf } from '../lib/ctx.js';

// Ishlab chiqarish (019): texnologik karta, buyurtmalar (xom ashyo yetarliligi bilan), bajarish va tannarx.
export async function productionRoutes(app: FastifyInstance) {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const { db } = app.deps;
  const manage = app.needsModule('production', 'production.manage');
  const IdParam = z.object({ id: Uuid });
  // Qoldiq: filial tanlangan bo'lsa — shu filial, aks holda jami
  const STOCK = (alias: string) => `CASE WHEN branch_scoped() THEN coalesce((SELECT bs.stock FROM branch_stock bs WHERE bs.tenant_id = ${alias}.tenant_id
    AND bs.branch_id = current_branch() AND bs.product_id = ${alias}.id), 0) ELSE ${alias}.stock END`;

  // Kartasi bor mahsulotlar: karta bo'yicha tannarx, qoldiq
  r.get('/prod/products', { preHandler: manage }, async (req) => withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `SELECT p.id, p.name, p.unit, p.sell_price, p.buy_price, ${STOCK('p')} AS stock,
            round(sum(b.qty * i.buy_price)) AS bom_cost, count(*)::int AS materials
     FROM products p JOIN prod_bom_items b ON b.tenant_id = p.tenant_id AND b.product_id = p.id
     JOIN products i ON i.tenant_id = b.tenant_id AND i.id = b.ingredient_id
     WHERE NOT p.archived GROUP BY p.tenant_id, p.id ORDER BY p.name`)).rows));

  r.get('/prod/bom/:id', { preHandler: manage, schema: { params: IdParam } }, async (req) => withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `SELECT b.ingredient_id, i.name, i.unit, b.qty, i.buy_price, ${STOCK('i')} AS stock
     FROM prod_bom_items b JOIN products i ON i.tenant_id = b.tenant_id AND i.id = b.ingredient_id
     WHERE b.product_id = $1 ORDER BY i.name`, [req.params.id])).rows));
  r.put('/prod/bom/:id', { preHandler: manage, schema: { params: IdParam, body: ProdBomSet } }, async (req) =>
    withTenant(db, ctxOf(req), (tx) => callFn(tx, 'prod_set_bom', { ...req.body, product_id: req.params.id })));

  // Buyurtmalar: ochiqlari + oxirgi 14 kunda yopilganlar; har biriga kerakli xom ashyo va yetmaydiganlari
  r.get('/prod/orders', { preHandler: manage }, async (req) => withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `SELECT o.id, o.number, o.status, o.qty, o.produced_qty, o.due_on, o.note, o.material_cost, o.extra_cost, o.unit_cost,
            o.created_at, o.closed_at, o.product_id, p.name AS product_name, p.unit,
            coalesce((SELECT jsonb_agg(jsonb_build_object('name', i.name, 'unit', i.unit, 'need', round(b.qty * o.qty, 3),
                        'stock', ${STOCK('i')}, 'short', i.track_stock AND (${STOCK('i')}) < round(b.qty * o.qty, 3)) ORDER BY i.name)
                      FROM prod_bom_items b JOIN products i ON i.tenant_id = b.tenant_id AND i.id = b.ingredient_id
                      WHERE b.tenant_id = o.tenant_id AND b.product_id = o.product_id), '[]'::jsonb) AS materials
     FROM prod_orders o JOIN products p ON p.tenant_id = o.tenant_id AND p.id = o.product_id
     WHERE (o.status IN ('planned', 'in_progress') OR o.closed_at > now() - interval '14 days')
       AND (NOT branch_scoped() OR o.branch_id = current_branch())
     ORDER BY o.status = 'done', o.due_on NULLS LAST, o.created_at DESC LIMIT 100`)).rows));

  r.post('/prod/orders', { preHandler: manage, schema: { body: ProdOrderSave } }, async (req, reply) =>
    reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'prod_order_save', req.body))));
  r.patch('/prod/orders/:id', { preHandler: manage, schema: { params: IdParam, body: ProdOrderSave } }, async (req) =>
    withTenant(db, ctxOf(req), (tx) => callFn(tx, 'prod_order_save', { ...req.body, id: req.params.id })));
  r.post('/prod/orders/:id/status', { preHandler: manage, schema: { params: IdParam, body: ProdOrderStatus } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query('SELECT prod_order_status($1, $2) AS r', [req.params.id, req.body.status])).rows[0].r));
  r.post('/prod/orders/:id/complete', { preHandler: manage, schema: { params: IdParam, body: ProdOrderComplete } }, async (req) =>
    withTenant(db, ctxOf(req), (tx) => callFn(tx, 'prod_order_complete', { ...req.body, id: req.params.id })));
}
