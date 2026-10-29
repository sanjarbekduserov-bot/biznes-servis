import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { Dashboard, IsoDate } from '@biznes/schemas';
import { withTenant } from '../lib/db.js';
import { ctxOf } from '../lib/ctx.js';

export async function dashboardRoutes(app: FastifyInstance) {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const { db } = app.deps;

  r.get('/dashboard', {
    preHandler: app.needs('report.read'),
    schema: { querystring: z.object({ day: IsoDate.optional() }), response: { 200: Dashboard } },
  }, async (req) => withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `SELECT dashboard_day(coalesce($1::date,
       (SELECT (now() AT TIME ZONE timezone)::date FROM tenants WHERE id = app_tenant()))) AS r`,
    [req.query.day ?? null],
  )).rows[0].r));

  // Davr hisoboti — worker yangilab turadigan kunlik agregatdan (TZ 9.4).
  r.get('/reports/daily', {
    preHandler: app.needs('report.read'),
    schema: { querystring: z.object({ from: IsoDate, to: IsoDate }) },
  }, async (req) => withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `SELECT day, revenue, profit, sales_count, by_payment FROM daily_stats
     WHERE day BETWEEN $1::date AND LEAST($2::date, $1::date + 366) ORDER BY day`,
    [req.query.from, req.query.to],
  )).rows));
}
