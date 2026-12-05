// Asosiy vositalar (029), tijorat takliflari (030), ta'tillar (031): asosiy oqimlar va ruxsatlar.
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

describe('vositalar, takliflar, ta\'tillar', () => {
  const slug = `s21-${run}`;
  let owner = '';
  let staff = '';
  let empId = '';

  beforeAll(async () => {
    const phone = '+998902100001';
    const c = await app.inject({ method: 'POST', url: '/v1/admin/tenants', headers: { 'x-admin-key': ADMIN },
      payload: { slug, name: 'Firma', modules: ['shop', 'staff', 'accounting'], owner: { name: 'Egasi', phone, pin: '1234' } } });
    expect(c.statusCode, c.body).toBe(201);
    owner = (await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone, pin: '1234' } })).json().access_token;
    const ph = '+998902100002';
    const u = await app.inject({ method: 'POST', url: '/v1/users', headers: bearer(owner), payload: { name: 'Sotuvchi', phone: ph, role: 'staff', pin: '5678' } });
    const dev = crypto.randomUUID();
    await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone: ph, pin: '5678', device_id: dev } });
    await app.inject({ method: 'POST', url: `/v1/devices/${dev}/approve`, headers: bearer(owner), payload: {} });
    staff = (await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone: ph, pin: '5678', device_id: dev } })).json().access_token;
    const e = await app.inject({ method: 'POST', url: '/v1/employees', headers: bearer(owner), payload: { name: 'Sotuvchi', position: 'Sotuvchi', salary_amount: 3000000, user_id: u.json().id } });
    expect(e.statusCode, e.body).toBe(201);
    empId = e.json().id;
  });

  it('asosiy vosita: qo\'shish, ro\'yxat, jadval, sotish', async () => {
    const a = await app.inject({ method: 'POST', url: '/v1/acc/assets', headers: bearer(owner),
      payload: { name: 'Muzlatgich', category: '0150', cost: 6000000, acquired_on: today(), useful_months: 60, pay_method: 'naqd' } });
    expect(a.statusCode, a.body).toBe(201);
    const list = (await app.inject({ method: 'GET', url: '/v1/acc/assets', headers: bearer(owner) })).json();
    expect(list[0]).toMatchObject({ name: 'Muzlatgich', monthly: 100000, accumulated: 0, book_value: 6000000 });
    const one = (await app.inject({ method: 'GET', url: `/v1/acc/assets/${a.json().id}`, headers: bearer(owner) })).json();
    expect(one.schedule).toHaveLength(60);
    expect(one.schedule[0].posted).toBe(false);
    expect((await app.inject({ method: 'POST', url: `/v1/acc/assets/${a.json().id}/dispose`, headers: bearer(owner), payload: { disposed_on: today(), kind: 'sold' } })).statusCode).toBe(400);
    const d = await app.inject({ method: 'POST', url: `/v1/acc/assets/${a.json().id}/dispose`, headers: bearer(owner),
      payload: { disposed_on: today(), kind: 'sold', sale_price: 6500000, sale_method: 'naqd' } });
    expect(d.json()).toMatchObject({ accumulated: 0, residual: 6000000 });
    const tv = (await app.inject({ method: 'GET', url: `/v1/acc/turnover?from=${today()}&to=${today()}`, headers: bearer(owner) })).json();
    expect(tv.find((x: { code: string }) => x.code === '0150').closing).toBe(0);
    expect(tv.find((x: { code: string }) => x.code === '5010').closing).toBe(500000);   // −6 000 000 + 6 500 000
  });

  it('taklif: tuzish, qabul, sotuvga aylantirish', async () => {
    const p = (await app.inject({ method: 'POST', url: '/v1/products', headers: bearer(owner),
      payload: { code: 'K1', name: 'Kreslo', sell_price: 1200000, buy_price: 800000, initial_stock: 10 } })).json().id;
    expect((await app.inject({ method: 'GET', url: '/v1/quotes', headers: bearer(staff) })).statusCode).toBe(403);
    const q = await app.inject({ method: 'POST', url: '/v1/quotes', headers: bearer(owner),
      payload: { customer_name: 'Mega MChJ', customer_phone: '+998901112233', items: [{ product_id: p, qty: 5, price: 1100000 }] } });
    expect(q.statusCode, q.body).toBe(201);
    expect(q.json().total).toBe(5500000);
    const id = q.json().id;
    await app.inject({ method: 'POST', url: `/v1/quotes/${id}/status`, headers: bearer(owner), payload: { status: 'accepted' } });
    const conv = () => app.inject({ method: 'POST', url: `/v1/quotes/${id}/convert`, headers: idem(owner, `s21-q-${run}`), payload: { payment_type: 'nasiya' } });
    const s1 = await conv();
    expect(s1.statusCode, s1.body).toBe(200);
    expect(s1.json()).toMatchObject({ total: 5500000, discount: 500000 });
    expect((await conv()).json().id).toBe(s1.json().id);
    const one = (await app.inject({ method: 'GET', url: `/v1/quotes/${id}`, headers: bearer(owner) })).json();
    expect(one).toMatchObject({ status: 'converted', tenant_name: 'Firma', total: 5500000 });
    expect(one.items[0]).toMatchObject({ name: 'Kreslo', qty: 5, price: 1100000 });
  });

  it("ta'til: xodim ariza beradi, egasi tasdiqlaydi", async () => {
    const y = new Date().getFullYear() + 1;
    const req = await app.inject({ method: 'POST', url: '/v1/leaves', headers: bearer(staff),
      payload: { employee_id: empId, kind: 'tatil', from_on: `${y}-06-01`, to_on: `${y}-06-10`, approve: true } });
    expect(req.statusCode, req.body).toBe(201);
    const mine = (await app.inject({ method: 'GET', url: '/v1/leaves', headers: bearer(staff) })).json();
    expect(mine[0]).toMatchObject({ status: 'pending', days: 10 });   // xodim o'zi tasdiqlay olmaydi
    expect((await app.inject({ method: 'POST', url: `/v1/leaves/${mine[0].id}/decide`, headers: bearer(staff), payload: { status: 'approved' } })).statusCode).toBe(403);
    const ok = await app.inject({ method: 'POST', url: `/v1/leaves/${mine[0].id}/decide`, headers: bearer(owner), payload: { status: 'approved' } });
    expect(ok.json().balance).toMatchObject({ entitled: 21, used: 10, left: 11 });
    const bal = (await app.inject({ method: 'GET', url: `/v1/leaves/balance?year=${y}`, headers: bearer(staff) })).json();
    expect(bal).toHaveLength(1);
    expect(bal[0].balance.left).toBe(11);
    const other = await app.inject({ method: 'POST', url: '/v1/leaves', headers: bearer(staff),
      payload: { employee_id: crypto.randomUUID(), kind: 'kasal', from_on: `${y}-07-01`, to_on: `${y}-07-02` } });
    expect(other.statusCode).toBe(403);
  });
});
