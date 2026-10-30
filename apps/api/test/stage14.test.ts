// O'quv markazi (020): guruh, o'quvchi, qarz, to'lov (idempotent), jurnal, o'qituvchi faqat o'z guruhi, ruxsatlar.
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

describe("o'quv markazi", () => {
  const slug = `s14-${run}`;
  let owner = '';
  let teacher = '';
  let teacher2 = '';
  let cashier = '';
  let g1 = '';
  let g2 = '';
  let ali = '';

  beforeAll(async () => {
    const phone = '+998901440001';
    const c = await app.inject({ method: 'POST', url: '/v1/admin/tenants', headers: { 'x-admin-key': ADMIN },
      payload: { slug, name: 'Bilim', industry: 'education', owner: { name: 'Egasi', phone, pin: '1234' } } });
    expect(c.statusCode, c.body).toBe(201);
    owner = (await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone, pin: '1234' } })).json().access_token;
    const mk = async (ph: string, role: string) => {
      const u = await app.inject({ method: 'POST', url: '/v1/users', headers: bearer(owner), payload: { name: role, phone: ph, role, pin: '5678' } });
      expect(u.statusCode, u.body).toBe(201);
      const dev = crypto.randomUUID();
      await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone: ph, pin: '5678', device_id: dev } });
      await app.inject({ method: 'POST', url: `/v1/devices/${dev}/approve`, headers: bearer(owner), payload: {} });
      return { id: u.json().id as string, token: (await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone: ph, pin: '5678', device_id: dev } })).json().access_token as string };
    };
    const t1 = await mk('+998901440002', 'teacher');
    const t2 = await mk('+998901440003', 'teacher');
    teacher = t1.token; teacher2 = t2.token;
    cashier = (await mk('+998901440004', 'cashier')).token;
    g1 = (await app.inject({ method: 'POST', url: '/v1/edu/groups', headers: bearer(owner),
      payload: { name: 'Ingliz A1', subject: 'Ingliz tili', teacher_id: t1.id, fee: 400000, days: [1, 3, 5], start_time: '14:00' } })).json().id;
    g2 = (await app.inject({ method: 'POST', url: '/v1/edu/groups', headers: bearer(owner),
      payload: { name: 'Matematika', teacher_id: t2.id, fee: 300000, days: [2, 4] } })).json().id;
  });

  it("o'quvchi guruh bilan, qarz va to'lov", async () => {
    const s = await app.inject({ method: 'POST', url: '/v1/edu/students', headers: bearer(owner),
      payload: { name: 'Ali', phone: '+998901112233', group_id: g1, discount_pct: 25 } });
    expect(s.statusCode, s.body).toBe(201);
    ali = s.json().id;
    const dr = await app.inject({ method: 'GET', url: '/v1/edu/students?debt=1', headers: bearer(cashier) });
    expect(dr.statusCode, dr.body).toBe(200);
    const debtors = dr.json();
    expect(debtors[0].balance).toBe(300000);
    expect(debtors[0].groups[0].name).toBe('Ingliz A1');
    const pay = () => app.inject({ method: 'POST', url: '/v1/edu/payments', headers: idem(cashier, `edu-pay-${run}`),
      payload: { student_id: ali, group_id: g1, amount: 300000, payment_type: 'naqd' } });
    const p1 = await pay();
    expect(p1.statusCode, p1.body).toBe(201);
    expect(p1.json().balance).toBe(0);
    expect((await pay()).json().id).toBe(p1.json().id);
    const st = (await app.inject({ method: 'GET', url: '/v1/edu/stats', headers: bearer(owner) })).json();
    expect(st).toMatchObject({ students: 1, groups: 2, paid_month: 300000, charged_month: 300000, debt: 0 });
    // Kassir bekor qila olmaydi
    expect((await app.inject({ method: 'POST', url: `/v1/edu/payments/${p1.json().id}/cancel`, headers: bearer(cashier) })).statusCode).toBe(403);
  });

  it("o'qituvchi: faqat o'z guruhi, qarzni ko'rmaydi", async () => {
    const groups = (await app.inject({ method: 'GET', url: '/v1/edu/groups', headers: bearer(teacher) })).json();
    expect(groups.map((g: { name: string }) => g.name)).toEqual(['Ingliz A1']);
    const j = (await app.inject({ method: 'GET', url: `/v1/edu/groups/${g1}/journal`, headers: bearer(teacher) })).json();
    expect(j[0].name).toBe('Ali');
    expect(j[0].balance).toBeNull();
    const day = j.length ? new Date().toISOString().slice(0, 10) : '';
    const today = (await app.inject({ method: 'GET', url: `/v1/edu/groups/${g1}/journal?day=${day}`, headers: bearer(teacher) })).statusCode;
    expect(today).toBe(200);
    const m = await app.inject({ method: 'POST', url: `/v1/edu/groups/${g1}/attendance`, headers: bearer(teacher),
      payload: { day: '2000-01-01', items: [{ student_id: ali, status: 'present' }] } });
    expect(m.json().code).toBe('invalid_date');
    expect((await app.inject({ method: 'GET', url: `/v1/edu/groups/${g1}/journal`, headers: bearer(teacher2) })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/v1/edu/students', headers: bearer(teacher) })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: '/v1/edu/groups', headers: bearer(teacher), payload: { name: 'X' } })).statusCode).toBe(403);
  });

  it('davomat va chiqarish', async () => {
    const j = (await app.inject({ method: 'GET', url: `/v1/edu/groups/${g1}/journal`, headers: bearer(owner) })).json();
    const today = (await app.inject({ method: 'GET', url: '/v1/edu/groups', headers: bearer(owner) })).json();
    expect(today.length).toBe(2);
    expect(j[0].balance).toBe(0);
    const day = (await app.inject({ method: 'GET', url: `/v1/edu/students/${ali}`, headers: bearer(owner) })).json().enrollments[0].joined_on;
    const m = await app.inject({ method: 'POST', url: `/v1/edu/groups/${g1}/attendance`, headers: bearer(teacher),
      payload: { day, items: [{ student_id: ali, status: 'absent' }] } });
    expect(m.statusCode, m.body).toBe(200);
    const det = (await app.inject({ method: 'GET', url: `/v1/edu/students/${ali}`, headers: bearer(owner) })).json();
    expect(det.enrollments[0].absent).toBe(1);
    expect(det.payments).toHaveLength(1);
    const u = await app.inject({ method: 'POST', url: `/v1/edu/groups/${g1}/unenroll`, headers: bearer(owner), payload: { student_id: ali } });
    expect(u.statusCode, u.body).toBe(200);
    expect((await app.inject({ method: 'GET', url: `/v1/edu/groups`, headers: bearer(owner) })).json()
      .find((g: { id: string }) => g.id === g1).students).toBe(0);
  });
});
