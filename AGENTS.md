# AGENTS.md — Codex va boshqa AI agentlar uchun qoidalar

Bu loyiha: kichik biznes uchun markaziy ilova (Do'kon, Xodimlar, CRM). To'liq talablar: `docs/TZ2.md`.
Mahsulot egasi: Suxrobbek. Foydalanuvchilar o'zbek tilida ishlaydi.

## Stek (o'zgartirmang, kelishmasdan)

- Monorepo: pnpm workspaces — `apps/api` (Fastify 5 + TypeScript + Zod), `apps/worker` (BullMQ), `apps/web` (React 19 + Vite PWA), `packages/schemas` (umumiy Zod sxemalar).
- Baza: PostgreSQL 16. Biznes mantiqi tranzaksiya ichida, `db/migrations/*.sql` dagi PL/pgSQL funksiyalarida.
- Redis 7: kesh, rate limit, BullMQ navbat.

## Buyruqlar

```bash
pnpm install
pnpm --filter @biznes/schemas build
PGPASSWORD=postgres bash db/tests/run.sh          # baza testlari (toza baza yaratadi)
pnpm -r typecheck
DATABASE_URL=postgres://app_user:user_parol@127.0.0.1:5432/biznes pnpm --filter @biznes/api test
pnpm -r build
```

Har o'zgarishdan keyin: baza testlari + typecheck + API testlari yashil bo'lishi SHART. Yangi funksiya — yangi test bilan.

## Buzib bo'lmaydigan qoidalar (xavfsizlik va masshtab, TZ 6 va 9.6)

1. Har bir biznes jadvalida `tenant_id` birinchi kalit, `ENABLE` + `FORCE ROW LEVEL SECURITY` va `tenant_isolation` siyosati. Yangi jadval qo'shsangiz — 001 dagi kabi RLS qo'shing va `db/tests/02_tenant_isolation.sql` ga test yozing.
2. API mijoz so'rovlari uchun faqat `app_user` roli bilan ishlaydi (BYPASSRLS yo'q). To'lov webhook'lari va super-admin — `app_system` (`deps.sysDb`), unga faqat aniq funksiyalar beriladi. Hech qachon API'ga `app_owner` yoki superuser ulanishini bermang.
3. Mijoz konteksti (`tenant_id`) faqat JWT'dan (`req.auth.tid`) olinadi — so'rov tanasi, query yoki header'dan EMAS. Har so'rov `withTenant()` ichida.
4. Yozish amallari (sotuv, kirim, to'lov va h.k.) — bitta baza funksiyasi, bitta tranzaksiya: qulf (`FOR UPDATE`, ID tartibida), o'zgarish, `audit()`, `emit()` (outbox). `Idempotency-Key` majburiy.
5. Biznes funksiyalari `SECURITY INVOKER`. `SECURITY DEFINER` faqat JWT konteksti yo'q joylar uchun (login qidiruvlari, Payme/Click webhook'lari, super-admin) — `SET search_path = public, pg_temp` bilan. Har migratsiya oxirida `REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;` va aniq GRANT.
6. Xatolar: bazada `app_error('kod', details)`, API'da `{code, message, details}`. Yangi kodni `apps/api/src/lib/errors.ts` dagi `MESSAGES` (o'zbekcha matn) va `STATUS` ga qo'shing.
7. Pul — butun so'm, `bigint`. Miqdor — `numeric(14,3)`. Vaqt — `timestamptz`; kun chegarasi mijoz vaqt mintaqasida (`tenants.timezone`, standart Asia/Tashkent).
8. ID — UUIDv7 (`uuid_v7()`).
9. Worker ishlovchilari idempotent bo'lsin (qayta ishlasa natija o'zgarmaydi).
10. Ro'yxatlar sahifalab (kursor), bir so'rovda 100 qatordan ko'p emas.
11. Sirlar (token, parol, kalit) kodga, logga, frontendga tushmaydi. `.env` commit qilinmaydi.
12. Migratsiyalar faqat oldinga: mavjud migratsiya faylini o'zgartirmang, yangi `00N_*.sql` qo'shing.

## Kod uslubi

- TypeScript `strict`. `any` ishlatmang.
- Kod izohlari va foydalanuvchiga ko'rinadigan matnlar — o'zbek tilida (lotin). O'zgaruvchi va funksiya nomlari — inglizcha.
- UI: TZ 1.0 dizayn tokenlari (`apps/web/src/styles.css`), telefon birinchi (360 px), bosiladigan joy kamida 44 px, rang yolg'iz ma'no tashimaydi.

## Ish tartibi

- Kichik qadamlar: bitta vazifa — bitta commit/PR. Commit xabari: `feat(api): ...`, `fix(db): ...`, `test(...)`.
- Noaniq talab bo'lsa — `docs/TZ2.md` ga qarang; u yerda ham bo'lmasa, taxmin qiling va PR tavsifida yozing.
- Joriy vazifalar: `docs/CODEX_BOSQICH2.md`.
