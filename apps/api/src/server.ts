import { Redis } from 'ioredis';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { createPool } from './lib/db.js';
import { TokenService } from './lib/tokens.js';

const config = loadConfig();
const db = createPool(config.DATABASE_URL, config.DB_POOL_MAX);
const sysDb = createPool(config.DATABASE_SYSTEM_URL, 3);
const redis = config.REDIS_URL ? new Redis(config.REDIS_URL, { maxRetriesPerRequest: 2 }) : undefined;
const tokens = new TokenService(config.JWT_SECRET, config.ACCESS_TOKEN_TTL_SEC);

const app = await buildApp({ config, db, sysDb, tokens, redis });

const shutdown = async (signal: string) => {
  app.log.info({ signal }, 'to\'xtatilmoqda');
  await app.close();
  await db.end();
  await sysDb.end();
  redis?.disconnect();
  process.exit(0);
};
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

await app.listen({ host: '0.0.0.0', port: config.PORT });
