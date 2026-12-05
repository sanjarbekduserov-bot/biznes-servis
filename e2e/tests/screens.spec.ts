import { mkdirSync } from 'node:fs';
import { test, type Browser, type Page } from '@playwright/test';

// Dizaynni ko'rib chiqish uchun skrinshotlar (faqat SCREENS=1 bo'lsa; CI ularni ci-screens tarmog'iga yuklaydi).
test.skip(!process.env.SCREENS, 'faqat SCREENS=1');
test.setTimeout(180_000);

const OUT = new URL('../screens/', import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });

const VIEWS = {
  mobile: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
  desktop: { viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false },
} as const;

async function login(page: Page) {
  await page.goto('/');
  await page.getByLabel("Do'kon kodi").fill('demo');
  await page.getByLabel('Telefon').fill('+998900000001');
  await page.getByLabel('PIN').fill('1111');
  await page.getByRole('button', { name: 'Kirish' }).click();
  await page.waitForTimeout(1500);
}

async function shoot(page: Page, name: string, view: string, full = false) {
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${OUT}${name}-${view}.jpg`, type: 'jpeg', quality: 72, fullPage: full });
}

async function run(browser: Browser, view: keyof typeof VIEWS) {
  const ctx = await browser.newContext({ ...VIEWS[view], baseURL: 'http://localhost:4173', serviceWorkers: 'block' });
  const page = await ctx.newPage();
  await page.goto('/');
  await shoot(page, '01-kirish', view);
  await login(page);
  for (const [hash, name] of [
    ['#/', '02-bosh'], ['#/tovarlar', '04-tovarlar'], ['#/qarzlar', '05-qarzlar'],
    ['#/hisobot', '06-hisobot'], ['#/xodimlar', '07-xodimlar'], ['#/xodimlar?tab=grid', '07b-davomat'],
    ['#/xodimlar?tab=list', '07c-xodimlar-royxat'], ['#/xodimlar?tab=payroll', '07d-oylik'],
    ['#/crm', '08-crm'], ['#/crm?tab=board', '08b-crm-doska'], ['#/crm?tab=contacts', '08c-mijozlar'],
    ['#/kirim', '12-kirim'], ['#/obuna', '09-obuna'], ['#/sozlamalar', '10-sozlamalar'], ['#/sotuvlar', '15-sotuvlar'],
  ] as const) {
    await page.goto(`/${hash}`);
    await shoot(page, name, view, view === 'desktop');
  }
  // Kassa: savatchada 3 ta tovar
  await page.goto('/#/kassa');
  await page.waitForTimeout(1200);
  const tiles = page.locator('.prod:not([disabled])');
  for (let i = 0; i < 3; i++) await tiles.nth(i * 2).click().catch(() => undefined);
  await shoot(page, '03-kassa', view);
  // Mijoz kartasi
  await page.goto('/#/crm?tab=contacts');
  await page.waitForTimeout(1000);
  await page.getByText('Restoran "Osh markazi"').locator('visible=true').first().click().catch(() => undefined);
  await shoot(page, '08d-mijoz-karta', view);
  // Umumiy qidiruv va bildirishnomalar
  await page.goto('/#/');
  await page.waitForTimeout(800);
  await page.getByRole('button', { name: 'Qidirish' }).click();
  await page.getByLabel("Qidiruv so'zi").fill('sut');
  await shoot(page, '13-qidiruv', view);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /^Bildirishnomalar/ }).click();
  await shoot(page, '14-bildirishnoma', view);
  if (view === 'mobile') {
    await page.goto('/#/menyu');
    await shoot(page, '11-menyu', view);
  }
  await ctx.close();
}

test('skrinshotlar: telefon', async ({ browser }) => { await run(browser, 'mobile'); });
test('skrinshotlar: kompyuter', async ({ browser }) => { await run(browser, 'desktop'); });
