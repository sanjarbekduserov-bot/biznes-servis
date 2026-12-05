import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { LeaveRequest, PaymentType, QuoteSave, IsoDate, Uuid } from '@biznes/schemas';
import { callFn, withTenant, type Tx } from '../lib/db.js';
import { ctxOf, idemKey } from '../lib/ctx.js';
import { AppError } from '../lib/errors.js';

// Tijorat takliflari (030) va ta'tillar (031).
export async function quoteLeaveRoutes(app: FastifyInstance) {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const { db } = app.deps;
  const IdParam = z.object({ id: Uuid });
  const qm = app.needsModule('shop', 'quote.manage');

  // ---- takliflar
  r.get('/quotes', { preHandler: qm, schema: { querystring: z.object({ open: z.enum(['1']).optional() }) } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query(
      `SELECT q.id, q.number, q.customer_name, q.customer_phone, q.valid_until, q.status, q.created_at, q.sale_id, q_total(q.id) AS total,
              (SELECT count(*)::int FROM q_items i WHERE i.quote_id = q.id) AS lines,
              q.status IN ('draft', 'sent', 'accepted') AND q.valid_until < local_day(now(), (SELECT timezone FROM tenants)) AS expired
       FROM q_quotes q WHERE (NOT $1 OR q.status IN ('draft', 'sent', 'accepted'))
       ORDER BY q.status IN ('converted', 'rejected'), q.created_at DESC LIMIT 300`, [req.query.open === '1'])).rows));
  r.get('/quotes/:id', { preHandler: qm, schema: { params: IdParam } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => {
      const q = (await tx.query(
        `SELECT q.*, q_total(q.id) AS total, u.name AS created_by_name, tn.name AS tenant_name,
                q.status IN ('draft', 'sent', 'accepted') AND q.valid_until < local_day(now(), tn.timezone) AS expired
         FROM q_quotes q JOIN users u ON u.tenant_id = q.tenant_id AND u.id = q.created_by JOIN tenants tn ON tn.id = q.tenant_id WHERE q.id = $1`, [req.params.id])).rows[0];
      if (!q) throw new AppError(404, 'quote_not_found');
      const items = (await tx.query(
        `SELECT i.product_id, p.name, p.code, p.unit, p.stock, p.sell_price, i.qty, i.price FROM q_items i
         JOIN products p ON p.tenant_id = i.tenant_id AND p.id = i.product_id WHERE i.quote_id = $1 ORDER BY i.line_no`, [req.params.id])).rows;
      return { ...q, items };
    }));
  r.post('/quotes', { preHandler: qm, schema: { body: QuoteSave } }, async (req, reply) =>
    reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'q_save', req.body))));
  r.put('/quotes/:id', { preHandler: qm, schema: { params: IdParam, body: QuoteSave } }, async (req) =>
    withTenant(db, ctxOf(req), (tx) => callFn(tx, 'q_save', { ...req.body, id: req.params.id })));
  r.post('/quotes/:id/status', { preHandler: qm, schema: { params: IdParam, body: z.object({ status: z.enum(['sent', 'accepted', 'rejected']) }) } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query('SELECT q_status($1, $2) AS r', [req.params.id, req.body.status])).rows[0].r));
  r.post('/quotes/:id/convert', { preHandler: qm, schema: { params: IdParam, body: z.object({ payment_type: PaymentType, due_date: IsoDate.optional() }) } }, async (req) => {
    const key = idemKey(req);
    return withTenant(db, ctxOf(req), (tx) => callFn(tx, 'q_convert', { ...req.body, id: req.params.id, idempotency_key: key }));
  });

  // ---- ta'tillar: boshqaruvchi (staff.manage) — hammasi; xodim (attendance.self) — o'ziniki
  const canManage = (req: FastifyRequest) => (req.auth!.perms as string[]).includes('staff.manage');
  const self = async (tx: Tx) => (await tx.query('SELECT id FROM employees WHERE user_id = app_user_id() AND status = \'active\'')).rows[0]?.id as string | undefined;
  const pre = app.needsModule('staff', 'attendance.self');

  r.get('/leaves', { preHandler: pre, schema: { querystring: z.object({ year: z.coerce.number().int().min(2000).max(2100).optional(), status: z.enum(['pending', 'approved', 'rejected', 'cancelled']).optional() }) } },
    async (req) => withTenant(db, ctxOf(req), async (tx) => {
      const me = canManage(req) ? null : await self(tx);
      if (!canManage(req) && !me) return [];
      return (await tx.query(
        `SELECT l.id, l.employee_id, e.name AS employee_name, e.position, l.kind, l.from_on, l.to_on, l.days, l.status, l.note, l.created_at,
                d.name AS decided_by_name, l.decided_at
         FROM hr_leaves l JOIN employees e ON e.tenant_id = l.tenant_id AND e.id = l.employee_id
         LEFT JOIN users d ON d.tenant_id = l.tenant_id AND d.id = l.decided_by
         WHERE ($1::int IS NULL OR (extract(year FROM l.from_on) = $1 OR extract(year FROM l.to_on) = $1))
           AND ($2::text IS NULL OR l.status = $2) AND ($3::uuid IS NULL OR l.employee_id = $3)
         ORDER BY l.status <> 'pending', l.from_on DESC LIMIT 500`, [req.query.year ?? null, req.query.status ?? null, me ?? null])).rows;
    }));
  r.get('/leaves/balance', { preHandler: pre, schema: { querystring: z.object({ year: z.coerce.number().int().min(2000).max(2100), employee_id: Uuid.optional() }) } },
    async (req) => withTenant(db, ctxOf(req), async (tx) => {
      if (canManage(req)) {
        return (await tx.query(`SELECT e.id AS employee_id, e.name, e.position, hr_leave_balance(e.id, $1) AS balance FROM employees e
          WHERE e.status = 'active' AND ($2::uuid IS NULL OR e.id = $2) ORDER BY e.name`, [req.query.year, req.query.employee_id ?? null])).rows;
      }
      const me = await self(tx);
      if (!me) return [];
      return (await tx.query('SELECT e.id AS employee_id, e.name, e.position, hr_leave_balance(e.id, $1) AS balance FROM employees e WHERE e.id = $2', [req.query.year, me])).rows;
    }));
  r.post('/leaves', { preHandler: pre, schema: { body: LeaveRequest } }, async (req, reply) =>
    reply.status(201).send(await withTenant(db, ctxOf(req), async (tx) => {
      if (!canManage(req)) {
        const me = await self(tx);
        if (!me || req.body.employee_id !== me) throw new AppError(403, 'forbidden');
        return callFn(tx, 'hr_leave_request', { ...req.body, approve: false });
      }
      return callFn(tx, 'hr_leave_request', req.body);
    })));
  r.post('/leaves/:id/decide', { preHandler: pre, schema: { params: IdParam, body: z.object({ status: z.enum(['approved', 'rejected', 'cancelled']) }) } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => {
      if (!canManage(req)) {
        // Xodim faqat o'zining kutilayotgan arizasini bekor qiladi
        const l = (await tx.query('SELECT employee_id, status FROM hr_leaves WHERE id = $1', [req.params.id])).rows[0];
        if (!l || l.employee_id !== await self(tx) || req.body.status !== 'cancelled' || l.status !== 'pending') throw new AppError(403, 'forbidden');
      }
      return (await tx.query('SELECT hr_leave_decide($1, $2) AS r', [req.params.id, req.body.status])).rows[0].r;
    }));
}
