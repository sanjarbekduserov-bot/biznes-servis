import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { SettingsUpdate, UserCreate, UserUpdate } from '@biznes/schemas';
import { callFn, withTenant } from '../lib/db.js';
import { ctxOf } from '../lib/ctx.js';
import { hashPin } from '../lib/pin.js';

// Foydalanuvchilar, qurilmalar va do'kon sozlamalari (TZ 2.2, 6.2).
export async function userRoutes(app: FastifyInstance) {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const { db } = app.deps;
  const IdParam = z.object({ id: z.string().uuid() });

  r.get('/users', { preHandler: app.needs('user.manage') }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query(
      `SELECT u.id, u.name, u.phone, u.role, u.status, u.created_at, u.branch_id,
              (u.locked_until > now()) AS locked,
              (SELECT max(last_seen_at) FROM devices d WHERE d.tenant_id = u.tenant_id AND d.user_id = u.id) AS last_seen
       FROM users u ORDER BY u.role, u.name`)).rows));

  r.post('/users', {
    preHandler: app.needs('user.manage'),
    schema: { body: UserCreate },
  }, async (req, reply) => {
    const { pin, ...rest } = req.body;
    const res = await withTenant(db, ctxOf(req), async (tx) =>
      callFn<{ id: string }>(tx, 'create_user', { ...rest, pin_hash: await hashPin(pin) }));
    return reply.status(201).send(res);
  });

  r.patch('/users/:id', {
    preHandler: app.needs('user.manage'),
    schema: { params: IdParam, body: UserUpdate },
  }, async (req) => {
    const { pin, ...rest } = req.body;
    const payload = { ...rest, id: req.params.id, ...(pin ? { pin_hash: await hashPin(pin) } : {}) };
    return withTenant(db, ctxOf(req), (tx) => callFn<{ id: string }>(tx, 'update_user', payload));
  });

  r.get('/devices', {
    preHandler: app.needs('user.manage'),
    schema: { querystring: z.object({ pending: z.enum(['1', 'true']).optional() }) },
  }, async (req) => withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `SELECT d.id, d.name, d.approved, d.created_at, d.last_seen_at, u.id AS user_id, u.name AS user_name, u.role
     FROM devices d JOIN users u ON u.tenant_id = d.tenant_id AND u.id = d.user_id
     WHERE NOT $1::boolean OR (NOT d.approved AND d.approved_at IS NULL)
     ORDER BY d.created_at DESC LIMIT 200`, [!!req.query.pending])).rows));

  r.post('/devices/:id/approve', { preHandler: app.needs('user.manage'), schema: { params: IdParam } },
    async (req) => {
      await withTenant(db, ctxOf(req), (tx) => tx.query('SELECT decide_device($1, true)', [req.params.id]));
      return { ok: true };
    });

  r.post('/devices/:id/reject', { preHandler: app.needs('user.manage'), schema: { params: IdParam } },
    async (req) => {
      await withTenant(db, ctxOf(req), (tx) => tx.query('SELECT decide_device($1, false)', [req.params.id]));
      return { ok: true };
    });

  r.get('/settings', { preHandler: app.authenticate }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query(
      'SELECT name, slug, plan, status, timezone, modules, subscription_until, settings FROM tenants')).rows[0]));

  r.patch('/settings', {
    preHandler: app.needs('tenant.manage'),
    schema: { body: SettingsUpdate },
  }, async (req) => withTenant(db, ctxOf(req), (tx) => callFn(tx, 'update_tenant_settings', req.body)));

  // Boshlang'ich yo'riqnoma (057): qaysi qadamlar bajarilgan (ma'lumotdan), lavhani yashirish
  r.get('/onboarding', { preHandler: app.needs('tenant.manage') }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query('SELECT onboarding_status() AS r')).rows[0].r));

  r.post('/onboarding/hide', {
    preHandler: app.needs('tenant.manage'),
    schema: { body: z.object({ hidden: z.boolean() }) },
  }, async (req) => withTenant(db, ctxOf(req), async (tx) => (await tx.query('SELECT onboarding_hide($1) AS r', [req.body.hidden])).rows[0].r));

  // Matnli sozlamalar (056): qarz eslatmasi shabloni, to'lov kartasi, aloqa telefoni
  r.put('/settings/texts', {
    preHandler: app.needs('tenant.manage'),
    schema: { body: z.object({ debt_template: z.string().max(600).optional(), pay_card: z.string().max(23).optional(),
      contact_phone: z.string().max(13).optional() }) },
  }, async (req) => withTenant(db, ctxOf(req), (tx) => callFn(tx, 'update_tenant_texts', req.body)));

  r.get('/audit', {
    preHandler: app.needs('audit.read'),
    schema: { querystring: z.object({ before: z.string().datetime({ offset: true }).optional() }) },
  }, async (req) => withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `SELECT a.at, a.action, a.entity, a.entity_id, a.data, u.name AS user_name
     FROM audit_log a LEFT JOIN users u ON u.tenant_id = a.tenant_id AND u.id = a.user_id
     WHERE ($1::timestamptz IS NULL OR a.at < $1) ORDER BY a.at DESC LIMIT 100`,
    [req.query.before ?? null])).rows));
}
