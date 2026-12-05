// 057: boshlang'ich yo'riqnoma — har qadam kaliti bazada bor, ma'lumotdan aniqlanadi, ruxsat, yashirish.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { createPool } from '../src/lib/db.js';
import { TokenService } from '../src/lib/tokens.js';
import { ONBOARDING, ONBOARDING_COMMON } from '@biznes/schemas';

const ADMIN = 'test-admin-key-0123456789abcdef0123456789';
const run = Date.now().toString(36);
let app: FastifyInstance;

beforeAll(async () => {
  const config = loadConfig({
    ...process.env, NODE_ENV: 'test', JWT_SECRET: 'test-secret-test-secret-test-secret-123', ADMIN_API_KEY: ADMIN,
    AUTH_RATE_MAX: '1000', DATABASE_URL: process.env.DATABASE_URL ?? 'postgres://app_user:user_parol@127.0.0.1:5432/biznes',
  });
  app = await buildApp({ config, db: createPool(config.DATABASE_URL, 5), sysDb: createPool(config.DATABASE_SYSTEM_URL, 2),
    tokens: new TokenService(config.JWT_SECRET, 900) });
});
afterAll(async () => {
  await app.deps.db.end();
  await app.deps.sysDb.end();
  await app.close();
});

const bearer = (t: string) => ({ authorization: `Bearer ${t}` });
const idem = (t: string, k: string) => ({ ...bearer(t), 'idempotency-key': k });

describe("boshlang'ich yo'riqnoma", () => {
  it("barcha qadam kalitlari, ma'lumotdan aniqlanish, yashirish va ruxsat", async () => {
    const slug = `s34-${run}`;
    const phone = '+998903400001';
    const c = await app.inject({ method: 'POST', url: '/v1/admin/tenants', headers: { 'x-admin-key': ADMIN },
      payload: { slug, name: 'Yangi', modules: ['shop'], owner: { name: 'Egasi', phone, pin: '1234' } } });
    expect(c.statusCode, c.body).toBe(201);
    const owner = (await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone, pin: '1234' } })).json().access_token;
    const s = await app.inject({ method: 'GET', url: '/v1/onboarding', headers: bearer(owner) });
    expect(s.statusCode, s.body).toBe(200);
    // Har sohaning har qadami uchun bazada javob bor
    for (const st of [...Object.values(ONBOARDING).flat(), ...ONBOARDING_COMMON]) expect(s.json().done, st.key).toHaveProperty(st.key);
    expect(s.json().done.products).toBe(false);
    await app.inject({ method: 'POST', url: '/v1/products', headers: bearer(owner), payload: { code: 'A', name: 'Olma', sell_price: 1000, buy_price: 500 } });
    expect((await app.inject({ method: 'GET', url: '/v1/onboarding', headers: bearer(owner) })).json().done.products).toBe(true);
    expect((await app.inject({ method: 'POST', url: '/v1/onboarding/hide', headers: bearer(owner), payload: { hidden: true } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/v1/onboarding', headers: bearer(owner) })).json().hidden).toBe(true);
    expect((await app.inject({ method: 'GET', url: '/v1/onboarding' })).statusCode).toBe(401);
  });
});
