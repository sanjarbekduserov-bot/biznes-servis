import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { Uuid } from '@biznes/schemas';
import { callFn, withTenant } from '../lib/db.js';
import { ctxOf, idemKey } from '../lib/ctx.js';
import { AppError } from '../lib/errors.js';

// 051: inventarizatsiya hujjati, ta'minotchiga qaytarish, qarzdorlik muddati hisoboti (ERPNext: Stock Reconciliation,
// Purchase Return, Accounts Receivable/Payable Ageing).
export async function stockExtrasRoutes(app: FastifyInstance) {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const { db } = app.deps;
  const IdParam = z.object({ id: Uuid });
  const shop = (...p: Parameters<typeof app.needs>) => app.needsModule('shop', ...p);

  // ---------------------------------------------------------------- inventarizatsiya
  r.get('/inv/counts', { preHandler: shop('product.write') }, async (req) => withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `SELECT c.id, c.number, c.status, c.category, c.note, c.created_at, c.applied_at, b.name AS branch, u.name AS created_by,
            (SELECT count(*)::int FROM inv_count_lines l WHERE l.tenant_id = c.tenant_id AND l.count_id = c.id) AS lines,
            (SELECT count(*)::int FROM inv_count_lines l WHERE l.tenant_id = c.tenant_id AND l.count_id = c.id AND l.counted IS NOT NULL) AS counted
     FROM inv_counts c JOIN branches b ON b.tenant_id = c.tenant_id AND b.id = c.branch_id JOIN users u ON u.tenant_id = c.tenant_id AND u.id = c.created_by
     ORDER BY c.number DESC LIMIT 100`)).rows));
  r.post('/inv/counts', { preHandler: shop('product.write'), schema: { body: z.object({ category: z.string().trim().max(80).optional(), note: z.string().trim().max(300).optional() }) } },
    async (req, reply) => reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'inv_count_start', req.body))));
  // Sanoq varag'i: farqlar yuqorida, keyin sanalmaganlar
  r.get('/inv/counts/:id', { preHandler: shop('product.write'), schema: { params: IdParam } }, async (req) => withTenant(db, ctxOf(req), async (tx) => {
    const c = (await tx.query(`SELECT c.*, b.name AS branch FROM inv_counts c JOIN branches b ON b.tenant_id = c.tenant_id AND b.id = c.branch_id WHERE c.id = $1`, [req.params.id])).rows[0];
    if (!c) throw new AppError(404, 'count_not_found');
    const lines = (await tx.query(
      `SELECT l.product_id, p.name, p.code, p.unit, p.category, l.expected::float8 AS expected, l.counted::float8 AS counted, l.buy_price,
              CASE WHEN l.counted IS NULL THEN NULL ELSE (l.counted - l.expected)::float8 END AS diff,
              CASE WHEN l.counted IS NULL THEN NULL ELSE round((l.counted - l.expected) * l.buy_price)::bigint END AS diff_value
       FROM inv_count_lines l JOIN products p ON p.tenant_id = l.tenant_id AND p.id = l.product_id
       WHERE l.count_id = $1
       ORDER BY (l.counted IS NULL), abs(coalesce(l.counted - l.expected, 0)) DESC, p.name LIMIT 5000`, [req.params.id])).rows;
    return { ...c, lines };
  }));
  // Sanalganni yozish: tovar ID yoki shtrix-kod; son yoki skaner (+add)
  r.post('/inv/counts/:id/lines', { preHandler: shop('product.write'), schema: { params: IdParam, body: z.object({
    product_id: Uuid.optional(), barcode: z.string().trim().min(1).max(64).optional(),
    counted: z.number().min(0).max(100_000_000).optional(), add: z.number().min(-100000).max(100000).optional(),
  }).refine((b) => (b.product_id || b.barcode) && (b.counted !== undefined || b.add !== undefined), { message: 'Tovar va son kerak' }) } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => {
      let pid = req.body.product_id;
      if (!pid) {
        pid = (await tx.query(`SELECT product_id FROM barcodes WHERE code = $1 UNION ALL SELECT id FROM products WHERE code = $1 OR pack_barcode = $1 LIMIT 1`, [req.body.barcode])).rows[0]?.product_id;
        if (!pid) throw new AppError(404, 'product_not_found');
      }
      const res = await callFn<{ counted: number }>(tx, 'inv_count_set', { count_id: req.params.id, product_id: pid,
        ...(req.body.counted !== undefined ? { counted: req.body.counted } : { add: req.body.add }) });
      const name = (await tx.query('SELECT name FROM products WHERE id = $1', [pid])).rows[0]?.name as string;
      return { ...res, product_id: pid, name };
    }));
  r.post('/inv/counts/:id/apply', { preHandler: shop('product.write'), schema: { params: IdParam, body: z.object({ zero_uncounted: z.boolean().optional() }) } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query('SELECT inv_count_apply($1, $2) AS r', [req.params.id, req.body.zero_uncounted ?? false])).rows[0].r));
  r.post('/inv/counts/:id/cancel', { preHandler: shop('product.write'), schema: { params: IdParam } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query('SELECT inv_count_cancel($1) AS r', [req.params.id])).rows[0].r));

  // ---------------------------------------------------------------- ta'minotchiga qaytarish
  r.get('/purchase-returns', { preHandler: shop('purchase.create') }, async (req) => withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `SELECT r.id, r.number, r.total, r.refund_method, r.reason, r.created_at, s.name AS supplier, u.name AS user_name,
            (SELECT string_agg(p.name || ' × ' || trim(trailing '.' FROM trim(trailing '0' FROM i.qty::text)), ', ' ORDER BY i.line_no)
             FROM purchase_return_items i JOIN products p ON p.tenant_id = i.tenant_id AND p.id = i.product_id WHERE i.tenant_id = r.tenant_id AND i.return_id = r.id) AS items
     FROM purchase_returns r JOIN suppliers s ON s.tenant_id = r.tenant_id AND s.id = r.supplier_id JOIN users u ON u.tenant_id = r.tenant_id AND u.id = r.user_id
     ORDER BY r.created_at DESC LIMIT 100`)).rows));
  r.post('/purchase-returns', { preHandler: shop('purchase.create'), schema: { body: z.object({
    supplier_id: Uuid, purchase_id: Uuid.optional(), refund_method: z.enum(['nasiya', 'naqd', 'karta', 'click_payme']), reason: z.string().trim().min(2).max(300),
    items: z.array(z.object({ product_id: Uuid, qty: z.number().positive().max(1_000_000), price: z.number().int().min(0).max(1_000_000_000_000).optional() })).min(1).max(200),
  }) } }, async (req, reply) => {
    const key = idemKey(req);
    return reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'create_purchase_return', { ...req.body, idempotency_key: key })));
  });
  // Kirim tovarlari (qaytarish oynasi uchun: shu kirimdagi narx va son)
  r.get('/purchases/:id/items', { preHandler: shop('purchase.create'), schema: { params: IdParam } }, async (req) => withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `SELECT i.product_id, p.name, i.qty::float8 AS qty, i.buy_price, p.stock::float8 AS stock FROM purchase_items i JOIN products p ON p.tenant_id = i.tenant_id AND p.id = i.product_id
     WHERE i.purchase_id = $1 ORDER BY i.line_no`, [req.params.id])).rows));

  // ---------------------------------------------------------------- qarzdorlik muddati
  r.get('/reports/aging', { preHandler: app.needs('debt.read'), schema: { querystring: z.object({ kind: z.enum(['ar', 'ap']).default('ar') }) } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => {
      const ar = req.query.kind === 'ar';
      const rows = (await tx.query(ar
        ? `SELECT a.customer_id AS id, c.name, c.phone, a.total, coalesce(a.d0_30, 0) AS d0_30, coalesce(a.d31_60, 0) AS d31_60, coalesce(a.d61_90, 0) AS d61_90,
                  coalesce(a.d90, 0) AS d90, coalesce(a.overdue, 0) AS overdue, a.oldest
           FROM ar_aging((SELECT local_day(now(), timezone) FROM tenants WHERE id = app_tenant())) a JOIN customers c ON c.tenant_id = app_tenant() AND c.id = a.customer_id
           ORDER BY coalesce(a.d90, 0) DESC, a.total DESC LIMIT 1000`
        : `SELECT a.supplier_id AS id, s.name, s.phone, a.total, coalesce(a.d0_30, 0) AS d0_30, coalesce(a.d31_60, 0) AS d31_60, coalesce(a.d61_90, 0) AS d61_90,
                  coalesce(a.d90, 0) AS d90, coalesce(a.overdue, 0) AS overdue, a.oldest
           FROM ap_aging((SELECT local_day(now(), timezone) FROM tenants WHERE id = app_tenant())) a JOIN suppliers s ON s.tenant_id = app_tenant() AND s.id = a.supplier_id
           ORDER BY coalesce(a.d90, 0) DESC, a.total DESC LIMIT 1000`)).rows as { total: number; d0_30: number; d31_60: number; d61_90: number; d90: number; overdue: number }[];
      const sum = rows.reduce((s, x) => ({ total: s.total + x.total, d0_30: s.d0_30 + x.d0_30, d31_60: s.d31_60 + x.d31_60, d61_90: s.d61_90 + x.d61_90, d90: s.d90 + x.d90, overdue: s.overdue + x.overdue }),
        { total: 0, d0_30: 0, d31_60: 0, d61_90: 0, d90: 0, overdue: 0 });
      return { rows, sum };
    }));
}
