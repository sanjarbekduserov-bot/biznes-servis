import { expect, test } from '@playwright/test';

// TZ 2.0, 4.3 qabul testi: oflayn → 3 ta sotuv → onlayn → bazada aniq 3 ta sotuv.
const API = 'http://127.0.0.1:8080';
// Xato bo'lsa sahifa matni va brauzer konsoli chiqariladi (CI'da sababini ko'rish uchun)
const logs: string[] = [];
test.afterEach(async ({ page }, info) => {
  if (info.status === info.expectedStatus) return;
  console.log('--- SAHIFA ---\n' + (await page.locator('body').innerText().catch(() => '?')));
  console.log('--- KONSOL ---\n' + logs.slice(-30).join('\n'));
});

const ADMIN_KEY = process.env.ADMIN_API_KEY ?? 'e2e-admin-key-0123456789abcdef0123456789';

test('oflayn sotuvlar navbatga tushadi va ulanish tiklanganda bir martadan yuboriladi', async ({ page, context, request }) => {
  const slug = `e2e-${Date.now().toString(36)}`;
  const phone = '+998901110001';

  // 1. Do'kon va tovar (API orqali)
  const t = await request.post(`${API}/v1/admin/tenants`, {
    headers: { 'x-admin-key': ADMIN_KEY },
    data: { slug, name: 'E2E do\'kon', owner: { name: 'Egasi', phone, pin: '1234' } },
  });
  expect(t.status(), await t.text()).toBe(201);
  const login = await request.post(`${API}/v1/auth/pin`, { data: { tenant: slug, phone, pin: '1234' } });
  const token = (await login.json()).access_token as string;
  const auth = { authorization: `Bearer ${token}` };
  const p = await request.post(`${API}/v1/products`, {
    headers: auth, data: { code: 'N1', name: 'Non', sell_price: 4000, buy_price: 3000, initial_stock: 10 },
  });
  expect(p.status(), await p.text()).toBe(201);

  page.on('console', (m) => logs.push(`${m.type()}: ${m.text()}`));
  page.on('pageerror', (e) => logs.push(`pageerror: ${e.message}`));
  page.on('requestfailed', (r) => logs.push(`requestfailed: ${r.method()} ${r.url()} ${r.failure()?.errorText}`));

  // 2. Ilovaga kirish (telefon o'lchamida)
  await page.goto('/');
  await page.getByLabel("Do'kon kodi").fill(slug);
  await page.getByLabel('Telefon').fill(phone);
  await page.getByLabel('PIN').fill('1234');
  await page.getByRole('button', { name: 'Kirish' }).click();
  await page.getByRole('link', { name: 'Kassa', exact: true }).click();
  const product = page.getByRole('button', { name: /Non/ });
  await expect(product).toBeVisible();

  // 3. Internet uziladi — 3 ta sotuv
  await context.setOffline(true);
  for (let i = 1; i <= 3; i++) {
    await product.click();
    await page.getByRole('button', { name: 'Sotish' }).click();
    await expect(page.getByText(`Yuborilishi kutilayotgan sotuvlar: ${i}`)).toBeVisible({ timeout: 15_000 });
  }

  // Server hali hech narsa olmagan
  const before = await request.get(`${API}/v1/dashboard`, { headers: auth });
  expect((await before.json()).sales_count).toBe(0);

  // 4. Internet qaytadi — navbat bo'shaydi
  await context.setOffline(false);
  await expect(page.getByText(/Yuborilishi kutilayotgan sotuvlar/)).toBeHidden({ timeout: 45_000 });

  // 5. Bazada aniq 3 ta sotuv, qoldiq 7
  const dash = await (await request.get(`${API}/v1/dashboard`, { headers: auth })).json();
  expect(dash.sales_count).toBe(3);
  expect(dash.revenue).toBe(12000);
  const list = await (await request.get(`${API}/v1/products`, { headers: auth })).json();
  expect(list.items[0].stock).toBe(7);
});
