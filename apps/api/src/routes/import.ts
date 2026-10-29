import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { withTenant } from '../lib/db.js';
import { ctxOf } from '../lib/ctx.js';

// Eski fayllardan import (TZ 2.0, 3.2 va 3.6): jadval qatorlari brauzerda o'qiladi (CSV yoki Sheets'dan nusxa),
// server har qatorni tekshiradi. dry_run — "Tekshirish": hammasi bajariladi va bekor qilinadi.
const Cell = z.union([z.string().max(300), z.number(), z.null()]);
const Body = z.object({
  rows: z.array(z.record(z.string().max(40), Cell)).min(1).max(2000),
  dry_run: z.boolean().default(false),
});

export async function importRoutes(app: FastifyInstance) {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const { db } = app.deps;
  const run = (fn: 'import_products' | 'import_debts') => async (req: { body: z.infer<typeof Body> } & Parameters<typeof ctxOf>[0]) =>
    withTenant(db, ctxOf(req), async (tx) =>
      (await tx.query(`SELECT ${fn}($1::jsonb) AS r`, [JSON.stringify(req.body)])).rows[0].r);

  r.post('/import/products', {
    preHandler: app.needs('import.run', 'product.write'),
    bodyLimit: 5_000_000,
    schema: { body: Body },
  }, async (req) => run('import_products')(req));

  r.post('/import/debts', {
    preHandler: app.needs('import.run', 'payment.create'),
    bodyLimit: 5_000_000,
    schema: { body: Body },
  }, async (req) => run('import_debts')(req));
}
