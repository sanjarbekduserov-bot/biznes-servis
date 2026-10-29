// 3-bosqich API testlari: modul yoqilganligi, Xodimlar (davomat, oylik), CRM (Kanban, ziddiyat),
// obuna (Payme va Click: avtorizatsiya, imzo, to'liq oqim), super-admin.
import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { createPool } from '../src/lib/db.js';
import { TokenService } from '../src/lib/tokens.js';

const ADMIN = 'test-admin-key-0123456789abcdef0123456789';
const PAYME_KEY = 'payme-test-key';
const CLICK_SECRET = 'click-secret';
const run = Date.now().toString(36);
let app: FastifyInstance;

beforeAll(async () => {
  const config = loadConfig({
    ...process.env,
    NODE_ENV: 'test',
    JWT_SECRET: 'test-secret-test-secret-test-secret-123',
    ADMIN_API_KEY: ADMIN,
    AUTH_RATE_MAX: '1000',
    PAYME_MERCHANT_ID: 'm-123',
    PAYME_KEY,
    CLICK_SERVICE_ID: '111',
    CLICK_MERCHANT_ID: '222',
    CLICK_SECRET_KEY: CLICK_SECRET,
    GOOGLE_SA_EMAIL: 'nusxa@loyiha.iam.gserviceaccount.com',
    DATABASE_URL: process.env.DATABASE_URL ?? 'postgres://app_user:user_parol@127.0.0.1:5432/biznes',
  });
  app = await buildApp({ config, db: createPool(config.DATABASE_URL, 5), sysDb: createPool(config.DATABASE_SYSTEM_URL, 2), tokens: new TokenService(config.JWT_SECRET, 900) });
});
afterAll(async () => {
  await app.deps.db.end();
  await app.deps.sysDb.end();
  await app.close();
});

const bearer = (t: string) => ({ authorization: `Bearer ${t}` });
let n = 0;
const key = () => `k3-${run}-${String(++n).padStart(4, '0')}`;
const admin = { 'x-admin-key': ADMIN };

describe('3-bosqich', () => {
  const slug = `s3-${run}`;
  const ownerPhone = '+998901240001';
  let owner = '';
  let tenantId = '';

  beforeAll(async () => {
    const t = await app.inject({
      method: 'POST', url: '/v1/admin/tenants', headers: admin,
      payload: { slug, name: 'S3', owner: { name: 'Egasi', phone: ownerPhone, pin: '1234' } },
    });
    expect(t.statusCode, t.body).toBe(201);
    tenantId = t.json().tenant_id;
    owner = (await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone: ownerPhone, pin: '1234' } })).json().access_token;
  });

  it('modul yoqilmagan — 403 module_disabled; admin yoqgach ishlaydi', async () => {
    const off = await app.inject({ method: 'GET', url: '/v1/employees', headers: bearer(owner) });
    expect(off.statusCode).toBe(403);
    expect(off.json().code).toBe('module_disabled');
    const patch = await app.inject({ method: 'PATCH', url: `/v1/admin/tenants/${tenantId}`, headers: admin,
      payload: { modules: ['shop', 'staff', 'crm'] } });
    expect(patch.statusCode, patch.body).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/v1/employees', headers: bearer(owner) })).statusCode).toBe(200);
    const bad = await app.inject({ method: 'PATCH', url: `/v1/admin/tenants/${tenantId}`, headers: { 'x-admin-key': 'x'.repeat(40) },
      payload: { status: 'blocked' } });
    expect(bad.statusCode).toBe(403);
    const list = await app.inject({ method: 'GET', url: '/v1/admin/tenants', headers: admin });
    expect(list.json().some((x: { slug: string }) => x.slug === slug)).toBe(true);
  });

  it('xodim: o\'z telefonidan Keldim/Ketdim; boshqaruvchi oylikni ko\'radi va to\'laydi', async () => {
    const phone = '+998901240002';
    const u = await app.inject({ method: 'POST', url: '/v1/users', headers: bearer(owner),
      payload: { name: 'Olim', phone, role: 'staff', pin: '4321' } });
    expect(u.statusCode, u.body).toBe(201);
    const e = await app.inject({ method: 'POST', url: '/v1/employees', headers: bearer(owner),
      payload: { name: 'Olim', phone, user_id: u.json().id, salary_type: 'daily', salary_amount: 120000 } });
    expect(e.statusCode, e.body).toBe(201);
    const eid = e.json().id as string;

    // Xodim qurilmasi egasi tomonidan tasdiqlanadi
    const device = '01900000-0000-7000-8000-0000000000e1';
    await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone, pin: '4321', device_id: device, device_name: 'Tel' } });
    await app.inject({ method: 'POST', url: `/v1/devices/${device}/approve`, headers: bearer(owner) });
    const staff = (await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone, pin: '4321', device_id: device } })).json().access_token;

    const inKey = key();
    const ci = await app.inject({ method: 'POST', url: '/v1/attendance/check-in', headers: { ...bearer(staff), 'idempotency-key': inKey }, payload: {} });
    expect(ci.statusCode, ci.body).toBe(200);
    const again = await app.inject({ method: 'POST', url: '/v1/attendance/check-in', headers: { ...bearer(staff), 'idempotency-key': inKey }, payload: {} });
    expect(again.json().replayed).toBe(true);
    const dup = await app.inject({ method: 'POST', url: '/v1/attendance/check-in', headers: { ...bearer(staff), 'idempotency-key': key() }, payload: {} });
    expect(dup.json().code).toBe('already_checked_in');
    const me = await app.inject({ method: 'GET', url: '/v1/attendance/me', headers: bearer(staff) });
    expect(me.json().employee.id).toBe(eid);
    // Xodim boshqalar ro'yxatini va oylikni ko'rmaydi
    expect((await app.inject({ method: 'GET', url: '/v1/payroll', headers: bearer(staff) })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/v1/crm/orders', headers: bearer(staff) })).statusCode).toBe(403);

    const day = await app.inject({ method: 'GET', url: '/v1/attendance', headers: bearer(owner) });
    expect(day.json().find((x: { employee_id: string }) => x.employee_id === eid).state).toBe('present');
    // Davomat xaritasi: 7 kun, bugungi katak oxirida va "keldi" belgilangan
    const range = await app.inject({ method: 'GET', url: '/v1/attendance/range?days=7', headers: bearer(owner) });
    expect(range.statusCode, range.body).toBe(200);
    const mine = range.json().find((x: { id: string }) => x.id === eid);
    expect(mine.cells).toHaveLength(7);
    expect(mine.cells[6].in).toBeTruthy();
    expect((await app.inject({ method: 'GET', url: '/v1/attendance/range', headers: bearer(staff) })).statusCode).toBe(403);

    const adv = await app.inject({ method: 'POST', url: '/v1/salary-adjustments', headers: { ...bearer(owner), 'idempotency-key': key() },
      payload: { employee_id: eid, kind: 'advance', amount: 20000 } });
    expect(adv.statusCode, adv.body).toBe(201);
    const pr = await app.inject({ method: 'GET', url: '/v1/payroll', headers: bearer(owner) });
    const row = pr.json().find((x: { employee_id: string }) => x.employee_id === eid);
    expect(row.days).toBe(1);
    expect(row.to_pay).toBe(100000);
    const month = new Date().toISOString().slice(0, 8) + '01';
    const over = await app.inject({ method: 'POST', url: '/v1/salary-payments', headers: { ...bearer(owner), 'idempotency-key': key() },
      payload: { employee_id: eid, month, amount: 999999 } });
    expect(over.json().code).toBe('overpayment');
  });

  it('CRM: buyurtma, Kanban surish, versiya ziddiyati, to\'lov, bugungi ishlar', async () => {
    const o = await app.inject({ method: 'POST', url: '/v1/crm/orders', headers: { ...bearer(owner), 'idempotency-key': key() },
      payload: { title: 'Sayt', amount: 2000000, contact: { name: 'Dilshod', phone: '+998907770101' } } });
    expect(o.statusCode, o.body).toBe(201);
    const id = o.json().id as string;
    const board = await app.inject({ method: 'GET', url: '/v1/crm/orders', headers: bearer(owner) });
    expect(board.json().find((x: { id: string }) => x.id === id).contact).toBe('Dilshod');

    const m1 = await app.inject({ method: 'PATCH', url: `/v1/crm/orders/${id}`, headers: bearer(owner), payload: { version: 1, stage: 'proposal' } });
    expect(m1.json().version).toBe(2);
    const stale = await app.inject({ method: 'PATCH', url: `/v1/crm/orders/${id}`, headers: bearer(owner), payload: { version: 1, stage: 'won' } });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().code).toBe('version_conflict');

    const pay = await app.inject({ method: 'POST', url: `/v1/crm/orders/${id}/payments`, headers: { ...bearer(owner), 'idempotency-key': key() },
      payload: { amount: 500000 } });
    expect(pay.json().balance).toBe(1500000);

    const contactId = o.json().contact_id as string;
    const task = await app.inject({ method: 'POST', url: '/v1/crm/activities', headers: bearer(owner),
      payload: { contact_id: contactId, kind: 'task', text: 'Qo\'ng\'iroq qilish', due_at: new Date(Date.now() - 3600_000).toISOString() } });
    expect(task.statusCode, task.body).toBe(201);
    const noDue = await app.inject({ method: 'POST', url: '/v1/crm/activities', headers: bearer(owner),
      payload: { contact_id: contactId, kind: 'task', text: 'X' } });
    expect(noDue.statusCode).toBe(400);
    const today = await app.inject({ method: 'GET', url: '/v1/crm/today', headers: bearer(owner) });
    expect(today.json().tasks.length).toBeGreaterThanOrEqual(1);
    const card = await app.inject({ method: 'GET', url: `/v1/crm/contacts/${contactId}`, headers: bearer(owner) });
    expect(card.json().orders[0].paid).toBe(500000);
    const search = await app.inject({ method: 'GET', url: '/v1/crm/contacts?q=dilsh', headers: bearer(owner) });
    expect(search.json().items.length).toBe(1);
    // Statistika: 6 oylik qator, muddati o'tgan vazifa hisoblangan
    const st = await app.inject({ method: 'GET', url: '/v1/crm/stats', headers: bearer(owner) });
    expect(st.statusCode, st.body).toBe(200);
    expect(st.json().by_month).toHaveLength(6);
    expect(st.json().overdue_tasks).toBeGreaterThanOrEqual(1);
    expect(st.json().contacts).toBeGreaterThanOrEqual(1);
    expect(Array.isArray(st.json().stages)).toBe(true);
  });

  it('Google Sheets: fayl ulash, xato havola, hozir yangilash, uzish', async () => {
    const bad = await app.inject({ method: 'PUT', url: '/v1/sheets/shop', headers: bearer(owner), payload: { url: 'https://example.com/aaaaaaaaaaaaaaaa' } });
    expect(bad.json().code).toBe('invalid_sheet');
    const ok = await app.inject({ method: 'PUT', url: '/v1/sheets/crm', headers: bearer(owner),
      payload: { url: 'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-zz/edit' } });
    expect(ok.statusCode, ok.body).toBe(200);
    const list = (await app.inject({ method: 'GET', url: '/v1/sheets', headers: bearer(owner) })).json();
    expect(list.service_email).toContain('gserviceaccount');
    expect(list.links[0].spreadsheet_id).toBe('1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-zz');
    expect((await app.inject({ method: 'POST', url: '/v1/sheets/crm/sync', headers: bearer(owner), payload: {} })).json().queued).toBe(true);
    expect((await app.inject({ method: 'DELETE', url: '/v1/sheets/crm', headers: bearer(owner) })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/v1/sheets', headers: bearer(owner) })).json().links).toHaveLength(0);
  });

  describe('obuna', () => {
    let invoice: { id: string; number: number; amount: number };
    const payme = (method: string, params: unknown, auth = `Paycom:${PAYME_KEY}`) => app.inject({
      method: 'POST', url: '/v1/billing/payme',
      headers: { authorization: `Basic ${Buffer.from(auth).toString('base64')}` },
      payload: { jsonrpc: '2.0', id: 7, method, params },
    });

    beforeAll(async () => {
      const r = await app.inject({ method: 'POST', url: '/v1/billing/invoices', headers: bearer(owner), payload: { plan: 'biznes', months: 1 } });
      expect(r.statusCode, r.body).toBe(201);
      invoice = r.json();
    });

    it('to\'lov havolasi', async () => {
      const r = await app.inject({ method: 'GET', url: `/v1/billing/invoices/${invoice.id}/pay?provider=payme`, headers: bearer(owner) });
      const url = r.json().url as string;
      expect(url.startsWith('https://checkout.paycom.uz/')).toBe(true);
      expect(Buffer.from(url.split('/').pop()!, 'base64').toString()).toContain(`ac.invoice=${invoice.number};a=30000000`);
      const c = await app.inject({ method: 'GET', url: `/v1/billing/invoices/${invoice.id}/pay?provider=click`, headers: bearer(owner) });
      expect(c.json().url).toContain(`transaction_param=${invoice.number}`);
    });

    it('Payme: noto\'g\'ri kalit — -32504; to\'liq oqim obunani uzaytiradi', async () => {
      const bad = await payme('CheckPerformTransaction', {}, 'Paycom:wrong');
      expect(bad.statusCode).toBe(200);
      expect(bad.json().error.code).toBe(-32504);
      const account = { invoice: String(invoice.number) };
      expect((await payme('CheckPerformTransaction', { amount: 30000000, account })).json().result.allow).toBe(true);
      const c = await payme('CreateTransaction', { id: `pm-${run}`, time: Date.now(), amount: 30000000, account });
      expect(c.json().result.state).toBe(1);
      expect(c.json().id).toBe(7);
      const p = await payme('PerformTransaction', { id: `pm-${run}` });
      expect(p.json().result.state).toBe(2);
      const b = await app.inject({ method: 'GET', url: '/v1/billing', headers: bearer(owner) });
      expect(b.json().plan).toBe('biznes');
      expect(b.json().days_left).toBeGreaterThanOrEqual(28);
      expect(b.json().invoices[0].status).toBe('paid');
    });

    it('Payme: noto\'g\'ri JSON — HTTP 200 va -32700', async () => {
      const r = await app.inject({ method: 'POST', url: '/v1/billing/payme',
        headers: { authorization: `Basic ${Buffer.from(`Paycom:${PAYME_KEY}`).toString('base64')}`, 'content-type': 'application/json' },
        payload: '{"method": "CheckTransaction", ' });
      expect(r.statusCode).toBe(200);
      expect(r.json().error.code).toBe(-32700);
      // Boshqa route'larda oddiy JSON ishlayveradi
      const ok = await app.inject({ method: 'GET', url: '/v1/billing', headers: bearer(owner) });
      expect(ok.statusCode).toBe(200);
    });

    it('Click: imzo noto\'g\'ri — -1; prepare + complete', async () => {
      const inv = (await app.inject({ method: 'POST', url: '/v1/billing/invoices', headers: bearer(owner), payload: { plan: 'start', months: 1 } })).json();
      const base = { click_trans_id: `9${Date.now() % 1e9}`, service_id: '111', click_paydoc_id: '1', merchant_trans_id: String(inv.number),
        amount: '150000.00', error: '0', error_note: 'Success', sign_time: '2026-10-29 10:00:00' };
      const sign = (action: string, prepare = '') => createHash('md5').update(
        base.click_trans_id + base.service_id + CLICK_SECRET + base.merchant_trans_id + prepare + base.amount + action + base.sign_time).digest('hex');
      const form = (o: Record<string, string>) => new URLSearchParams(o).toString();
      const hdr = { 'content-type': 'application/x-www-form-urlencoded' };

      const bad = await app.inject({ method: 'POST', url: '/v1/billing/click/prepare', headers: hdr,
        payload: form({ ...base, action: '0', sign_string: '0'.repeat(32) }) });
      expect(bad.json().error).toBe(-1);
      expect(typeof bad.json().click_trans_id).toBe('number');
      const broken = await app.inject({ method: 'POST', url: '/v1/billing/click/prepare', headers: hdr,
        payload: form({ click_trans_id: '55', merchant_trans_id: 'x' }) });
      expect(broken.json()).toMatchObject({ error: -8, click_trans_id: 55, merchant_trans_id: 'x' });
      const prep = await app.inject({ method: 'POST', url: '/v1/billing/click/prepare', headers: hdr,
        payload: form({ ...base, action: '0', sign_string: sign('0') }) });
      expect(prep.json().error, prep.body).toBe(0);
      const pid = String(prep.json().merchant_prepare_id);
      const done = await app.inject({ method: 'POST', url: '/v1/billing/click/complete', headers: hdr,
        payload: form({ ...base, action: '1', merchant_prepare_id: pid, sign_string: sign('1', pid) }) });
      expect(done.json().error, done.body).toBe(0);
      expect(done.json().merchant_confirm_id).toBe(Number(pid));
      const b = await app.inject({ method: 'GET', url: '/v1/billing', headers: bearer(owner) });
      expect(b.json().plan).toBe('start');
      expect(b.json().days_left).toBeGreaterThanOrEqual(58);
    });
  });
});
