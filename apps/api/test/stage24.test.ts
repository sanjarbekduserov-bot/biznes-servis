// Yetkazib berish (038), IMEI va kafolat (039), transport (040): API oqimlari va ruxsatlar (kuryer va haydovchi — faqat o'ziniki).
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

describe('yetkazib berish, IMEI va kafolat, transport', () => {
  const slug = `s24-${run}`;
  let owner = '';
  let cashier = '';
  let courier = '';
  let courierId = '';
  let courier2 = '';
  let driver = '';
  let driverId = '';

  beforeAll(async () => {
    const phone = '+998902400001';
    const c = await app.inject({ method: 'POST', url: '/v1/admin/tenants', headers: { 'x-admin-key': ADMIN },
      payload: { slug, name: 'Logistika', modules: ['shop', 'delivery', 'warranty', 'fleet', 'staff'], owner: { name: 'Egasi', phone, pin: '1234' } } });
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
    cashier = (await mk('+998902400002', 'cashier', 'Kassir')).token;
    const k = await mk('+998902400003', 'courier', 'Kuryer Bobur');
    courier = k.token; courierId = k.id;
    courier2 = (await mk('+998902400004', 'courier', 'Kuryer Jasur')).token;
    const d = await mk('+998902400005', 'driver', 'Haydovchi Akmal');
    driver = d.token; driverId = d.id;
  });

  it("yetkazib berish: buyurtma, kuryer o'z buyurtmasi, yetkazildi, pul topshirish", async () => {
    const zone = (await app.inject({ method: 'POST', url: '/v1/dl/zones', headers: bearer(owner), payload: { name: 'Chilonzor', fee: 20000, courier_fee: 10000 } })).json().id;
    expect((await app.inject({ method: 'POST', url: '/v1/dl/zones', headers: bearer(courier), payload: { name: 'X' } })).statusCode).toBe(403);
    const o = await app.inject({ method: 'POST', url: '/v1/dl/orders', headers: bearer(cashier),
      payload: { customer_name: 'Aziz', phone: '+998901112233', address: 'Chilonzor 9', zone_id: zone, amount: 200000, courier_id: courierId } });
    expect(o.statusCode, o.body).toBe(201);
    const id = o.json().id;
    // Boshqa kuryer ko'rmaydi va o'zgartira olmaydi
    expect((await app.inject({ method: 'GET', url: '/v1/dl/orders', headers: bearer(courier2) })).json()).toHaveLength(0);
    expect((await app.inject({ method: 'POST', url: `/v1/dl/orders/${id}/status`, headers: bearer(courier2), payload: { status: 'on_way' } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/v1/dl/orders', headers: bearer(courier) })).json()).toHaveLength(1);
    expect((await app.inject({ method: 'POST', url: `/v1/dl/orders/${id}/status`, headers: bearer(courier), payload: { status: 'cancelled' } })).statusCode).toBe(403);
    await app.inject({ method: 'POST', url: `/v1/dl/orders/${id}/status`, headers: bearer(courier), payload: { status: 'on_way' } });
    const del = await app.inject({ method: 'POST', url: `/v1/dl/orders/${id}/status`, headers: bearer(courier), payload: { status: 'delivered' } });
    expect(del.json().collected).toBe(220000);
    expect((await app.inject({ method: 'GET', url: '/v1/dl/me', headers: bearer(courier) })).json()).toMatchObject({ cash: 220000, delivered_today: 1, fee_month: 10000 });
    const ho = () => app.inject({ method: 'POST', url: '/v1/dl/handovers', headers: idem(cashier, `s24-ho-${run}`), payload: { courier_id: courierId } });
    expect((await ho()).json().cash).toBe(0);
    expect((await ho()).json().replayed).toBe(true);
    const couriers = (await app.inject({ method: 'GET', url: '/v1/dl/couriers', headers: bearer(owner) })).json();
    expect(couriers.find((x: { id: string }) => x.id === courierId)).toMatchObject({ cash: 0, delivered_today: 1 });
  });

  it("IMEI: ro'yxatga olish (boshqaruv), sotish (kassir), kafolat murojaati", async () => {
    const p = await app.inject({ method: 'POST', url: '/v1/products', headers: bearer(owner), payload: { code: 'X15', name: 'Telefon X15', sell_price: 3000000, buy_price: 2500000, initial_stock: 2 } });
    expect(p.statusCode, p.body).toBe(201);
    const pid = p.json().id;
    expect((await app.inject({ method: 'POST', url: '/v1/sn/receive', headers: bearer(cashier), payload: { product_id: pid, serials: ['111'] } })).statusCode).toBe(403);
    const rc = await app.inject({ method: 'POST', url: '/v1/sn/receive', headers: bearer(owner), payload: { product_id: pid, serials: ['353000000000017', '353000000000025'], warranty_months: 6 } });
    expect(rc.json().count).toBe(2);
    const dup = await app.inject({ method: 'POST', url: '/v1/sn/receive', headers: bearer(owner), payload: { product_id: pid, serials: ['353000000000017'] } });
    expect(dup.statusCode).toBe(409);
    const sell = await app.inject({ method: 'POST', url: '/v1/sn/sell', headers: idem(cashier, `s24-sn-${run}`),
      payload: { serials: ['353000000000017'], payment_type: 'naqd', customer: { name: 'Rustam', phone: '+998901119988' } } });
    expect(sell.statusCode, sell.body).toBe(201);
    expect(sell.json().total).toBe(3000000);
    const found = (await app.inject({ method: 'GET', url: '/v1/sn/units?q=0017', headers: bearer(cashier) })).json();
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ status: 'sold', customer_phone: '+998901119988' });
    const cl = await app.inject({ method: 'POST', url: '/v1/wc/claims', headers: bearer(cashier), payload: { serial: '353000000000017', complaint: 'Zaryad olmaydi' } });
    expect(cl.json().in_warranty).toBe(true);
    const close = await app.inject({ method: 'POST', url: `/v1/wc/claims/${cl.json().id}/status`, headers: bearer(cashier), payload: { status: 'closed' } });
    expect(close.statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: `/v1/wc/claims/${cl.json().id}/status`, headers: bearer(cashier), payload: { status: 'closed', outcome: 'repaired', resolution: 'Port almashtirildi' } })).statusCode).toBe(200);
    const unit = (await app.inject({ method: 'GET', url: `/v1/sn/units/${found[0].id}`, headers: bearer(cashier) })).json();
    expect(unit.claims[0]).toMatchObject({ outcome: 'repaired', in_warranty: true });
    expect((await app.inject({ method: 'GET', url: '/v1/sn/stats', headers: bearer(courier) })).statusCode).toBe(403);
  });

  it("transport: mashina, reys, haydovchi o'z reysi (pulsiz), xarajat, to'lov", async () => {
    const v = await app.inject({ method: 'POST', url: '/v1/fl/vehicles', headers: bearer(owner), payload: { plate: '01 A 123 BC', model: 'Isuzu', capacity: 5, driver_id: driverId } });
    expect(v.statusCode, v.body).toBe(201);
    const vid = v.json().id;
    const t = await app.inject({ method: 'POST', url: '/v1/fl/trips', headers: bearer(owner),
      payload: { vehicle_id: vid, customer_name: '"Baraka" MChJ', route_from: 'Toshkent', route_to: 'Buxoro', trip_on: today(), price: 5000000 } });
    expect(t.statusCode, t.body).toBe(201);
    const tid = t.json().id;
    const mine = (await app.inject({ method: 'GET', url: '/v1/fl/trips', headers: bearer(driver) })).json();
    expect(mine).toHaveLength(1);
    expect(mine[0].price).toBeNull();
    expect((await app.inject({ method: 'PATCH', url: `/v1/fl/trips/${tid}`, headers: bearer(driver), payload: { price: 1 } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: `/v1/fl/trips/${tid}/status`, headers: bearer(driver), payload: { status: 'on_way' } })).statusCode).toBe(200);
    const fuel = await app.inject({ method: 'POST', url: '/v1/fl/costs', headers: idem(driver, `s24-fl-${run}`),
      payload: { vehicle_id: vid, trip_id: tid, kind: 'yoqilgi', amount: 1200000, liters: 100, method: 'naqd' } });
    expect(fuel.statusCode, fuel.body).toBe(201);
    expect((await app.inject({ method: 'POST', url: `/v1/fl/trips/${tid}/status`, headers: bearer(driver), payload: { status: 'done', km: 560 } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: `/v1/fl/trips/${tid}/payments`, headers: bearer(driver), payload: { payment_type: 'naqd' } })).statusCode).toBe(403);
    const pay = await app.inject({ method: 'POST', url: `/v1/fl/trips/${tid}/payments`, headers: idem(owner, `s24-flp-${run}`), payload: { amount: 3000000, payment_type: 'otkazma' } });
    expect(pay.json().debt).toBe(2000000);
    const stats = (await app.inject({ method: 'GET', url: '/v1/fl/stats', headers: bearer(owner) })).json();
    expect(stats).toMatchObject({ vehicles: 1, on_way: 0, revenue_month: 5000000, costs_month: 1200000, debt: 2000000 });
    const vehicles = (await app.inject({ method: 'GET', url: '/v1/fl/vehicles', headers: bearer(owner) })).json();
    expect(vehicles[0]).toMatchObject({ plate: '01A123BC', revenue_month: 5000000, costs_month: 1200000, trips_month: 1 });
    expect((await app.inject({ method: 'GET', url: '/v1/fl/vehicles', headers: bearer(driver) })).json()[0].revenue_month).toBeUndefined();
  });
});
