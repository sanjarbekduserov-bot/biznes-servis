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
         p.last_buy_price, p.pack_unit, p.pack_size, p.pack_barcode, p.track_stock, p.duration_min, p.inn, p.manufacturer, p.dosage_form, p.rx,
         p.has_variants, p.variant_of, p.attrs, p.usd_price::float8 AS usd_price,
         EXISTS (SELECT 1 FROM recipe_items ri WHERE ri.tenant_id = p.tenant_id AND ri.product_id = p.id) AS has_recipe,
         coalesce(array_agg(b.code) FILTER (WHERE b.code IS NOT NULL), '{}') AS barcodes
  FROM (SELECT p0.tenant_id, p0.id, p0.code, p0.name, p0.category, p0.unit, p0.buy_price, p0.sell_price, p0.min_stock, p0.archived,
               p0.last_buy_price, p0.pack_unit, p0.pack_size, p0.pack_barcode, p0.track_stock, p0.duration_min, p0.inn, p0.manufacturer, p0.dosage_form, p0.rx,
               p0.has_variants, p0.variant_of, p0.attrs, p0.usd_price,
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
        sellable: z.enum(['1', 'true']).optional(),   // 052: shablonlarsiz (kassa)
        cursor: z.string().uuid().optional(),
        limit: z.coerce.number().int().min(1).max(100).default(50),
      }),
      response: { 200: z.object({ items: z.array(Product), next_cursor: z.string().nullable() }) },
    },
  }, async (req) => {
    const { q, category, low, sellable, cursor, limit } = req.query;
    const rows = await withTenant(db, ctxOf(req), async (tx) => (await tx.query(
      `${SELECT}
       WHERE NOT p.archived
         AND ($1::text IS NULL OR p.name ILIKE '%' || $1 || '%' OR p.code = $1 OR p.inn ILIKE '%' || $1 || '%'
              OR EXISTS (SELECT 1 FROM barcodes b2 WHERE b2.tenant_id = p.tenant_id AND b2.product_id = p.id AND b2.code = $1))
         AND ($2::text IS NULL OR p.category = $2)
         AND ($3::uuid IS NULL OR p.id > $3)
         AND (NOT $5::boolean OR (NOT p.has_variants AND p.min_stock > 0 AND p.stock <= p.min_stock))
         AND (NOT $6::boolean OR NOT p.has_variants)
       GROUP BY p.tenant_id, p.id, p.code, p.name, p.category, p.unit, p.buy_price, p.sell_price, p.min_stock, p.stock,
         p.last_buy_price, p.pack_unit, p.pack_size, p.pack_barcode, p.track_stock, p.duration_min, p.inn, p.manufacturer, p.dosage_form, p.rx,
         p.has_variants, p.variant_of, p.attrs, p.usd_price
       ORDER BY p.id
       LIMIT $4`,
      [q ?? null, category ?? null, cursor ?? null, limit + 1, !!low, !!sellable],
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
      `${SELECT} WHERE NOT p.archived AND p.id = coalesce((SELECT product_id FROM barcodes WHERE code = $1),
                                                      (SELECT id FROM products WHERE pack_barcode = $1))
       GROUP BY p.tenant_id, p.id, p.code, p.name, p.category, p.unit, p.buy_price, p.sell_price, p.min_stock, p.stock,
         p.last_buy_price, p.pack_unit, p.pack_size, p.pack_barcode, p.track_stock, p.duration_min, p.inn, p.manufacturer, p.dosage_form, p.rx,
         p.has_variants, p.variant_of, p.attrs, p.usd_price`, [req.params.code],
    )).rows[0]);
    if (!row) throw new AppError(404, 'product_not_found');
    return { ...row, scanned_pack: row.pack_barcode === req.params.code };
  });

  r.post('/products', {
    preHandler: app.needs('product.write'),
    schema: { body: ProductCreate, response: { 201: z.object({ id: z.string().uuid() }) } },
  }, async (req, reply) => {
    const { pack_unit, pack_size, pack_barcode, ...body } = req.body;
    const res = await withTenant(db, ctxOf(req), async (tx) => {
      const created = await callFn<{ id: string }>(tx, 'create_product', body);
      if (pack_size) await callFn(tx, 'set_product_pack', { id: created.id, pack_unit, pack_size, pack_barcode });
      return created;
    });
    return reply.status(201).send(res);
  });

  const IdParam = z.object({ id: z.string().uuid() });

  r.patch('/products/:id', {
    preHandler: app.needs('product.write'),
    schema: { params: IdParam, body: ProductUpdate },
  }, async (req) => withTenant(db, ctxOf(req), async (tx) => {
    const { pack_unit, pack_size, pack_barcode, ...body } = req.body;
    const res = Object.keys(body).length
      ? await callFn<{ id: string }>(tx, 'update_product', { ...body, id: req.params.id }) : { id: req.params.id };
    if (pack_size !== undefined || pack_unit !== undefined || pack_barcode !== undefined) {
      await callFn(tx, 'set_product_pack', { id: req.params.id, pack_unit, pack_size, pack_barcode });
    }
    return res;
  }));

  // Muddati o'tgan va yaqin tovarlar (014, FIFO bo'yicha qoldiqdagi partiyalar)
  r.get('/products/expiring', {
    preHandler: app.needs('product.read'),
    schema: { querystring: z.object({ days: z.coerce.number().int().min(0).max(365).default(7) }) },
  }, async (req) => withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    // + joriy qoldiq (muddati o'tganini hisobdan chiqarish uchun: yangi qoldiq = qoldiq − o'tgan miqdor)
    `SELECT coalesce(jsonb_agg(e || jsonb_build_object('stock', CASE WHEN branch_scoped()
         THEN coalesce((SELECT bs.stock FROM branch_stock bs WHERE bs.tenant_id = app_tenant() AND bs.branch_id = current_branch()
                          AND bs.product_id = (e->>'product_id')::uuid), 0)
         ELSE (SELECT p.stock FROM products p WHERE p.id = (e->>'product_id')::uuid) END) ORDER BY o), '[]'::jsonb) AS r
     FROM jsonb_array_elements(expiring_goods(app_tenant(), $1, CASE WHEN branch_scoped() THEN current_branch() END)) WITH ORDINALITY x(e, o)`,
    [req.query.days])).rows[0].r));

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

  // Variantlar (052): shablon tovarni rang/o'lcham kabi belgilar birikmalariga ajratish. Qayta chaqirilsa — faqat yetishmaganlari.
  r.post('/products/:id/variants', {
    preHandler: app.needs('product.write'),
    schema: { params: IdParam, body: z.object({ attributes: z.record(z.string().trim().min(1).max(30), z.array(z.string().trim().min(1).max(40)).min(1).max(30)) }) },
  }, async (req) => withTenant(db, ctxOf(req), (tx) =>
    callFn(tx, 'product_make_variants', { template_id: req.params.id, attributes: req.body.attributes })));

  r.get('/products/:id/variants', {
    preHandler: app.needs('product.read'),
    schema: { params: IdParam },
  }, async (req) => withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `${SELECT} WHERE NOT p.archived AND p.variant_of = $1
     GROUP BY p.tenant_id, p.id, p.code, p.name, p.category, p.unit, p.buy_price, p.sell_price, p.min_stock, p.stock,
       p.last_buy_price, p.pack_unit, p.pack_size, p.pack_barcode, p.track_stock, p.duration_min, p.inn, p.manufacturer, p.dosage_form, p.rx,
       p.has_variants, p.variant_of, p.attrs, p.usd_price
     ORDER BY p.name`, [req.params.id])).rows));

  // Dollardagi narx (null — o'chirish). Shablonga qo'yilsa, o'z narxi bo'lmagan variantlarga ham o'tadi.
  r.post('/products/:id/usd', {
    preHandler: app.needs('product.write'),
    schema: { params: IdParam, body: z.object({ usd_price: z.number().positive().max(1_000_000).nullable() }) },
  }, async (req) => withTenant(db, ctxOf(req), (tx) =>
    callFn(tx, 'product_set_usd', { id: req.params.id, usd_price: req.body.usd_price })));

  // Tovar tarixi: oxirgi harakatlar
  r.get('/products/:id/moves', {
    preHandler: app.needs('product.read'),
    schema: { params: IdParam },
  }, async (req) => withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `SELECT m.created_at, m.kind, m.qty, u.name AS user_name
     FROM stock_moves m LEFT JOIN users u ON u.tenant_id = m.tenant_id AND u.id = m.user_id
     WHERE m.product_id = $1 ORDER BY m.created_at DESC LIMIT 100`, [req.params.id],
  )).rows));

  // Dollar kursi (052): joriy kurs va oxirgi 30 kun. Kurs kiritilsa dollar narxli tovarlar qayta narxlanadi.
  r.get('/currency/usd', {
    preHandler: app.needs('product.read'),
  }, async (req) => withTenant(db, ctxOf(req), async (tx) => {
    const rows = (await tx.query(
      `SELECT c.day, c.rate::float8 AS rate, c.round_to, u.name AS user_name
       FROM currency_rates c LEFT JOIN users u ON u.tenant_id = c.tenant_id AND u.id = c.user_id
       WHERE c.currency = 'USD' ORDER BY c.day DESC LIMIT 30`)).rows;
    const priced = Number((await tx.query(`SELECT count(*) AS n FROM products WHERE usd_price IS NOT NULL AND NOT archived`)).rows[0].n);
    return { current: rows[0] ?? null, history: rows, priced };
  }));

  r.post('/currency/usd', {
    preHandler: app.needs('product.write'),
    schema: { body: z.object({ rate: z.number().positive().max(999_999), round_to: z.union([z.literal(1), z.literal(10), z.literal(100), z.literal(500), z.literal(1000)]).optional() }) },
  }, async (req) => withTenant(db, ctxOf(req), (tx) => callFn(tx, 'set_usd_rate', req.body)));
}
