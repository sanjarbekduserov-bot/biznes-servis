import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { AppError } from '../lib/errors.js';

// Mijozning qarz holati (056): kirishsiz, havoladagi token bilan. Faqat app_system va bitta SECURITY DEFINER funksiya;
// IP bo'yicha cheklov — tokenlarni terib topishga qarshi (token 128 bit, baribir).
export async function publicDebtRoutes(app: FastifyInstance) {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const { sysDb } = app.deps;
  r.get('/public/debt/:token', {
    schema: { params: z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{22,64}$/) }) },
    config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
  }, async (req, reply) => {
    const { rows } = await sysDb.query('SELECT public_debt_statement($1) AS r', [req.params.token]);
    if (!rows[0].r) throw new AppError(404, 'not_found');
    reply.header('cache-control', 'no-store');
    return rows[0].r;
  });
}
