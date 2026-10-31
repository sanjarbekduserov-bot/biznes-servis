import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { INDUSTRIES, SignupCreate } from '@biznes/schemas';
import { AppError, fromDb } from '../lib/errors.js';
import { hashPin } from '../lib/pin.js';

// Mijozning o'zi ro'yxatdan o'tishi (050). Kirishsiz ochiq: faqat app_system (sysDb) orqali ikki aniq funksiya;
// IP bo'yicha soatlik cheklov, yashirin "website" maydoni (bot), sozlamadan o'chirish (SIGNUP_ENABLED).
export async function signupRoutes(app: FastifyInstance) {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const { sysDb: db, config } = app.deps;
  const enabled = () => { if (!config.SIGNUP_ENABLED) throw new AppError(403, 'signup_disabled'); };

  // Sahifa uchun: ro'yxat ochiqmi va sinov necha kun
  r.get('/signup/info', async () => ({ enabled: config.SIGNUP_ENABLED, trial_days: config.SIGNUP_TRIAL_DAYS }));

  r.get('/signup/slug', {
    schema: { querystring: z.object({ slug: z.string().trim().toLowerCase().max(40) }) },
    config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
  }, async (req) => {
    enabled();
    const { rows } = await db.query('SELECT public_slug_free($1) AS free', [req.query.slug]);
    return { slug: req.query.slug, free: rows[0].free as boolean };
  });

  r.post('/signup', {
    schema: { body: SignupCreate },
    config: { rateLimit: { max: config.SIGNUP_RATE_PER_HOUR, timeWindow: '1 hour' } },
  }, async (req, reply) => {
    enabled();
    const { industry, name, slug, owner } = req.body;
    const payload = {
      slug, name, industry, modules: [...INDUSTRIES[industry].modules], trial_days: config.SIGNUP_TRIAL_DAYS,
      owner: { name: owner.name, phone: owner.phone, pin_hash: await hashPin(owner.pin) },
    };
    try {
      const { rows } = await db.query('SELECT public_signup($1::jsonb) AS r', [JSON.stringify(payload)]);
      const res = rows[0].r as { slug: string; trial_until: string };
      req.log.info({ slug: res.slug, industry }, 'yangi mijoz ro\'yxatdan o\'tdi');
      return reply.status(201).send({ tenant: res.slug, trial_until: res.trial_until });
    } catch (e) {
      throw fromDb(e);
    }
  });
}
