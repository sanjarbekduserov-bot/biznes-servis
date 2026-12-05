import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { IsoDate, KgChildSave, KgGroupSave, PkSettingsSave, PkSubCreate, TcItemSave, TcStationSave, Uuid } from '@biznes/schemas';
import { callFn, withTenant } from '../lib/db.js';
import { ctxOf, idemKey } from '../lib/ctx.js';
import { AppError } from '../lib/errors.js';

// Soatlik klub (059), avtoturargoh (060), bog'cha (061).
const Pay = z.enum(['naqd', 'karta', 'click_payme']);
export async function clubParkingKgRoutes(app: FastifyInstance) {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const { db } = app.deps;
  const IdParam = z.object({ id: Uuid });
  const can = (req: FastifyRequest, p: string) => (req.auth!.perms as string[]).includes(p);
  const need = (ok: boolean) => { if (!ok) throw new AppError(403, 'forbidden'); };
  const today = `(SELECT (date_trunc('day', now() AT TIME ZONE tn.timezone) AT TIME ZONE tn.timezone) AS a FROM tenants tn WHERE tn.id = app_tenant())`;

  // ---------------------------------------------------------------- soatlik klub
  // Qabul (timeclub.desk, kassir ham): seanslar va to'lov. Chegirma va narxlar — timeclub.manage.
  const tAny = app.needsModule('timeclub');
  const tm = app.needsModule('timeclub', 'timeclub.manage');
  const tDesk = (req: FastifyRequest) => can(req, 'timeclub.desk') || can(req, 'timeclub.manage');

  r.get('/tc/board', { preHandler: tAny }, async (req) => { need(tDesk(req)); return withTenant(db, ctxOf(req), async (tx) => {
    const stations = (await tx.query(
      `SELECT st.id, st.name, st.kind, st.hour_price, st.archived, s.id AS session_id, s.number, s.customer, s.started_at, s.planned_min, s.hour_price AS session_price, s.extras_amount,
              CASE WHEN s.id IS NOT NULL THEN tc_minutes(s.started_at, now()) END AS minutes,
              CASE WHEN s.id IS NOT NULL THEN tc_amount(s.hour_price, tc_minutes(s.started_at, now())) END AS time_amount,
              coalesce((SELECT jsonb_agg(jsonb_build_object('line_no', e.line_no, 'name', e.name, 'qty', e.qty, 'price', e.price) ORDER BY e.line_no)
                        FROM tc_extras e WHERE e.tenant_id = s.tenant_id AND e.session_id = s.id), '[]'::jsonb) AS extras
       FROM tc_stations st LEFT JOIN tc_sessions s ON s.tenant_id = st.tenant_id AND s.station_id = st.id AND s.status = 'open'
       ORDER BY st.archived, st.name`)).rows;
    const stats = (await tx.query(
      `SELECT count(*)::int AS sessions, coalesce(sum(s.total), 0)::bigint AS revenue, coalesce(sum(s.minutes), 0)::int AS minutes
       FROM tc_sessions s, ${today} d WHERE s.status = 'paid' AND s.ended_at >= d.a`)).rows[0];
    return { stations, stats };
  }); });
  r.post('/tc/stations', { preHandler: tm, schema: { body: TcStationSave.required({ name: true, hour_price: true }) } }, async (req, reply) =>
    reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'tc_station_save', req.body))));
  r.patch('/tc/stations/:id', { preHandler: tm, schema: { params: IdParam, body: TcStationSave } }, async (req) =>
    withTenant(db, ctxOf(req), (tx) => callFn(tx, 'tc_station_save', { ...req.body, id: req.params.id })));
  r.get('/tc/items', { preHandler: tAny }, async (req) => { need(tDesk(req)); return withTenant(db, ctxOf(req), async (tx) =>
    (await tx.query('SELECT id, name, price, archived FROM tc_items ORDER BY archived, name')).rows); });
  r.post('/tc/items', { preHandler: tm, schema: { body: TcItemSave.required({ name: true, price: true }) } }, async (req, reply) =>
    reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'tc_item_save', req.body))));
  r.patch('/tc/items/:id', { preHandler: tm, schema: { params: IdParam, body: TcItemSave } }, async (req) =>
    withTenant(db, ctxOf(req), (tx) => callFn(tx, 'tc_item_save', { ...req.body, id: req.params.id })));
  r.post('/tc/sessions', { preHandler: tAny, schema: { body: z.object({ station_id: Uuid, customer: z.string().trim().max(120).optional(), planned_min: z.number().int().min(5).max(1440).optional() }) } }, async (req, reply) => {
    need(tDesk(req));
    return reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'tc_start', { ...req.body, idempotency_key: idemKey(req) })));
  });
  r.post('/tc/sessions/:id/extras', { preHandler: tAny, schema: { params: IdParam, body: z.object({ item_id: Uuid, qty: z.number().int().min(1).max(1000).default(1) }) } }, async (req, reply) => {
    need(tDesk(req));
    return reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'tc_extra_add', { ...req.body, session_id: req.params.id })));
  });
  r.delete('/tc/sessions/:id/extras/:line', { preHandler: tAny, schema: { params: IdParam.extend({ line: z.coerce.number().int().min(1).max(32000) }) } }, async (req) => {
    need(tDesk(req));
    return withTenant(db, ctxOf(req), async (tx) => (await tx.query('SELECT tc_extra_remove($1, $2) AS r', [req.params.id, req.params.line])).rows[0].r);
  });
  r.post('/tc/sessions/:id/move', { preHandler: tAny, schema: { params: IdParam, body: z.object({ station_id: Uuid }) } }, async (req) => {
    need(tDesk(req));
    return withTenant(db, ctxOf(req), async (tx) => (await tx.query('SELECT tc_move($1, $2) AS r', [req.params.id, req.body.station_id])).rows[0].r);
  });
  r.post('/tc/sessions/:id/pay', { preHandler: tAny, schema: { params: IdParam, body: z.object({ payment_type: Pay, discount: z.number().int().min(0).optional() }) } }, async (req) => {
    need(tDesk(req));
    if (req.body.discount) need(can(req, 'timeclub.manage'));
    return withTenant(db, ctxOf(req), (tx) => callFn(tx, 'tc_pay', { ...req.body, id: req.params.id }));
  });
  r.post('/tc/sessions/:id/cancel', { preHandler: tAny, schema: { params: IdParam, body: z.object({ reason: z.string().trim().min(2).max(200) }) } }, async (req) => {
    need(tDesk(req));
    return withTenant(db, ctxOf(req), async (tx) => (await tx.query('SELECT tc_cancel($1, $2) AS r', [req.params.id, req.body.reason])).rows[0].r);
  });
  // Hisobot: joylar bo'yicha (daromad, soat)
  r.get('/tc/report', { preHandler: tm, schema: { querystring: z.object({ from: IsoDate, to: IsoDate }) } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query(
      `SELECT st.id, st.name, st.kind, count(s.id)::int AS sessions, coalesce(sum(s.minutes), 0)::int AS minutes,
              coalesce(sum(s.time_amount), 0)::bigint AS time_amount, coalesce(sum(s.extras_amount), 0)::bigint AS extras, coalesce(sum(s.total), 0)::bigint AS total
       FROM tc_stations st JOIN tenants tn ON tn.id = st.tenant_id
       LEFT JOIN tc_sessions s ON s.tenant_id = st.tenant_id AND s.station_id = st.id AND s.status = 'paid'
         AND local_day(s.ended_at, tn.timezone) BETWEEN $1::date AND $2::date
       GROUP BY st.id, st.name, st.kind ORDER BY total DESC`, [req.query.from, req.query.to])).rows));

  // ---------------------------------------------------------------- avtoturargoh
  const pAny = app.needsModule('parking');
  const pm = app.needsModule('parking', 'parking.manage');
  const pDesk = (req: FastifyRequest) => can(req, 'parking.desk') || can(req, 'parking.manage');

  r.get('/pk/board', { preHandler: pAny }, async (req) => { need(pDesk(req)); return withTenant(db, ctxOf(req), async (tx) => {
    const settings = (await tx.query(`SELECT capacity, free_min, hour_price, day_price, sub_price FROM pk_conf()`)).rows[0];
    const inside = (await tx.query(
      `SELECT e.id, e.number, e.plate, e.entered_at, (b.r->>'minutes')::int AS minutes, (b.r->>'amount')::bigint AS amount, b.r->>'sub_until' AS sub_until
       FROM pk_entries e CROSS JOIN LATERAL (SELECT pk_bill(e.id) AS r) b WHERE e.status = 'in' ORDER BY e.entered_at LIMIT 500`)).rows;
    const stats = (await tx.query(
      `SELECT (SELECT count(*)::int FROM pk_entries e, ${today} d WHERE e.status = 'out' AND e.exited_at >= d.a) AS exits,
              (SELECT coalesce(sum(e.amount - e.discount), 0)::bigint FROM pk_entries e, ${today} d WHERE e.status = 'out' AND e.exited_at >= d.a) AS revenue,
              (SELECT coalesce(sum(s.amount), 0)::bigint FROM pk_subs s, ${today} d WHERE s.cancelled_at IS NULL AND s.created_at >= d.a) AS subs_revenue`)).rows[0];
    return { settings, inside, stats };
  }); });
  r.put('/pk/settings', { preHandler: pm, schema: { body: PkSettingsSave } }, async (req) =>
    withTenant(db, ctxOf(req), (tx) => callFn(tx, 'pk_settings_save', req.body)));
  r.post('/pk/enter', { preHandler: pAny, schema: { body: z.object({ plate: z.string().trim().regex(/^[0-9A-Za-z ]{4,14}$/, 'Davlat raqami: 01A123BC') }) } }, async (req, reply) => {
    need(pDesk(req));
    return reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'pk_enter', { ...req.body, idempotency_key: idemKey(req) })));
  });
  r.post('/pk/entries/:id/exit', { preHandler: pAny, schema: { params: IdParam, body: z.object({ payment_type: Pay.optional(), discount: z.number().int().min(0).optional() }) } }, async (req) => {
    need(pDesk(req));
    if (req.body.discount) need(can(req, 'parking.manage'));
    return withTenant(db, ctxOf(req), (tx) => callFn(tx, 'pk_exit', { ...req.body, id: req.params.id }));
  });
  r.post('/pk/entries/:id/cancel', { preHandler: pm, schema: { params: IdParam } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query('SELECT pk_cancel($1) AS r', [req.params.id])).rows[0].r));
  r.get('/pk/history', { preHandler: pAny, schema: { querystring: z.object({ plate: z.string().trim().max(14).optional() }) } }, async (req) => {
    need(pDesk(req));
    const plate = req.query.plate?.toUpperCase().replace(/\s/g, '') || null;
    return withTenant(db, ctxOf(req), async (tx) => (await tx.query(
      `SELECT id, number, plate, status, entered_at, exited_at, minutes, amount, discount, subscribed, payment_type FROM pk_entries
       WHERE status <> 'in' AND ($1::text IS NULL OR plate LIKE '%' || $1 || '%') ORDER BY entered_at DESC LIMIT 100`, [plate])).rows);
  });
  r.get('/pk/subs', { preHandler: pAny }, async (req) => { need(pDesk(req)); return withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `SELECT s.id, s.plate, s.owner_name, s.phone, s.start_on, s.end_on, s.amount, s.payment_type,
            local_day(now(), tn.timezone) BETWEEN s.start_on AND s.end_on AS active, s.end_on - local_day(now(), tn.timezone) AS days_left
     FROM pk_subs s JOIN tenants tn ON tn.id = s.tenant_id
     WHERE s.cancelled_at IS NULL AND s.end_on >= local_day(now(), tn.timezone) - 30 ORDER BY s.end_on LIMIT 300`)).rows); });
  r.post('/pk/subs', { preHandler: pAny, schema: { body: PkSubCreate } }, async (req, reply) => {
    need(pDesk(req));
    if (req.body.amount !== undefined) need(can(req, 'parking.manage'));
    return reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'pk_sub_add', { ...req.body, idempotency_key: idemKey(req) })));
  });
  r.post('/pk/subs/:id/cancel', { preHandler: pm, schema: { params: IdParam } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query('SELECT pk_sub_cancel($1) AS r', [req.params.id])).rows[0].r));

  // ---------------------------------------------------------------- bog'cha
  // Boshqaruv (kindergarten.manage): guruhlar, bolalar, hisob. Kassir (kindergarten.pay): to'lov.
  // Tarbiyachi (kindergarten.teach): faqat o'z guruhi — davomat, pulsiz.
  const kAny = app.needsModule('kindergarten');
  const km = app.needsModule('kindergarten', 'kindergarten.manage');
  const kPay = (req: FastifyRequest) => can(req, 'kindergarten.pay') || can(req, 'kindergarten.manage');
  const kStaff = (req: FastifyRequest) => kPay(req) || can(req, 'kindergarten.teach');
  type Q = { query: (s: string, a?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> };
  const groupGuard = async (tx: Q, req: FastifyRequest, groupId: string) => {
    if (can(req, 'kindergarten.manage')) return;
    const own = (await tx.query('SELECT 1 FROM kg_groups WHERE id = $1 AND teacher_id = app_user_id()', [groupId])).rows[0];
    if (!own) throw new AppError(403, 'forbidden');
  };

  r.get('/kg/stats', { preHandler: kAny }, async (req) => { need(kPay(req)); return withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `WITH tz AS (SELECT local_day(now(), timezone) AS today FROM tenants WHERE id = app_tenant())
     SELECT (SELECT count(*)::int FROM kg_children WHERE left_on IS NULL) AS children,
            (SELECT count(*)::int FROM (SELECT id FROM kg_children WHERE left_on IS NULL AND kg_balance(id) > 0) x) AS debtors,
            (SELECT coalesce(sum(greatest(kg_balance(id), 0)), 0)::bigint FROM kg_children) AS debt,
            (SELECT coalesce(sum(p.amount), 0)::bigint FROM kg_payments p, tz WHERE p.cancelled_at IS NULL AND date_trunc('month', p.paid_on) = date_trunc('month', tz.today)) AS paid_month,
            (SELECT count(*)::int FROM kg_attendance a, tz WHERE a.day = tz.today AND a.present) AS present_today`)).rows[0]); });
  r.get('/kg/groups', { preHandler: kAny }, async (req) => { need(kStaff(req)); const mine = !can(req, 'kindergarten.manage') && !can(req, 'kindergarten.pay');
    return withTenant(db, ctxOf(req), async (tx) => (await tx.query(
      `SELECT g.id, g.name, g.teacher_id, u.name AS teacher_name, g.capacity, g.archived, ${mine ? '0::bigint AS price, 0::bigint AS meal_refund' : 'g.price, g.meal_refund'},
              (SELECT count(*)::int FROM kg_children c WHERE c.group_id = g.id AND c.left_on IS NULL) AS children
       FROM kg_groups g LEFT JOIN users u ON u.tenant_id = g.tenant_id AND u.id = g.teacher_id
       WHERE ($1::boolean = false OR g.teacher_id = app_user_id()) ORDER BY g.archived, g.name`, [mine])).rows); });
  r.post('/kg/groups', { preHandler: km, schema: { body: KgGroupSave.required({ name: true, price: true }) } }, async (req, reply) =>
    reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'kg_group_save', req.body))));
  r.patch('/kg/groups/:id', { preHandler: km, schema: { params: IdParam, body: KgGroupSave } }, async (req) =>
    withTenant(db, ctxOf(req), (tx) => callFn(tx, 'kg_group_save', { ...req.body, id: req.params.id })));
  r.get('/kg/teachers', { preHandler: km }, async (req) => withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `SELECT id, name FROM users WHERE status = 'active' AND role IN ('teacher', 'staff', 'manager', 'owner') ORDER BY role = 'owner', name`)).rows));
  // Bolalar: pulni ko'ra oladiganlarga — qarz bilan
  r.get('/kg/children', { preHandler: kAny, schema: { querystring: z.object({ group_id: Uuid.optional(), q: z.string().trim().max(80).optional(), debt: z.enum(['1']).optional(), left: z.enum(['1']).optional() }) } }, async (req) => {
    need(kPay(req));
    const { group_id, q, debt, left } = req.query;
    return withTenant(db, ctxOf(req), async (tx) => (await tx.query(
      `SELECT * FROM (
         SELECT c.id, c.name, c.birth_date, c.parent_name, c.parent_phone, c.group_id, g.name AS group_name, c.discount_pct, c.start_on, c.left_on, c.note, kg_balance(c.id) AS balance
         FROM kg_children c JOIN kg_groups g ON g.tenant_id = c.tenant_id AND g.id = c.group_id
         WHERE ($1::uuid IS NULL OR c.group_id = $1) AND ($2::text IS NULL OR c.name ILIKE '%' || $2 || '%' OR c.parent_name ILIKE '%' || $2 || '%' OR c.parent_phone LIKE '%' || $2 || '%')
           AND (CASE WHEN $3 THEN c.left_on IS NOT NULL ELSE c.left_on IS NULL END)) x
       WHERE (NOT $4 OR x.balance > 0) ORDER BY x.name LIMIT 500`, [group_id ?? null, q || null, !!left, !!debt])).rows);
  });
  r.post('/kg/children', { preHandler: km, schema: { body: KgChildSave.required({ name: true, parent_phone: true, group_id: true }) } }, async (req, reply) =>
    reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'kg_child_save', req.body))));
  r.patch('/kg/children/:id', { preHandler: km, schema: { params: IdParam, body: KgChildSave } }, async (req) =>
    withTenant(db, ctxOf(req), (tx) => callFn(tx, 'kg_child_save', { ...req.body, id: req.params.id })));
  // Bola kartasi: hisob, to'lovlar, oxirgi davomat
  r.get('/kg/children/:id', { preHandler: kAny, schema: { params: IdParam } }, async (req) => { need(kPay(req)); return withTenant(db, ctxOf(req), async (tx) => {
    const c = (await tx.query(`SELECT c.*, g.name AS group_name, kg_balance(c.id) AS balance FROM kg_children c JOIN kg_groups g ON g.tenant_id = c.tenant_id AND g.id = c.group_id WHERE c.id = $1`, [req.params.id])).rows[0];
    if (!c) throw new AppError(404, 'kg_child_not_found');
    const charges = (await tx.query('SELECT month, amount FROM kg_charges WHERE child_id = $1 ORDER BY month DESC LIMIT 24', [req.params.id])).rows;
    const payments = (await tx.query(`SELECT id, amount, payment_type, paid_on, note, cancelled_at IS NOT NULL AS cancelled FROM kg_payments WHERE child_id = $1 ORDER BY paid_on DESC, created_at DESC LIMIT 50`, [req.params.id])).rows;
    const absent = (await tx.query(`SELECT day, refund FROM kg_attendance WHERE child_id = $1 AND NOT present ORDER BY day DESC LIMIT 31`, [req.params.id])).rows;
    return { ...c, tenant_id: undefined, charges, payments, absent };
  }); });
  r.post('/kg/generate', { preHandler: km, schema: { body: z.object({ month: IsoDate }) } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query('SELECT kg_generate($1::date) AS r', [req.body.month])).rows[0].r));
  // Davomat jurnali: guruh va kun
  r.get('/kg/attendance', { preHandler: kAny, schema: { querystring: z.object({ group_id: Uuid, day: IsoDate }) } }, async (req) => {
    need(kStaff(req));
    return withTenant(db, ctxOf(req), async (tx) => {
      await groupGuard(tx as unknown as Q, req, req.query.group_id);
      return (await tx.query(
        `SELECT c.id, c.name, c.parent_phone, a.present FROM kg_children c
         LEFT JOIN kg_attendance a ON a.tenant_id = c.tenant_id AND a.child_id = c.id AND a.day = $2::date
         WHERE c.group_id = $1 AND c.start_on <= $2::date AND (c.left_on IS NULL OR c.left_on >= $2::date) ORDER BY c.name`, [req.query.group_id, req.query.day])).rows;
    });
  });
  r.post('/kg/attendance', { preHandler: kAny, schema: { body: z.object({ group_id: Uuid, day: IsoDate.optional(), marks: z.array(z.object({ child_id: Uuid, present: z.boolean() })).min(1).max(500) }) } }, async (req) => {
    need(kStaff(req));
    return withTenant(db, ctxOf(req), async (tx) => {
      await groupGuard(tx as unknown as Q, req, req.body.group_id);
      return callFn(tx, 'kg_attendance_mark', req.body);
    });
  });
  r.post('/kg/payments', { preHandler: kAny, schema: { body: z.object({ child_id: Uuid, amount: z.number().int().positive(), payment_type: Pay, paid_on: IsoDate.optional(), note: z.string().trim().max(200).optional() }) } }, async (req, reply) => {
    need(kPay(req));
    return reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'kg_pay', { ...req.body, idempotency_key: idemKey(req) })));
  });
  r.post('/kg/payments/:id/cancel', { preHandler: km, schema: { params: IdParam } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query('SELECT kg_pay_cancel($1) AS r', [req.params.id])).rows[0].r));
}
