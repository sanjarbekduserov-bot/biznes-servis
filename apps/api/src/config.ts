import { z } from 'zod';

const Env = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(8080),
  DATABASE_URL: z.string().url(),
  // Tizim so'rovlari (Payme/Click webhook, super-admin) — alohida app_system roli (faqat aniq funksiyalar)
  DATABASE_SYSTEM_URL: z.string().url().default('postgres://app_system:system_parol@127.0.0.1:5432/biznes'),
  REDIS_URL: z.string().url().optional(),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET kamida 32 belgi bo\'lsin'),
  ACCESS_TOKEN_TTL_SEC: z.coerce.number().int().min(60).max(3600).default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),
  GOOGLE_CLIENT_ID: z.string().optional().default(''),
  ADMIN_API_KEY: z.string().optional().default(''),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  DB_POOL_MAX: z.coerce.number().int().default(10),
  // PIN bilan kirish: bir IP'dan daqiqasiga nechta urinish (testlarda oshiriladi)
  // Telegram bot (TZ 1.0, 6.6). Token faqat serverda.
  TELEGRAM_BOT_TOKEN: z.string().optional().default(''),
  TELEGRAM_WEBHOOK_SECRET: z.string().optional().default(''),
  APP_URL: z.string().default('http://localhost:5173'),
  AUTH_RATE_MAX: z.coerce.number().int().min(1).default(10),
  // Obuna to'lovi (TZ 2.3). Kalitlar faqat serverda; bo'sh bo'lsa shu to'lov usuli o'chiq.
  PAYME_MERCHANT_ID: z.string().optional().default(''),
  PAYME_KEY: z.string().optional().default(''),
  PAYME_CHECKOUT_URL: z.string().url().default('https://checkout.paycom.uz'),
  CLICK_SERVICE_ID: z.string().optional().default(''),
  CLICK_MERCHANT_ID: z.string().optional().default(''),
  CLICK_SECRET_KEY: z.string().optional().default(''),
  // Google Sheets nusxasi: mijoz faylini shu servis akkauntiga ulashadi (kalit faqat worker'da)
  GOOGLE_SA_EMAIL: z.string().optional().default(''),
  // Mijozning o'zi ro'yxatdan o'tishi (/#/royxat): o'chirib qo'yish mumkin; sinov muddati kunlarda; bir IP'dan soatiga nechta
  SIGNUP_ENABLED: z.enum(['true', 'false']).default('true').transform((v) => v === 'true'),
  SIGNUP_TRIAL_DAYS: z.coerce.number().int().min(1).max(30).default(14),
  SIGNUP_RATE_PER_HOUR: z.coerce.number().int().min(1).default(5),
});

export type Config = z.infer<typeof Env>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = Env.safeParse(env);
  if (!parsed.success) {
    const msg = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Sozlamalar xato: ${msg}`);
  }
  if (parsed.data.NODE_ENV === 'production' && !env.DATABASE_SYSTEM_URL) {
    throw new Error('Prod muhitida DATABASE_SYSTEM_URL aniq berilishi shart');
  }
  if (parsed.data.NODE_ENV === 'production' && parsed.data.ADMIN_API_KEY.length < 32) {
    throw new Error('Prod muhitida ADMIN_API_KEY kamida 32 belgi bo\'lishi shart');
  }
  return parsed.data;
}
