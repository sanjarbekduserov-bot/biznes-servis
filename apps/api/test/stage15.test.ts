// Loyihalar (021): loyiha, vazifa, ombordan material, mijoz to'lovi (idempotent), foyda, prorab faqat o'z obyekti va pulni ko'rmaydi.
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

describe('loyihalar', () => {
  const slug = `s15-${run}`;
  let owner = '';
  let foreman = '';
  let foreman2 = '';
  let fId = '';
  let p1 = '';
  let p2 = '';
  let cement = '';

  beforeAll(async () => {
    const phone = '+998901550001';
    const c = await app.inject({ method: 'POST', url: '/v1/admin/tenants', headers: { 'x-admin-key': ADMIN },
      payload: { slug, name: 'Qurilish', industry: 'projects', owner: { name: 'Egasi', phone, pin: '1234' } } });
    expect(c.statusCode, c.body).toBe(201);
    owner = (await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone, pin: '1234' } })).json().access_token;
    const mk = async (ph: string) => {
      const u = await app.inject({ method: 'POST', url: '/v1/users', headers: bearer(owner), payload: { name: 'Prorab', phone: ph, role: 'foreman', pin: '5678' } });
      expect(u.statusCode, u.body).toBe(201);
      const dev = crypto.randomUUID();
      await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone: ph, pin: '5678', device_id: dev } });
      await app.inject({ method: 'POST', url: `/v1/devices/${dev}/approve`, headers: bearer(owner), payload: {} });
      return { id: u.json().id as string, token: (await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone: ph, pin: '5678', device_id: dev } })).json().access_token as string };
    };
    const f1 = await mk('+998901550002');
    foreman = f1.token; fId = f1.id;
    foreman2 = (await mk('+998901550003')).token;
    cement = (await app.inject({ method: 'POST', url: '/v1/products', headers: bearer(owner),
      payload: { code: 'C1', name: 'Sement', sell_price: 60000, buy_price: 50000, initial_stock: 50 } })).json().id;
    const a = await app.inject({ method: 'POST', url: '/v1/proj/projects', headers: bearer(owner),
      payload: { name: 'Hovli uy', client_name: 'Karimov', contract: 50000000, budget: 30000000, manager_id: fId } });
    expect(a.statusCode, a.body).toBe(201);
    p1 = a.json().id;
    p2 = (await app.inject({ method: 'POST', url: '/v1/proj/projects', headers: bearer(owner), payload: { name: 'Ofis ta\'miri', contract: 10000000 } })).json().id;
  });

  it('prorab: vazifa va material, pulni ko\'rmaydi', async () => {
    const list = (await app.inject({ method: 'GET', url: '/v1/proj/projects', headers: bearer(foreman) })).json();
    expect(list.map((x: { id: string }) => x.id)).toEqual([p1]);
    expect(list[0].summary.contract).toBeUndefined();
    expect(list[0].summary.budget).toBe(30000000);
    const t = await app.inject({ method: 'POST', url: `/v1/proj/projects/${p1}/tasks`, headers: bearer(foreman), payload: { title: 'Poydevor' } });
    expect(t.statusCode, t.body).toBe(201);
    const done = await app.inject({ method: 'PATCH', url: `/v1/proj/tasks/${t.json().id}`, headers: bearer(foreman), payload: { status: 'done' } });
    expect(done.json().summary.progress).toBe(100);
    const cost = () => app.inject({ method: 'POST', url: `/v1/proj/projects/${p1}/costs`, headers: idem(foreman, `pj-cost-${run}`),
      payload: { kind: 'material', product_id: cement, qty: 20 } });
    const c1 = await cost();
    expect(c1.statusCode, c1.body).toBe(201);
    expect(c1.json().amount).toBe(1000000);
    expect(c1.json().summary.profit).toBeUndefined();
    expect((await cost()).json().id).toBe(c1.json().id);
    const st = (await app.inject({ method: 'GET', url: '/v1/products?q=Sement', headers: bearer(owner) })).json().items[0];
    expect(st.stock).toBe(30);
    // Boshqa obyekt, boshqa prorab, boshqaruv amallari — yo'q
    expect((await app.inject({ method: 'GET', url: `/v1/proj/projects/${p2}`, headers: bearer(foreman) })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: `/v1/proj/projects/${p1}`, headers: bearer(foreman2) })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: `/v1/proj/projects/${p1}/payments`, headers: idem(foreman, `pj-x-${run}`),
      payload: { amount: 1, payment_type: 'naqd' } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/v1/proj/stats', headers: bearer(foreman) })).statusCode).toBe(403);
  });

  it("egasi: mijoz to'lovi, foyda, yopish", async () => {
    const pay = await app.inject({ method: 'POST', url: `/v1/proj/projects/${p1}/payments`, headers: idem(owner, `pj-pay-${run}`),
      payload: { amount: 20000000, payment_type: 'otkazma' } });
    expect(pay.statusCode, pay.body).toBe(201);
    await app.inject({ method: 'POST', url: `/v1/proj/projects/${p1}/costs`, headers: idem(owner, `pj-cost2-${run}`),
      payload: { kind: 'labor', amount: 4000000, note: 'Brigada' } });
    const d = (await app.inject({ method: 'GET', url: `/v1/proj/projects/${p1}`, headers: bearer(owner) })).json();
    expect(d.summary).toMatchObject({ cost: 5000000, paid: 20000000, profit: 45000000, cash: 15000000, client_debt: 30000000, progress: 100 });
    expect(d.costs).toHaveLength(2);
    expect(d.payments).toHaveLength(1);
    const st = (await app.inject({ method: 'GET', url: '/v1/proj/stats', headers: bearer(owner) })).json();
    expect(st).toMatchObject({ active: 2, contract: 60000000, paid: 20000000, cost: 5000000, client_debt: 40000000 });
    await app.inject({ method: 'PATCH', url: `/v1/proj/projects/${p1}`, headers: bearer(owner), payload: { status: 'done' } });
    const c = await app.inject({ method: 'POST', url: `/v1/proj/projects/${p1}/costs`, headers: idem(owner, `pj-cost3-${run}`), payload: { kind: 'other', amount: 1 } });
    expect(c.json().code).toBe('project_closed');
    expect((await app.inject({ method: 'GET', url: '/v1/proj/projects?closed=1', headers: bearer(owner) })).json()).toHaveLength(1);
  });
});
