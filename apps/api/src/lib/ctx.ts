import type { FastifyRequest } from 'fastify';
import { AppError } from './errors.js';
import type { Ctx } from './db.js';

// Mijoz konteksti — faqat tokendan olinadi, so'rov tanasidan emas (TZ 6.1).
export function ctxOf(req: FastifyRequest): Ctx {
  if (!req.auth) throw new AppError(401, 'unauthorized');
  const b = req.headers['x-branch-id'];
  const branchId = typeof b === 'string' && UUID.test(b) ? b : undefined;
  return { tenantId: req.auth.tid, userId: req.auth.sub, ...(branchId ? { branchId } : {}) };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Idempotency-Key: yozish so'rovlarida majburiy (TZ 3.3, 4.3).
export function idemKey(req: FastifyRequest): string {
  const k = req.headers['idempotency-key'];
  if (typeof k !== 'string' || !/^[A-Za-z0-9_-]{8,100}$/.test(k)) {
    throw new AppError(400, 'idempotency_key_required');
  }
  return k;
}
