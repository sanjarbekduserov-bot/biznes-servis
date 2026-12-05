import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { Uuid } from '@biznes/schemas';
import { withTenant } from '../lib/db.js';
import { ctxOf } from '../lib/ctx.js';
import { AppError } from '../lib/errors.js';

// Yorliq chop etish (027): shtrix-kodi yo'q tovarlarga ichki EAN-13, kirimdagi tovarlar (kelgan miqdoricha yorliq).
export async function labelRoutes(app: FastifyInstance) {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const { db } = app.deps;

  r.post('/products/barcodes/generate', { preHandler: app.needs('product.write'), schema: { body: z.object({ product_ids: z.array(Uuid).min(1).max(500) }) } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query('SELECT product_gen_barcodes($1::uuid[]) AS r', [req.body.product_ids])).rows[0].r));

  r.get('/labels/purchase/:id', { preHandler: app.needs('product.read'), schema: { params: z.object({ id: Uuid }) } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => {
      const p = (await tx.query('SELECT id, created_at, supplier FROM purchases WHERE id = $1', [req.params.id])).rows[0];
      if (!p) throw new AppError(404, 'not_found');
      const items = (await tx.query(
        `SELECT pr.id AS product_id, pr.code, pr.name, pr.unit, pr.sell_price, i.qty,
                coalesce((SELECT array_agg(b.code ORDER BY b.code) FROM barcodes b WHERE b.product_id = pr.id), '{}') AS barcodes
         FROM purchase_items i JOIN products pr ON pr.tenant_id = i.tenant_id AND pr.id = i.product_id
         WHERE i.purchase_id = $1 ORDER BY i.line_no`, [req.params.id])).rows;
      return { ...p, items };
    }));
}
