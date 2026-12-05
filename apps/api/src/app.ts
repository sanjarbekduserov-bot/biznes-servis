import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import type { Redis } from 'ioredis';
import {
  jsonSchemaTransform, serializerCompiler, validatorCompiler, hasZodFastifySchemaValidationErrors,
} from 'fastify-type-provider-zod';
import type { Config } from './config.js';
import { withTenant, type Db } from './lib/db.js';
import { AppError, MESSAGES } from './lib/errors.js';
import { TokenService, type AccessClaims } from './lib/tokens.js';
import type { Permission } from './lib/rbac.js';
import { tenantModules, type Module } from './lib/modules.js';
import { authRoutes } from './routes/auth.js';
import { productRoutes } from './routes/products.js';
import { saleRoutes } from './routes/sales.js';
import { purchaseRoutes } from './routes/purchases.js';
import { debtRoutes } from './routes/debts.js';
import { dashboardRoutes } from './routes/dashboard.js';
import { adminRoutes } from './routes/admin.js';
import { signupRoutes } from './routes/signup.js';
import { stockExtrasRoutes } from './routes/stockExtras.js';
import { docRoutes } from './routes/docs.js';
import { publicDebtRoutes } from './routes/publicDebt.js';
import { clubParkingKgRoutes } from './routes/clubParkingKg.js';
import { autoAtelierWaterRoutes } from './routes/autoAtelierWater.js';
import { healthRoutes } from './routes/health.js';
import { userRoutes } from './routes/users.js';
import { telegramRoutes } from './routes/telegram.js';
import { staffRoutes } from './routes/staff.js';
import { crmRoutes } from './routes/crm.js';
import { billingRoutes } from './routes/billing.js';
import { sheetsRoutes } from './routes/sheets.js';
import { importRoutes } from './routes/import.js';
import { branchRoutes } from './routes/branches.js';
import { shiftRoutes } from './routes/shifts.js';
import { restaurantRoutes } from './routes/restaurant.js';
import { serviceRoutes } from './routes/services.js';
import { wholesaleRoutes } from './routes/wholesale.js';
import { pharmacyRoutes } from './routes/pharmacy.js';
import { productionRoutes } from './routes/production.js';
import { educationRoutes } from './routes/education.js';
import { projectsRoutes } from './routes/projects.js';
import { bookkeepingRoutes } from './routes/bookkeeping.js';
import { accountingRoutes } from './routes/accounting.js';
import { promotionRoutes } from './routes/promotions.js';
import { purchaseOrderRoutes } from './routes/purchaseOrders.js';
import { labelRoutes } from './routes/labels.js';
import { quoteLeaveRoutes } from './routes/quotesLeaves.js';
import { budgetDeskMembershipRoutes } from './routes/budgetDeskMembership.js';
import { hotelClinicRentalRoutes } from './routes/hotelClinicRental.js';
import { deliveryWarrantyFleetRoutes } from './routes/deliveryWarrantyFleet.js';
import { eventsTravelMaintenanceRoutes } from './routes/eventsTravelMaintenance.js';
import { installmentPawnFarmRoutes } from './routes/installmentPawnFarm.js';
import { carwashHoaLaundryRoutes } from './routes/carwashHoaLaundry.js';

export interface Deps {
  config: Config;
  db: Db;
  /** app_system ulanishi: to'lov webhook'lari va super-admin (app_user bu funksiyalarni chaqira olmaydi) */
  sysDb: Db;
  tokens: TokenService;
  redis?: Redis;
}

declare module 'fastify' {
  interface FastifyInstance {
    deps: Deps;
    authenticate: (req: FastifyRequest) => Promise<void>;
    needs: (...perms: Permission[]) => (req: FastifyRequest) => Promise<void>;
    /** Ruxsat + modul yoqilganligi (tenants.modules). */
    needsModule: (module: Module, ...perms: Permission[]) => (req: FastifyRequest) => Promise<void>;
  }
  interface FastifyRequest {
    auth: AccessClaims | null;
  }
}

export async function buildApp(deps: Deps): Promise<FastifyInstance> {
  const app = Fastify({
    logger: deps.config.NODE_ENV === 'test' ? false : {
      level: 'info',
      // Shaxsiy ma'lumot loglarga tushmasin (TZ 6.4)
      redact: ['req.headers.authorization', 'req.headers.cookie', 'req.body.pin', 'req.body.phone'],
    },
    trustProxy: true,
    bodyLimit: 1_000_000,
    genReqId: () => crypto.randomUUID(),
  });

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.decorate('deps', deps);
  app.decorateRequest('auth', null);

  await app.register(helmet, {
    contentSecurityPolicy: false, // API JSON qaytaradi; CSP veb-ilova hostingida qo'yiladi
    hsts: { maxAge: 31536000, includeSubDomains: true },
  });
  await app.register(cors, {
    origin: deps.config.CORS_ORIGIN.split(',').map((s) => s.trim()),
    credentials: true,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'],
    // X-Admin-Key — super-admin paneli (/#/admin) uchun
    allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'X-Admin-Key', 'X-Branch-Id'],
  });
  await app.register(cookie);
  await app.register(rateLimit, {
    global: true,
    max: 600,
    timeWindow: '1 minute',
    ...(deps.redis ? { redis: deps.redis, nameSpace: 'rl:' } : {}),
    errorResponseBuilder: (_req, ctx) => ({
      statusCode: 429, code: 'rate_limited', message: MESSAGES.rate_limited, details: { retry_after: ctx.after },
    }),
  });

  if (deps.config.NODE_ENV !== 'production') {
    await app.register(swagger, {
      openapi: { info: { title: 'Biznes servis API', version: '0.1.0' } },
      transform: jsonSchemaTransform,
    });
    await app.register(swaggerUi, { routePrefix: '/docs' });
  }

  // ---- kirish va ruxsat
  app.decorate('authenticate', async (req: FastifyRequest) => {
    const h = req.headers.authorization;
    if (!h?.startsWith('Bearer ')) throw new AppError(401, 'unauthorized');
    req.auth = await deps.tokens.verifyAccess(h.slice(7));
  });
  app.decorate('needs', (...perms: Permission[]) => async (req: FastifyRequest) => {
    await app.authenticate(req);
    const have = new Set(req.auth!.perms);
    if (!perms.every((p) => have.has(p))) throw new AppError(403, 'forbidden', undefined, { need: perms });
  });
  app.decorate('needsModule', (module: Module, ...perms: Permission[]) => {
    const check = app.needs(...perms);
    return async (req: FastifyRequest) => {
      await check(req);
      const ctx = { tenantId: req.auth!.tid, userId: req.auth!.sub };
      const modules = await tenantModules(ctx.tenantId, () => withTenant(deps.db, ctx, async (tx) =>
        ((await tx.query('SELECT modules FROM tenants WHERE id = app_tenant()')).rows[0]?.modules ?? []) as string[]));
      if (!modules.includes(module)) throw new AppError(403, 'module_disabled', undefined, { module });
    };
  });

  // ---- bitta xato formati
  app.setErrorHandler((err, req, reply: FastifyReply) => {
    if (err instanceof AppError) {
      return reply.status(err.status).send({ code: err.code, message: err.message, details: err.details });
    }
    if (hasZodFastifySchemaValidationErrors(err)) {
      return reply.status(400).send({
        code: 'validation', message: MESSAGES.validation,
        details: err.validation.map((v) => ({ path: v.instancePath, message: v.message })),
      });
    }
    const { statusCode: status, message } = err as { statusCode?: number; message?: string };
    if (status === 429) return reply.status(429).send(err);
    if (status && status >= 400 && status < 500) {
      return reply.status(status).send({ code: 'bad_request', message: message ?? MESSAGES.validation });
    }
    req.log.error({ err }, 'kutilmagan xato');
    return reply.status(500).send({ code: 'internal', message: MESSAGES.internal });
  });
  app.setNotFoundHandler((_req, reply) => reply.status(404).send({ code: 'not_found', message: MESSAGES.not_found }));

  await app.register(healthRoutes);
  await app.register(authRoutes, { prefix: '/v1/auth' });
  await app.register(productRoutes, { prefix: '/v1' });
  await app.register(saleRoutes, { prefix: '/v1' });
  await app.register(purchaseRoutes, { prefix: '/v1' });
  await app.register(debtRoutes, { prefix: '/v1' });
  await app.register(dashboardRoutes, { prefix: '/v1' });
  await app.register(userRoutes, { prefix: '/v1' });
  await app.register(telegramRoutes, { prefix: '/v1/telegram' });
  await app.register(staffRoutes, { prefix: '/v1' });
  await app.register(crmRoutes, { prefix: '/v1' });
  await app.register(billingRoutes, { prefix: '/v1' });
  await app.register(sheetsRoutes, { prefix: '/v1' });
  await app.register(importRoutes, { prefix: '/v1' });
  await app.register(branchRoutes, { prefix: '/v1' });
  await app.register(shiftRoutes, { prefix: '/v1' });
  await app.register(restaurantRoutes, { prefix: '/v1' });
  await app.register(serviceRoutes, { prefix: '/v1' });
  await app.register(wholesaleRoutes, { prefix: '/v1' });
  await app.register(pharmacyRoutes, { prefix: '/v1' });
  await app.register(productionRoutes, { prefix: '/v1' });
  await app.register(educationRoutes, { prefix: '/v1' });
  await app.register(projectsRoutes, { prefix: '/v1' });
  await app.register(bookkeepingRoutes, { prefix: '/v1' });
  await app.register(accountingRoutes, { prefix: '/v1' });
  await app.register(promotionRoutes, { prefix: '/v1' });
  await app.register(purchaseOrderRoutes, { prefix: '/v1' });
  await app.register(labelRoutes, { prefix: '/v1' });
  await app.register(quoteLeaveRoutes, { prefix: '/v1' });
  await app.register(budgetDeskMembershipRoutes, { prefix: '/v1' });
  await app.register(hotelClinicRentalRoutes, { prefix: '/v1' });
  await app.register(deliveryWarrantyFleetRoutes, { prefix: '/v1' });
  await app.register(eventsTravelMaintenanceRoutes, { prefix: '/v1' });
  await app.register(installmentPawnFarmRoutes, { prefix: '/v1' });
  await app.register(carwashHoaLaundryRoutes, { prefix: '/v1' });
  await app.register(adminRoutes, { prefix: '/v1/admin' });
  await app.register(signupRoutes, { prefix: '/v1' });
  await app.register(stockExtrasRoutes, { prefix: '/v1' });
  await app.register(docRoutes, { prefix: '/v1' });
  await app.register(publicDebtRoutes, { prefix: '/v1' });
  await app.register(clubParkingKgRoutes, { prefix: '/v1' });
  await app.register(autoAtelierWaterRoutes, { prefix: '/v1' });

  return app;
}
