import type { FastifyInstance, FastifyReply } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { OAuth2Client } from 'google-auth-library';
import { AuthResult, GoogleLogin, PinLogin, type Role } from '@biznes/schemas';
import { AppError } from '../lib/errors.js';
import { withTenant, type Db } from '../lib/db.js';
import { verifyPin } from '../lib/pin.js';
import { permissionsFor } from '../lib/rbac.js';
import { hashToken, newRefreshToken } from '../lib/tokens.js';
import { ctxOf } from '../lib/ctx.js';

const REFRESH_COOKIE = 'rt';
const MAX_FAILED = 5;
const LOCK_MINUTES = 15;

interface UserRow {
  tenant_id: string; tenant_status: string; user_id: string; name: string; role: Role;
  extra_perms: string[]; status: string;
}

export async function authRoutes(app: FastifyInstance) {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const { db, tokens, config } = app.deps;
  const google = config.GOOGLE_CLIENT_ID ? new OAuth2Client(config.GOOGLE_CLIENT_ID) : null;

  const cookieOpts = {
    httpOnly: true,
    secure: config.NODE_ENV === 'production',
    sameSite: 'strict' as const,
    path: '/v1/auth',
    maxAge: config.REFRESH_TOKEN_TTL_DAYS * 86400,
  };

  // Yangi sessiya: refresh cookie + access token.
  async function issue(reply: FastifyReply, u: UserRow, familyId?: string, deviceId?: string) {
    if (u.tenant_status === 'blocked') throw new AppError(403, 'tenant_blocked');
    if (u.status !== 'active') throw new AppError(403, 'account_disabled');
    const { token, hash } = newRefreshToken();
    const family = familyId ?? crypto.randomUUID();
    await withTenant(db, { tenantId: u.tenant_id, userId: u.user_id }, (tx) => tx.query(
      `INSERT INTO sessions (tenant_id, user_id, family_id, token_hash, device_id, expires_at)
       VALUES ($1, $2, $3, $4, $5, now() + make_interval(days => $6))`,
      [u.tenant_id, u.user_id, family, hash, deviceId ?? null, config.REFRESH_TOKEN_TTL_DAYS],
    ));
    const perms = permissionsFor(u.role, u.extra_perms);
    const access = await tokens.signAccess({ sub: u.user_id, tid: u.tenant_id, role: u.role, perms, sid: family });
    reply.setCookie(REFRESH_COOKIE, token, cookieOpts);
    return {
      access_token: access,
      expires_in: tokens.accessTtl,
      user: { id: u.user_id, name: u.name, role: u.role, tenant_id: u.tenant_id, permissions: perms },
    };
  }

  // ---- PIN bilan kirish (kassir, xodim, egasi)
  r.post('/pin', {
    schema: { body: PinLogin, response: { 200: AuthResult } },
    config: { rateLimit: { max: config.AUTH_RATE_MAX, timeWindow: '1 minute' } },
  }, async (req, reply) => {
    const { tenant, phone, pin, device_id } = req.body;
    const { rows } = await db.query('SELECT * FROM auth_lookup_pin($1, $2)', [tenant, phone]);
    const u = rows[0] as (UserRow & { pin_hash: string | null; failed_pin: number; locked_until: Date | null }) | undefined;

    if (u?.locked_until && u.locked_until > new Date()) {
      throw new AppError(429, 'account_locked', undefined, { until: u.locked_until });
    }
    const ok = await verifyPin(u?.pin_hash, pin);
    if (!u || !ok) {
      if (u) await recordFailure(db, u.tenant_id, u.user_id);
      throw new AppError(401, 'invalid_credentials');
    }
    // Qurilmani bog'lash (TZ 6.2): egasining qurilmasi darhol, boshqalarniki — egasi tasdiqlagach.
    if (!device_id && u.role !== 'owner') throw new AppError(400, 'device_required');
    const approved = await withTenant(db, { tenantId: u.tenant_id, userId: u.user_id }, async (tx) => {
      await tx.query('UPDATE users SET failed_pin = 0, locked_until = NULL WHERE tenant_id = $1 AND id = $2',
        [u.tenant_id, u.user_id]);
      if (!device_id) return true;
      return (await tx.query('SELECT register_device($1, $2) AS ok', [device_id, req.body.device_name ?? ''])).rows[0].ok as boolean;
    });
    if (!approved) throw new AppError(403, 'device_pending', undefined, { device_id });
    return issue(reply, u, undefined, device_id);
  });

  // ---- Google bilan kirish (egasi). Google akkaunti oldin /google/link orqali bog'langan bo'lishi kerak.
  r.post('/google', {
    schema: { body: GoogleLogin, response: { 200: AuthResult } },
    config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
  }, async (req, reply) => {
    const sub = await googleSub(google, req.body.id_token, config.GOOGLE_CLIENT_ID);
    const { rows } = await db.query('SELECT * FROM auth_lookup_google($1)', [sub]);
    const u = rows[0] as UserRow | undefined;
    if (!u) throw new AppError(404, 'not_found', "Bu Google akkaunt hech qaysi do'konga bog'lanmagan");
    return issue(reply, u);
  });

  r.post('/google/link', {
    schema: { body: GoogleLogin },
    preHandler: app.needs('tenant.manage'),
  }, async (req) => {
    const sub = await googleSub(google, req.body.id_token, config.GOOGLE_CLIENT_ID);
    const ctx = ctxOf(req);
    await withTenant(db, ctx, async (tx) => {
      try {
        await tx.query('UPDATE users SET google_sub = $1 WHERE tenant_id = $2 AND id = $3', [sub, ctx.tenantId, ctx.userId]);
      } catch (e) {
        if ((e as { code?: string }).code === '23505') throw new AppError(409, 'validation', 'Bu Google akkaunt boshqa foydalanuvchiga bog\'langan');
        throw e;
      }
      await tx.query("SELECT audit('user.google_link', 'user', $1, '{}'::jsonb)", [ctx.userId]);
    });
    return { ok: true };
  });

  // ---- Refresh: token almashadi; eski token qayta kelsa — butun oila bekor (TZ 6.2)
  r.post('/refresh', { schema: { response: { 200: AuthResult } } }, async (req, reply) => {
    const token = req.cookies[REFRESH_COOKIE];
    if (!token) throw new AppError(401, 'unauthorized');
    const { rows } = await db.query('SELECT * FROM auth_session_by_hash($1)', [hashToken(token)]);
    const s = rows[0] as { tenant_id: string; session_id: string; user_id: string; family_id: string;
      device_id: string | null; expires_at: Date; revoked_at: Date | null } | undefined;
    if (!s || s.revoked_at || s.expires_at < new Date()) {
      reply.clearCookie(REFRESH_COOKIE, { path: '/v1/auth' });
      throw new AppError(401, 'token_expired');
    }
    const ctx = { tenantId: s.tenant_id, userId: s.user_id };
    const user = await withTenant(db, ctx, async (tx) => {
      // Atomik: faqat birinchi marta ishlatilgan token muvaffaqiyatli almashadi.
      const upd = await tx.query(
        'UPDATE sessions SET rotated_at = now() WHERE tenant_id = $1 AND id = $2 AND rotated_at IS NULL',
        [s.tenant_id, s.session_id],
      );
      if (upd.rowCount === 0) {
        await tx.query(
          'UPDATE sessions SET revoked_at = now() WHERE tenant_id = $1 AND family_id = $2 AND revoked_at IS NULL',
          [s.tenant_id, s.family_id],
        );
        await tx.query("SELECT audit('session.reuse_detected', 'user', $1, jsonb_build_object('family', $2::text))",
          [s.user_id, s.family_id]);
        return null;
      }
      const u = await tx.query(
        `SELECT u.tenant_id, t.status AS tenant_status, u.id AS user_id, u.name, u.role, u.extra_perms, u.status
         FROM users u JOIN tenants t ON t.id = u.tenant_id WHERE u.tenant_id = $1 AND u.id = $2`,
        [s.tenant_id, s.user_id],
      );
      return u.rows[0] as UserRow;
    });
    if (!user) {
      reply.clearCookie(REFRESH_COOKIE, { path: '/v1/auth' });
      throw new AppError(401, 'token_reused');
    }
    return issue(reply, user, s.family_id, s.device_id ?? undefined);
  });

  r.post('/logout', async (req, reply) => {
    const token = req.cookies[REFRESH_COOKIE];
    if (token) {
      const { rows } = await db.query('SELECT * FROM auth_session_by_hash($1)', [hashToken(token)]);
      const s = rows[0] as { tenant_id: string; user_id: string; family_id: string } | undefined;
      if (s) {
        await withTenant(db, { tenantId: s.tenant_id, userId: s.user_id }, (tx) => tx.query(
          'UPDATE sessions SET revoked_at = now() WHERE tenant_id = $1 AND family_id = $2 AND revoked_at IS NULL',
          [s.tenant_id, s.family_id],
        ));
      }
    }
    reply.clearCookie(REFRESH_COOKIE, { path: '/v1/auth' });
    return { ok: true };
  });

  r.get('/me', { preHandler: app.authenticate, schema: { response: { 200: z.object({
    user_id: z.string(), tenant_id: z.string(), role: z.string(), permissions: z.array(z.string()),
  }) } } }, async (req) => ({
    user_id: req.auth!.sub, tenant_id: req.auth!.tid, role: req.auth!.role, permissions: req.auth!.perms,
  }));
}

// Noto'g'ri PIN: 5 marta ketma-ket — 15 daqiqa blok. Blok tugagach hisob yangidan boshlanadi.
async function recordFailure(db: Db, tenantId: string, userId: string) {
  await withTenant(db, { tenantId, userId }, (tx) => tx.query(
    `WITH c AS (
       SELECT CASE WHEN locked_until IS NOT NULL AND locked_until <= now() THEN 1
                   ELSE failed_pin + 1 END AS n
       FROM users WHERE tenant_id = $1 AND id = $2 FOR UPDATE
     )
     UPDATE users u SET failed_pin = c.n,
       locked_until = CASE WHEN c.n >= $3 THEN now() + make_interval(mins => $4) END
     FROM c WHERE u.tenant_id = $1 AND u.id = $2`,
    [tenantId, userId, MAX_FAILED, LOCK_MINUTES],
  ));
}

async function googleSub(client: OAuth2Client | null, idToken: string, audience: string): Promise<string> {
  if (!client) throw new AppError(501, 'not_found', 'Google bilan kirish sozlanmagan');
  try {
    const ticket = await client.verifyIdToken({ idToken, audience });
    const p = ticket.getPayload();
    if (!p?.sub || !p.email_verified) throw new Error('payload');
    return p.sub;
  } catch {
    throw new AppError(401, 'unauthorized', 'Google tokeni yaroqsiz');
  }
}
