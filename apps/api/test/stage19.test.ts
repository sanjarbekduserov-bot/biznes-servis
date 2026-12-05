// Ta'minotchiga buyurtma (026): tavsiya, buyurtma, yuborish matni, qisman qabul (idempotent), USD, ruxsat.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { createPool } from '../src/lib/db.js';
import { TokenService } from '../src/lib/tokens.js';
import { orderText } from '../src/routes/purchaseOrders.js';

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

describe("ta'minotchiga buyurtma", () => {
  const slug = `s19-${run}`;
  let owner = '';
  let cashier = '';
  let oil = '';
  let sup = '';
  let order = '';

  beforeAll(async () => {
    const phone = '+998901990001';
    const c = await app.inject({ method: 'POST', url: '/v1/admin/tenants', headers: { 'x-admin-key': ADMIN },
      payload: { slug, name: 'Market', owner: { name: 'Egasi', phone, pin: '1234' } } });
    expect(c.statusCode, c.body).toBe(201);
    owner = (await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone, pin: '1234' } })).json().access_token;
    const ph = '+998901990002';
    await app.inject({ method: 'POST', url: '/v1/users', headers: bearer(owner), payload: { name: 'Kassir', phone: ph, role: 'cashier', pin: '5678' } });
    const dev = crypto.randomUUID();
    await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone: ph, pin: '5678', device_id: dev } });
    await app.inject({ method: 'POST', url: `/v1/devices/${dev}/approve`, headers: bearer(owner), payload: {} });
    cashier = (await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone: ph, pin: '5678', device_id: dev } })).json().access_token;
    oil = (await app.inject({ method: 'POST', url: '/v1/products', headers: bearer(owner),
      payload: { code: 'Y1', name: "Paxta yog'i", sell_price: 23000, buy_price: 19000, initial_stock: 3, min_stock: 10 } })).json().id;
    const s = await app.inject({ method: 'POST', url: '/v1/suppliers', headers: bearer(owner), payload: { name: 'Oltin don', phone: '+998901234500' } });
    expect(s.statusCode, s.body).toBe(201);
    sup = s.json().id;
  });

  it("tavsiya, buyurtma, matn, qisman qabul", async () => {
    expect((await app.inject({ method: 'GET', url: '/v1/po/suggest', headers: bearer(cashier) })).statusCode).toBe(403);
    const sg = (await app.inject({ method: 'GET', url: '/v1/po/suggest', headers: bearer(owner) })).json();
    expect(sg.find((x: { product_id: string }) => x.product_id === oil)).toMatchObject({ suggest: 17, supplier_id: null });   // 2 × 10 − 3

    const po = await app.inject({ method: 'POST', url: '/v1/po/orders', headers: bearer(owner),
      payload: { supplier_id: sup, expected_on: '2026-12-01', items: [{ product_id: oil, qty: 20, price: 18500 }] } });
    expect(po.statusCode, po.body).toBe(201);
    order = po.json().id;
    const d = (await app.inject({ method: 'GET', url: `/v1/po/orders/${order}`, headers: bearer(owner) })).json();
    expect(d.text).toContain("1. Paxta yog'i — 20 dona × 18 500 so'm");
    expect(d.text).toContain("Jami: 370 000 so'm");
    expect(d.text).toContain('Kerakli sana: 01.12.2026');

    expect((await app.inject({ method: 'POST', url: `/v1/po/orders/${order}/status`, headers: bearer(owner), payload: { status: 'sent' } })).statusCode).toBe(200);
    const rec = () => app.inject({ method: 'POST', url: `/v1/po/orders/${order}/receive`, headers: idem(owner, `s19-r-${run}`),
      payload: { payment_type: 'nasiya', items: [{ product_id: oil, qty: 12 }] } });
    const r1 = await rec();
    expect(r1.statusCode, r1.body).toBe(200);
    expect(r1.json()).toMatchObject({ status: 'partial', total: 222000 });
    expect((await rec()).json().purchase_id).toBe(r1.json().purchase_id);
    const list = (await app.inject({ method: 'GET', url: '/v1/po/orders?open=1', headers: bearer(owner) })).json();
    expect(list[0]).toMatchObject({ id: order, status: 'partial', received_pct: 60, supplier_name: 'Oltin don' });
    const pay = (await app.inject({ method: 'GET', url: '/v1/payables', headers: bearer(owner) })).json();
    expect(pay.find((x: { supplier_id: string }) => x.supplier_id === sup).balance).toBe(222000);
    // Qolganini kutmaslik — yopish
    expect((await app.inject({ method: 'POST', url: `/v1/po/orders/${order}/status`, headers: bearer(owner), payload: { status: 'received' } })).json().status).toBe('received');
  });

  it('USD buyurtma kurs bilan', async () => {
    const po = await app.inject({ method: 'POST', url: '/v1/po/orders', headers: bearer(owner),
      payload: { supplier_id: sup, currency: 'USD', items: [{ product_id: oil, qty: 10, price: 1.5 }] } });
    expect(po.statusCode).toBe(400);   // kurs yo'q
    const ok = await app.inject({ method: 'POST', url: '/v1/po/orders', headers: bearer(owner),
      payload: { supplier_id: sup, currency: 'USD', rate: 12750, items: [{ product_id: oil, qty: 10, price: 1.5 }] } });
    const id = ok.json().id;
    expect((await app.inject({ method: 'GET', url: `/v1/po/orders/${id}`, headers: bearer(owner) })).json().text).toContain('× 1,5 $');
    await app.inject({ method: 'POST', url: `/v1/po/orders/${id}/status`, headers: bearer(owner), payload: { status: 'sent' } });
    const r = await app.inject({ method: 'POST', url: `/v1/po/orders/${id}/receive`, headers: idem(owner, `s19-u-${run}`),
      payload: { payment_type: 'naqd', items: [{ product_id: oil, qty: 10 }] } });
    expect(r.json()).toMatchObject({ status: 'received', total: 191250 });   // 1.5 × 12 750 = 19 125 so'm
  });

  it('matn: qadoq bilan', () => {
    const t = orderText({ number: 7, tenant_name: 'Market', currency: 'UZS', expected_on: null, note: '' },
      [{ name: 'Cola', unit: 'dona', qty: 24, pack_size: 12, pack_unit: 'quti', price: 0 }]);
    expect(t).toBe('Buyurtma №7 — Market\n\n1. Cola — 24 dona (2 quti)');
  });
});
