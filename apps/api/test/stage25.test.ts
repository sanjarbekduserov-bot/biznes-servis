// To'yxona (041), turizm (042), texnik xizmat (043): API oqimlari va ruxsatlar (usta — faqat o'z tashriflari, pulsiz).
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
const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Tashkent' });
const plus = (d: string, n: number) => new Date(Date.parse(d) + n * 86400000).toISOString().slice(0, 10);

describe("to'yxona, turizm, texnik xizmat", () => {
  const slug = `s25-${run}`;
  let owner = '';
  let cashier = '';
  let tech = '';
  let techId = '';
  let tech2 = '';

  beforeAll(async () => {
    const phone = '+998902500001';
    const c = await app.inject({ method: 'POST', url: '/v1/admin/tenants', headers: { 'x-admin-key': ADMIN },
      payload: { slug, name: 'Xizmatlar', modules: ['events', 'travel', 'maintenance', 'staff'], owner: { name: 'Egasi', phone, pin: '1234' } } });
    expect(c.statusCode, c.body).toBe(201);
    owner = (await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone, pin: '1234' } })).json().access_token;
    const mk = async (ph: string, role: string, name: string) => {
      const u = await app.inject({ method: 'POST', url: '/v1/users', headers: bearer(owner), payload: { name, phone: ph, role, pin: '5678' } });
      expect(u.statusCode, u.body).toBe(201);
      const dev = crypto.randomUUID();
      await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone: ph, pin: '5678', device_id: dev } });
      await app.inject({ method: 'POST', url: `/v1/devices/${dev}/approve`, headers: bearer(owner), payload: {} });
      return { id: u.json().id as string, token: (await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone: ph, pin: '5678', device_id: dev } })).json().access_token as string };
    };
    cashier = (await mk('+998902500002', 'cashier', 'Kassir')).token;
    const t = await mk('+998902500003', 'technician', 'Usta Rustam');
    tech = t.token; techId = t.id;
    tech2 = (await mk('+998902500004', 'technician', 'Usta Jamshid')).token;
  });

  it("to'yxona: zal, menyu, bron, band smena, avans, kalendar", async () => {
    expect((await app.inject({ method: 'POST', url: '/v1/ev/halls', headers: bearer(cashier), payload: { name: 'X', capacity: 1 } })).statusCode).toBe(403);
    const hall = (await app.inject({ method: 'POST', url: '/v1/ev/halls', headers: bearer(owner), payload: { name: 'Oq zal', capacity: 300, price: 4000000 } })).json().id;
    const menu = (await app.inject({ method: 'POST', url: '/v1/ev/menus', headers: bearer(owner), payload: { name: 'Lyuks', price: 220000 } })).json().id;
    const day = plus(today(), 20);
    const b = await app.inject({ method: 'POST', url: '/v1/ev/bookings', headers: bearer(owner),
      payload: { hall_id: hall, event_on: day, customer_name: 'Sardor', phone: '+998901115500', guests: 250, menu_id: menu } });
    expect(b.statusCode, b.body).toBe(201);
    expect(b.json().total).toBe(59000000);
    const busy = await app.inject({ method: 'POST', url: '/v1/ev/bookings', headers: bearer(owner),
      payload: { hall_id: hall, event_on: day, customer_name: 'Boshqa', phone: '+998901115501', guests: 100 } });
    expect(busy.statusCode).toBe(409);
    const pay = () => app.inject({ method: 'POST', url: `/v1/ev/bookings/${b.json().id}/payments`, headers: idem(owner, `s25-ev-${run}`), payload: { amount: 10000000, payment_type: 'naqd' } });
    expect((await pay()).json().debt).toBe(49000000);
    expect((await pay()).json().replayed).toBe(true);
    const cal = (await app.inject({ method: 'GET', url: `/v1/ev/bookings?from=${today()}&to=${plus(today(), 40)}`, headers: bearer(owner) })).json();
    expect(cal).toHaveLength(1);
    expect(cal[0]).toMatchObject({ hall: 'Oq zal', guests: 250, paid: 10000000 });
    expect((await app.inject({ method: 'GET', url: '/v1/ev/stats', headers: bearer(owner) })).json()).toMatchObject({ upcoming: 1, paid_month: 10000000 });
  });

  it('turizm: tur, joylar, bron, qarz', async () => {
    const tour = (await app.inject({ method: 'POST', url: '/v1/tr/tours', headers: bearer(owner),
      payload: { name: 'Dubay 6 kun', destination: 'BAA', start_on: plus(today(), 15), end_on: plus(today(), 20), seats: 5, price: 12000000, cost: 9500000 } })).json().id;
    const bk = await app.inject({ method: 'POST', url: '/v1/tr/bookings', headers: bearer(owner),
      payload: { tour_id: tour, customer_name: 'Oila', phone: '+998901116600', passport: 'ab1234567', persons: 3 } });
    expect(bk.statusCode, bk.body).toBe(201);
    expect(bk.json()).toMatchObject({ total: 36000000, free: 2 });
    expect((await app.inject({ method: 'POST', url: '/v1/tr/bookings', headers: bearer(owner),
      payload: { tour_id: tour, customer_name: 'X', phone: '+998901116601', persons: 3 } })).statusCode).toBe(409);
    await app.inject({ method: 'POST', url: `/v1/tr/bookings/${bk.json().id}/payments`, headers: idem(owner, `s25-tr-${run}`), payload: { amount: 20000000, payment_type: 'karta' } });
    const tours = (await app.inject({ method: 'GET', url: '/v1/tr/tours', headers: bearer(owner) })).json();
    expect(tours[0]).toMatchObject({ sold: 3, revenue: 36000000, paid: 20000000 });
    const full = (await app.inject({ method: 'GET', url: `/v1/tr/tours/${tour}`, headers: bearer(owner) })).json();
    expect(full.bookings[0]).toMatchObject({ passport: 'AB1234567', paid: 20000000 });
    expect(full.bookings[0].payments).toHaveLength(1);
  });

  it("texnik xizmat: shartnoma, usta o'z tashrifi (pulsiz), bajardi, qarz", async () => {
    const cl = (await app.inject({ method: 'POST', url: '/v1/mt/clients', headers: bearer(owner), payload: { name: '"Bahor" biznes markazi', phone: '+998901117700' } })).json().id;
    const ct = await app.inject({ method: 'POST', url: '/v1/mt/contracts', headers: bearer(owner),
      payload: { client_id: cl, object: 'Lift 2 dona', every_months: 1, fee: 1500000, start_on: today(), technician_id: techId } });
    expect(ct.statusCode, ct.body).toBe(201);
    const mine = (await app.inject({ method: 'GET', url: '/v1/mt/visits', headers: bearer(tech) })).json();
    expect(mine).toHaveLength(1);
    expect(mine[0].amount).toBeUndefined();
    expect((await app.inject({ method: 'GET', url: '/v1/mt/visits', headers: bearer(tech2) })).json()).toHaveLength(0);
    expect((await app.inject({ method: 'POST', url: `/v1/mt/visits/${mine[0].id}/status`, headers: bearer(tech2), payload: { status: 'done' } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: `/v1/mt/visits/${mine[0].id}/status`, headers: bearer(tech), payload: { status: 'done', amount: 1 } })).statusCode).toBe(403);
    const done = await app.inject({ method: 'POST', url: `/v1/mt/visits/${mine[0].id}/status`, headers: bearer(tech), payload: { status: 'done', report: 'Arqonlar moylandi' } });
    expect(done.statusCode, done.body).toBe(200);
    const c = (await app.inject({ method: 'GET', url: `/v1/mt/contracts/${ct.json().id}`, headers: bearer(owner) })).json();
    expect(c.balance).toMatchObject({ charged: 1500000, debt: 1500000 });
    expect(c.visits.find((v: { status: string }) => v.status === 'done')).toMatchObject({ report: 'Arqonlar moylandi', technician: 'Usta Rustam' });
    const pay = await app.inject({ method: 'POST', url: `/v1/mt/contracts/${ct.json().id}/payments`, headers: idem(owner, `s25-mt-${run}`), payload: { amount: 1500000, payment_type: 'otkazma' } });
    expect(pay.json().balance.debt).toBe(0);
    expect((await app.inject({ method: 'GET', url: '/v1/mt/contracts', headers: bearer(tech) })).statusCode).toBe(403);
  });
});
