import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { Product, ProductCreate } from '@biznes/schemas';
import { callFn, withTenant } from '../lib/db.js';
import { ctxOf } from '../lib/ctx.js';
import { AppError } from '../lib/errors.js';

const SELECT = `
  SELECT p.id, p.code, p.name, p.category, p.unit, p.buy_price, p.sell_price, p.min_stock, p.stock,
         coalesce(array_agg(b.code) FILTER (WHERE b.code IS NOT NULL), '{}') AS barcodes
  FROM products p LEFT JOIN barcodes b ON b.tenant_id = p.tenant_id AND b.product_id = p.id`;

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
        cursor: z.string().uuid().optional(),
        limit: z.coerce.number().int().min(1).max(100).default(50),
      }),
      response: { 200: z.object({ items: z.array(Product), next_cursor: z.string().nullable() }) },
    },
  }, async (req) => {
    const { q, category, cursor, limit } = req.query;
    const rows = await withTenant(db, ctxOf(req), async (tx) => (await tx.query(
      `${SELECT}
       WHERE NOT p.archived
         AND ($1::text IS NULL OR p.name ILIKE '%' || $1 || '%' OR p.code = $1
              OR EXISTS (SELECT 1 FROM barcodes b2 WHERE b2.tenant_id = p.tenant_id AND b2.product_id = p.id AND b2.code = $1))
         AND ($2::text IS NULL OR p.category = $2)
         AND ($3::uuid IS NULL OR p.id > $3)
       GROUP BY p.tenant_id, p.id
       ORDER BY p.id
       LIMIT $4`,
      [q ?? null, category ?? null, cursor ?? null, limit + 1],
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
       GROUP BY p.tenant_id, p.id`, [req.params.code],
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
}
