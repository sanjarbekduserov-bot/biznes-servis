import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { BudgetSet, MsMemberSave, MsPlanSave, MsSell, TicketSave, Uuid } from '@biznes/schemas';
import { callFn, withTenant } from '../lib/db.js';
import { ctxOf, idemKey } from '../lib/ctx.js';
import { AppError } from '../lib/errors.js';

// Byudjet (032), murojaatlar (033), a'zolik va abonementlar (034).
export async function budgetDeskMembershipRoutes(app: FastifyInstance) {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const { db } = app.deps;
  const IdParam = z.object({ id: Uuid });

  // ---- byudjet
  r.get('/acc/budget', { preHandler: app.needsModule('accounting', 'accounting.read'), schema: { querystring: z.object({ year: z.coerce.number().int().min(2000).max(2100) }) } },
    async (req) => withTenant(db, ctxOf(req), async (tx) => (await tx.query('SELECT * FROM acc_budget_report($1)', [req.query.year])).rows));
  r.put('/acc/budget', { preHandler: app.needsModule('accounting', 'accounting.write'), schema: { body: BudgetSet } }, async (req) =>
    withTenant(db, ctxOf(req), (tx) => callFn(tx, 'acc_budget_set', req.body)));

  // ---- murojaatlar (CRM)
  const crmRead = app.needsModule('crm', 'crm.read');
  const crmWrite = app.needsModule('crm', 'crm.write');
  r.get('/tickets', { preHandler: crmRead, schema: { querystring: z.object({ closed: z.enum(['1']).optional(), mine: z.enum(['1']).optional() }) } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query(
      `SELECT k.id, k.number, k.customer_name, k.customer_phone, k.subject, k.channel, k.priority, k.status, k.assignee_id, u.name AS assignee_name,
              k.due_at, k.created_at, k.first_response_at, k.resolved_at,
              k.status NOT IN ('resolved', 'closed') AND k.due_at < now() AS overdue,
              (SELECT count(*)::int FROM hd_comments c WHERE c.ticket_id = k.id) AS comments
       FROM hd_tickets k LEFT JOIN users u ON u.tenant_id = k.tenant_id AND u.id = k.assignee_id
       WHERE (k.status IN ('resolved', 'closed')) = $1 AND (NOT $2 OR k.assignee_id = app_user_id())
       ORDER BY CASE k.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END, k.due_at LIMIT 300`,
      [req.query.closed === '1', req.query.mine === '1'])).rows));
  r.get('/tickets/:id', { preHandler: crmRead, schema: { params: IdParam } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => {
      const k = (await tx.query(
        `SELECT k.*, u.name AS assignee_name, c.name AS created_by_name, k.status NOT IN ('resolved', 'closed') AND k.due_at < now() AS overdue
         FROM hd_tickets k LEFT JOIN users u ON u.tenant_id = k.tenant_id AND u.id = k.assignee_id JOIN users c ON c.tenant_id = k.tenant_id AND c.id = k.created_by
         WHERE k.id = $1`, [req.params.id])).rows[0];
      if (!k) throw new AppError(404, 'ticket_not_found');
      const comments = (await tx.query(
        `SELECT c.id, c.body, c.internal, c.created_at, u.name AS user_name FROM hd_comments c JOIN users u ON u.tenant_id = c.tenant_id AND u.id = c.user_id
         WHERE c.ticket_id = $1 ORDER BY c.created_at`, [req.params.id])).rows;
      return { ...k, comments };
    }));
  r.post('/tickets', { preHandler: crmWrite, schema: { body: TicketSave.required({ subject: true }) } }, async (req, reply) =>
    reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'hd_save', req.body))));
  r.patch('/tickets/:id', { preHandler: crmWrite, schema: { params: IdParam, body: TicketSave } }, async (req) =>
    withTenant(db, ctxOf(req), (tx) => callFn(tx, 'hd_save', { ...req.body, id: req.params.id })));
  r.post('/tickets/:id/status', { preHandler: crmWrite, schema: { params: IdParam, body: z.object({ status: z.enum(['open', 'in_progress', 'waiting', 'resolved', 'closed']) }) } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query('SELECT hd_status($1, $2) AS r', [req.params.id, req.body.status])).rows[0].r));
  r.post('/tickets/:id/comments', { preHandler: crmWrite, schema: { params: IdParam, body: z.object({ body: z.string().trim().min(1).max(4000), internal: z.boolean().optional() }) } },
    async (req, reply) => reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'hd_comment', { ...req.body, ticket_id: req.params.id }))));

  // ---- a'zolik
  const desk = app.needsModule('membership', 'membership.desk');
  const manage = app.needsModule('membership', 'membership.manage');
  r.get('/ms/stats', { preHandler: desk }, async (req) => withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `SELECT (SELECT count(DISTINCT member_id)::int FROM ms_subs WHERE status = 'active' AND ms_today() BETWEEN start_on AND end_on) AS active,
            (SELECT count(DISTINCT s.member_id)::int FROM ms_subs s WHERE s.status = 'active' AND s.end_on BETWEEN ms_today() AND ms_today() + 7
               AND NOT EXISTS (SELECT 1 FROM ms_subs n WHERE n.member_id = s.member_id AND n.status = 'active' AND n.start_on > s.end_on)) AS expiring,
            (SELECT count(*)::int FROM ms_visits WHERE at >= (ms_today()::timestamp AT TIME ZONE (SELECT timezone FROM tenants))) AS visits_today,
            (SELECT coalesce(sum(price), 0) FROM ms_subs WHERE status = 'active' AND created_at >= (date_trunc('month', ms_today())::timestamp AT TIME ZONE (SELECT timezone FROM tenants))) AS revenue_month`)).rows[0]));
  r.get('/ms/plans', { preHandler: desk }, async (req) => withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `SELECT p.id, p.name, p.days, p.visits, p.price, p.archived,
            (SELECT count(*)::int FROM ms_subs s WHERE s.plan_id = p.id AND s.status = 'active' AND ms_today() BETWEEN s.start_on AND s.end_on) AS active
     FROM ms_plans p ORDER BY p.archived, p.price`)).rows));
  r.post('/ms/plans', { preHandler: manage, schema: { body: MsPlanSave.required({ name: true, days: true, price: true }) } }, async (req, reply) =>
    reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'ms_plan_save', req.body))));
  r.patch('/ms/plans/:id', { preHandler: manage, schema: { params: IdParam, body: MsPlanSave } }, async (req) =>
    withTenant(db, ctxOf(req), (tx) => callFn(tx, 'ms_plan_save', { ...req.body, id: req.params.id })));

  const MEMBER = `m.id, m.number, m.name, m.phone, m.card_code, m.note, m.created_at,
    (SELECT max(s.end_on) FROM ms_subs s WHERE s.member_id = m.id AND s.status = 'active') AS end_on,
    (SELECT s.visits_total - s.visits_used FROM ms_subs s WHERE s.member_id = m.id AND s.status = 'active' AND ms_today() BETWEEN s.start_on AND s.end_on
       AND s.visits_total IS NOT NULL ORDER BY s.end_on LIMIT 1) AS visits_left,
    EXISTS (SELECT 1 FROM ms_subs s WHERE s.member_id = m.id AND s.status = 'active' AND ms_today() BETWEEN s.start_on AND s.end_on
       AND (s.visits_total IS NULL OR s.visits_used < s.visits_total)) AS active,
    (SELECT max(v.at) FROM ms_visits v WHERE v.member_id = m.id) AS last_visit`;
  r.get('/ms/members', { preHandler: desk, schema: { querystring: z.object({ q: z.string().trim().max(60).optional(), filter: z.enum(['active', 'expired', 'expiring']).optional() }) } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query(
      `SELECT * FROM (SELECT ${MEMBER} FROM ms_members m
         WHERE ($1::text IS NULL OR m.name ILIKE '%' || $1 || '%' OR m.phone LIKE '%' || $1 || '%' OR m.card_code = $1 OR m.number::text = $1)) x
       WHERE $2::text IS NULL OR ($2 = 'active' AND active) OR ($2 = 'expired' AND NOT active)
          OR ($2 = 'expiring' AND end_on BETWEEN ms_today() AND ms_today() + 7)
       ORDER BY active DESC, end_on NULLS LAST, name LIMIT 300`, [req.query.q || null, req.query.filter ?? null])).rows));
  r.get('/ms/members/:id', { preHandler: desk, schema: { params: IdParam } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => {
      const m = (await tx.query(`SELECT ${MEMBER} FROM ms_members m WHERE m.id = $1`, [req.params.id])).rows[0];
      if (!m) throw new AppError(404, 'member_not_found');
      const subs = (await tx.query(
        `SELECT s.id, p.name AS plan_name, s.start_on, s.end_on, s.visits_total, s.visits_used, s.price, s.payment_type, s.status, s.created_at
         FROM ms_subs s JOIN ms_plans p ON p.tenant_id = s.tenant_id AND p.id = s.plan_id WHERE s.member_id = $1 ORDER BY s.start_on DESC LIMIT 50`, [req.params.id])).rows;
      const visits = (await tx.query('SELECT at FROM ms_visits WHERE member_id = $1 ORDER BY at DESC LIMIT 30', [req.params.id])).rows.map((v) => v.at);
      return { ...m, subs, visits };
    }));
  r.post('/ms/members', { preHandler: desk, schema: { body: MsMemberSave.required({ name: true }) } }, async (req, reply) =>
    reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'ms_member_save', req.body))));
  r.patch('/ms/members/:id', { preHandler: desk, schema: { params: IdParam, body: MsMemberSave } }, async (req) =>
    withTenant(db, ctxOf(req), (tx) => callFn(tx, 'ms_member_save', { ...req.body, id: req.params.id })));
  r.post('/ms/members/:id/subs', { preHandler: desk, schema: { params: IdParam, body: MsSell } }, async (req, reply) => {
    const key = idemKey(req);
    return reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'ms_sell', { ...req.body, member_id: req.params.id, idempotency_key: key })));
  });
  r.post('/ms/subs/:id/cancel', { preHandler: manage, schema: { params: IdParam } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query('SELECT ms_cancel($1) AS r', [req.params.id])).rows[0].r));
  r.post('/ms/checkin', { preHandler: desk, schema: { body: z.object({ code: z.string().trim().min(1).max(40) }) } }, async (req) =>
    withTenant(db, ctxOf(req), (tx) => callFn(tx, 'ms_checkin', req.body)));
  r.get('/ms/visits/today', { preHandler: desk }, async (req) => withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `SELECT v.at, m.id AS member_id, m.name, m.number FROM ms_visits v JOIN ms_members m ON m.tenant_id = v.tenant_id AND m.id = v.member_id
     WHERE v.at >= (ms_today()::timestamp AT TIME ZONE (SELECT timezone FROM tenants)) ORDER BY v.at DESC LIMIT 200`)).rows));
}
