import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { Barcode, Product, ProductCreate, ProductUpdate, StockAdjust } from '@biznes/schemas';
import { callFn, withTenant } from '../lib/db.js';
import { ctxOf } from '../lib/ctx.js';
import { AppError } from '../lib/errors.js';

// Qoldiq: filial tanlangan yoki foydalanuvchi filialga biriktirilgan bo'lsa — shu filial qoldig'i,
// aks holda barcha filiallar jami (branch_scoped(), bazada aniqlanadi).
const SELECT = `
  SELECT p.id, p.code, p.name, p.category, p.unit, p.buy_price, p.sell_price, p.min_stock, p.stock,
         coalesce(array_agg(b.code) FILTER (WHERE b.code IS NOT NULL), '{}') AS barcodes
  FROM (SELECT p0.tenant_id, p0.id, p0.code, p0.name, p0.category, p0.unit, p0.buy_price, p0.sell_price, p0.min_stock, p0.archived,
               CASE WHEN branch_scoped()
                    THEN coalesce((SELECT bs.stock FROM branch_stock bs WHERE bs.tenant_id = p0.tenant_id
                                     AND bs.branch_id = current_branch() AND bs.product_id = p0.id), 0)
                    ELSE p0.stock END AS stock
        FROM products p0) p
  LEFT JOIN barcodes b ON b.tenant_id = p.tenant_id AND b.product_id = p.id`;

export async function productRoutes(app: FastifyInstance) {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const { db } = app.deps;

  // Ro'yxat: qidiruv + kursor bo'yicha sahifalash (TZ 9.4: bir so'rovda 100 qatordan ko'p emas).
  r.get('/products', {
    preHandler: app.needs('product.read'),
    schema: {
      querystring: z.object({
        q: z.string().max(100).optional(),
        category: z.string().max(80).optional(),
        low: z.enum(['1', 'true']).optional(),
        cursor: z.string().uuid().optional(),
        limit: z.coerce.number().int().min(1).max(100).default(50),
      }),
      response: { 200: z.object({ items: z.array(Product), next_cursor: z.string().nullable() }) },
    },
  }, async (req) => {
    const { q, category, low, cursor, limit } = req.query;
    const rows = await withTenant(db, ctxOf(req), async (tx) => (await tx.query(
      `${SELECT}
       WHERE NOT p.archived
         AND ($1::text IS NULL OR p.name ILIKE '%' || $1 || '%' OR p.code = $1
              OR EXISTS (SELECT 1 FROM barcodes b2 WHERE b2.tenant_id = p.tenant_id AND b2.product_id = p.id AND b2.code = $1))
         AND ($2::text IS NULL OR p.category = $2)
         AND ($3::uuid IS NULL OR p.id > $3)
         AND (NOT $5::boolean OR (p.min_stock > 0 AND p.stock <= p.min_stock))
       GROUP BY p.tenant_id, p.id, p.code, p.name, p.category, p.unit, p.buy_price, p.sell_price, p.min_stock, p.stock
       ORDER BY p.id
       LIMIT $4`,
      [q ?? null, category ?? null, cursor ?? null, limit + 1, !!low],
    )).rows);
    const more = rows.length > limit;
    const items = more ? rows.slice(0, limit) : rows;
    return { items, next_cursor: more ? items[items.length - 1]!.id : null };
  });

  // Shtrix-kod bo'yicha (kassada skanerdan keyin, TZ 1.0 6.7)
  r.get('/products/by-barcode/:code', {
    preHandler: app.needs('product.read'),
    schema: { params: z.object({ code: z.string().regex(/^[0-9A-Za-z-]{4,64}$/) }), response: { 200: Product } },
  }, async (req) => {
    const row = await withTenant(db, ctxOf(req), async (tx) => (await tx.query(
      `${SELECT} WHERE NOT p.archived AND p.id = (SELECT product_id FROM barcodes WHERE code = $1)
       GROUP BY p.tenant_id, p.id, p.code, p.name, p.category, p.unit, p.buy_price, p.sell_price, p.min_stock, p.stock`, [req.params.code],
    )).rows[0]);
    if (!row) throw new AppError(404, 'product_not_found');
    return row;
  });

  r.post('/products', {
    preHandler: app.needs('product.write'),
    schema: { body: ProductCreate, response: { 201: z.object({ id: z.string().uuid() }) } },
  }, async (req, reply) => {
    const res = await withTenant(db, ctxOf(req), (tx) => callFn<{ id: string }>(tx, 'create_product', req.body));
    return reply.status(201).send(res);
  });

  const IdParam = z.object({ id: z.string().uuid() });

  r.patch('/products/:id', {
    preHandler: app.needs('product.write'),
    schema: { params: IdParam, body: ProductUpdate },
  }, async (req) => withTenant(db, ctxOf(req), (tx) =>
    callFn<{ id: string }>(tx, 'update_product', { ...req.body, id: req.params.id })));

  r.post('/products/:id/barcodes', {
    preHandler: app.needs('product.write'),
    schema: { params: IdParam, body: z.object({ code: Barcode }) },
  }, async (req, reply) => {
    await withTenant(db, ctxOf(req), (tx) => tx.query('SELECT add_barcode($1, $2)', [req.params.id, req.body.code]));
    return reply.status(201).send({ ok: true });
  });

  r.delete('/products/:id/barcodes/:code', {
    preHandler: app.needs('product.write'),
    schema: { params: z.object({ id: z.string().uuid(), code: Barcode }) },
  }, async (req) => {
    await withTenant(db, ctxOf(req), (tx) => tx.query('SELECT remove_barcode($1, $2)', [req.params.id, req.params.code]));
    return { ok: true };
  });

  // Inventarizatsiya: haqiqiy qoldiqni kiritish (sabab majburiy, auditga yoziladi).
  r.post('/products/:id/adjust', {
    preHandler: app.needs('product.write'),
    schema: { params: IdParam, body: StockAdjust },
  }, async (req) => withTenant(db, ctxOf(req), (tx) =>
    callFn(tx, 'adjust_stock', { product_id: req.params.id, ...req.body })));

  // Tovar tarixi: oxirgi harakatlar
  r.get('/products/:id/moves', {
    preHandler: app.needs('product.read'),
    schema: { params: IdParam },
  }, async (req) => withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `SELECT m.created_at, m.kind, m.qty, u.name AS user_name
     FROM stock_moves m LEFT JOIN users u ON u.tenant_id = m.tenant_id AND u.id = m.user_id
     WHERE m.product_id = $1 ORDER BY m.created_at DESC LIMIT 100`, [req.params.id],
  )).rows));
}
