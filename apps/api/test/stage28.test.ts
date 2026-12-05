// Mijozning o'zi ro'yxatdan o'tishi (050): do'kon ochiladi, egasi darhol kiradi, sohaning modullari, IP cheklovi, bot maydoni, o'chirilgan holat.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { createPool } from '../src/lib/db.js';
import { TokenService } from '../src/lib/tokens.js';

const run = Date.now().toString(36);
const make = async (extra: Record<string, string>) => {
  const config = loadConfig({
    ...process.env, NODE_ENV: 'test', JWT_SECRET: 'test-secret-test-secret-test-secret-123', AUTH_RATE_MAX: '1000',
    DATABASE_URL: process.env.DATABASE_URL ?? 'postgres://app_user:user_parol@127.0.0.1:5432/biznes', ...extra,
  });
  return buildApp({ config, db: createPool(config.DATABASE_URL, 3), sysDb: createPool(config.DATABASE_SYSTEM_URL, 2), tokens: new TokenService(config.JWT_SECRET, 900) });
};
let app: FastifyInstance;
let off: FastifyInstance;

beforeAll(async () => {
  app = await make({ SIGNUP_RATE_PER_HOUR: '4', SIGNUP_TRIAL_DAYS: '14' });
  off = await make({ SIGNUP_ENABLED: 'false' });
});
afterAll(async () => {
  for (const a of [app, off]) { await a.deps.db.end(); await a.deps.sysDb.end(); await a.close(); }
});

const body = (slug: string, phone: string) => ({ industry: 'pharmacy', name: 'Shifo dorixonasi', slug, owner: { name: 'Anvar', phone, pin: '2580' } });

describe("ro'yxatdan o'tish", () => {
  it("do'kon ochiladi, egasi kiradi, sohaning modullari va sinov muddati", async () => {
    const info = (await app.inject({ method: 'GET', url: '/v1/signup/info' })).json();
    expect(info).toMatchObject({ enabled: true, trial_days: 14 });
    const slug = `s28-${run}`;
    expect((await app.inject({ method: 'GET', url: `/v1/signup/slug?slug=${slug}` })).json().free).toBe(true);
    const s = await app.inject({ method: 'POST', url: '/v1/signup', payload: body(slug, '+998902800001') });
    expect(s.statusCode, s.body).toBe(201);
    expect(s.json().tenant).toBe(slug);
    expect((await app.inject({ method: 'GET', url: `/v1/signup/slug?slug=${slug}` })).json().free).toBe(false);
    const login = await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone: '+998902800001', pin: '2580' } });
    expect(login.statusCode, login.body).toBe(200);
    const token = login.json().access_token as string;
    const me = (await app.inject({ method: 'GET', url: '/v1/settings', headers: { authorization: `Bearer ${token}` } })).json();
    expect(me.modules).toEqual(expect.arrayContaining(['shop', 'pharmacy', 'staff']));
    expect(me.plan).toBe('pilot');

    // Bot maydoni to'ldirilsa — rad; band kod — 409; soatlik cheklovdan oshsa — 429
    expect((await app.inject({ method: 'POST', url: '/v1/signup', payload: { ...body(`s28b-${run}`, '+998902800002'), website: 'spam' } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/v1/signup', payload: body(slug, '+998902800003') })).json().code).toBe('slug_taken');
    expect((await app.inject({ method: 'POST', url: '/v1/signup', payload: body('demo', '+998902800003') })).json().code).toBe('slug_reserved');
    expect((await app.inject({ method: 'POST', url: '/v1/signup', payload: body(`s28c-${run}`, '+998902800004') })).statusCode).toBe(429);
  });

  it("o'chirilgan bo'lsa — yopiq", async () => {
    expect((await off.inject({ method: 'GET', url: '/v1/signup/info' })).json().enabled).toBe(false);
    const r = await off.inject({ method: 'POST', url: '/v1/signup', payload: body(`s28d-${run}`, '+998902800005') });
    expect(r.statusCode).toBe(403);
    expect(r.json().code).toBe('signup_disabled');
  });
});
