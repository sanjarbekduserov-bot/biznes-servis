// Buxgalteriya firmasi (022): mijoz korxona, hisobot kalendari, vazifa holati, abonent to'lovi (idempotent),
// buxgalter faqat o'z korxonalari va pulni ko'rmaydi.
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
const monthStart = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;

describe('buxgalteriya firmasi', () => {
  const slug = `s16-${run}`;
  let owner = '';
  let acc = '';
  let accId = '';
  let acc2 = '';
  let c1 = '';
  let c2 = '';
  const month = monthStart(new Date());

  beforeAll(async () => {
    const phone = '+998901660001';
    const c = await app.inject({ method: 'POST', url: '/v1/admin/tenants', headers: { 'x-admin-key': ADMIN },
      payload: { slug, name: 'Buxgalteriya', industry: 'bookkeeping', owner: { name: 'Egasi', phone, pin: '1234' } } });
    expect(c.statusCode, c.body).toBe(201);
    owner = (await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone, pin: '1234' } })).json().access_token;
    const mk = async (ph: string) => {
      const u = await app.inject({ method: 'POST', url: '/v1/users', headers: bearer(owner), payload: { name: 'Buxgalter', phone: ph, role: 'bookkeeper', pin: '5678' } });
      expect(u.statusCode, u.body).toBe(201);
      const dev = crypto.randomUUID();
      await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone: ph, pin: '5678', device_id: dev } });
      await app.inject({ method: 'POST', url: `/v1/devices/${dev}/approve`, headers: bearer(owner), payload: {} });
      return { id: u.json().id as string, token: (await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone: ph, pin: '5678', device_id: dev } })).json().access_token as string };
    };
    const a1 = await mk('+998901660002');
    acc = a1.token; accId = a1.id;
    acc2 = (await mk('+998901660003')).token;
    const a = await app.inject({ method: 'POST', url: '/v1/bk/clients', headers: bearer(owner),
      payload: { name: 'Orient Trade MChJ', inn: '301234567', regime: 'umumiy', has_staff: true, fee: 1500000, accountant_id: accId } });
    expect(a.statusCode, a.body).toBe(201);
    c1 = a.json().id;
    c2 = (await app.inject({ method: 'POST', url: '/v1/bk/clients', headers: bearer(owner),
      payload: { name: 'Baraka savdo', regime: 'aylanma', has_staff: false, fee: 700000 } })).json().id;
    const dup = await app.inject({ method: 'POST', url: '/v1/bk/clients', headers: bearer(owner), payload: { name: 'Takror', inn: '301234567' } });
    expect(dup.json().code).toBe('inn_exists');
  });

  it('kalendar: shu oy hisobotlari va abonent hisoblanadi, takrorlanmaydi', async () => {
    const g = await app.inject({ method: 'POST', url: '/v1/bk/generate', headers: bearer(owner), payload: { month } });
    expect(g.statusCode, g.body).toBe(200);
    expect(g.json().charges).toBe(2);
    expect(g.json().tasks).toBeGreaterThanOrEqual(2);   // QQS + JShDS (har oy), chorak oxirida — ko'proq
    expect((await app.inject({ method: 'POST', url: '/v1/bk/generate', headers: bearer(owner), payload: { month } })).json()).toMatchObject({ tasks: 0, charges: 0 });
    const rules = (await app.inject({ method: 'GET', url: '/v1/bk/rules', headers: bearer(owner) })).json();
    expect(rules.map((x: { code: string }) => x.code)).toContain('qqs');
  });

  it("buxgalter: o'z korxonasi va vazifalari, pulni ko'rmaydi", async () => {
    const list = (await app.inject({ method: 'GET', url: '/v1/bk/clients', headers: bearer(acc) })).json();
    expect(list.map((x: { id: string }) => x.id)).toEqual([c1]);
    expect(list[0].balance).toBeUndefined();
    expect(list[0].fee).toBeUndefined();
    const nextMonth = new Date(); nextMonth.setMonth(nextMonth.getMonth() + 1, 1);
    const tasks = (await app.inject({ method: 'GET', url: `/v1/bk/tasks?month=${monthStart(nextMonth)}`, headers: bearer(acc) })).json();
    const qqs = tasks.find((x: { rule_code: string }) => x.rule_code === 'qqs');
    expect(qqs.client_id).toBe(c1);
    expect(tasks.every((x: { client_id: string }) => x.client_id === c1)).toBe(true);
    // Holatni o'zgartiradi, muddatni o'zgartira olmaydi
    const d = await app.inject({ method: 'PATCH', url: `/v1/bk/tasks/${qqs.id}`, headers: bearer(acc), payload: { status: 'done', due_on: '2020-01-01' } });
    expect(d.statusCode, d.body).toBe(200);
    const one = (await app.inject({ method: 'GET', url: `/v1/bk/clients/${c1}`, headers: bearer(acc) })).json();
    const t = one.tasks.find((x: { id: string }) => x.id === qqs.id);
    expect(t.status).toBe('done');
    expect(t.due_on).toBe(qqs.due_on);
    expect(t.done_by_name).toBe('Buxgalter');
    expect(one.payments).toEqual([]);
    expect(one.balance).toBeUndefined();
    const own = await app.inject({ method: 'POST', url: `/v1/bk/clients/${c1}/tasks`, headers: bearer(acc), payload: { title: "Bank ko'chirmasi", due_on: month } });
    expect(own.statusCode, own.body).toBe(201);
    // Boshqa korxona, boshqa buxgalter, boshqaruv amallari — yo'q
    expect((await app.inject({ method: 'GET', url: `/v1/bk/clients/${c2}`, headers: bearer(acc) })).statusCode).toBe(403);
    expect((await app.inject({ method: 'PATCH', url: `/v1/bk/tasks/${qqs.id}`, headers: bearer(acc2), payload: { status: 'todo' } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/v1/bk/clients', headers: bearer(acc2) })).json()).toEqual([]);
    expect((await app.inject({ method: 'POST', url: `/v1/bk/clients/${c1}/payments`, headers: idem(acc, `bk-x-${run}`),
      payload: { amount: 1, payment_type: 'naqd' } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/v1/bk/stats', headers: bearer(acc) })).statusCode).toBe(403);
  });

  it("egasi: abonent to'lovi, qarz, statistika", async () => {
    const pay = () => app.inject({ method: 'POST', url: `/v1/bk/clients/${c1}/payments`, headers: idem(owner, `bk-pay-${run}`),
      payload: { amount: 1000000, payment_type: 'otkazma' } });
    const p1 = await pay();
    expect(p1.statusCode, p1.body).toBe(201);
    expect(p1.json().balance).toMatchObject({ charged: 1500000, paid: 1000000, debt: 500000 });
    expect((await pay()).json().id).toBe(p1.json().id);
    const st = (await app.inject({ method: 'GET', url: '/v1/bk/stats', headers: bearer(owner) })).json();
    expect(st).toMatchObject({ clients: 2, fee_month: 2200000, debt: 1200000, debtors: 2, paid_month: 1000000 });
    const one = (await app.inject({ method: 'GET', url: `/v1/bk/clients/${c1}`, headers: bearer(owner) })).json();
    expect(one.charges).toHaveLength(1);
    expect(one.payments).toHaveLength(1);
    const cancel = await app.inject({ method: 'POST', url: `/v1/bk/payments/${p1.json().id}/cancel`, headers: bearer(owner), payload: {} });
    expect(cancel.json().balance.debt).toBe(1500000);
  });
});
