import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  CrmActivityCreate, CrmContactSave, CrmContactUpdate, CrmOrderCreate, CrmOrderUpdate, CrmPaymentCreate, CrmStage, Uuid, Flag,
} from '@biznes/schemas';
import { callFn, withTenant, inSeq } from '../lib/db.js';
import { ctxOf, idemKey } from '../lib/ctx.js';
import { AppError } from '../lib/errors.js';

// CRM moduli (TZ 2.0, 2.1 va 3.5): mijozlar, buyurtmalar (Kanban), to'lovlar, muloqot, bugungi ishlar.
export async function crmRoutes(app: FastifyInstance) {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const { db } = app.deps;
  const IdParam = z.object({ id: Uuid });
  const read = app.needsModule('crm', 'crm.read');
  const write = app.needsModule('crm', 'crm.write');

  // ---- mijozlar (kontaktlar)
  r.get('/crm/contacts', {
    preHandler: read,
    schema: { querystring: z.object({
      q: z.string().trim().max(100).optional(),
      cursor: Uuid.optional(),
      limit: z.coerce.number().int().min(1).max(100).default(50),
    }) },
  }, async (req) => withTenant(db, ctxOf(req), async (tx) => {
    const { q, cursor, limit } = req.query;
    const rows = (await tx.query(
      `SELECT c.id, c.name, c.phone, c.company, c.source, c.note, c.owner_id, c.created_at,
              (SELECT count(*) FROM crm_orders o WHERE o.tenant_id = c.tenant_id AND o.contact_id = c.id
                 AND o.stage NOT IN ('won','lost'))::int AS open_orders
       FROM crm_contacts c
       WHERE ($1::text IS NULL OR lower(c.name) LIKE '%' || lower($1) || '%' OR c.phone LIKE '%' || $1 || '%'
              OR lower(c.company) LIKE '%' || lower($1) || '%')
         AND ($2::uuid IS NULL OR c.id < $2)
       ORDER BY c.id DESC LIMIT $3`, [q || null, cursor ?? null, limit + 1])).rows;
    return { items: rows.slice(0, limit), next_cursor: rows.length > limit ? rows[limit - 1].id : null };
  }));

  r.post('/crm/contacts', { preHandler: write, schema: { body: CrmContactSave } }, async (req, reply) =>
    reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'crm_save_contact', req.body))));

  r.patch('/crm/contacts/:id', { preHandler: write, schema: { params: IdParam, body: CrmContactUpdate } }, async (req) =>
    withTenant(db, ctxOf(req), (tx) => callFn(tx, 'crm_save_contact', { ...req.body, id: req.params.id })));

  // Mijoz kartasi: ma'lumot, buyurtmalar, muloqot tarixi
  r.get('/crm/contacts/:id', { preHandler: read, schema: { params: IdParam } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => {
      const c = (await tx.query('SELECT * FROM crm_contacts WHERE id = $1', [req.params.id])).rows[0];
      if (!c) throw new AppError(404, 'contact_not_found');
      const [orders, acts] = await inSeq([
        () => tx.query(`SELECT o.id, o.title, o.amount, o.stage, o.due_date, o.version, o.created_at,
                         coalesce((SELECT sum(amount) FROM crm_payments p WHERE p.tenant_id = o.tenant_id AND p.order_id = o.id), 0)::bigint AS paid
                  FROM crm_orders o WHERE o.contact_id = $1 ORDER BY o.created_at DESC LIMIT 100`, [req.params.id]),
        () => tx.query(`SELECT a.id, a.kind, a.text, a.due_at, a.done_at, a.order_id, a.created_at, u.name AS user_name
                  FROM crm_activities a LEFT JOIN users u ON u.tenant_id = a.tenant_id AND u.id = a.user_id
                  WHERE a.contact_id = $1 ORDER BY a.created_at DESC LIMIT 100`, [req.params.id]),
      ]);
      return { ...c, orders: orders.rows, activities: acts.rows };
    }));

  // ---- buyurtmalar (Kanban)
  // Ochiq bosqichlar to'liq; yutilgan/yo'qotilgan — oxirgi 30 kun (doska og'irlashmasin).
  r.get('/crm/orders', {
    preHandler: read,
    schema: { querystring: z.object({ stage: CrmStage.optional(), mine: Flag }) },
  }, async (req) => withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `SELECT o.id, o.contact_id, c.name AS contact, c.phone, o.title, o.amount,
            coalesce((SELECT sum(amount) FROM crm_payments p WHERE p.tenant_id = o.tenant_id AND p.order_id = o.id), 0)::bigint AS paid,
            o.stage, o.assignee_id, u.name AS assignee, o.due_date::text, o.version, o.updated_at
     FROM crm_orders o
     JOIN crm_contacts c ON c.tenant_id = o.tenant_id AND c.id = o.contact_id
     LEFT JOIN users u ON u.tenant_id = o.tenant_id AND u.id = o.assignee_id
     WHERE ($1::text IS NULL OR o.stage = $1)
       AND (NOT $2 OR o.assignee_id = app_user_id())
       AND (o.stage NOT IN ('won','lost') OR o.closed_at > now() - interval '30 days')
     ORDER BY o.due_date NULLS LAST, o.updated_at DESC LIMIT 500`,
    [req.query.stage ?? null, req.query.mine])).rows));

  r.post('/crm/orders', { preHandler: write, schema: { body: CrmOrderCreate } }, async (req, reply) => {
    const key = idemKey(req);
    const res = await withTenant(db, ctxOf(req), (tx) =>
      callFn<{ id: string; replayed?: boolean }>(tx, 'crm_create_order', { ...req.body, idempotency_key: key }));
    return reply.status(res.replayed ? 200 : 201).send(res);
  });

  r.patch('/crm/orders/:id', { preHandler: write, schema: { params: IdParam, body: CrmOrderUpdate } }, async (req) =>
    withTenant(db, ctxOf(req), (tx) => callFn(tx, 'crm_update_order', { ...req.body, id: req.params.id })));

  r.post('/crm/orders/:id/payments', { preHandler: write, schema: { params: IdParam, body: CrmPaymentCreate } },
    async (req, reply) => {
      const key = idemKey(req);
      const res = await withTenant(db, ctxOf(req), (tx) => callFn<{ id: string; replayed?: boolean }>(
        tx, 'crm_add_payment', { ...req.body, order_id: req.params.id, idempotency_key: key }));
      return reply.status(res.replayed ? 200 : 201).send(res);
    });

  // ---- muloqot va vazifalar
  r.post('/crm/activities', { preHandler: write, schema: { body: CrmActivityCreate } }, async (req, reply) =>
    reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'crm_add_activity', req.body))));

  r.post('/crm/activities/:id/done', { preHandler: write, schema: { params: IdParam } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) =>
      (await tx.query('SELECT crm_complete_activity($1) AS r', [req.params.id])).rows[0].r));

  // Bugungi ishlar. Menejer (crm_manager) — faqat o'ziniki; egasi/boshqaruvchi — hammasi yoki ?mine=1.
  r.get('/crm/today', {
    preHandler: read,
    schema: { querystring: z.object({ mine: Flag }) },
  }, async (req) => withTenant(db, ctxOf(req), async (tx) => {
    const onlyMine = req.query.mine || req.auth!.role === 'crm_manager';
    return (await tx.query('SELECT crm_today($1) AS r', [onlyMine ? req.auth!.sub : null])).rows[0].r;
  }));
}
