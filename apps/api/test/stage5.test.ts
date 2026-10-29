// 5-bosqich API testlari: filiallar — tanlov sarlavhasi, ko'chirish, filial bo'yicha qoldiq/sotuv/hisobot, biriktirilgan kassir.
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
let n = 0;
const key = () => `k5-${run}-${String(++n).padStart(4, '0')}`;

describe('filiallar', () => {
  const slug = `s5-${run}`;
  let owner = '';
  let main = '';
  let b2 = '';
  let pid = '';

  beforeAll(async () => {
    const phone = '+998901260001';
    await app.inject({ method: 'POST', url: '/v1/admin/tenants', headers: { 'x-admin-key': ADMIN },
      payload: { slug, name: 'S5', owner: { name: 'Egasi', phone, pin: '1234' } } });
    owner = (await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone, pin: '1234' } })).json().access_token;
    pid = (await app.inject({ method: 'POST', url: '/v1/products', headers: bearer(owner),
      payload: { code: 'F1', name: 'Filial choyi', sell_price: 10000, buy_price: 7000, initial_stock: 20 } })).json().id;
  });

  it('filial qo\'shish, ro\'yxat', async () => {
    const c = await app.inject({ method: 'POST', url: '/v1/branches', headers: bearer(owner), payload: { name: 'Yunusobod' } });
    expect(c.statusCode, c.body).toBe(201);
    b2 = c.json().id;
    const list = (await app.inject({ method: 'GET', url: '/v1/branches', headers: bearer(owner) })).json();
    expect(list.items).toHaveLength(2);
    main = list.items.find((b: { is_main: boolean }) => b.is_main).id;
    expect(list.current).toBe(main);
    expect(list.fixed).toBeNull();
  });

  it('qoldiq filial bo\'yicha; ko\'chirish; sotuv tanlangan filialda', async () => {
    const at = (b?: string) => ({ ...bearer(owner), ...(b ? { 'x-branch-id': b } : {}) });
    const stockAt = async (b?: string) =>
      (await app.inject({ method: 'GET', url: '/v1/products', headers: at(b) })).json().items[0].stock as number;
    expect(await stockAt()).toBe(20);
    expect(await stockAt(b2)).toBe(0);

    const no = await app.inject({ method: 'POST', url: '/v1/sales', headers: { ...at(b2), 'idempotency-key': key() },
      payload: { payment_type: 'naqd', items: [{ product_id: pid, qty: 1 }] } });
    expect(no.json().code).toBe('insufficient_stock');

    const tr = await app.inject({ method: 'POST', url: '/v1/transfers', headers: { ...at(main), 'idempotency-key': key() },
      payload: { to_branch: b2, items: [{ product_id: pid, qty: 6 }] } });
    expect(tr.statusCode, tr.body).toBe(201);
    expect(await stockAt(b2)).toBe(6);
    expect(await stockAt(main)).toBe(14);
    expect(await stockAt()).toBe(20);

    const s = await app.inject({ method: 'POST', url: '/v1/sales', headers: { ...at(b2), 'idempotency-key': key() },
      payload: { payment_type: 'karta', items: [{ product_id: pid, qty: 2 }] } });
    expect(s.statusCode, s.body).toBe(201);
    expect(await stockAt(b2)).toBe(4);
    expect((await app.inject({ method: 'GET', url: '/v1/dashboard', headers: at(b2) })).json().revenue).toBe(20000);
    expect((await app.inject({ method: 'GET', url: '/v1/dashboard', headers: at(main) })).json().revenue).toBe(0);
    expect((await app.inject({ method: 'GET', url: '/v1/dashboard', headers: at() })).json().revenue).toBe(20000);
  });

  it('kassir filialga biriktirilgan: sarlavhasiz ham o\'z filiali', async () => {
    const phone = '+998901260002';
    const u = (await app.inject({ method: 'POST', url: '/v1/users', headers: bearer(owner),
      payload: { name: 'K', phone, role: 'cashier', pin: '5555' } })).json();
    const put = await app.inject({ method: 'PUT', url: `/v1/users/${u.id}/branch`, headers: bearer(owner), payload: { branch_id: b2 } });
    expect(put.statusCode, put.body).toBe(200);
    const dev = '01900000-0000-7000-8000-0000000000f5';
    await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone, pin: '5555', device_id: dev } });
    await app.inject({ method: 'POST', url: `/v1/devices/${dev}/approve`, headers: bearer(owner) });
    const cashier = (await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone, pin: '5555', device_id: dev } })).json().access_token;
    const list = (await app.inject({ method: 'GET', url: '/v1/branches', headers: bearer(cashier) })).json();
    expect(list.fixed).toBe(b2);
    const p = (await app.inject({ method: 'GET', url: '/v1/products', headers: { ...bearer(cashier), 'x-branch-id': main } })).json();
    expect(p.items[0].stock).toBe(4);   // asosiy filial so'ralsa ham — o'z filiali
    expect((await app.inject({ method: 'POST', url: '/v1/transfers', headers: { ...bearer(cashier), 'idempotency-key': key() },
      payload: { to_branch: main, items: [{ product_id: pid, qty: 1 }] } })).statusCode).toBe(403);
  });

  it('hisobot filial bo\'yicha va arxiv qoidalari', async () => {
    const day = new Date(Date.now() + 5 * 3600_000).toISOString().slice(0, 10);
    const rep = (b: string) => app.inject({ method: 'GET', url: `/v1/reports?from=${day}&to=${day}`, headers: { ...bearer(owner), 'x-branch-id': b } });
    expect((await rep(b2)).json().totals.revenue).toBe(20000);
    expect((await rep(main)).json().totals.revenue).toBe(0);
    const arch = await app.inject({ method: 'PATCH', url: `/v1/branches/${b2}`, headers: bearer(owner), payload: { archived: true } });
    expect(arch.json().code).toBe('branch_has_stock');
    const archMain = await app.inject({ method: 'PATCH', url: `/v1/branches/${main}`, headers: bearer(owner), payload: { archived: true } });
    expect(archMain.json().code).toBe('main_branch');
  });
});
