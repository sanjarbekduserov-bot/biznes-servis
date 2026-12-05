// 062–064: avtoservis, buyurtma sexi, suv yetkazish — oqim va ruxsatlar (usta/kuryer faqat o'ziniki, pulsiz).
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

const login = async (slug: string, phone: string, pin: string, owner: string) => {
  const dev = crypto.randomUUID();
  await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone, pin, device_id: dev } });
  await app.inject({ method: 'POST', url: `/v1/devices/${dev}/approve`, headers: bearer(owner), payload: {} });
  return (await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone, pin, device_id: dev } })).json().access_token as string;
};

describe('avtoservis, buyurtma sexi, suv', () => {
  let owner = '';
  let cashier = '';
  let master = '';
  let courier = '';
  let masterId = '';
  let courierId = '';
  const slug = `s37-${run}`;

  beforeAll(async () => {
    const phone = '+998903700001';
    const c = await app.inject({ method: 'POST', url: '/v1/admin/tenants', headers: { 'x-admin-key': ADMIN },
      payload: { slug, name: 'Servis', modules: ['autoservice', 'shop', 'atelier', 'water'], owner: { name: 'Egasi', phone, pin: '1234' } } });
    expect(c.statusCode, c.body).toBe(201);
    owner = (await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone, pin: '1234' } })).json().access_token;
    const add = async (name: string, ph: string, role: string) => {
      const u = await app.inject({ method: 'POST', url: '/v1/users', headers: bearer(owner), payload: { name, phone: ph, role, pin: '5678' } });
      expect(u.statusCode, u.body).toBe(201);
      return u.json().id as string;
    };
    await add('Kassir', '+998903700002', 'cashier');
    masterId = await add('Usta', '+998903700003', 'master');
    courierId = await add('Kuryer', '+998903700004', 'courier');
    cashier = await login(slug, '+998903700002', '5678', owner);
    master = await login(slug, '+998903700003', '5678', owner);
    courier = await login(slug, '+998903700004', '5678', owner);
  });

  it("avtoservis: buyurtma, qism, to'lov, topshirish, mexanik cheklovi, hisobot", async () => {
    const pid = (await app.inject({ method: 'POST', url: '/v1/products', headers: bearer(owner), payload: { code: 'OIL', name: 'Moy', sell_price: 80000, buy_price: 60000, initial_stock: 10 } })).json().id;
    const o = await app.inject({ method: 'POST', url: '/v1/as/orders', headers: idem(cashier, `s37-as-${run}`),
      payload: { plate: '01 a 123 bc', model: 'Cobalt', owner_name: 'Aziz', phone: '+998901234567', mileage: 85000, complaint: 'Moy', mechanic_id: masterId } });
    expect(o.statusCode, o.body).toBe(201);
    const id = o.json().id;
    const other = (await app.inject({ method: 'POST', url: '/v1/as/orders', headers: idem(cashier, `s37-as2-${run}`), payload: { plate: '10B456CD' } })).json().id;
    expect((await app.inject({ method: 'POST', url: `/v1/as/orders/${other}/mechanic`, headers: bearer(master), payload: { mechanic_id: masterId } })).statusCode).toBe(403);
    const set = await app.inject({ method: 'POST', url: `/v1/as/orders/${id}/mechanic`, headers: bearer(cashier), payload: { mechanic_id: masterId } });
    expect(set.statusCode, set.body).toBe(200);
    expect((await app.inject({ method: 'POST', url: `/v1/as/orders/${id}/lines`, headers: bearer(cashier), payload: { name: 'Almashtirish', price: 50000 } })).statusCode).toBe(201);
    expect((await app.inject({ method: 'POST', url: `/v1/as/orders/${id}/lines`, headers: bearer(cashier), payload: { product_id: pid, qty: 2 } })).statusCode).toBe(201);
    expect((await app.inject({ method: 'GET', url: '/v1/products?q=Moy', headers: bearer(owner) })).json().items[0].stock).toBe(8);
    // Mexanik: faqat o'ziniki, narxsiz; qator qo'sha olmaydi
    const mine = (await app.inject({ method: 'GET', url: '/v1/as/orders', headers: bearer(master) })).json();
    expect(mine).toHaveLength(1);
    expect(mine[0].total).toBeNull();
    const card = (await app.inject({ method: 'GET', url: `/v1/as/orders/${id}`, headers: bearer(master) })).json();
    expect(card.works_total).toBe(0);
    expect(card.lines[0].price).toBe(0);
    expect((await app.inject({ method: 'GET', url: `/v1/as/orders/${other}`, headers: bearer(master) })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: `/v1/as/orders/${id}/lines`, headers: bearer(master), payload: { name: 'X', price: 1 } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: `/v1/as/orders/${id}/status`, headers: bearer(master), payload: { status: 'repair' } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: `/v1/as/orders/${id}/status`, headers: bearer(master), payload: { status: 'cancelled' } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: `/v1/as/orders/${id}/status`, headers: bearer(master), payload: { status: 'ready' } })).statusCode).toBe(200);
    // Kassir chegirma bera olmaydi, to'lovsiz topshirib bo'lmaydi
    expect((await app.inject({ method: 'POST', url: `/v1/as/orders/${id}/status`, headers: bearer(cashier), payload: { status: 'issued', discount: 100 } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: `/v1/as/orders/${id}/status`, headers: bearer(cashier), payload: { status: 'issued' } })).json().code).toBe('as_not_paid');
    const p = await app.inject({ method: 'POST', url: `/v1/as/orders/${id}/payments`, headers: idem(cashier, `s37-asp-${run}`), payload: { amount: 210000, payment_type: 'naqd' } });
    expect(p.statusCode, p.body).toBe(201);
    expect(p.json().left).toBe(0);
    expect((await app.inject({ method: 'POST', url: `/v1/as/orders/${id}/status`, headers: bearer(cashier), payload: { status: 'issued', next_service_on: new Date().toLocaleDateString('sv-SE') } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/v1/as/service-due', headers: bearer(cashier) })).json()[0]).toMatchObject({ plate: '01A123BC' });
    const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Tashkent' });
    const rep = (await app.inject({ method: 'GET', url: `/v1/as/report?from=${today}&to=${today}`, headers: bearer(owner) })).json();
    expect(rep[0]).toMatchObject({ name: 'Usta', works: 50000, parts: 160000, share: 20000 });
    expect((await app.inject({ method: 'GET', url: '/v1/as/stats', headers: bearer(cashier) })).json()).toMatchObject({ in_work: 1, ready: 0 });
  });

  it("buyurtma sexi: avans, o'lchov, usta, topshirish", async () => {
    const o = await app.inject({ method: 'POST', url: '/v1/at/orders', headers: idem(cashier, `s37-at-${run}`),
      payload: { customer: { name: 'Dilnoza', phone: '+998901112201', measurements: { Bel: '68' } }, title: "Ko'ylak", price: 500000, due_on: '2030-02-01', master_id: masterId, prepay: 200000, payment_type: 'naqd' } });
    expect(o.statusCode, o.body).toBe(201);
    expect(o.json().left).toBe(300000);
    const id = o.json().id;
    const cust = (await app.inject({ method: 'GET', url: '/v1/at/customers?phone=%2B998901112201', headers: bearer(cashier) })).json();
    expect(cust.measurements.Bel).toBe('68');
    const m = (await app.inject({ method: 'GET', url: `/v1/at/orders/${id}`, headers: bearer(master) })).json();
    expect(m).toMatchObject({ title: "Ko'ylak", price: 0, payments: [] });
    expect(m.measurements.Bel).toBe('68');
    expect((await app.inject({ method: 'POST', url: `/v1/at/orders/${id}/status`, headers: bearer(master), payload: { status: 'work' } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: `/v1/at/orders/${id}/status`, headers: bearer(master), payload: { status: 'ready' } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: `/v1/at/orders/${id}/status`, headers: bearer(master), payload: { status: 'issued' } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: `/v1/at/orders/${id}/status`, headers: bearer(cashier), payload: { status: 'issued' } })).json().code).toBe('at_not_paid');
    expect((await app.inject({ method: 'POST', url: `/v1/at/orders/${id}/payments`, headers: idem(cashier, `s37-atp-${run}`), payload: { amount: 300000, payment_type: 'karta' } })).statusCode).toBe(201);
    expect((await app.inject({ method: 'POST', url: `/v1/at/orders/${id}/costs`, headers: bearer(cashier), payload: { name: 'Mato', amount: 150000, method: 'naqd' } })).statusCode).toBe(201);
    expect((await app.inject({ method: 'POST', url: `/v1/at/orders/${id}/status`, headers: bearer(cashier), payload: { status: 'issued' } })).statusCode).toBe(200);
    const full = (await app.inject({ method: 'GET', url: `/v1/at/orders/${id}`, headers: bearer(cashier) })).json();
    expect(full).toMatchObject({ status: 'issued', paid: 500000 });
    expect(full.costs[0].amount).toBe(150000);
    expect((await app.inject({ method: 'GET', url: '/v1/at/stats', headers: bearer(cashier) })).json().paid_month).toBe(500000);
  });

  it("suv: mijoz, buyurtma, kuryer, idish, naqd topshirish", async () => {
    expect((await app.inject({ method: 'PUT', url: '/v1/wd/settings', headers: bearer(owner), payload: { price: 15000, interval_days: 1 } })).statusCode).toBe(200);
    const c = await app.inject({ method: 'POST', url: '/v1/wd/clients', headers: bearer(cashier), payload: { name: 'Ofis', phone: '+998901112301', address: 'Chilonzor' } });
    expect(c.statusCode, c.body).toBe(201);
    const cid = c.json().id;
    const o = await app.inject({ method: 'POST', url: '/v1/wd/orders', headers: idem(cashier, `s37-wd-${run}`), payload: { client_id: cid, qty: 3, courier_id: courierId } });
    expect(o.statusCode, o.body).toBe(201);
    expect(o.json().amount).toBe(45000);
    const o2 = (await app.inject({ method: 'POST', url: '/v1/wd/orders', headers: idem(cashier, `s37-wd2-${run}`), payload: { client_id: cid, qty: 1 } })).json().id;
    const list = (await app.inject({ method: 'GET', url: '/v1/wd/orders', headers: bearer(courier) })).json();
    expect(list).toHaveLength(1);
    expect((await app.inject({ method: 'POST', url: `/v1/wd/orders/${o2}/deliver`, headers: bearer(courier), payload: {} })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/v1/wd/clients', headers: bearer(courier) })).statusCode).toBe(403);
    const over = await app.inject({ method: 'POST', url: `/v1/wd/orders/${o.json().id}/deliver`, headers: bearer(courier), payload: { bottles_back: 50 } });
    expect(over.statusCode).toBe(409);
    expect(over.json().code).toBe('wd_bottles_too_many');
    const d = await app.inject({ method: 'POST', url: `/v1/wd/orders/${o.json().id}/deliver`, headers: bearer(courier), payload: { bottles_back: 1, cash: 30000 } });
    expect(d.statusCode, d.body).toBe(200);
    expect(d.json()).toMatchObject({ debt: 15000, bottles: 2 });
    expect((await app.inject({ method: 'GET', url: '/v1/wd/my-cash', headers: bearer(courier) })).json().cash).toBe(30000);
    expect((await app.inject({ method: 'POST', url: '/v1/wd/handovers', headers: bearer(cashier), payload: { courier_id: courierId, amount: 30000 } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: '/v1/wd/handovers', headers: bearer(owner), payload: { courier_id: courierId, amount: 40000 } })).json().code).toBe('handover_too_big');
    expect((await app.inject({ method: 'POST', url: '/v1/wd/handovers', headers: bearer(owner), payload: { courier_id: courierId, amount: 30000 } })).json().cash).toBe(0);
    const row = (await app.inject({ method: 'GET', url: '/v1/wd/clients?debt=1', headers: bearer(cashier) })).json()[0];
    expect(row).toMatchObject({ name: 'Ofis', debt: 15000, bottles: 2, has_open: true });
    expect((await app.inject({ method: 'GET', url: '/v1/wd/couriers', headers: bearer(cashier) })).json().find((x: { name: string }) => x.name === 'Kuryer').cash).toBe(0);
    expect((await app.inject({ method: 'POST', url: `/v1/wd/clients/${cid}/payments`, headers: idem(cashier, `s37-wdp-${run}`), payload: { amount: 15000, payment_type: 'karta' } })).json().debt).toBe(0);
    expect((await app.inject({ method: 'GET', url: '/v1/wd/stats', headers: bearer(cashier) })).json()).toMatchObject({ open_orders: 1, delivered_today: 3, bottles_out: 2 });
  });
});
