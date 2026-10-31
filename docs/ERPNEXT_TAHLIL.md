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
| POS Opening/Closing Entry | Kassa smenasi, Z-hisobot | ✅ bor (013) |
| Expense | Xarajatlar, sof foyda | ✅ bor (013) |
| Stock Ledger, Stock Reconciliation | Harakatlar, inventarizatsiya | ✅ bor |
| Warehouse, Material Transfer | Filiallar, ko'chirish | ✅ bor |
| Valuation: Moving Average | O'rtacha tannarx, oxirgi kirim narxi | ✅ bor (014) |
| UOM Conversion (quti → dona) | Qadoq: nomi, hajmi, shtrix-kodi | ✅ bor (014) |
| Batch + Expiry | Kirimda muddat, FIFO bo'yicha muddati yaqinlar, Telegram | ✅ bor (014) |
| Price List | Narx turlari, mijozga biriktirish, kassada tanlash | ✅ bor (017) |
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
7. ✅ Aksiyalar (2+1, N dan ortiq — foiz), bonus ball (025).
8. ✅ Yetkazib beruvchiga buyurtma (avto: min. qoldiq asosida), USD kirim (026). Shtrix-kod yorliq chop etish (027).

**4-navbat:** QQS, fiskal chek (soliq talablari aniqlangach).

## 3. Har sohaga mos tizim: modullar

ERPNext "Domain" lari kabi: do'kon o'ziga keraklisini yoqadi (`tenants.modules`), boshqasi menyuda ko'rinmaydi.
Hozir: `shop` (Do'kon), `staff` (Xodimlar), `crm` (CRM), `restaurant` (Restoran), `services` (Xizmat ko'rsatish), `wholesale` (Ulgurji savdo), `pharmacy` (Dorixona), `production` (Ishlab chiqarish), `education` (O'quv markazi), `projects` (Loyihalar), `bookkeeping` (Buxgalteriya firmasi), `accounting` (Moliya-buxgalteriya). Reestr: `packages/schemas` (MODULES, INDUSTRIES).

**Asos (birinchi qilinadi):**
- Modullar reestri — bitta ro'yxat (API, veb, super-admin bir joydan oladi).
- **Soha shabloni** — yangi do'kon yaratilganda soha tanlanadi: modullar, kategoriyalar, atamalar avtomatik.
- Tovar/xizmat atributlari (rang, o'lcham, model) — har soha o'z maydonlari bilan.

| Soha | Modul | ERPNext o'xshashi | Asosiy imkoniyatlar |
| --- | --- | --- | --- |
| Do'kon, minimarket | `shop` ✅ | Retail | kassa, ombor, nasiya, smena |
| Ulgurji savdo | `wholesale` ✅ | Selling, Price List | narx turlari, buyurtma → yetkazish, mijoz limiti |
| Dorixona | `pharmacy` ✅ | Healthcare (qism) | partiya, muddat (bor), retseptli dori, analoglar |
| Restoran, kafe | `restaurant` ✅ | Hospitality | stollar, oshxona buyurtmasi, taom retsepti (masalliq hisobdan chiqadi) |
| Xizmat: salon, ustaxona | `services` ✅ | Support, Appointment | xizmatlar ro'yxati, navbat/bron, usta, ish buyurtmasi |
| Ishlab chiqarish (non, mebel) | `production` ✅ | Manufacturing (BOM) | retsept/BOM, ishlab chiqarish buyurtmasi, xom ashyo sarfi |
| O'quv markazi | `education` ✅ | Education | guruhlar, o'quvchilar, oylik to'lov, davomat |
| Loyihalar, qurilish | `projects` ✅ | Projects | loyiha, vazifalar, loyiha xarajatlari va foydasi |
| Buxgalteriya firmasi (autsorsing) | `bookkeeping` ✅ | — (ERPNext'da yo'q) | mijoz korxonalar, hisobot kalendari va muddatlar, buxgalterlar, abonent to'lovi |

Har modul alohida: o'z migratsiyasi (RLS bilan), API, ekranlar, testlar. Tartibni egasi tanlaydi.

## 4. Bajarilgan

- 2026-11-01: ERPNext bilan solishtirish — inventarizatsiya hujjati, ta'minotchiga qaytarish, qarzdorlik muddati (aging) hisoboti (051). Navbatda: valyuta kassa, QQS hisob-faktura, xarajat da'volari, timesheet, ichki so'rov, RFQ, onlayn katalog.
- 2026-10-31: Avtoyuvish (047, boks navbati, mashina kartasi, yuvuvchi ulushi), uy-joy shirkati (048, tariflar, oylik badal, qarzdorlar, xarajatlar), kir yuvish (049, chipta, tayyor kuni, berish).
- 2026-10-31: Muddatli to'lov (044, jadval, kechikkanlar, ombordan tovar), lombard (045, kunbay foiz, uzaytirish, sotish), fermer xo'jaligi (046, mavsumlar, hosil, tannarx).
- 2026-10-31: To'yxona va tadbirlar (041, kalendar, smenalar, menyu, avans), turizm agentligi (042, turlar, joylar, turistlar), texnik xizmat (043, shartnomalar, tashriflar rejasi, rol usta).
- 2026-10-31: Yetkazib berish (038, kuryerlar va ularning puli), IMEI va kafolat (039, IMEI bilan sotish, kafolat murojaati, almashtirish), transport (040, reyslar, xarajatlar, mashina foydasi).
- 2026-10-31: Mehmonxona (035, bandlik taxtasi, kirdi/chiqdi), klinika (036, navbat, tibbiy yozuv, rol shifokor), ijara (037, shartnoma, oylik hisob, qarz).
- 2026-10-31: Byudjet (032), murojaatlar (033, SLA), a'zolik va abonementlar (034, sport zali; demo `fitnes`).
- 2026-10-31: Asosiy vositalar (029, eskirish va provodkalar), tijorat takliflari (030, sotuvga aylantirish), ta'tillar (031, yillik qoldiq).
- 2026-10-31: Shtrix-kod yorliqlari (027): EAN-13/Code128, termoprinter va A4, ichki kod yaratish, kirimdan chop etish.
- 2026-10-31: Ta'minotchiga buyurtma (026): kam qolganlar tavsiyasi, buyurtma (so'm/dollar), Telegram matni, qisman qabul → kirim.
- 2026-10-31: Aksiyalar va bonus ball (025): N+M bepul, tovar/toifa foizi, chek summasidan foiz; bonus yig'ish va to'lash.
- 2026-10-31: Moliya-buxgalteriya (023): hisoblar rejasi (BHMS 21), provodkalar (amallardan avtomatik + qo'lda, storno), davrni yopish, oborot-saldo, balans, foyda-zarar.
- 2026-10-30: Buxgalteriya firmasi moduli (022): mijoz korxonalar, hisobot kalendari (rejimga qarab), buxgalterlar, abonent to'lovi va qarz.
- 2026-10-31: Loyihalar moduli (021): obyektlar, vazifalar, xarajatlar (ombordan material), mijoz to'lovlari, foyda, rol prorab.
- 2026-10-31: O'quv markazi moduli (020): guruhlar, o'quvchilar, davomat jurnali, oylik to'lov va qarzdorlar, rol o'qituvchi.
- 2026-10-31: Ishlab chiqarish moduli (019): texnologik karta, buyurtma, xom ashyo yetarliligi, tannarx.
- 2026-10-30: 1-navbat — kassa smenasi va xarajatlar (013).
- 2026-10-30: 2-navbat — o'rtacha tannarx, qadoq (quti → dona), yaroqlilik muddati (014).
- 2026-10-31: Dorixona moduli (018): analoglar, retseptli dori va jurnal, muddati o'tganlarni hisobdan chiqarish.
- 2026-10-31: Ulgurji savdo moduli (017): narx turlari, qarz limiti, buyurtma → yetkazish, agent.
- 2026-10-31: Xizmat ko'rsatish moduli (016): navbat, ish buyurtmasi, ustalar ulushi va daromadi.
- 2026-10-31: modullar reestri, soha shabloni, Restoran moduli (015): zal, oshxona, retsept, xizmat haqi, ofitsiant/oshpaz.
