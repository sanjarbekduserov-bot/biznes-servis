import { expect, test } from '@playwright/test';

// Demo do'kon (pnpm demo): egasi kiradi — bosh sahifa, xodimlar, CRM, qarzlar ma'lumot bilan to'la.
test('demo do\'kon: asosiy bo\'limlar ma\'lumot bilan ochiladi', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel("Do'kon kodi").fill('demo');
  await page.getByLabel('Telefon').fill('+998900000001');
  await page.getByLabel('PIN').fill('1111');
  await page.getByRole('button', { name: 'Kirish' }).click();

  await expect(page.getByRole('heading', { name: 'Bosh sahifa' })).toBeVisible();
  await expect(page.getByText(/so'm/).first()).toBeVisible();

  await page.goto('/#/xodimlar');
  await expect(page.getByText('Jasur').first()).toBeVisible();
  await page.getByRole('tab', { name: 'Oylik' }).click();
  await expect(page.getByText('Berilishi kerak')).toBeVisible();

  await page.goto('/#/crm');
  await page.getByRole('tab', { name: 'Buyurtmalar' }).click();
  await expect(page.getByText('Restoran "Osh markazi"').first()).toBeAttached();

  await page.goto('/#/qarzlar');
  await expect(page.getByRole('button', { name: "To'lov" }).first()).toBeVisible();

  await page.goto('/#/tovarlar');
  await expect(page.getByText('Pomidor').first()).toBeVisible();
});
