import { createHash, randomBytes } from 'node:crypto';
import { SignJWT, jwtVerify, errors as joseErrors } from 'jose';
import type { Role } from '@biznes/schemas';
import { AppError } from './errors.js';

export interface AccessClaims {
  sub: string;         // foydalanuvchi ID
  tid: string;         // tenant ID — faqat shu yerdan olinadi, so'rovdan emas (TZ 6.1)
  role: Role;
  perms: string[];
  sid: string;         // sessiya oilasi
}

const ISSUER = 'biznes-api';
const AUDIENCE = 'biznes-web';

export class TokenService {
  private readonly key: Uint8Array;
  constructor(secret: string, private readonly ttlSec: number) {
    this.key = new TextEncoder().encode(secret);
  }

  async signAccess(c: AccessClaims): Promise<string> {
    return new SignJWT({ tid: c.tid, role: c.role, perms: c.perms, sid: c.sid })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(c.sub)
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setIssuedAt()
      .setExpirationTime(`${this.ttlSec}s`)
      .sign(this.key);
  }

  async verifyAccess(token: string): Promise<AccessClaims> {
    try {
      const { payload } = await jwtVerify(token, this.key, {
        issuer: ISSUER, audience: AUDIENCE, algorithms: ['HS256'],
      });
      if (typeof payload.sub !== 'string' || typeof payload.tid !== 'string') throw new Error('claims');
      return {
        sub: payload.sub, tid: payload.tid as string, role: payload.role as Role,
        perms: (payload.perms as string[]) ?? [], sid: payload.sid as string,
      };
    } catch (e) {
      if (e instanceof joseErrors.JWTExpired) throw new AppError(401, 'token_expired');
      throw new AppError(401, 'unauthorized');
    }
  }

  get accessTtl(): number { return this.ttlSec; }
}

// Refresh token: 256 bit tasodifiy; bazada faqat SHA-256 xeshi saqlanadi.
export function newRefreshToken(): { token: string; hash: Buffer } {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashToken(token) };
}

export function hashToken(token: string): Buffer {
  return createHash('sha256').update(token).digest();
}
