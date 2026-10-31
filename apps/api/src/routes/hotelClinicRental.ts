import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { ClBook, ClPatientSave, ClServiceSave, HbBook, HbRoomSave, IsoDate, RtLeaseCreate, RtRenterSave, RtUnitSave, Uuid } from '@biznes/schemas';
import { callFn, withTenant } from '../lib/db.js';
import { ctxOf, idemKey } from '../lib/ctx.js';
import { AppError } from '../lib/errors.js';

// Mehmonxona (035), klinika (036), ijara (037).
export async function hotelClinicRentalRoutes(app: FastifyInstance) {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const { db } = app.deps;
  const IdParam = z.object({ id: Uuid });
  const perms = (req: FastifyRequest) => req.auth!.perms as string[];
  const Pay = z.object({ amount: z.number().int().positive().max(1_000_000_000_000).optional(), payment_type: z.enum(['naqd', 'karta', 'click_payme']) });

  // ---------------------------------------------------------------- mehmonxona
  const hDesk = app.needsModule('hotel', 'hotel.desk');
  const hManage = app.needsModule('hotel', 'hotel.manage');
  r.get('/hb/stats', { preHandler: hDesk }, async (req) => withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `SELECT (SELECT count(*)::int FROM hb_rooms WHERE NOT archived) AS rooms,
            (SELECT count(*)::int FROM hb_bookings WHERE status = 'checked_in') AS occupied,
            (SELECT count(*)::int FROM hb_bookings WHERE status = 'booked' AND check_in = hb_today()) AS arrivals,
            (SELECT count(*)::int FROM hb_bookings WHERE status = 'checked_in' AND check_out <= hb_today()) AS departures,
            (SELECT count(*)::int FROM hb_rooms WHERE state = 'dirty' AND NOT archived) AS dirty,
            (SELECT coalesce(sum(amount), 0) FROM hb_payments WHERE cancelled_at IS NULL AND created_at >= date_trunc('month', now())) AS revenue_month`)).rows[0]));
  r.get('/hb/rooms', { preHandler: hDesk }, async (req) => withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `SELECT r.id, r.number, r.kind, r.beds, r.price, r.state, r.archived,
            (SELECT b.guest_name FROM hb_bookings b WHERE b.room_id = r.id AND b.status = 'checked_in' LIMIT 1) AS guest
     FROM hb_rooms r ORDER BY r.archived, length(r.number), r.number`)).rows));
  r.post('/hb/rooms', { preHandler: hManage, schema: { body: HbRoomSave.required({ number: true, price: true }) } }, async (req, reply) =>
    reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'hb_room_save', req.body))));
  r.patch('/hb/rooms/:id', { preHandler: hDesk, schema: { params: IdParam, body: HbRoomSave } }, async (req) => {
    // Qabul faqat tozalik holatini o'zgartiradi; qolgani — boshqaruv
    const onlyState = Object.keys(req.body).every((k) => k === 'state');
    if (!onlyState && !perms(req).includes('hotel.manage')) throw new AppError(403, 'forbidden');
    return withTenant(db, ctxOf(req), (tx) => callFn(tx, 'hb_room_save', { ...req.body, id: req.params.id }));
  });
  // Bandlik taxtasi: xonalar × kunlar
  r.get('/hb/board', { preHandler: hDesk, schema: { querystring: z.object({ from: IsoDate, days: z.coerce.number().int().min(1).max(62).default(14) }) } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query(
      `SELECT b.id, b.number, b.room_id, b.guest_name, b.check_in, b.check_out, b.status, b.total, hb_paid(b.id) AS paid
       FROM hb_bookings b WHERE b.status IN ('booked', 'checked_in', 'checked_out') AND b.check_in < $1::date + $2::int AND b.check_out > $1::date
       ORDER BY b.check_in`, [req.query.from, req.query.days])).rows));
  r.get('/hb/bookings', { preHandler: hDesk, schema: { querystring: z.object({ q: z.string().trim().max(60).optional() }) } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query(
      `SELECT b.id, b.number, b.guest_name, b.guest_phone, b.check_in, b.check_out, b.nights, b.status, b.total, hb_paid(b.id) AS paid, r.number AS room
       FROM hb_bookings b JOIN hb_rooms r ON r.tenant_id = b.tenant_id AND r.id = b.room_id
       WHERE ($1::text IS NULL OR b.guest_name ILIKE '%' || $1 || '%' OR b.guest_phone LIKE '%' || $1 || '%' OR b.number::text = $1)
       ORDER BY b.status IN ('checked_out', 'cancelled'), b.check_in DESC LIMIT 200`, [req.query.q || null])).rows));
  r.get('/hb/bookings/:id', { preHandler: hDesk, schema: { params: IdParam } }, async (req) => withTenant(db, ctxOf(req), async (tx) => {
    const b = (await tx.query(`SELECT b.*, hb_paid(b.id) AS paid, r.number AS room, r.kind AS room_kind FROM hb_bookings b
      JOIN hb_rooms r ON r.tenant_id = b.tenant_id AND r.id = b.room_id WHERE b.id = $1`, [req.params.id])).rows[0];
    if (!b) throw new AppError(404, 'booking_not_found');
    const payments = (await tx.query('SELECT id, amount, payment_type, created_at, cancelled_at IS NOT NULL AS cancelled FROM hb_payments WHERE booking_id = $1 ORDER BY created_at', [req.params.id])).rows;
    return { ...b, payments };
  }));
  r.post('/hb/bookings', { preHandler: hDesk, schema: { body: HbBook } }, async (req, reply) =>
    reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'hb_book', req.body))));
  r.put('/hb/bookings/:id', { preHandler: hDesk, schema: { params: IdParam, body: HbBook } }, async (req) =>
    withTenant(db, ctxOf(req), (tx) => callFn(tx, 'hb_book', { ...req.body, id: req.params.id })));
  r.post('/hb/bookings/:id/status', { preHandler: hDesk, schema: { params: IdParam, body: z.object({ status: z.enum(['checked_in', 'checked_out', 'cancelled']), force: z.boolean().optional() }) } }, async (req) =>
    withTenant(db, ctxOf(req), (tx) => callFn(tx, 'hb_status', { ...req.body, id: req.params.id })));
  r.post('/hb/bookings/:id/payments', { preHandler: hDesk, schema: { params: IdParam, body: Pay.required({ amount: true }) } }, async (req, reply) => {
    const key = idemKey(req);
    return reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'hb_pay', { ...req.body, booking_id: req.params.id, idempotency_key: key })));
  });
  r.post('/hb/payments/:id/cancel', { preHandler: hManage, schema: { params: IdParam } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query('SELECT hb_pay_cancel($1) AS r', [req.params.id])).rows[0].r));

  // ---------------------------------------------------------------- klinika
  // Qabulxona (clinic.desk): bemor, navbat, to'lov; shifokor (clinic.doctor): o'z qabullari, tibbiy yozuv; boshqaruv — hammasi.
  const cAny = app.needsModule('clinic');
  const can = (req: FastifyRequest, p: string) => perms(req).includes(p);
  const desk = (req: FastifyRequest) => can(req, 'clinic.desk') || can(req, 'clinic.manage');
  const medical = (req: FastifyRequest) => can(req, 'clinic.doctor') || can(req, 'clinic.manage');
  const need = (ok: boolean) => { if (!ok) throw new AppError(403, 'forbidden'); };
  r.get('/cl/stats', { preHandler: cAny }, async (req) => { need(desk(req) || medical(req)); return withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `WITH d AS (SELECT (local_day(now(), timezone)::timestamp AT TIME ZONE timezone) AS a FROM tenants)
     SELECT (SELECT count(*)::int FROM cl_appointments, d WHERE start_at >= d.a AND start_at < d.a + interval '1 day' AND status <> 'cancelled'
               AND ($1 OR doctor_id = app_user_id())) AS today,
            (SELECT count(*)::int FROM cl_appointments, d WHERE start_at >= d.a AND start_at < d.a + interval '1 day' AND status = 'arrived'
               AND ($1 OR doctor_id = app_user_id())) AS waiting,
            (SELECT count(*)::int FROM cl_patients) AS patients,
            (SELECT coalesce(sum(amount), 0) FROM cl_payments WHERE cancelled_at IS NULL AND created_at >= date_trunc('month', now())) AS revenue_month`,
    [desk(req)])).rows[0]); });
  r.get('/cl/services', { preHandler: cAny }, async (req) => withTenant(db, ctxOf(req), async (tx) =>
    (await tx.query('SELECT id, name, price, duration_min, archived FROM cl_services ORDER BY archived, name')).rows));
  r.post('/cl/services', { preHandler: app.needsModule('clinic', 'clinic.manage'), schema: { body: ClServiceSave.required({ name: true, price: true }) } }, async (req, reply) =>
    reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'cl_service_save', req.body))));
  r.patch('/cl/services/:id', { preHandler: app.needsModule('clinic', 'clinic.manage'), schema: { params: IdParam, body: ClServiceSave } }, async (req) =>
    withTenant(db, ctxOf(req), (tx) => callFn(tx, 'cl_service_save', { ...req.body, id: req.params.id })));
  r.get('/cl/doctors', { preHandler: cAny }, async (req) => withTenant(db, ctxOf(req), async (tx) =>
    (await tx.query(`SELECT id, name, role FROM users WHERE status = 'active' AND role IN ('doctor', 'owner', 'manager') ORDER BY role <> 'doctor', name`)).rows));
  r.get('/cl/patients', { preHandler: cAny, schema: { querystring: z.object({ q: z.string().trim().max(60).optional() }) } }, async (req) => {
    need(desk(req) || medical(req));
    return withTenant(db, ctxOf(req), async (tx) => (await tx.query(
      `SELECT p.id, p.number, p.name, p.phone, p.birth_date, p.gender, (SELECT max(a.start_at) FROM cl_appointments a WHERE a.patient_id = p.id AND a.status = 'done') AS last_visit
       FROM cl_patients p WHERE $1::text IS NULL OR p.name ILIKE '%' || $1 || '%' OR p.phone LIKE '%' || $1 || '%' OR p.number::text = $1
       ORDER BY p.created_at DESC LIMIT 200`, [req.query.q || null])).rows);
  });
  r.get('/cl/patients/:id', { preHandler: cAny, schema: { params: IdParam } }, async (req) => {
    need(desk(req) || medical(req));
    return withTenant(db, ctxOf(req), async (tx) => {
      const p = (await tx.query('SELECT * FROM cl_patients WHERE id = $1', [req.params.id])).rows[0];
      if (!p) throw new AppError(404, 'patient_not_found');
      const med = medical(req);
      const visits = (await tx.query(
        `SELECT a.id, a.start_at, a.status, s.name AS service, u.name AS doctor, a.price, cl_paid(a.id) AS paid,
                CASE WHEN $2 THEN a.complaint END AS complaint, CASE WHEN $2 THEN a.diagnosis END AS diagnosis, CASE WHEN $2 THEN a.prescription END AS prescription
         FROM cl_appointments a JOIN cl_services s ON s.tenant_id = a.tenant_id AND s.id = a.service_id JOIN users u ON u.tenant_id = a.tenant_id AND u.id = a.doctor_id
         WHERE a.patient_id = $1 ORDER BY a.start_at DESC LIMIT 100`, [req.params.id, med])).rows;
      return { ...p, note: med || desk(req) ? p.note : '', visits };
    });
  });
  r.post('/cl/patients', { preHandler: cAny, schema: { body: ClPatientSave.required({ name: true }) } }, async (req, reply) => {
    need(desk(req));
    return reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'cl_patient_save', req.body)));
  });
  r.patch('/cl/patients/:id', { preHandler: cAny, schema: { params: IdParam, body: ClPatientSave } }, async (req) => {
    need(desk(req) || medical(req));
    return withTenant(db, ctxOf(req), (tx) => callFn(tx, 'cl_patient_save', { ...req.body, id: req.params.id }));
  });
  r.get('/cl/appointments', { preHandler: cAny, schema: { querystring: z.object({ day: IsoDate, doctor_id: Uuid.optional() }) } }, async (req) => {
    need(desk(req) || medical(req));
    const onlyMine = !desk(req) && !can(req, 'clinic.manage');
    return withTenant(db, ctxOf(req), async (tx) => (await tx.query(
      `WITH d AS (SELECT ($1::date::timestamp AT TIME ZONE timezone) AS a FROM tenants)
       SELECT a.id, a.start_at, a.end_at, a.status, a.price, cl_paid(a.id) AS paid, a.patient_id, p.name AS patient, p.number AS patient_number, p.phone,
              a.doctor_id, u.name AS doctor, a.service_id, s.name AS service
       FROM cl_appointments a, d, cl_patients p, users u, cl_services s
       WHERE a.start_at >= d.a AND a.start_at < d.a + interval '1 day' AND p.tenant_id = a.tenant_id AND p.id = a.patient_id
         AND u.tenant_id = a.tenant_id AND u.id = a.doctor_id AND s.tenant_id = a.tenant_id AND s.id = a.service_id
         AND ($2::uuid IS NULL OR a.doctor_id = $2) AND (NOT $3 OR a.doctor_id = app_user_id())
       ORDER BY a.start_at LIMIT 500`, [req.query.day, req.query.doctor_id ?? null, onlyMine])).rows);
  });
  r.post('/cl/appointments', { preHandler: cAny, schema: { body: ClBook } }, async (req, reply) => {
    need(desk(req));
    return reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'cl_book', req.body)));
  });
  r.put('/cl/appointments/:id', { preHandler: cAny, schema: { params: IdParam, body: ClBook } }, async (req) => {
    need(desk(req));
    return withTenant(db, ctxOf(req), (tx) => callFn(tx, 'cl_book', { ...req.body, id: req.params.id }));
  });
  r.post('/cl/appointments/:id/status', { preHandler: cAny, schema: { params: IdParam, body: z.object({
    status: z.enum(['arrived', 'done', 'no_show', 'cancelled']), complaint: z.string().max(2000).optional(), diagnosis: z.string().max(2000).optional(), prescription: z.string().max(4000).optional(),
  }) } }, async (req) => withTenant(db, ctxOf(req), async (tx) => {
    const a = (await tx.query('SELECT doctor_id = app_user_id() AS mine FROM cl_appointments WHERE id = $1', [req.params.id])).rows[0];
    if (!a) throw new AppError(404, 'appointment_not_found');
    const writesRecord = req.body.status === 'done' || req.body.complaint !== undefined || req.body.diagnosis !== undefined || req.body.prescription !== undefined;
    // Tibbiy yozuv — faqat o'z bemoriga shifokor yoki boshqaruv; kelgan/kelmagan/bekor — qabulxona
    if (writesRecord) need(can(req, 'clinic.manage') || (can(req, 'clinic.doctor') && a.mine));
    else need(desk(req) || (can(req, 'clinic.doctor') && a.mine));
    return callFn(tx, 'cl_status', { ...req.body, id: req.params.id });
  }));
  r.post('/cl/appointments/:id/payments', { preHandler: cAny, schema: { params: IdParam, body: Pay } }, async (req, reply) => {
    need(desk(req));
    const key = idemKey(req);
    return reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'cl_pay', { ...req.body, appointment_id: req.params.id, idempotency_key: key })));
  });

  // ---------------------------------------------------------------- ijara
  const rm = app.needsModule('rental', 'rental.manage');
  r.get('/rt/stats', { preHandler: rm }, async (req) => withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `SELECT (SELECT count(*)::int FROM rt_units WHERE NOT archived) AS units,
            (SELECT count(DISTINCT unit_id)::int FROM rt_leases WHERE status = 'active' AND start_on <= rt_today() AND (end_on IS NULL OR end_on >= rt_today())) AS occupied,
            (SELECT coalesce(sum(rent), 0) FROM rt_leases WHERE status = 'active') AS monthly,
            (SELECT coalesce(sum(greatest((rt_balance(id)->>'debt')::bigint, 0)), 0) FROM rt_leases) AS debt,
            (SELECT coalesce(sum(amount), 0) FROM rt_payments WHERE cancelled_at IS NULL AND paid_on >= date_trunc('month', rt_today())::date) AS paid_month`)).rows[0]));
  r.get('/rt/units', { preHandler: rm }, async (req) => withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `SELECT u.id, u.name, u.kind, u.area::float8 AS area, u.rent, u.archived, l.id AS lease_id, rn.name AS renter, l.rent AS lease_rent, l.end_on
     FROM rt_units u LEFT JOIN rt_leases l ON l.tenant_id = u.tenant_id AND l.unit_id = u.id AND l.status = 'active'
     LEFT JOIN rt_renters rn ON rn.tenant_id = l.tenant_id AND rn.id = l.renter_id ORDER BY u.archived, u.name`)).rows));
  r.post('/rt/units', { preHandler: rm, schema: { body: RtUnitSave.required({ name: true }) } }, async (req, reply) =>
    reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'rt_unit_save', req.body))));
  r.patch('/rt/units/:id', { preHandler: rm, schema: { params: IdParam, body: RtUnitSave } }, async (req) =>
    withTenant(db, ctxOf(req), (tx) => callFn(tx, 'rt_unit_save', { ...req.body, id: req.params.id })));
  r.get('/rt/renters', { preHandler: rm }, async (req) => withTenant(db, ctxOf(req), async (tx) =>
    (await tx.query('SELECT id, name, phone, inn, note FROM rt_renters ORDER BY name')).rows));
  r.post('/rt/renters', { preHandler: rm, schema: { body: RtRenterSave.required({ name: true }) } }, async (req, reply) =>
    reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'rt_renter_save', req.body))));
  r.get('/rt/leases', { preHandler: rm, schema: { querystring: z.object({ ended: z.enum(['1']).optional() }) } }, async (req) => withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `SELECT l.id, l.number, l.start_on, l.end_on, l.rent, l.deposit, l.due_day, l.status, u.name AS unit, rn.name AS renter, rn.phone, rt_balance(l.id) AS balance,
            (rt_balance(l.id)->>'debt')::bigint > 0 AND extract(day FROM rt_today()) > l.due_day AS overdue
     FROM rt_leases l JOIN rt_units u ON u.tenant_id = l.tenant_id AND u.id = l.unit_id JOIN rt_renters rn ON rn.tenant_id = l.tenant_id AND rn.id = l.renter_id
     WHERE (l.status = 'ended') = $1 ORDER BY overdue DESC, u.name LIMIT 500`, [req.query.ended === '1'])).rows));
  r.get('/rt/leases/:id', { preHandler: rm, schema: { params: IdParam } }, async (req) => withTenant(db, ctxOf(req), async (tx) => {
    const l = (await tx.query(`SELECT l.*, u.name AS unit, rn.name AS renter, rn.phone, rn.inn, rt_balance(l.id) AS balance FROM rt_leases l
      JOIN rt_units u ON u.tenant_id = l.tenant_id AND u.id = l.unit_id JOIN rt_renters rn ON rn.tenant_id = l.tenant_id AND rn.id = l.renter_id WHERE l.id = $1`, [req.params.id])).rows[0];
    if (!l) throw new AppError(404, 'lease_not_found');
    const charges = (await tx.query('SELECT month, amount FROM rt_charges WHERE lease_id = $1 ORDER BY month DESC LIMIT 36', [req.params.id])).rows;
    const payments = (await tx.query('SELECT id, amount, payment_type, paid_on, note, cancelled_at IS NOT NULL AS cancelled FROM rt_payments WHERE lease_id = $1 ORDER BY paid_on DESC, created_at DESC LIMIT 100', [req.params.id])).rows;
    return { ...l, charges, payments };
  }));
  r.post('/rt/leases', { preHandler: rm, schema: { body: RtLeaseCreate } }, async (req, reply) =>
    reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'rt_lease_create', req.body))));
  r.post('/rt/leases/:id/end', { preHandler: rm, schema: { params: IdParam, body: z.object({ end_on: IsoDate }) } }, async (req) =>
    withTenant(db, ctxOf(req), (tx) => callFn(tx, 'rt_lease_end', { ...req.body, id: req.params.id })));
  r.post('/rt/generate', { preHandler: rm, schema: { body: z.object({ month: IsoDate }) } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query('SELECT rt_generate($1) AS r', [req.body.month])).rows[0].r));
  r.post('/rt/leases/:id/payments', { preHandler: rm, schema: { params: IdParam, body: z.object({
    amount: z.number().int().positive().max(1_000_000_000_000), payment_type: z.enum(['naqd', 'karta', 'click_payme', 'otkazma']), paid_on: IsoDate.optional(), note: z.string().trim().max(200).optional(),
  }) } }, async (req, reply) => {
    const key = idemKey(req);
    return reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'rt_pay', { ...req.body, lease_id: req.params.id, idempotency_key: key })));
  });
  r.post('/rt/payments/:id/cancel', { preHandler: rm, schema: { params: IdParam } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query('SELECT rt_pay_cancel($1) AS r', [req.params.id])).rows[0].r));
}
