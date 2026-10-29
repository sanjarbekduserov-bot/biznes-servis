import { expect, test } from '@playwright/test';

// Super-admin paneli: kalit bilan kirish → yangi do'kon (pilot) → shu do'kon bilan ilovaga kirish → Import oynasi.
const ADMIN_KEY = process.env.ADMIN_API_KEY ?? 'e2e-admin-key-0123456789abcdef0123456789';

test('super-admin yangi do\'kon ochadi, egasi kiradi va tovarlarni yuklaydi', async ({ page }) => {
  const slug = `adm-${Date.now().toString(36)}`;
  const phone = '+998901119001';

  await page.goto('/#/admin');
  await page.getByLabel('Admin kaliti').fill('noto-g-ri-kalit-123');
  await page.getByRole('button', { name: 'Kirish' }).click();
  await expect(page.getByRole('alert')).toContainText("Kalit noto'g'ri");
  await page.getByLabel('Admin kaliti').fill(ADMIN_KEY);
  await page.getByRole('button', { name: 'Kirish' }).click();
  await expect(page.getByRole('heading', { name: 'Super-admin' })).toBeVisible();

  await page.getByRole('button', { name: "+ Yangi do'kon" }).click();
  await page.getByLabel("Do'kon nomi").fill('Admin test');
  await page.getByLabel('Kod (kirishda yoziladi)').fill(slug);
  await page.getByLabel('Egasining ismi').fill('Sardor');
  await page.getByLabel('Egasining telefoni').fill(phone);
  await page.getByLabel("Boshlang'ich PIN (4–6 raqam)").fill('2468');
  await page.getByRole('button', { name: 'Yaratish' }).click();
  await expect(page.getByText("Do'kon yaratildi")).toBeVisible();
  await page.getByRole('button', { name: 'Yopish' }).click();
  await page.getByLabel('Qidirish').fill(slug);
  await expect(page.getByText('Pilot · Do\'kon, Xodimlar, CRM')).toBeVisible();

  // Egasi ilovaga kiradi (pilot: uchala modul)
  await page.goto('/#/');
  await page.getByLabel("Do'kon kodi").fill(slug);
  await page.getByLabel('Telefon').fill(phone);
  await page.getByLabel('PIN').fill('2468');
  await page.getByRole('button', { name: 'Kirish' }).click();
  await page.getByRole('link', { name: 'Menyu' }).click();
  await expect(page.locator('.menu-grid').getByRole('link', { name: 'Xodimlar' })).toBeVisible();
  await page.locator('.menu-grid').getByRole('link', { name: 'Sozlamalar' }).click();

  // Import: nusxa qo'yiladi → tekshirish → yuklash
  await page.getByRole('button', { name: 'Tovarlarni yuklash' }).click();
  const text = 'Kod\tNomi\tNarxi\tQoldiq\nT1\tShakar\t14 000\t50\nT2\tUn\t9000\t20\nT3\tNarxsiz\t\t';
  await page.getByLabel('Jadval matni').focus();
  await page.evaluate((t) => {
    const el = document.querySelector('textarea[aria-label="Jadval matni"]')!;
    const dt = new DataTransfer(); dt.setData('text/plain', t);
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, text);
  await expect(page.getByText('3 ta qator')).toBeVisible();
  await page.getByRole('button', { name: 'Tekshirish' }).click();
  await expect(page.getByText('Tekshiruv natijasi')).toBeVisible();
  await expect(page.getByText(/4-qator \(T3\): sotuv narxi yo'q/)).toBeVisible();
  await page.getByRole('button', { name: /Yuklash \(2 ta\)/ }).click();
  await expect(page.getByText('Yuklandi ✅')).toBeVisible();
  await page.getByRole('button', { name: 'Tayyor' }).click();

  await page.getByRole('link', { name: 'Kassa' }).first().click();
  await expect(page.getByRole('button', { name: /Shakar/ })).toBeVisible();
});
