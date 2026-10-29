import { timingSafeEqual, createHash } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { TenantCreate } from '@biznes/schemas';
import { AppError } from '../lib/errors.js';
import { hashPin } from '../lib/pin.js';
import { fromDb } from '../lib/errors.js';

// Super-admin (Suxrobbek) — alohida kalit bilan. Keyingi bosqichda alohida admin ilovasi.
export async function adminRoutes(app: FastifyInstance) {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const { db, config } = app.deps;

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
    const { owner, ...t } = req.body;
    const payload = { ...t, owner: { name: owner.name, phone: owner.phone, pin_hash: await hashPin(owner.pin) } };
    try {
      const { rows } = await db.query('SELECT admin_create_tenant($1::jsonb) AS r', [JSON.stringify(payload)]);
      return reply.status(201).send(rows[0].r);
    } catch (e) {
      throw fromDb(e);
    }
  });
}
