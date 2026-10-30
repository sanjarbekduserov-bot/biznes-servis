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
  }, async (req) => withTenant(db, ctxOf(req), async (tx) => {
    const day = `coalesce($1::date, (SELECT (now() AT TIME ZONE timezone)::date FROM tenants WHERE id = app_tenant()))`;
    if (!(await tx.query('SELECT branch_scoped() AS b')).rows[0].b) {
      return (await tx.query(`SELECT dashboard_day(${day}) AS r`, [req.query.day ?? null])).rows[0].r;
    }
    // Tanlangan filial: shu kunning filial hisobotidan
    const { rows } = await tx.query(
      `WITH d AS (SELECT ${day} AS day), r AS (SELECT report_period(d.day, d.day, current_branch()) AS r FROM d)
       SELECT jsonb_build_object('day', d.day, 'revenue', (r->'totals'->>'revenue')::bigint, 'profit', (r->'totals'->>'profit')::bigint,
         'sales_count', (r->'totals'->>'sales_count')::int, 'by_payment', r->'by_payment',
         'low_stock', (SELECT count(*) FROM products p JOIN branch_stock bs ON bs.tenant_id = p.tenant_id AND bs.product_id = p.id
                        AND bs.branch_id = current_branch()
                      WHERE NOT p.archived AND p.min_stock > 0 AND bs.stock <= p.min_stock)) AS r
       FROM d, r`, [req.query.day ?? null]);
    return rows[0].r;
  }));

  // Davr hisoboti — worker yangilab turadigan kunlik agregatdan (TZ 9.4).
  r.get('/reports/daily', {
    preHandler: app.needs('report.read'),
    schema: { querystring: z.object({ from: IsoDate, to: IsoDate }) },
  }, async (req) => withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `SELECT day, revenue, profit, sales_count, by_payment FROM daily_stats
     WHERE day BETWEEN $1::date AND LEAST($2::date, $1::date + 366) ORDER BY day`,
    [req.query.from, req.query.to],
  )).rows));

  // Davr hisoboti (TZ 2.1 "hisobotlar"): jamlar, oldingi davr, kunlar, soatlar, to'lov turlari,
  // tovarlar, kategoriyalar, kassirlar, sotilmagan tovarlar, ombor qiymati.
  const Period = z.object({ from: IsoDate, to: IsoDate });
  r.get('/reports', {
    preHandler: app.needs('report.read'),
    schema: { querystring: Period },
  }, async (req) => withTenant(db, ctxOf(req), async (tx) => {
    // Xarajatlar (013) va sof foyda = yalpi foyda − xarajatlar
    const r = (await tx.query(
      `SELECT report_period($1::date, $2::date, CASE WHEN branch_scoped() THEN current_branch() END)
         || jsonb_build_object('expenses', expenses_period($1::date, $2::date, CASE WHEN branch_scoped() THEN current_branch() END)) AS r`,
      [req.query.from, req.query.to])).rows[0].r;
    r.totals.net_profit = r.totals.profit - r.expenses.total;
    return r;
  }));

  // Excel uchun CSV (UTF-8 BOM, ";" ajratgich — Excel o'zbek/rus sozlamalarida to'g'ri ochadi).
  r.get('/reports/export', {
    preHandler: app.needs('report.read'),
    schema: { querystring: Period.extend({ kind: z.enum(['sales', 'products']) }) },
  }, async (req, reply) => {
    const { from, to, kind } = req.query;
    const rows = await withTenant(db, ctxOf(req), async (tx) => {
      const tz = `(SELECT timezone FROM tenants WHERE id = app_tenant())`;
      const range = `s.created_at >= ($1::date::timestamp AT TIME ZONE ${tz})
                     AND s.created_at < (($2::date + 1)::timestamp AT TIME ZONE ${tz})
                     AND $2::date - $1::date BETWEEN 0 AND 366
                     AND (NOT branch_scoped() OR s.branch_id = current_branch())`;
      if (kind === 'sales') {
        return (await tx.query(
          `SELECT to_char(s.created_at AT TIME ZONE ${tz}, 'YYYY-MM-DD') AS "Sana",
                  to_char(s.created_at AT TIME ZONE ${tz}, 'HH24:MI') AS "Vaqt",
                  p.code AS "Kod", p.name AS "Tovar", p.category AS "Kategoriya", i.qty AS "Miqdor", i.price AS "Narx",
                  i.amount AS "Summa", i.amount - i.cost AS "Foyda", s.payment_type AS "To'lov",
                  coalesce(c.name, '') AS "Mijoz", u.name AS "Kassir",
                  CASE WHEN s.status = 'done' THEN 'Sotildi' ELSE 'Bekor' END AS "Holat"
           FROM sales s JOIN sale_items i ON i.tenant_id = s.tenant_id AND i.sale_id = s.id
           JOIN products p ON p.tenant_id = i.tenant_id AND p.id = i.product_id
           LEFT JOIN customers c ON c.tenant_id = s.tenant_id AND c.id = s.customer_id
           LEFT JOIN users u ON u.tenant_id = s.tenant_id AND u.id = s.cashier_id
           WHERE ${range} ORDER BY s.created_at, i.line_no LIMIT 100000`, [from, to])).rows;
      }
      return (await tx.query(
        `SELECT p.code AS "Kod", p.name AS "Tovar", p.category AS "Kategoriya", p.unit AS "Birlik",
                coalesce(sum(i.qty), 0) AS "Sotildi", coalesce(sum(i.amount), 0) AS "Savdo",
                coalesce(sum(i.amount - i.cost), 0) AS "Foyda", p.stock AS "Qoldiq", p.buy_price AS "Kirim narxi",
                p.sell_price AS "Sotuv narxi"
         FROM products p
         LEFT JOIN sale_items i ON i.tenant_id = p.tenant_id AND i.product_id = p.id
           AND EXISTS (SELECT 1 FROM sales s WHERE s.tenant_id = i.tenant_id AND s.id = i.sale_id AND s.status = 'done' AND ${range})
         WHERE NOT p.archived
         GROUP BY p.tenant_id, p.id ORDER BY 6 DESC, p.name LIMIT 100000`, [from, to])).rows;
    });
    const cols = rows.length ? Object.keys(rows[0]) : ['Ma\'lumot yo\'q'];
    const cell = (v: unknown) => {
      let s = v === null || v === undefined ? '' : String(v);
      if (/^[=+\-@]/.test(s) && Number.isNaN(Number(s))) s = `'${s}`;   // formula himoyasi (TZ 6.1)
      return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const csv = '﻿' + [cols.join(';'), ...rows.map((r) => cols.map((c) => cell(r[c])).join(';'))].join('\r\n');
    const name = `${kind === 'sales' ? 'sotuvlar' : 'tovarlar'}_${from}_${to}.csv`;
    return reply.header('content-type', 'text/csv; charset=utf-8')
      .header('content-disposition', `attachment; filename="${name}"`).send(csv);
  });
}
