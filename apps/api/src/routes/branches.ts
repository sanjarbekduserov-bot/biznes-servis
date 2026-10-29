import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { Uuid } from '@biznes/schemas';
import { callFn, withTenant } from '../lib/db.js';
import { ctxOf, idemKey } from '../lib/ctx.js';

// Filiallar (TZ 2.3): ro'yxat, qo'shish/tahrirlash (egasi), foydalanuvchini biriktirish, filiallar orasida ko'chirish.
export async function branchRoutes(app: FastifyInstance) {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const { db } = app.deps;
  const IdParam = z.object({ id: Uuid });

  // Ro'yxat + joriy filial + foydalanuvchi biriktirilganmi (biriktirilgan bo'lsa tanlov ko'rsatilmaydi)
  r.get('/branches', { preHandler: app.authenticate }, async (req) => withTenant(db, ctxOf(req), async (tx) => {
    const items = (await tx.query(
      `SELECT b.id, b.name, b.address, b.is_main, b.archived,
              (SELECT count(*) FROM users u WHERE u.tenant_id = b.tenant_id AND u.branch_id = b.id)::int AS users
       FROM branches b ORDER BY b.archived, NOT b.is_main, b.name`)).rows;
    const me = (await tx.query(
      `SELECT current_branch() AS current, (SELECT branch_id FROM users WHERE id = app_user_id()) AS fixed`)).rows[0];
    return { items, current: me.current, fixed: me.fixed };
  }));

  const Save = z.object({ name: z.string().trim().min(1).max(80), address: z.string().trim().max(200).optional() });
  r.post('/branches', { preHandler: app.needs('tenant.manage'), schema: { body: Save } }, async (req, reply) =>
    reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'save_branch', req.body))));

  r.patch('/branches/:id', {
    preHandler: app.needs('tenant.manage'),
    schema: { params: IdParam, body: Save.partial().extend({ archived: z.boolean().optional() }) },
  }, async (req) => withTenant(db, ctxOf(req), (tx) => callFn(tx, 'save_branch', { ...req.body, id: req.params.id })));

  // Foydalanuvchi filiali: null — barcha filiallar
  r.put('/users/:id/branch', {
    preHandler: app.needs('user.manage'),
    schema: { params: IdParam, body: z.object({ branch_id: Uuid.nullable() }) },
  }, async (req) => withTenant(db, ctxOf(req), async (tx) =>
    (await tx.query('SELECT set_user_branch($1, $2) AS r', [req.params.id, req.body.branch_id])).rows[0].r));

  // Ko'chirish: joriy (yoki ko'rsatilgan) filialdan boshqasiga
  r.post('/transfers', {
    preHandler: app.needs('product.write'),
    schema: { body: z.object({
      from_branch: Uuid.optional(),
      to_branch: Uuid,
      items: z.array(z.object({ product_id: Uuid, qty: z.number().positive().max(1_000_000) })).min(1).max(500),
      note: z.string().max(300).optional(),
    }) },
  }, async (req, reply) => {
    const key = idemKey(req);
    const res = await withTenant(db, ctxOf(req), (tx) =>
      callFn<{ id: string; replayed?: boolean }>(tx, 'transfer_stock', { ...req.body, idempotency_key: key }));
    return reply.status(res.replayed ? 200 : 201).send(res);
  });
}
