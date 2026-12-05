import { timingSafeEqual, createHash } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { IsoDate, TenantCreate, Uuid, INDUSTRIES, ModuleId } from '@biznes/schemas';
import { invalidateModules } from '../lib/modules.js';
import { AppError } from '../lib/errors.js';
import { hashPin } from '../lib/pin.js';
import { fromDb } from '../lib/errors.js';

// Super-admin (Suxrobbek) — alohida kalit bilan. Keyingi bosqichda alohida admin ilovasi.
export async function adminRoutes(app: FastifyInstance) {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const { sysDb: db, config } = app.deps;

  const requireAdmin = async (req: FastifyRequest) => {
    const given = req.headers['x-admin-key'];
    if (!config.ADMIN_API_KEY || typeof given !== 'string') throw new AppError(403, 'forbidden');
    const a = createHash('sha256').update(given).digest();
    const b = createHash('sha256').update(config.ADMIN_API_KEY).digest();
    if (!timingSafeEqual(a, b)) throw new AppError(403, 'forbidden');
  };

  r.post('/tenants', {
    preHandler: requireAdmin,
    schema: { body: TenantCreate },
    config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
  }, async (req, reply) => {
    const { owner, industry, ...t } = req.body;
    // Soha shabloni: tanlangan sohaning modullari
    if (industry) t.modules = [...INDUSTRIES[industry].modules];
    const payload = { ...t, owner: { name: owner.name, phone: owner.phone, pin_hash: await hashPin(owner.pin) } };
    try {
      const { rows } = await db.query('SELECT admin_create_tenant($1::jsonb) AS r', [JSON.stringify(payload)]);
      return reply.status(201).send(rows[0].r);
    } catch (e) {
      throw fromDb(e);
    }
  });

  r.get('/tenants', { preHandler: requireAdmin }, async () =>
    (await db.query('SELECT admin_list_tenants() AS r')).rows[0].r);

  // Tarif, holat, modullar, obuna muddati (qo'lda to'lov, pilot, bloklash)
  r.patch('/tenants/:id', {
    preHandler: requireAdmin,
    schema: {
      params: z.object({ id: Uuid }),
      body: z.object({
        plan: z.enum(['pilot', 'start', 'biznes', 'pro']).optional(),
        status: z.enum(['active', 'readonly', 'blocked']).optional(),
        modules: z.array(ModuleId).min(1).optional(),
        subscription_until: IsoDate.nullable().optional(),
      }).refine((v) => Object.keys(v).length > 0, "Kamida bitta maydon o'zgarsin"),
    },
  }, async (req) => {
    try {
      const { rows } = await db.query('SELECT admin_update_tenant($1, $2::jsonb) AS r', [req.params.id, JSON.stringify(req.body)]);
      invalidateModules(req.params.id);
      return rows[0].r;
    } catch (e) {
      throw fromDb(e);
    }
  });
}
