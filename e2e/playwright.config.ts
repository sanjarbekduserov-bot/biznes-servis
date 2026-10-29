import { defineConfig, devices } from '@playwright/test';

// Brauzer testlari (TZ 2.0, 4.3): API va build qilingan veb-ilova ishga tushiriladi.
// Kerak: migratsiya qilingan baza (DATABASE_URL, app_user) va `pnpm -r build`.
const API = 'http://127.0.0.1:8080';
const ADMIN_KEY = process.env.ADMIN_API_KEY ?? 'e2e-admin-key-0123456789abcdef0123456789';

export default defineConfig({
  testDir: './tests',
  timeout: 90_000,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list']],
  use: { baseURL: 'http://localhost:4173', trace: 'retain-on-failure',
    // Oflayn emulyatsiyasi service worker orqali o'tgan so'rovlarga to'liq ta'sir qilmaydi (Playwright cheklovi)
    serviceWorkers: 'block', ...devices['Pixel 7'] },
  webServer: [
    {
      command: 'node ../apps/api/dist/server.js',
      url: `${API}/healthz`,
      reuseExistingServer: !process.env.CI,
      env: {
        NODE_ENV: 'test',
        PORT: '8080',
        DATABASE_URL: process.env.DATABASE_URL ?? 'postgres://app_user:user_parol@127.0.0.1:5432/biznes',
        JWT_SECRET: 'e2e-secret-e2e-secret-e2e-secret-1234',
        ADMIN_API_KEY: ADMIN_KEY,
        CORS_ORIGIN: 'http://localhost:4173',
        AUTH_RATE_MAX: '1000',
      },
    },
    {
      command: 'pnpm --filter @biznes/web exec vite preview --port 4173 --strictPort',
      url: 'http://localhost:4173',
      reuseExistingServer: !process.env.CI,
    },
  ],
});
