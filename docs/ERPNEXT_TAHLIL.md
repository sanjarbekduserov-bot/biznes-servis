# ERPNext bilan solishtirish va yo'l xaritasi

ERPNext — yirik ochiq kodli ERP (GPL-3.0). Biz uning **imkoniyatlari va jarayonlarini** o'rganamiz,
**kodini ko'chirmaymiz**: GPL kodini olsak, butun mahsulotimiz ham ochiq kodli bo'lishi shart bo'ladi.
Hamma narsa o'zimizning stekda (PostgreSQL funksiyalari + Fastify + React) qaytadan yoziladi.

Maqsad — ERPNext'ning murakkabligini emas, kichik do'konga **foydali** qismlarini olish.
ERPNext buxgalter uchun; bizning mijoz — telefonda ishlaydigan do'kon egasi.

## 1. Solishtirish

| ERPNext imkoniyati | Bizda | Holat |
| --- | --- | --- |
| POS: sotuv, shtrix-kod, oflayn | Kassa, USB/kamera skaner, oflayn navbat | ✅ bor |
| POS chegirma, chek | Chegirma (kassir foiz chegarasi), chek, chop etish | ✅ bor |
| Sales Return (qisman qaytarish) | Qisman qaytarish, bekor qilish | ✅ bor |
| Tarozi tovari (Weight barcode) | Gramm/summa oynasi | ✅ bor (tarozi shtrix-kodi — yo'q) |
| **POS Opening/Closing Entry** (smena, naqd sanash, farq) | — | ❌ **1-navbat** |
| **Expense / Journal Entry** (xarajatlar, sof foyda) | — | ❌ **1-navbat** |
| Stock Ledger, Stock Reconciliation | Harakatlar, inventarizatsiya | ✅ bor |
| Warehouse, Material Transfer | Filiallar, ko'chirish | ✅ bor |
| **Valuation: Moving Average / FIFO** | Tannarx = oxirgi kirim narxi | ⚠️ **2-navbat** (foyda noto'g'ri bo'lishi mumkin) |
| **UOM Conversion** (quti → dona) | Faqat bitta birlik | ❌ **2-navbat** |
| **Batch + Expiry** (muddati) | — | ❌ **2-navbat** (oziq-ovqat uchun muhim) |
| **Price List** (chakana / ulgurji) | Bitta sotuv narxi | ❌ 3-navbat |
| Pricing Rule (aksiya: 2+1, foiz) | Faqat qo'lda chegirma | ❌ 3-navbat |
| Loyalty Program (bonus ball) | — | ❌ 3-navbat |
| Reorder Level, Material Request | Min. qoldiq ogohlantirishi | ⚠️ qisman (avto-buyurtma ro'yxati yo'q) |
| Purchase Order → Receipt | Faqat kirim (receipt) | ❌ 3-navbat |
| Supplier, Accounts Payable | Yetkazib beruvchi qarzi | ✅ bor |
| Customer, Accounts Receivable | Nasiya, qarzlar, eslatma | ✅ bor |
| Multi-currency (USD) | Faqat so'm | ❌ 3-navbat (USD da kirim ko'p) |
| Taxes (QQS 12%) | — | ❌ 4-navbat (soliq to'lovchi do'konlar uchun) |
| Barcode label print | — | ❌ 3-navbat |
| Chart of Accounts, GL, Balance Sheet | — | ⏸ kerak emas (buxgalteriya — alohida mahsulot) |
| HR, Payroll | Xodimlar, davomat, oylik | ✅ bor |
| CRM | Buyurtmalar doskasi, mijozlar | ✅ bor |
| Workflow, approvals | Rollar, ruxsatlar | ✅ yetarli |
| Manufacturing, Projects, Assets | — | ⏸ kerak emas |

## 2. Yo'l xaritasi

**1-navbat — pul nazorati** (o'g'irlik va "foyda qayerda?" savoli):
1. **Kassa smenasi**: smena ochish (kassadagi naqd), yopish (sanalgan naqd), kutilgan summa, farq,
   to'lov turlari bo'yicha Z-hisobot. ERPNext: POS Opening/Closing Entry.
2. **Xarajatlar**: ijara, kommunal, maosh, transport… Naqd xarajat smena kassasidan ayiriladi.
   Hisobotda **sof foyda** = yalpi foyda − xarajatlar.

**2-navbat — ombor aniqligi:**
3. O'rtacha tannarx (moving average): har kirimda tannarx qayta hisoblanadi, foyda to'g'ri chiqadi.
4. Birlik konvertatsiyasi: "1 quti = 12 dona" — quti bilan kirim, dona bilan sotuv.
5. Partiya va yaroqlilik muddati: muddati yaqinlashgan tovarlar ro'yxati, Telegram ogohlantirish.

**3-navbat — savdo:**
6. Narx turlari (chakana, ulgurji) va mijozga biriktirish.
7. Aksiyalar (2+1, N dan ortiq — foiz), bonus ball.
8. Yetkazib beruvchiga buyurtma (avto: min. qoldiq asosida), USD kirim, shtrix-kod yorliq chop etish.

**4-navbat:** QQS, fiskal chek (soliq talablari aniqlangach).

## 3. Bajarilgan

- 2026-10-30: 1-navbat — kassa smenasi va xarajatlar (013 migratsiya).
