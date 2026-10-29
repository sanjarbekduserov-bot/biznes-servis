// API integratsiya testlari: haqiqiy PostgreSQL (migratsiya qilingan) talab qilinadi.
// Ishga tushirish: DATABASE_URL=postgres://app_user:...@localhost/biznes pnpm --filter @biznes/api test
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
    ...process.env,
    NODE_ENV: 'test',
    JWT_SECRET: 'test-secret-test-secret-test-secret-123',
    ADMIN_API_KEY: ADMIN,
    AUTH_RATE_MAX: '1000',
    DATABASE_URL: process.env.DATABASE_URL ?? 'postgres://app_user:user_parol@127.0.0.1:5432/biznes',
  });
  app = await buildApp({
    config,
    db: createPool(config.DATABASE_URL, 5),
    sysDb: createPool(config.DATABASE_SYSTEM_URL, 2),
    tokens: new TokenService(config.JWT_SECRET, 900),
  });
});
afterAll(async () => {
  await app.deps.db.end();
  await app.deps.sysDb.end();
  await app.close();
});

async function createTenant(slug: string, phone: string, pin = '1234') {
  const res = await app.inject({
    method: 'POST', url: '/v1/admin/tenants', headers: { 'x-admin-key': ADMIN },
    payload: { slug, name: slug, owner: { name: 'Egasi', phone, pin } },
  });
  expect(res.statusCode, res.body).toBe(201);
  return res.json() as { tenant_id: string; owner_id: string };
}

async function login(tenant: string, phone: string, pin = '1234') {
  const res = await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant, phone, pin } });
  return res;
}

function bearer(token: string) { return { authorization: `Bearer ${token}` }; }
const phone = (n: number) => `+99890${(1000000 + n).toString().slice(-7)}`;

describe('kirish', () => {
  const slug = `t-${run}-a`;
  const ph = phone(11);

  it('admin kalitisiz mijoz yaratib bo\'lmaydi', async () => {
    const res = await app.inject({
      method: 'POST', url: '/v1/admin/tenants', headers: { 'x-admin-key': 'xato' },
      payload: { slug: 'xx-yy', name: 'x', owner: { name: 'x', phone: ph, pin: '1234' } },
    });
    expect(res.statusCode).toBe(403);
  });

  it('PIN bilan kiradi, refresh cookie oladi', async () => {
    await createTenant(slug, ph);
    const res = await login(slug, ph);
    expect(res.statusCode, res.body).toBe(200);
    const body = res.json();
    expect(body.user.role).toBe('owner');
    expect(body.user.permissions).toContain('sale.cancel');
    const cookie = res.cookies.find((c) => c.name === 'rt');
    expect(cookie?.httpOnly).toBe(true);
    expect(cookie?.sameSite?.toLowerCase()).toBe('strict');
  });

  it('noto\'g\'ri PIN — 401, 5 martadan keyin blok', async () => {
    for (let i = 0; i < 5; i++) expect((await login(slug, ph, '9999')).statusCode).toBe(401);
    const locked = await login(slug, ph, '1234');
    expect(locked.statusCode).toBe(429);
    expect(locked.json().code).toBe('account_locked');
  });

  it('mavjud bo\'lmagan foydalanuvchi ham bir xil javob oladi', async () => {
    const res = await login(slug, phone(99), '1234');
    expect(res.statusCode).toBe(401);
    expect(res.json().code).toBe('invalid_credentials');
  });

  it('refresh token almashadi; eski token qayta ishlatilsa butun oila bekor bo\'ladi', async () => {
    const s2 = `t-${run}-r`; const p2 = phone(12);
    await createTenant(s2, p2);
    const first = await login(s2, p2);
    const rt1 = first.cookies.find((c) => c.name === 'rt')!.value;

    const r2 = await app.inject({ method: 'POST', url: '/v1/auth/refresh', cookies: { rt: rt1 } });
    expect(r2.statusCode, r2.body).toBe(200);
    const rt2 = r2.cookies.find((c) => c.name === 'rt')!.value;
    expect(rt2).not.toBe(rt1);

    // O'g'irlangan eski token
    const reuse = await app.inject({ method: 'POST', url: '/v1/auth/refresh', cookies: { rt: rt1 } });
    expect(reuse.statusCode).toBe(401);
    expect(reuse.json().code).toBe('token_reused');
    // Endi yangi token ham ishlamaydi
    const after = await app.inject({ method: 'POST', url: '/v1/auth/refresh', cookies: { rt: rt2 } });
    expect(after.statusCode).toBe(401);
  });

  it('tokensiz so\'rov — 401', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/products' });
    expect(res.statusCode).toBe(401);
    expect(res.json().code).toBe('unauthorized');
  });
});

describe('do\'kon oqimi va izolyatsiya', () => {
  const sa = `t-${run}-s`; const pa = phone(21);
  const sb = `t-${run}-b`; const pb = phone(22);
  let tokA = ''; let tokB = ''; let productId = '';

  beforeAll(async () => {
    await createTenant(sa, pa);
    await createTenant(sb, pb);
    tokA = (await login(sa, pa)).json().access_token;
    tokB = (await login(sb, pb)).json().access_token;
  });

  it('tovar qo\'shadi va shtrix-kod bilan topadi', async () => {
    const res = await app.inject({
      method: 'POST', url: '/v1/products', headers: bearer(tokA),
      payload: { code: 'N1', name: 'Non', sell_price: 4000, buy_price: 3000, initial_stock: 5, barcodes: ['4780000099991'] },
    });
    expect(res.statusCode, res.body).toBe(201);
    productId = res.json().id;
    const bc = await app.inject({ method: 'GET', url: '/v1/products/by-barcode/4780000099991', headers: bearer(tokA) });
    expect(bc.statusCode).toBe(200);
    expect(bc.json().stock).toBe(5);
  });

  it('sotuv: Idempotency-Key majburiy, takror — o\'sha javob', async () => {
    const body = { payment_type: 'naqd', items: [{ product_id: productId, qty: 2 }] };
    const noKey = await app.inject({ method: 'POST', url: '/v1/sales', headers: bearer(tokA), payload: body });
    expect(noKey.statusCode).toBe(400);
    expect(noKey.json().code).toBe('idempotency_key_required');

    const h = { ...bearer(tokA), 'idempotency-key': `k-${run}-0001` };
    const s1 = await app.inject({ method: 'POST', url: '/v1/sales', headers: h, payload: body });
    expect(s1.statusCode, s1.body).toBe(201);
    expect(s1.json().total).toBe(8000);
    const s2 = await app.inject({ method: 'POST', url: '/v1/sales', headers: h, payload: body });
    expect(s2.statusCode).toBe(200);
    expect(s2.json().id).toBe(s1.json().id);
    expect(s2.json().replayed).toBe(true);
  });

  it('qoldiq yetmasa — 409 insufficient_stock', async () => {
    const res = await app.inject({
      method: 'POST', url: '/v1/sales', headers: { ...bearer(tokA), 'idempotency-key': `k-${run}-0002` },
      payload: { payment_type: 'naqd', items: [{ product_id: productId, qty: 100 }] },
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe('insufficient_stock');
    expect(res.json().details.items[0].stock).toBe(3);
  });

  it('nasiya mijozsiz — 400 validation', async () => {
    const res = await app.inject({
      method: 'POST', url: '/v1/sales', headers: { ...bearer(tokA), 'idempotency-key': `k-${run}-0003` },
      payload: { payment_type: 'nasiya', items: [{ product_id: productId, qty: 1 }] },
    });
    expect(res.statusCode).toBe(400);
  });

  it('B mijoz A ning tovarini ko\'rmaydi va sota olmaydi', async () => {
    const list = await app.inject({ method: 'GET', url: '/v1/products', headers: bearer(tokB) });
    expect(list.json().items).toHaveLength(0);
    const bc = await app.inject({ method: 'GET', url: '/v1/products/by-barcode/4780000099991', headers: bearer(tokB) });
    expect(bc.statusCode).toBe(404);
    const sale = await app.inject({
      method: 'POST', url: '/v1/sales', headers: { ...bearer(tokB), 'idempotency-key': `k-${run}-0004` },
      payload: { payment_type: 'naqd', items: [{ product_id: productId, qty: 1 }] },
    });
    expect(sale.statusCode).toBe(404);
    expect(sale.json().code).toBe('product_not_found');
  });

  it('bosh sahifa bugungi raqamlarni beradi', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/dashboard', headers: bearer(tokA) });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().revenue).toBe(8000);
    expect(res.json().sales_count).toBe(1);
  });

  it('soxta yoki boshqa kalit bilan imzolangan token — 401', async () => {
    const forged = new TokenService('boshqa-kalit-boshqa-kalit-boshqa-kalit', 900);
    const t = await forged.signAccess({ sub: 'x', tid: 'y', role: 'owner', perms: ['product.read'], sid: 'z' });
    const res = await app.inject({ method: 'GET', url: '/v1/products', headers: bearer(t) });
    expect(res.statusCode).toBe(401);
  });

  it('kassir sotuvni bekor qila olmaydi (403)', async () => {
    const tokens = app.deps.tokens;
    const me = await app.inject({ method: 'GET', url: '/v1/auth/me', headers: bearer(tokA) });
    const cashier = await tokens.signAccess({
      sub: me.json().user_id, tid: me.json().tenant_id, role: 'cashier',
      perms: ['product.read', 'sale.create'], sid: 'test',
    });
    const res = await app.inject({
      method: 'POST', url: `/v1/sales/${productId}/cancel`, headers: bearer(cashier), payload: { reason: 'test' },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe('forbidden');
  });
});
