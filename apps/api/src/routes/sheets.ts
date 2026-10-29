import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { withTenant } from '../lib/db.js';
import { ctxOf } from '../lib/ctx.js';

// Google Sheets nusxasi (TZ 2.0, 3.2): egasi har modul uchun o'z faylini ulaydi,
// worker uni avtomatik yangilaydi. "Hozir yangilash" — navbatga darhol qo'yadi.
export async function sheetsRoutes(app: FastifyInstance) {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const { db, config } = app.deps;
  const Module = z.object({ module: z.enum(['shop', 'staff', 'crm']) });

  r.get('/sheets', { preHandler: app.needs('tenant.manage') }, async (req) => withTenant(db, ctxOf(req), async (tx) => ({
    service_email: config.GOOGLE_SA_EMAIL || null,
    links: (await tx.query(
      `SELECT module, spreadsheet_id, dirty, last_synced_at, last_error FROM sheets_links ORDER BY module`)).rows,
  })));

  r.put('/sheets/:module', {
    preHandler: app.needs('tenant.manage'),
    schema: { params: Module, body: z.object({ url: z.string().trim().min(20).max(300) }) },
  }, async (req) => withTenant(db, ctxOf(req), async (tx) =>
    (await tx.query('SELECT sheets_link($1, $2) AS r', [req.params.module, req.body.url])).rows[0].r));

  r.delete('/sheets/:module', { preHandler: app.needs('tenant.manage'), schema: { params: Module } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => {
      await tx.query('DELETE FROM sheets_links WHERE module = $1', [req.params.module]);
      await tx.query(`SELECT audit('sheets.unlink', 'tenant', app_tenant(), jsonb_build_object('module', $1::text))`, [req.params.module]);
      return { ok: true };
    }));

  r.post('/sheets/:module/sync', { preHandler: app.needs('tenant.manage'), schema: { params: Module } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => {
      const { rowCount } = await tx.query(
        'UPDATE sheets_links SET dirty = true, last_attempt_at = NULL, last_error = NULL WHERE module = $1', [req.params.module]);
      return { queued: (rowCount ?? 0) > 0 };
    }));
}
