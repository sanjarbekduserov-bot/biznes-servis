// Byudjet (032), murojaatlar (033), a'zolik (034): API oqimlari va ruxsatlar.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { createPool } from '../src/lib/db.js';
import { TokenService } from '../src/lib/tokens.js';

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

describe("byudjet, murojaatlar, a'zolik", () => {
  const slug = `s22-${run}`;
  let owner = '';
  let desk = '';

  beforeAll(async () => {
    const phone = '+998902200001';
    const c = await app.inject({ method: 'POST', url: '/v1/admin/tenants', headers: { 'x-admin-key': ADMIN },
      payload: { slug, name: 'Fitnes', modules: ['membership', 'shop', 'staff', 'crm', 'accounting'], owner: { name: 'Egasi', phone, pin: '1234' } } });
    expect(c.statusCode, c.body).toBe(201);
    owner = (await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone, pin: '1234' } })).json().access_token;
    const ph = '+998902200002';
    await app.inject({ method: 'POST', url: '/v1/users', headers: bearer(owner), payload: { name: 'Qabul', phone: ph, role: 'receptionist', pin: '5678' } });
    const dev = crypto.randomUUID();
    await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone: ph, pin: '5678', device_id: dev } });
    await app.inject({ method: 'POST', url: `/v1/devices/${dev}/approve`, headers: bearer(owner), payload: {} });
    desk = (await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone: ph, pin: '5678', device_id: dev } })).json().access_token;
  });

  it("a'zolik: tarif (faqat boshqaruv), a'zo, sotish, kirish, statistika", async () => {
    expect((await app.inject({ method: 'POST', url: '/v1/ms/plans', headers: bearer(desk), payload: { name: 'X', days: 30, price: 1 } })).statusCode).toBe(403);
    const pl = (await app.inject({ method: 'POST', url: '/v1/ms/plans', headers: bearer(owner), payload: { name: '12 tashrif', days: 30, visits: 12, price: 350000 } })).json().id;
    const m = await app.inject({ method: 'POST', url: '/v1/ms/members', headers: bearer(desk), payload: { name: 'Dilshod', phone: '+998935550101', card_code: 'K-77' } });
    expect(m.statusCode, m.body).toBe(201);
    const sell = () => app.inject({ method: 'POST', url: `/v1/ms/members/${m.json().id}/subs`, headers: idem(desk, `s22-ms-${run}`), payload: { plan_id: pl, payment_type: 'karta' } });
    const s = await sell();
    expect(s.statusCode, s.body).toBe(201);
    expect((await sell()).json().id).toBe(s.json().id);
    const ci = await app.inject({ method: 'POST', url: '/v1/ms/checkin', headers: bearer(desk), payload: { code: 'K-77' } });
    expect(ci.json()).toMatchObject({ name: 'Dilshod', visits_left: 11, days_left: 29, repeat: false });
    const no = await app.inject({ method: 'POST', url: '/v1/ms/checkin', headers: bearer(desk), payload: { code: 'YOQ-1' } });
    expect(no.json().code).toBe('member_not_found');
    const st = (await app.inject({ method: 'GET', url: '/v1/ms/stats', headers: bearer(desk) })).json();
    expect(st).toMatchObject({ active: 1, visits_today: 1, revenue_month: 350000 });
    const list = (await app.inject({ method: 'GET', url: '/v1/ms/members?filter=active', headers: bearer(desk) })).json();
    expect(list[0]).toMatchObject({ name: 'Dilshod', active: true, visits_left: 11 });
    const one = (await app.inject({ method: 'GET', url: `/v1/ms/members/${m.json().id}`, headers: bearer(desk) })).json();
    expect(one.subs).toHaveLength(1);
    expect(one.visits).toHaveLength(1);
  });

  it('murojaat: yaratish, izoh, holat', async () => {
    const t = await app.inject({ method: 'POST', url: '/v1/tickets', headers: bearer(desk),
      payload: { customer_name: 'Dilshod', subject: 'Dush ishlamayapti', priority: 'high', channel: 'telegram' } });
    expect(t.statusCode, t.body).toBe(201);
    await app.inject({ method: 'POST', url: `/v1/tickets/${t.json().id}/comments`, headers: bearer(desk), payload: { body: 'Usta chaqirildi' } });
    await app.inject({ method: 'POST', url: `/v1/tickets/${t.json().id}/status`, headers: bearer(owner), payload: { status: 'resolved' } });
    const one = (await app.inject({ method: 'GET', url: `/v1/tickets/${t.json().id}`, headers: bearer(owner) })).json();
    expect(one).toMatchObject({ status: 'resolved', overdue: false });
    expect(one.comments[0]).toMatchObject({ body: 'Usta chaqirildi', user_name: 'Qabul' });
    expect((await app.inject({ method: 'GET', url: '/v1/tickets?closed=1', headers: bearer(owner) })).json()).toHaveLength(1);
  });

  it('byudjet: reja va haqiqiy (abonement daromadi)', async () => {
    const y = Number(new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Tashkent' }).slice(0, 4));
    const mo = Number(new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Tashkent' }).slice(5, 7));
    expect((await app.inject({ method: 'PUT', url: '/v1/acc/budget', headers: bearer(desk), payload: { year: y, items: [] } })).statusCode).toBe(403);
    const put = await app.inject({ method: 'PUT', url: '/v1/acc/budget', headers: bearer(owner), payload: { year: y, items: [{ code: '9030', month: mo, amount: 1000000 }] } });
    expect(put.statusCode, put.body).toBe(200);
    const rep = (await app.inject({ method: 'GET', url: `/v1/acc/budget?year=${y}`, headers: bearer(owner) })).json();
    expect(rep.find((x: { code: string; month: number }) => x.code === '9030' && x.month === mo)).toMatchObject({ income: true, plan: 1000000, actual: 350000 });
  });
});
