import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { EduAttendance, EduEnroll, EduGroupSave, EduPayment, EduStudentSave, EduUnenroll, IsoDate, Uuid } from '@biznes/schemas';
import { callFn, withTenant, type Tx } from '../lib/db.js';
import { ctxOf, idemKey } from '../lib/ctx.js';
import { AppError } from '../lib/errors.js';

// O'quv markazi (020): guruhlar, o'quvchilar, davomat jurnali, oylik to'lov va qarz.
// O'qituvchi (education.teach) — faqat o'z guruhlari; kassir (education.payment) — o'quvchilar va to'lov; boshqaruv — hammasi.
export async function educationRoutes(app: FastifyInstance) {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const { db } = app.deps;
  const mod = app.needsModule('education');
  const manage = app.needsModule('education', 'education.manage');
  const IdParam = z.object({ id: Uuid });
  const perms = (req: FastifyRequest) => req.auth!.perms as string[];
  const anyOf = (req: FastifyRequest, ...p: string[]) => {
    if (!p.some((x) => perms(req).includes(x))) throw new AppError(403, 'forbidden', undefined, { need: p });
  };
  const own = (req: FastifyRequest) => !perms(req).includes('education.manage');
  // O'qituvchi boshqa guruhga kira olmasin
  const groupGuard = async (tx: Tx, req: FastifyRequest, gid: string) => {
    const g = (await tx.query('SELECT teacher_id FROM edu_groups WHERE id = $1', [gid])).rows[0];
    if (!g) throw new AppError(404, 'group_not_found');
    if (own(req) && !perms(req).includes('education.payment') && g.teacher_id !== req.auth!.sub) throw new AppError(403, 'forbidden');
  };

  r.get('/edu/stats', { preHandler: manage }, async (req) => withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `WITH s AS (SELECT id, edu_balance(id) AS bal FROM edu_students
                WHERE NOT archived OR EXISTS (SELECT 1 FROM edu_payments p WHERE p.student_id = edu_students.id AND p.cancelled_at IS NULL))
     SELECT (SELECT count(*)::int FROM edu_students st WHERE NOT archived
               AND EXISTS (SELECT 1 FROM edu_enrollments e WHERE e.student_id = st.id AND e.left_on IS NULL)) AS students,
            (SELECT count(*)::int FROM edu_groups WHERE NOT archived) AS groups,
            (SELECT coalesce(sum(amount), 0) FROM edu_payments
              WHERE cancelled_at IS NULL AND created_at >= date_trunc('month', edu_today())::timestamp AT TIME ZONE (SELECT timezone FROM tenants WHERE id = app_tenant())) AS paid_month,
            (SELECT coalesce(sum(amount), 0) FROM edu_payments WHERE cancelled_at IS NULL AND month = date_trunc('month', edu_today())::date) AS paid_for_month,
            (SELECT coalesce(sum(round(g.fee * (100 - e.discount_pct) / 100.0)), 0) FROM edu_enrollments e JOIN edu_groups g ON g.tenant_id = e.tenant_id AND g.id = e.group_id
              WHERE e.joined_on <= edu_today() AND (e.left_on IS NULL OR e.left_on >= date_trunc('month', edu_today())::date)) AS charged_month,
            (SELECT coalesce(sum(bal), 0) FROM s WHERE bal > 0) AS debt,
            (SELECT count(*)::int FROM s WHERE bal > 0) AS debtors`)).rows[0]));

  // Guruhlar: o'qituvchiga faqat o'zinikilar; bugun dars bormi
  r.get('/edu/groups', { preHandler: mod, schema: { querystring: z.object({ archived: z.enum(['1']).optional() }) } }, async (req) => {
    anyOf(req, 'education.teach', 'education.payment', 'education.manage');
    const teacherOnly = own(req) && !perms(req).includes('education.payment');
    return withTenant(db, ctxOf(req), async (tx) => (await tx.query(
      `SELECT g.id, g.name, g.subject, g.teacher_id, u.name AS teacher_name, g.fee, g.days, to_char(g.start_time, 'HH24:MI') AS start_time,
              g.room, g.archived, extract(isodow FROM edu_today())::int = ANY (g.days) AS today,
              (SELECT count(*)::int FROM edu_enrollments e WHERE e.tenant_id = g.tenant_id AND e.group_id = g.id AND e.left_on IS NULL) AS students
       FROM edu_groups g LEFT JOIN users u ON u.tenant_id = g.tenant_id AND u.id = g.teacher_id
       WHERE g.archived = $1 AND (NOT $2 OR g.teacher_id = app_user_id())
       ORDER BY g.start_time NULLS LAST, g.name LIMIT 100`, [req.query.archived === '1', teacherOnly])).rows);
  });
  r.post('/edu/groups', { preHandler: manage, schema: { body: EduGroupSave.extend({ name: z.string().trim().min(1).max(120) }) } }, async (req, reply) =>
    reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'edu_group_save', req.body))));
  r.patch('/edu/groups/:id', { preHandler: manage, schema: { params: IdParam, body: EduGroupSave } }, async (req) =>
    withTenant(db, ctxOf(req), (tx) => callFn(tx, 'edu_group_save', { ...req.body, id: req.params.id })));

  // Jurnal: o'sha kuni guruhda bo'lgan o'quvchilar va davomati; boshqaruv/kassirga — qarzi ham
  r.get('/edu/groups/:id/journal', {
    preHandler: mod, schema: { params: IdParam, querystring: z.object({ day: IsoDate.optional() }) },
  }, async (req) => {
    anyOf(req, 'education.teach', 'education.payment', 'education.manage');
    return withTenant(db, ctxOf(req), async (tx) => {
      await groupGuard(tx, req, req.params.id);
      const money = perms(req).includes('education.manage') || perms(req).includes('education.payment');
      return (await tx.query(
        `WITH d AS (SELECT coalesce($2::date, edu_today()) AS day)
         SELECT s.id AS student_id, s.name, s.phone, s.parent_phone, e.joined_on, e.discount_pct, a.status,
                CASE WHEN $3 THEN edu_balance(s.id) END AS balance,
                (SELECT count(*)::int FROM edu_attendance x WHERE x.tenant_id = e.tenant_id AND x.group_id = e.group_id AND x.student_id = s.id
                   AND x.status = 'absent' AND x.day >= (SELECT day FROM d) - 30) AS absent_30
         FROM edu_enrollments e CROSS JOIN d
         JOIN edu_students s ON s.tenant_id = e.tenant_id AND s.id = e.student_id
         LEFT JOIN edu_attendance a ON a.tenant_id = e.tenant_id AND a.group_id = e.group_id AND a.student_id = s.id AND a.day = d.day
         WHERE e.group_id = $1 AND e.joined_on <= d.day AND (e.left_on IS NULL OR e.left_on >= d.day)
         ORDER BY s.name LIMIT 100`, [req.params.id, req.query.day ?? null, money])).rows;
    });
  });
  r.post('/edu/groups/:id/attendance', { preHandler: mod, schema: { params: IdParam, body: EduAttendance } }, async (req) => {
    anyOf(req, 'education.teach', 'education.manage');
    return withTenant(db, ctxOf(req), async (tx) => {
      await groupGuard(tx, req, req.params.id);
      return callFn(tx, 'edu_attendance_mark', { ...req.body, group_id: req.params.id });
    });
  });
  r.post('/edu/groups/:id/enroll', { preHandler: manage, schema: { params: IdParam, body: EduEnroll } }, async (req) =>
    withTenant(db, ctxOf(req), (tx) => callFn(tx, 'edu_enroll', { ...req.body, group_id: req.params.id })));
  r.post('/edu/groups/:id/unenroll', { preHandler: manage, schema: { params: IdParam, body: EduUnenroll } }, async (req) =>
    withTenant(db, ctxOf(req), (tx) => callFn(tx, 'edu_unenroll', { ...req.body, group_id: req.params.id })));

  // O'quvchilar: qidiruv, qarzdorlar, guruh bo'yicha
  r.get('/edu/students', {
    preHandler: mod,
    schema: { querystring: z.object({ q: z.string().trim().max(60).optional(), debt: z.enum(['1']).optional(), group: Uuid.optional(), archived: z.enum(['1']).optional() }) },
  }, async (req) => {
    anyOf(req, 'education.payment', 'education.manage');
    const { q, debt, group, archived } = req.query;
    return withTenant(db, ctxOf(req), async (tx) => (await tx.query(
      `SELECT * FROM (
         SELECT s.id, s.name, s.phone, s.parent_name, s.parent_phone, s.note, s.archived, edu_balance(s.id) AS balance,
                coalesce((SELECT jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name, 'discount_pct', e.discount_pct) ORDER BY g.name)
                          FROM edu_enrollments e JOIN edu_groups g ON g.tenant_id = e.tenant_id AND g.id = e.group_id
                          WHERE e.tenant_id = s.tenant_id AND e.student_id = s.id AND e.left_on IS NULL), '[]'::jsonb) AS groups
         FROM edu_students s
         WHERE s.archived = $4
           AND ($1::text IS NULL OR s.name ILIKE '%' || $1 || '%' OR s.phone LIKE '%' || $1 || '%' OR s.parent_phone LIKE '%' || $1 || '%')
           AND ($3::uuid IS NULL OR EXISTS (SELECT 1 FROM edu_enrollments e WHERE e.tenant_id = s.tenant_id AND e.student_id = s.id AND e.group_id = $3 AND e.left_on IS NULL))
       ) x WHERE NOT $2 OR balance > 0
       ORDER BY CASE WHEN $2 THEN -balance ELSE 0 END, name LIMIT 100`,
      [q || null, debt === '1', group ?? null, archived === '1'])).rows);
  });
  r.get('/edu/students/:id', { preHandler: mod, schema: { params: IdParam } }, async (req) => {
    anyOf(req, 'education.payment', 'education.manage');
    return withTenant(db, ctxOf(req), async (tx) => {
      const s = (await tx.query(
        `SELECT s.id, s.name, s.phone, s.parent_name, s.parent_phone, s.note, s.archived, edu_balance(s.id) AS balance,
                edu_charged(s.id, edu_today()) AS charged,
                coalesce((SELECT jsonb_agg(jsonb_build_object('group_id', g.id, 'name', g.name, 'fee', g.fee, 'discount_pct', e.discount_pct,
                            'joined_on', e.joined_on, 'left_on', e.left_on,
                            'present', (SELECT count(*) FROM edu_attendance a WHERE a.tenant_id = e.tenant_id AND a.group_id = g.id AND a.student_id = s.id AND a.status <> 'absent'),
                            'absent', (SELECT count(*) FROM edu_attendance a WHERE a.tenant_id = e.tenant_id AND a.group_id = g.id AND a.student_id = s.id AND a.status = 'absent'))
                          ORDER BY e.left_on NULLS FIRST, g.name)
                          FROM edu_enrollments e JOIN edu_groups g ON g.tenant_id = e.tenant_id AND g.id = e.group_id
                          WHERE e.tenant_id = s.tenant_id AND e.student_id = s.id), '[]'::jsonb) AS enrollments,
                coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'month', p.month, 'amount', p.amount, 'payment_type', p.payment_type,
                            'note', p.note, 'created_at', p.created_at, 'cancelled', p.cancelled_at IS NOT NULL, 'group_name', g.name) ORDER BY p.created_at DESC)
                          FROM (SELECT * FROM edu_payments WHERE tenant_id = s.tenant_id AND student_id = s.id ORDER BY created_at DESC LIMIT 50) p
                          LEFT JOIN edu_groups g ON g.tenant_id = p.tenant_id AND g.id = p.group_id), '[]'::jsonb) AS payments
         FROM edu_students s WHERE s.id = $1`, [req.params.id])).rows[0];
      if (!s) throw new AppError(404, 'student_not_found');
      return s;
    });
  });
  r.post('/edu/students', { preHandler: manage, schema: { body: EduStudentSave.extend({ name: z.string().trim().min(1).max(120) }) } }, async (req, reply) =>
    reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'edu_student_save', req.body))));
  r.patch('/edu/students/:id', { preHandler: manage, schema: { params: IdParam, body: EduStudentSave.omit({ group_id: true, discount_pct: true }) } }, async (req) =>
    withTenant(db, ctxOf(req), (tx) => callFn(tx, 'edu_student_save', { ...req.body, id: req.params.id })));

  // To'lov (ikki marta bosilsa — bitta): kassir yoki boshqaruv; bekor qilish — faqat boshqaruv
  r.post('/edu/payments', { preHandler: mod, schema: { body: EduPayment } }, async (req, reply) => {
    anyOf(req, 'education.payment', 'education.manage');
    const key = idemKey(req);
    return reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'edu_payment_create', { ...req.body, idempotency_key: key })));
  });
  r.post('/edu/payments/:id/cancel', { preHandler: manage, schema: { params: IdParam } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query('SELECT edu_payment_cancel($1) AS r', [req.params.id])).rows[0].r));
  // Oxirgi to'lovlar (kassa uchun)
  r.get('/edu/payments', { preHandler: mod }, async (req) => {
    anyOf(req, 'education.payment', 'education.manage');
    return withTenant(db, ctxOf(req), async (tx) => (await tx.query(
      `SELECT p.id, p.month, p.amount, p.payment_type, p.note, p.created_at, p.cancelled_at IS NOT NULL AS cancelled,
              s.id AS student_id, s.name AS student_name, g.name AS group_name, u.name AS user_name
       FROM edu_payments p JOIN edu_students s ON s.tenant_id = p.tenant_id AND s.id = p.student_id
       LEFT JOIN edu_groups g ON g.tenant_id = p.tenant_id AND g.id = p.group_id
       JOIN users u ON u.tenant_id = p.tenant_id AND u.id = p.user_id
       WHERE NOT branch_scoped() OR p.branch_id = current_branch()
       ORDER BY p.created_at DESC LIMIT 100`)).rows);
  });
}
