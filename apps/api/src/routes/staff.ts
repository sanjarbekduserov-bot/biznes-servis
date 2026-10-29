import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  AttendanceMark, EmployeeCreate, EmployeeUpdate, IsoDate, SalaryAdjustmentCreate, SalaryPay, Uuid, Flag,
} from '@biznes/schemas';
import { callFn, withTenant, inSeq } from '../lib/db.js';
import { ctxOf, idemKey } from '../lib/ctx.js';

// Xodimlar moduli (TZ 2.0, 2.1 va 3.5): xodimlar, davomat, avans/jarima/bonus, oylik.
export async function staffRoutes(app: FastifyInstance) {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const { db } = app.deps;
  const IdParam = z.object({ id: Uuid });
  const Month = z.object({ month: IsoDate.optional() });

  // Ro'yxat: bugungi holat bilan (keldi / ketdi / kelmadi)
  r.get('/employees', {
    preHandler: app.needsModule('staff', 'staff.read'),
    schema: { querystring: z.object({ all: Flag }) },
  }, async (req) => withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `WITH d AS (SELECT (now() AT TIME ZONE timezone)::date AS day FROM tenants WHERE id = app_tenant())
     SELECT e.id, e.name, e.phone, e.position, e.user_id, e.salary_type, e.salary_amount,
            to_char(e.work_start, 'HH24:MI') AS work_start, e.status,
            a.check_in, a.check_out, coalesce(a.late_min, 0) AS late_min
     FROM employees e CROSS JOIN d
     LEFT JOIN attendance a ON a.tenant_id = e.tenant_id AND a.employee_id = e.id AND a.day = d.day
     WHERE $1 OR e.status = 'active'
     ORDER BY e.status, lower(e.name) LIMIT 500`, [req.query.all])).rows));

  r.post('/employees', {
    preHandler: app.needsModule('staff', 'staff.manage'),
    schema: { body: EmployeeCreate },
  }, async (req, reply) => reply.status(201).send(
    await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'create_employee', req.body))));

  r.patch('/employees/:id', {
    preHandler: app.needsModule('staff', 'staff.manage'),
    schema: { params: IdParam, body: EmployeeUpdate },
  }, async (req) => withTenant(db, ctxOf(req), (tx) => callFn(tx, 'update_employee', { ...req.body, id: req.params.id })));

  // Xodimning oy tarixi: davomat, avans/jarima/bonus, to'lovlar
  r.get('/employees/:id/history', {
    preHandler: app.needsModule('staff', 'staff.read'),
    schema: { params: IdParam, querystring: Month },
  }, async (req) => withTenant(db, ctxOf(req), async (tx) => {
    const m = req.query.month ?? null;
    const args = [req.params.id, m];
    const range = `date_trunc('month', coalesce($2::date, (now() AT TIME ZONE (SELECT timezone FROM tenants WHERE id = app_tenant()))::date))::date`;
    const [att, adj, pay] = await inSeq([
      () => tx.query(`SELECT day, check_in, check_out, late_min FROM attendance
                WHERE employee_id = $1 AND day >= ${range} AND day < (${range} + interval '1 month')::date ORDER BY day`, args),
      () => tx.query(`SELECT id, kind, amount, day, note, cancelled, created_at FROM salary_adjustments
                WHERE employee_id = $1 AND day >= ${range} AND day < (${range} + interval '1 month')::date ORDER BY day, created_at`, args),
      () => tx.query(`SELECT id, amount, method, created_at FROM salary_payments
                WHERE employee_id = $1 AND month = ${range} ORDER BY created_at`, args),
    ]);
    return { attendance: att.rows, adjustments: adj.rows, payments: pay.rows };
  }));

  // ---- davomat
  const mark = (req: FastifyRequest, body: AttendanceMark) => {
    const key = idemKey(req);
    return withTenant(db, ctxOf(req), (tx) => callFn(tx, 'attendance_mark', { ...body, idempotency_key: key }));
  };
  const NoAction = AttendanceMark.omit({ action: true });
  const self = app.needsModule('staff', 'attendance.self');

  r.post('/attendance', { preHandler: self, schema: { body: AttendanceMark } }, async (req) => mark(req, req.body));
  // TZ 3.5 dagi nomlar
  r.post('/attendance/check-in', { preHandler: self, schema: { body: NoAction } },
    async (req) => mark(req, { ...req.body, action: 'in' }));
  r.post('/attendance/check-out', { preHandler: self, schema: { body: NoAction } },
    async (req) => mark(req, { ...req.body, action: 'out' }));

  // Mening davomatim: bugun va oxirgi 31 kun
  r.get('/attendance/me', { preHandler: app.needsModule('staff', 'attendance.self') }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => {
      const e = (await tx.query(
        `SELECT id, name, position, to_char(work_start, 'HH24:MI') AS work_start FROM employees
         WHERE user_id = app_user_id() AND status = 'active'`)).rows[0] ?? null;
      if (!e) return { employee: null, days: [] };
      const days = (await tx.query(
        `SELECT day, check_in, check_out, late_min FROM attendance
         WHERE employee_id = $1 ORDER BY day DESC LIMIT 31`, [e.id])).rows;
      return { employee: e, days };
    }));

  // Kun bo'yicha davomat (hamma xodim)
  r.get('/attendance', {
    preHandler: app.needsModule('staff', 'staff.read'),
    schema: { querystring: z.object({ day: IsoDate.optional() }) },
  }, async (req) => withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `WITH d AS (SELECT coalesce($1::date, (now() AT TIME ZONE timezone)::date) AS day FROM tenants WHERE id = app_tenant())
     SELECT e.id AS employee_id, e.name, e.position, a.check_in, a.check_out, coalesce(a.late_min, 0) AS late_min,
            CASE WHEN a.id IS NULL THEN 'absent' WHEN a.check_out IS NULL THEN 'present' ELSE 'left' END AS state
     FROM employees e CROSS JOIN d
     LEFT JOIN attendance a ON a.tenant_id = e.tenant_id AND a.employee_id = e.id AND a.day = d.day
     WHERE e.status = 'active' ORDER BY lower(e.name)`, [req.query.day ?? null])).rows));

  // Davomat xaritasi: oxirgi N kun (7–31) har xodim uchun — keldi/kechikdi/kelmadi va ishlagan daqiqalar
  r.get('/attendance/range', {
    preHandler: app.needsModule('staff', 'staff.read'),
    schema: { querystring: z.object({ days: z.coerce.number().int().min(7).max(31).default(14) }) },
  }, async (req) => withTenant(db, ctxOf(req), async (tx) => {
    const { rows } = await tx.query(
      `WITH t AS (SELECT (now() AT TIME ZONE timezone)::date AS today FROM tenants WHERE id = app_tenant()),
            d AS (SELECT (t.today - g)::date AS day FROM t, generate_series(0, $1 - 1) AS g)
       SELECT e.id, e.name, e.position, to_char(e.work_start, 'HH24:MI') AS work_start,
              json_agg(json_build_object(
                'day', d.day, 'in', a.check_in, 'out', a.check_out, 'late', coalesce(a.late_min, 0),
                'min', CASE WHEN a.check_out IS NOT NULL THEN (extract(epoch FROM a.check_out - a.check_in) / 60)::int END
              ) ORDER BY d.day) AS cells
       FROM employees e CROSS JOIN d
       LEFT JOIN attendance a ON a.tenant_id = e.tenant_id AND a.employee_id = e.id AND a.day = d.day
       WHERE e.status = 'active'
       GROUP BY e.tenant_id, e.id ORDER BY lower(e.name) LIMIT 100`, [req.query.days]);
    return rows;
  }));

  // ---- oylik
  r.get('/payroll', {
    preHandler: app.needsModule('staff', 'staff.read'),
    schema: { querystring: Month },
  }, async (req) => withTenant(db, ctxOf(req), async (tx) => {
    const { rows } = await tx.query(
      `SELECT payroll_month(coalesce($1::date, (now() AT TIME ZONE (SELECT timezone FROM tenants WHERE id = app_tenant()))::date)) AS r`,
      [req.query.month ?? null]);
    return rows[0].r;
  }));

  r.post('/salary-adjustments', {
    preHandler: app.needsModule('staff', 'staff.manage'),
    schema: { body: SalaryAdjustmentCreate },
  }, async (req, reply) => {
    const key = idemKey(req);
    const res = await withTenant(db, ctxOf(req), (tx) =>
      callFn<{ id: string; replayed?: boolean }>(tx, 'add_salary_adjustment', { ...req.body, idempotency_key: key }));
    return reply.status(res.replayed ? 200 : 201).send(res);
  });

  r.post('/salary-adjustments/:id/cancel', {
    preHandler: app.needsModule('staff', 'staff.manage'),
    schema: { params: IdParam },
  }, async (req) => withTenant(db, ctxOf(req), async (tx) => {
    await tx.query('SELECT cancel_salary_adjustment($1)', [req.params.id]);
    return { ok: true };
  }));

  r.post('/salary-payments', {
    preHandler: app.needsModule('staff', 'staff.manage'),
    schema: { body: SalaryPay },
  }, async (req, reply) => {
    const key = idemKey(req);
    const res = await withTenant(db, ctxOf(req), (tx) =>
      callFn<{ id: string; balance: number; replayed?: boolean }>(tx, 'pay_salary', { ...req.body, idempotency_key: key }));
    return reply.status(res.replayed ? 200 : 201).send(res);
  });
}
