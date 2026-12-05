import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { DrugInfo, IsoDate, Uuid } from '@biznes/schemas';
import { callFn, withTenant } from '../lib/db.js';
import { ctxOf } from '../lib/ctx.js';
import { AppError } from '../lib/errors.js';

// Dorixona (018): dori ma'lumoti, analoglar (bir xil ta'sir qiluvchi modda), retseptlar jurnali.
// Retseptli dori sotuvi — POST /v1/sales (prescription bilan) → pharm_create_sale.
export async function pharmacyRoutes(app: FastifyInstance) {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const { db } = app.deps;

  r.put('/products/:id/drug', {
    preHandler: app.needsModule('pharmacy', 'product.write'),
    schema: { params: z.object({ id: Uuid }), body: DrugInfo },
  }, async (req) => withTenant(db, ctxOf(req), (tx) => callFn(tx, 'set_drug_info', { ...req.body, id: req.params.id })));

  // Analoglar: nomi yoki xalqaro nomi bo'yicha topilgan dorilarning moddasi → shu moddali barcha dorilar.
  // Qoldiq — joriy filial (tanlangan bo'lsa) yoki jami.
  r.get('/pharm/analogs', {
    preHandler: app.needsModule('pharmacy', 'product.read'),
    schema: { querystring: z.object({ q: z.string().trim().min(2).max(100) }) },
  }, async (req) => withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `WITH inns AS (
       SELECT DISTINCT lower(inn) AS inn FROM products
       WHERE NOT archived AND inn <> '' AND (name ILIKE '%' || $1 || '%' OR inn ILIKE '%' || $1 || '%' OR code = $1) LIMIT 10)
     SELECT i.inn, jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'inn', p.inn, 'manufacturer', p.manufacturer,
              'dosage_form', p.dosage_form, 'rx', p.rx, 'unit', p.unit, 'sell_price', p.sell_price,
              'stock', CASE WHEN branch_scoped() THEN coalesce((SELECT bs.stock FROM branch_stock bs WHERE bs.tenant_id = p.tenant_id
                              AND bs.branch_id = current_branch() AND bs.product_id = p.id), 0) ELSE p.stock END)
              ORDER BY p.sell_price) AS items
     FROM inns i JOIN products p ON lower(p.inn) = i.inn AND NOT p.archived
     GROUP BY i.inn ORDER BY i.inn`, [req.query.q])).rows));

  // Retseptlar jurnali (davr, ko'pi bilan 1 yil, 100 ta)
  r.get('/pharm/prescriptions', {
    preHandler: app.needsModule('pharmacy', 'report.read'),
    schema: { querystring: z.object({ from: IsoDate, to: IsoDate }) },
  }, async (req) => {
    if (req.query.to < req.query.from) throw new AppError(400, 'invalid_period');
    return withTenant(db, ctxOf(req), async (tx) => (await tx.query(
      `WITH tz AS (SELECT timezone FROM tenants WHERE id = app_tenant())
       SELECT r.sale_id, r.number, r.doctor, r.issued_on, r.patient, r.created_at, u.name AS seller, s.status, s.total,
              (SELECT jsonb_agg(jsonb_build_object('name', p.name, 'qty', i.qty, 'rx', p.rx) ORDER BY i.line_no)
               FROM sale_items i JOIN products p ON p.tenant_id = i.tenant_id AND p.id = i.product_id
               WHERE i.tenant_id = s.tenant_id AND i.sale_id = s.id) AS items
       FROM pharm_prescriptions r
       JOIN sales s ON s.tenant_id = r.tenant_id AND s.id = r.sale_id
       JOIN users u ON u.tenant_id = r.tenant_id AND u.id = r.created_by
       CROSS JOIN tz
       WHERE r.created_at >= ($1::date::timestamp AT TIME ZONE tz.timezone)
         AND r.created_at < ((LEAST($2::date, $1::date + 366) + 1)::timestamp AT TIME ZONE tz.timezone)
       ORDER BY r.created_at DESC LIMIT 100`, [req.query.from, req.query.to])).rows);
  });
}
