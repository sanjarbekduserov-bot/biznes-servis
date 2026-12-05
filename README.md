# Biznes servis — 1, 2 va 3-bosqich

TZ 2.0 asosidagi markaziy ilova: Do'kon moduli uchun backend, baza, worker va veb-ilova skeleti.
Asosiy ma'lumot PostgreSQL'da, har bir mijoz (tenant) boshqasidan Row Level Security bilan ajratilgan.

## Nima tayyor

| Qism | Holat | Tekshirilgan |
| --- | --- | --- |
| Baza sxemasi (`db/migrations/001_core.sql`) | tenant, foydalanuvchi, sessiya, tovar, shtrix-kod, sotuv, kirim, qoldiq harakati, to'lov, audit, outbox, idempotency, kunlik agregat | Ha, PostgreSQL 16 da |
| Biznes mantiqi (`002_functions.sql`) | sotuv (qoldiq qulf ostida), bekor qilish, kirim, nasiya, qarz to'lovi, bosh sahifa, agregat | Ha |
| Mijozlar izolyatsiyasi (RLS) | har jadvalda `tenant_id` + majburiy RLS; API roli RLS'ni chetlab o'ta olmaydi | Ha |
| Parallel sotuv | 5 dona qolgan tovarga 40 ta kassa bir vaqtda: aniq 5 tasi o'tadi, qoldiq 0 | Ha |
| Deadlock | 30 ta sotuv teskari tartibda: deadlock 0 | Ha |
| Idempotency | bir xil kalit bilan 10 ta parallel so'rov: bitta sotuv, 10 ta bir xil javob | Ha |
| API (Fastify + TypeScript) | PIN bilan kirish (Argon2id), JWT + refresh rotatsiya, Google bilan kirish, RBAC, tovarlar, sotuv, kirim, qarzlar, bosh sahifa, super-admin | Kod yozilgan, sintaksis va ichki tiplar tekshirilgan; ishga tushirish `pnpm install` dan keyin |
| Worker | outbox → BullMQ, kunlik agregat | Kod yozilgan; SQL qismi tekshirilgan |
| Veb-ilova (React PWA) | PIN bilan kirish, Kassa (qidiruv, USB skaner, savatcha, nasiya), Bosh sahifa; telefon va desktop maketi | Kod yozilgan; build `pnpm install` dan keyin |
| CI (GitHub Actions) | baza testlari, tip tekshiruvi, API testlari, build, audit | — |

## 2-bosqich (qo'shildi)

| Qism | Nima | Tekshirilgan |
| --- | --- | --- |
| `003_stage2.sql` | Sozlamalar (nasiya muddati, hisobot soati), tovarni tahrirlash, shtrix-kod qo'shish/o'chirish, inventarizatsiya (sabab bilan), yetkazib beruvchilar va bizning qarzlar, foydalanuvchilar (oxirgi egasini o'chirib bo'lmaydi), qurilma tasdig'i, Telegram bog'lash, worker hisobotlari | Ha (`db/tests/04_stage2.sql`) |
| API | `PATCH /products/:id`, shtrix-kodlar, `/adjust`, `/purchases` ro'yxati, `/suppliers`, `/payables`, `/supplier-payments`, `/customers/:id`, `/users`, `/devices`, `/settings`, `/audit`, `/telegram/link-code`, `/telegram/webhook` | Kod + `apps/api/test/stage2.test.ts` |
| Kirish | Kassir/xodim uchun qurilma majburiy; yangi qurilma egasi tasdiqlaguncha kira olmaydi | Baza testi + API testi |
| Worker | Telegram: kechki hisobot, qarz eslatmasi, kam qoldiq (mijoz vaqtida, kuniga bir marta); "yangi qurilma" xabari | SQL qismi tekshirilgan |
| Veb | Tovarlar, Kirim, Qarzlar (bizga / biz to'laymiz), Sozlamalar (foydalanuvchilar, qurilmalar, Telegram), oflayn sotuv navbati (IndexedDB), kamera bilan skaner, service worker | Sintaksis va ichki tiplar |

Telegram webhook'ni o'rnatish (bir marta):

```bash
curl "https://api.telegram.org/bot$TELEGRAM_BOT_TOKEN/setWebhook" \
  -d "url=https://api.SIZNING-DOMEN.uz/v1/telegram/webhook" -d "secret_token=$TELEGRAM_WEBHOOK_SECRET"
```

## 3-bosqich (qo'shildi)

| Qism | Nima | Tekshirilgan |
| --- | --- | --- |
| Xodimlar (`004_staff.sql`) | Xodimlar, davomat (Keldim/Ketdim, kechikish, oflayn vaqt), avans/jarima/bonus, oylik hisob (oylik/kunlik/soatbay) va to'lov | `db/tests/05_staff.sql`, API testi |
| CRM (`005_crm.sql`) | Mijozlar, buyurtmalar Kanban'da (bir vaqtda o'zgartirish ziddiyati aniqlanadi), to'lovlar, muloqot va vazifalar, bugungi ishlar | `db/tests/06_crm.sql`, API testi |
| Obuna (`006_billing.sql`) | Start / Biznes tariflari, 1–12 oy (yillik — 2 oy bepul), Payme Merchant API, Click SHOP API, to'lovdan keyin obuna uzayadi, 7 kundan keyin "faqat o'qish", super-admin | `db/tests/07_billing.sql`, API testi (imzo, avtorizatsiya, to'liq oqim) |
| Google Sheets (`007_sheets.sql`) | Har modul uchun mijozning o'z fayli, 2 daqiqada yangilanadi, formula himoyasi | `db/tests/08_sheets.sql` |
| Veb | Davomat (o'z telefonidan, oflayn), Xodimlar, CRM (Kanban), Obuna, Sozlamalar → Google Sheets; menyu modullarga qarab | Typecheck, build |
| Brauzer testi | Oflayn → 3 sotuv → onlayn → bazada aniq 3 ta (Playwright, telefon o'lchami) | CI |

### To'lov tizimlarini ulash

1. **Payme** (biznes kabinet): endpoint `https://api.SIZNING-DOMEN.uz/v1/billing/payme`, hisob maydoni nomi `invoice`.
   `.env`: `PAYME_MERCHANT_ID`, `PAYME_KEY` (test uchun `PAYME_CHECKOUT_URL=https://checkout.test.paycom.uz` va test kaliti).
2. **Click** (merchant kabinet): Prepare URL `…/v1/billing/click/prepare`, Complete URL `…/v1/billing/click/complete`.
   `.env`: `CLICK_SERVICE_ID`, `CLICK_MERCHANT_ID`, `CLICK_SECRET_KEY`.
3. Kalit bo'sh bo'lsa, shu to'lov usuli ilovada ko'rinmaydi.

### Google Sheets'ni ulash

1. Google Cloud'da loyiha → Sheets API'ni yoqing → servis akkaunti yarating → JSON kalit.
2. `.env`: API uchun `GOOGLE_SA_EMAIL`, worker uchun `GOOGLE_SA_JSON` (JSON yoki base64).
3. Mijoz: Sozlamalar → Google Sheets: faylni shu email'ga "Muharrir" qilib ulashadi va havolani qo'yadi.

### Pilot mijozga modullarni yoqish (super-admin)

```bash
curl -X PATCH http://localhost:8080/v1/admin/tenants/TENANT_ID -H "x-admin-key: $ADMIN_API_KEY" \
  -H "Content-Type: application/json" -d '{"modules":["shop","staff","crm"],"subscription_until":"2027-01-31"}'
```

## Tuzilma

```text
apps/api        Fastify API (REST /v1), testlar: apps/api/test
apps/worker     outbox relay + BullMQ ishlovchilar
apps/web        React PWA (kassa, bosh sahifa)
packages/schemas  backend va frontend uchun umumiy Zod sxemalari
db/roles.sql      baza rollari (app_owner, app_user, app_worker)
db/migrations     SQL migratsiyalar
db/tests          baza testlari (psql bilan)
e2e               brauzer testlari (Playwright)
```

## Sinab ko'rish (bitta buyruq, demo do'kon bilan)

Qadamma-qadam: [docs/SINAB_KORISH.md](docs/SINAB_KORISH.md)

```bash
docker compose -f docker-compose.demo.yml up --build   # http://localhost:5173 — demo / +998900000001 / 1111
```

## Mahalliy ishga tushirish (dasturchi uchun)

Kerak: Node.js 22, pnpm 10, Docker (yoki o'zingizning PostgreSQL 16 + Redis 7).

```bash
cp .env.example .env            # JWT_SECRET va ADMIN_API_KEY ni almashtiring
docker compose up -d            # PostgreSQL + Redis (rollar avtomatik yaratiladi)
pnpm install
pnpm db:migrate                 # migratsiyalar
pnpm dev                        # API :8080, web :5173, worker
```

Birinchi do'konni yaratish (super-admin):

```bash
curl -X POST http://localhost:8080/v1/admin/tenants \
  -H "x-admin-key: $ADMIN_API_KEY" -H "Content-Type: application/json" \
  -d '{"slug":"dokon-test","name":"Test do'"'"'kon","owner":{"name":"Suxrobbek","phone":"+998908151512","pin":"1234"}}'
```

Keyin http://localhost:5173 — do'kon kodi `dokon-test`, telefon va PIN bilan kiring.
API hujjati (OpenAPI): http://localhost:8080/docs

## Testlar

```bash
# Baza testlari: toza baza yaratadi (superuser kerak: PGHOST/PGUSER/PGPASSWORD)
PGPASSWORD=postgres bash db/tests/run.sh
# API testlari (baza testlaridan keyin, migratsiya qilingan bazada)
pnpm --filter @biznes/schemas build
DATABASE_URL=postgres://app_user:user_parol@localhost:5432/biznes pnpm --filter @biznes/api test
```

## Xavfsizlik qarorlari (TZ 6-bo'lim)

- API `app_user` roli bilan ulanadi: `BYPASSRLS` yo'q, DDL yo'q, `sales`/`audit_log` dan o'chirish huquqi yo'q.
- Mijoz konteksti faqat tokendan olinadi (`tid`), so'rov tanasidan emas; har tranzaksiya boshida `app.tenant_id` o'rnatiladi.
- Biznes funksiyalari `SECURITY INVOKER`: chaqiruvchining RLS'i bilan ishlaydi. Faqat login qidiruvlari `SECURITY DEFINER` va `search_path` qat'iy.
- PIN: Argon2id; 5 noto'g'ri urinish — 15 daqiqa blok; topilmagan foydalanuvchida ham bir xil vaqt.
- Refresh token: bazada faqat SHA-256 xeshi; har ishlatilganda almashadi; eski token qayta kelsa butun sessiya oilasi yopiladi.
- Audit jurnali faqat qo'shiladi (trigger UPDATE/DELETE ni taqiqlaydi).
- Refresh cookie `SameSite=Strict`: veb-ilova va API bir domen ostida bo'lishi kerak (masalan `app.biznes.uz` va `api.biznes.uz`).

## TZ'dan farqlar (1-bosqich uchun, ataylab)

| TZ | Hozir | Qachon |
| --- | --- | --- |
| TanStack Router, Tailwind | Oddiy hash-marshrut, CSS tokenlar | 2-bosqich (ekranlar ko'paygach) |
| Google Sheets: `drive.file` OAuth | Servis akkaunti: mijoz faylni ulashadi | Mijozlar ko'paysa OAuth'ga o'tish mumkin |
| Katta jadvallarni oylar bo'yicha bo'lish (partitsiya) | Oddiy jadvallar + indekslar | 3 000 mijoz bosqichidan oldin (TZ 9.3) |
| Terraform, Cloud Run deploy | Dockerfile + docker-compose | Ishga tushirish bosqichida |

## 4-bosqich (qo'shildi)

| Qism | Nima | Tekshirilgan |
| --- | --- | --- |
| Import (`009_import.sql`) | Excel/Sheets'dan tovarlar, qoldiqlar, shtrix-kodlar va mijozlarning boshlang'ich qarzlari; avval tekshirish, xato qatorlar ro'yxati; o'zbek va rus sarlavhalari avtomatik taniladi | `db/tests/10_import.sql`, `stage4.test.ts`, `parse.test.ts`, e2e |
| Super-admin paneli | `/#/admin` — barcha do'konlar, yangi do'kon (pilot 3 oy), modullar, tarif, muddat, bloklash | e2e: admin do'kon ochadi → egasi kiradi → import → Kassa |

## 5-bosqich (qo'shildi)

| Qism | Nima | Tekshirilgan |
| --- | --- | --- |
| Demo va sinash | `docker-compose.demo.yml` — butun tizim bitta buyruq bilan, demo do'kon; [qo'llanma](docs/SINAB_KORISH.md) | CI'da docker bilan ishga tushirib tekshiriladi |
| Hisobotlar (`010_reports.sql`) | Davr, oldingi davr bilan solishtirish, kunlar grafigi, tovarlar, kategoriyalar, kassirlar, sotilmagan tovarlar, Excel (CSV) | `11_reports.sql`, API, e2e |
| Filiallar (`011_branches.sql`) | Har filialda qoldiq, sotuv, hisobot; ko'chirish; kassirni filialga biriktirish | `12_branches.sql`, parallel test (sotuv + ko'chirish), API, e2e |

## Keyingi bosqich

Ishga tushirish: server va domen, Payme/Click va Google kalitlari bilan test, monitoring (Sentry), zaxira nusxa.

## Serverga o'rnatish

Ubuntu VPS va domen bo'lsa — bitta buyruq: `sudo bash deploy/install.sh`. To'liq qo'llanma (o'zbekcha, qadam-baqadam): [docs/SERVER_ORNATISH.md](docs/SERVER_ORNATISH.md).
