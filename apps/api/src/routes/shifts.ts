import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { ExpenseCreate, IsoDate, ShiftClose, ShiftOpen, Uuid } from '@biznes/schemas';
import { callFn, withTenant } from '../lib/db.js';
import { ctxOf } from '../lib/ctx.js';

// Kassa smenasi va xarajatlar (ERPNext: POS Opening/Closing Entry, Expense). Mantiq bazada (013).
export async function shiftRoutes(app: FastifyInstance) {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const { db } = app.deps;

  // Joriy foydalanuvchining ochiq smenasi va hozirgacha hisobi (yo'q bo'lsa — null)
  r.get('/shifts/current', { preHandler: app.needsModule('shop', 'sale.create') }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => {
      const s = (await tx.query(
        `SELECT id, opened_at, opening_cash, opening_usd::float8 AS opening_usd, note FROM cash_shifts
         WHERE user_id = app_user_id() AND closed_at IS NULL`)).rows[0];
      if (!s) return { shift: null };
      return { shift: { ...s, summary: (await tx.query('SELECT shift_summary($1) AS r', [s.id])).rows[0].r } };
    }));

  r.post('/shifts/open', {
    preHandler: app.needsModule('shop', 'sale.create'),
    schema: { body: ShiftOpen },
  }, async (req, reply) => reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'shift_open', req.body))));

  r.post('/shifts/:id/close', {
    preHandler: app.needsModule('shop', 'sale.create'),
    schema: { params: z.object({ id: Uuid }), body: ShiftClose },
  }, async (req) => withTenant(db, ctxOf(req), (tx) => callFn(tx, 'shift_close', { ...req.body, shift_id: req.params.id })));

  // Smenalar tarixi (egasi, boshqaruvchi). before — kursor (oldingi sahifaning oxirgi id'si).
  r.get('/shifts', {
    preHandler: app.needsModule('shop', 'report.read'),
    schema: { querystring: z.object({ before: Uuid.optional() }) },
  }, async (req) => withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `SELECT s.id, s.opened_at, s.closed_at, s.opening_cash, s.closing_cash, s.expected_cash,
            s.closing_cash - s.expected_cash AS difference, s.opening_usd::float8 AS opening_usd, s.closing_usd::float8 AS closing_usd,
            s.expected_usd::float8 AS expected_usd, (s.closing_usd - s.expected_usd)::float8 AS difference_usd, s.summary, s.note, u.name AS user_name, b.name AS branch_name
     FROM cash_shifts s
     JOIN users u ON u.tenant_id = s.tenant_id AND u.id = s.user_id
     JOIN branches b ON b.tenant_id = s.tenant_id AND b.id = s.branch_id
     WHERE (NOT branch_scoped() OR s.branch_id = current_branch())
       AND ($1::uuid IS NULL OR (s.opened_at, s.id) < (SELECT x.opened_at, x.id FROM cash_shifts x WHERE x.id = $1::uuid))
     ORDER BY s.opened_at DESC, s.id DESC LIMIT 50`, [req.query.before ?? null])).rows));

  // ---- xarajatlar
  // Ro'yxat: hisobot huquqi bo'lsa — hammasi, aks holda faqat o'ziniki. Davr ko'pi bilan 1 yil, 100 qator.
  const Period = z.object({ from: IsoDate, to: IsoDate, before: Uuid.optional() });
  r.get('/expenses', {
    preHandler: app.needsModule('shop', 'expense.create'),
    schema: { querystring: Period },
  }, async (req) => {
    const all = req.auth!.perms.includes('report.read');
    const { from, to, before } = req.query;
    return withTenant(db, ctxOf(req), async (tx) => {
      const branch = 'CASE WHEN branch_scoped() THEN current_branch() END';
      const items = (await tx.query(
        `SELECT e.id, e.day, e.created_at, e.category, e.amount, e.method, e.note, e.cancelled_at, e.user_id, u.name AS user_name
         FROM expenses e JOIN users u ON u.tenant_id = e.tenant_id AND u.id = e.user_id
         WHERE e.day BETWEEN $1::date AND LEAST($2::date, $1::date + 366)
           AND ($3 OR e.user_id = app_user_id())
           AND (NOT branch_scoped() OR e.branch_id = current_branch())
           AND ($4::uuid IS NULL OR (e.day, e.id) < (SELECT x.day, x.id FROM expenses x WHERE x.id = $4::uuid))
         ORDER BY e.day DESC, e.id DESC LIMIT 100`, [from, to, all, before ?? null])).rows;
      const totals = all
        ? (await tx.query(`SELECT expenses_period($1::date, LEAST($2::date, $1::date + 366), ${branch}) AS r`, [from, to])).rows[0].r
        : null;
      return { items, totals };
    });
  });

  r.post('/expenses', {
    preHandler: app.needsModule('shop', 'expense.create'),
    schema: { body: ExpenseCreate },
  }, async (req, reply) => reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'add_expense', req.body))));

  r.post('/expenses/:id/cancel', {
    preHandler: app.needsModule('shop', 'expense.create'),
    schema: { params: z.object({ id: Uuid }) },
  }, async (req) => withTenant(db, ctxOf(req), async (tx) =>
    (await tx.query('SELECT cancel_expense($1) AS r', [req.params.id])).rows[0].r));
}
