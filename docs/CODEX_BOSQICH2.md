# 2-bosqich: vazifalar

> Holat (29.10.2026): 0–8 vazifalar bajarildi. CI to'liq yashil: o'rnatish, baza testlari, typecheck,
> API testlari, build, audit (zod 4.6.6, fastify-type-provider-zod 6), Playwright oflayn testi.
> 3-bosqich ham bajarildi (Xodimlar, CRM, obuna Click/Payme, Google Sheets) — README'ga qarang.

Avval `AGENTS.md` ni o'qing. Vazifalarni tartib bilan bajaring; har biri alohida PR.
Har PR oxirida: `bash db/tests/run.sh`, `pnpm -r typecheck`, API testlari, `pnpm -r build` — hammasi yashil.

## 0. Tekshiruv (birinchi qadam)

1-bosqich kodi muhitda hali ishga tushirilmagan (yozilgan muhitda npm yopiq edi).
- `pnpm install`, so'ng yuqoridagi barcha buyruqlarni ishlating.
- Tip yoki test xatolarini tuzating (kutubxona versiyalari mos kelmasligi mumkin: fastify-type-provider-zod 4.x + zod 3.x).
- `pnpm-lock.yaml` ni commit qiling.
- Qabul: CI (`.github/workflows/ci.yml`) to'liq yashil.

## 1. Tovarlar ekrani va API

- API: `PATCH /v1/products/:id` (nom, kategoriya, narxlar, min qoldiq, arxiv), `POST/DELETE /v1/products/:id/barcodes`. Bazada `update_product(p jsonb)` funksiyasi (audit + `product.changed` hodisa). Qoldiqni bu yerda o'zgartirib bo'lmaydi — faqat `adjust_stock` (tuzatish harakati, sabab majburiy, ruxsat `product.write`).
- Web: Tovarlar ro'yxati (telefonda kartalar, desktopda jadval), qidiruv, kategoriya filtri, "Kam qolgan" filtri, qo'shish/tahrirlash formasi, shtrix-kod biriktirish.
- Testlar: RLS (B mijoz A tovarini tahrirlay olmaydi), kassir tahrirlay olmaydi (403), qoldiq tuzatish auditda.

## 2. Kirim ekrani

- Web: Kirim formasi (tovar qidirish/skaner → miqdor → kirim narxi), yetkazib beruvchi, to'lov turi, nasiya muddati. `POST /v1/purchases` mavjud.
- API: `GET /v1/purchases?day=` ro'yxati.
- Bizning qarzlarimiz (yetkazib beruvchilarga): `suppliers` jadvali, `supplier_payments`, `GET /v1/payables`. Yangi migratsiya `003_suppliers.sql` (RLS bilan).

## 3. Qarzlar ekrani

- Web: "Bizga" / "Biz to'laymiz" yorliqlari, muddat bo'yicha saralash, holat belgisi (Muddati o'tdi / Yaqinlashdi / Muddatida — TZ1 ranglari), `tel:` qo'ng'iroq tugmasi, "To'lov" formasi (`POST /v1/payments`).
- Mijoz kartasi: nasiya tarixi va to'lovlar.

## 4. Oflayn sotuv (TZ 4.3)

- Service worker (Workbox yoki vite-plugin-pwa): ilova fayllari keshda.
- IndexedDB (Dexie): tovarlar ro'yxati (5 daqiqada yangilanadi) va sotuv navbati.
- Oflaynda sotuv navbatga `Idempotency-Key` va `offline_created_at` bilan yoziladi; ulanish tiklansa ketma-ket yuboriladi. Tepada "Oflayn: N ta sotuv kutmoqda".
- Server `insufficient_stock` qaytarsa — "Ko'rib chiqish kerak" ro'yxati.
- Playwright testi: oflayn → 3 sotuv → onlayn → bazada aniq 3 ta sotuv.

## 5. Kamera bilan shtrix-kod (TZ1 6.7)

- `BarcodeDetector` (Android Chrome), zaxira ZXing (`@zxing/browser`) — iPhone Safari uchun.
- Kassada "Skaner" tugmasi, uzluksiz rejim, tebranish/signal.
- Noma'lum kod → "Yangi tovar qo'shish" (kod oldindan to'ldirilgan).

## 6. Telegram bot (TZ1 6.6)

- Bitta umumiy bot; token faqat serverda (`TELEGRAM_BOT_TOKEN`).
- `POST /v1/telegram/link-code` (egasi): 6 xonali kod, 10 daqiqa. `POST /v1/telegram/webhook` (`X-Telegram-Bot-Api-Secret-Token` tekshiruvi): `/start KOD` → chat bog'lanadi.
- Jadval `telegram_chats` (RLS). Worker: kechki hisobot (mijoz vaqtida 21:00), ertalabki qarz eslatmasi (9:00), kam qoldiq (kuniga 1 marta). Buyruqlar: `/bugun`, `/qarzlar`, `/qoldiq nom`.
- Rejalashtirish: BullMQ takrorlanuvchi vazifa har 5 daqiqada "vaqti kelgan mijozlar"ni topadi.

## 7. Foydalanuvchilar va qurilmalar

- `POST /v1/users` (egasi): kassir/xodim qo'shish, PIN berish; `PATCH` rol, o'chirish; sessiyalarni bekor qilish.
- Qurilmani bog'lash: yangi qurilmadan kirish → `devices.approved=false` → egasiga Telegram/ilova orqali tasdiq; tasdiqlanmaguncha faqat kirish ekrani.

## 8. Sozlamalar ekrani

- Do'kon nomi, vaqt mintaqasi, nasiya muddati (standart 7 kun — hozir bazada qattiq yozilgan, `tenants.settings jsonb` ga o'tkazing).

## Keyinroq (3-bosqich)

Google Sheets nusxasi (Google Cloud loyihasi va OAuth kerak), Xodimlar va CRM modullari, Click/Payme obuna, super-admin ilovasi, katta jadvallarni partitsiyalash.
