// 056: qarz eslatmasi — jurnal, havola va ochiq qarz holati sahifasi, matnli sozlamalar.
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

describe('qarz eslatmasi', () => {
  let owner = '';
  let customer = '';

  beforeAll(async () => {
    const slug = `s33-${run}`;
    const phone = '+998903300001';
    const c = await app.inject({ method: 'POST', url: '/v1/admin/tenants', headers: { 'x-admin-key': ADMIN },
      payload: { slug, name: 'Oziq-ovqat', modules: ['shop'], owner: { name: 'Egasi', phone, pin: '1234' } } });
    expect(c.statusCode, c.body).toBe(201);
    owner = (await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone, pin: '1234' } })).json().access_token;
    const p = (await app.inject({ method: 'POST', url: '/v1/products', headers: bearer(owner),
      payload: { code: 'GR', name: 'Guruch', sell_price: 25000, buy_price: 20000, initial_stock: 50 } })).json().id;
    const s = await app.inject({ method: 'POST', url: '/v1/sales', headers: idem(owner, `s33-s-${run}`),
      payload: { payment_type: 'nasiya', customer: { name: 'Komil', phone: '+998901234500' }, items: [{ product_id: p, qty: 4 }] } });
    expect(s.statusCode, s.body).toBe(201);
    customer = s.json().customer_id;
  });

  it("sozlamalar, eslatma jurnali, havola va ochiq sahifa", async () => {
    const t = await app.inject({ method: 'PUT', url: '/v1/settings/texts', headers: bearer(owner),
      payload: { pay_card: '8600 0000 1111 2222', contact_phone: '+998901112233', debt_template: 'Hurmatli {ism}, qarzingiz {qarz}.' } });
    expect(t.statusCode, t.body).toBe(200);
    const r = await app.inject({ method: 'POST', url: `/v1/debts/${customer}/remind`, headers: bearer(owner), payload: { channel: 'telegram', text: 'Hurmatli Komil' } });
    expect(r.statusCode, r.body).toBe(201);
    const debts = (await app.inject({ method: 'GET', url: '/v1/debts', headers: bearer(owner) })).json();
    expect(debts[0]).toMatchObject({ name: 'Komil', balance: 100000, last_reminder_channel: 'telegram', reminders: 1 });
    const hist = (await app.inject({ method: 'GET', url: `/v1/debts/${customer}/reminders`, headers: bearer(owner) })).json();
    expect(hist[0]).toMatchObject({ channel: 'telegram', balance: 100000, user_name: 'Egasi' });
    const l1 = (await app.inject({ method: 'POST', url: `/v1/debts/${customer}/link`, headers: bearer(owner), payload: {} })).json().token;
    const l2 = (await app.inject({ method: 'POST', url: `/v1/debts/${customer}/link`, headers: bearer(owner), payload: {} })).json().token;
    expect(l1).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(l2).toBe(l1);
    const pub = await app.inject({ method: 'GET', url: `/v1/public/debt/${l1}` });
    expect(pub.statusCode, pub.body).toBe(200);
    expect(pub.json()).toMatchObject({ shop: 'Oziq-ovqat', customer: 'Komil', balance: 100000, pay_card: '8600 0000 1111 2222', contact_phone: '+998901112233' });
    expect(pub.json().debits).toHaveLength(1);
    const l3 = (await app.inject({ method: 'POST', url: `/v1/debts/${customer}/link`, headers: bearer(owner), payload: { renew: true } })).json().token;
    expect(l3).not.toBe(l1);
    expect((await app.inject({ method: 'GET', url: `/v1/public/debt/${l1}` })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/v1/public/debt/qisqa' })).statusCode).toBe(400);
  });
});
