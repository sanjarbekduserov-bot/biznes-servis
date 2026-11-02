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
| Multi-currency (USD) | Dollar narx (052), dollar kassa (053), USD kirim (026) | ✅ |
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

## 5. To'liq solishtirish — 2026-11-01 (ERPNext v15 bo'limlari bo'yicha)

Belgilar: ✅ bor · 🟡 qisman · ❌ yo'q. Ustuvorlik: **P1** — O'zbekistonda sotish uchun muhim, **P2** — foydali, **P3** — keyin.

### 5.1. Modullar va hujjatlar

| ERPNext bo'limi | Hujjat / imkoniyat | Bizda | Ustuvorlik / izoh |
|---|---|---|---|
| **Accounting** | Journal Entry, Payment Entry, General Ledger, Trial Balance, P&L, Balance Sheet | ✅ (023) | |
| | Accounts Receivable / Payable Ageing | ✅ (051) | |
| | Budget, Period Closing | ✅ (032, 023) | |
| | Multi-currency, Exchange Rate Revaluation | ❌ | **P1** — dollar kassa, dollarda kirim va savdo |
| | Item Tax Template, Sales Taxes (QQS) | ❌ | **P1** — QQS 12%, hisob-faktura |
| | Bank Reconciliation, Bank Statement Import | ❌ | P2 — bank ko'chirmasini solishtirish |
| | Cash Flow Statement | ❌ | P2 — pul oqimi hisoboti (provodkalardan) |
| | Payment Request (to'lov havolasi) | ❌ | **P1** — mijozga Payme/Click havola (qarz, avans) |
| | Dunning (qarz eslatmasi) | 🟡 Telegram'da egasiga | **P1** — mijozning o'ziga SMS/Telegram eslatma |
| | Cost Center | 🟡 filiallar | P3 |
| | Deferred Revenue / Expense, Coupon Code, Shipping Rule | ❌ | P3 |
| **Assets** | Asset, Depreciation, Disposal | ✅ (029) | |
| | Asset Maintenance / Repair, Movement | ❌ | P3 |
| **Buying** | Purchase Order, Purchase Receipt, Supplier | ✅ (026, kirim) | |
| | Purchase Return (Debit Note) | ✅ (051) | |
| | Material Request (ichki so'rov) | ❌ | P2 — filial yoki omborchi so'rovi |
| | Request for Quotation, Supplier Quotation | ❌ | P2 — ta'minotchilar narxini solishtirish |
| | Landed Cost Voucher | ❌ | **P1** — kirimga transport/bojxona xarajatini tannarxga qo'shish |
| | Supplier Scorecard | ❌ | P3 |
| **Selling** | Quotation, Sales Order, Delivery Note, Sales Invoice | ✅ (030, 017, kassa) | |
| | Pricing Rule, Loyalty, Credit Limit, Price List | ✅ (025, 017) | |
| | Product Bundle (to'plam) | ❌ | P2 — sovg'a to'plami, komplekt |
| | Sales Partner / Commission, Sales Person targets | 🟡 agent, usta ulushi | P2 — sotuvchi rejasi va bonusi |
| | Blanket Order | ❌ | P3 |
| **CRM** | Lead, Opportunity, Kanban, Appointment | ✅ (005, 016, 036) | |
| | Campaign, Email, SMS | ❌ | P2 — SMS/Telegram tarqatma (aksiya xabari) |
| **Stock** | Warehouse, Stock Entry, Transfer | ✅ (011 filiallar) | |
| | Stock Reconciliation | ✅ (051) | |
| | Batch / Expiry, Serial No, UOM Conversion | ✅ (014, 039) | |
| | **Item Variants** (rang, o'lcham) | ✅ 052 | **P1** — kiyim, poyabzal, mebel do'konlari |
| | Stock Ageing, ABC tahlil | ❌ | P2 — "yotib qolgan tovar" hisoboti |
| | Quality Inspection, Pick List, Putaway | ❌ / 🟡 ulgurji yig'ish | P3 |
| **Point of Sale** | POS, POS Closing, oflayn | ✅ (kassa, 013) | ERPNext'dan kuchliroq: oflayn, tarozi |
| **Manufacturing** | BOM, Work Order | ✅ (019) | |
| | Operation, Workstation, Routing, Job Card, Production Plan (MRP) | ❌ | P3 — sex bosqichlari |
| **Subcontracting** | Davalcheskiy xom ashyo (tikuv sexlari) | ❌ | P2 — tikuvchilik sexlari ko'p |
| **Quality** | Procedure, Goal, Non-conformance | ❌ | P3 |
| **Projects** | Project, Task | ✅ (021) | |
| | Timesheet, Gantt | ❌ | P2 |
| **Support** | Issue, SLA, Warranty Claim, Maintenance Schedule | ✅ (033, 039, 043) | |
| **HR** (Frappe HR) | Attendance, Leave, Payroll, Advance | ✅ (004, 031) | |
| | Expense Claim, Shift Type, Holiday List | ❌ | P2 |
| | Recruitment, Appraisal, Training, Loan | ❌ | P3 |
| **Lending** | Loan | ✅ (044, 045) | |
| **E-commerce / Website** | Onlayn do'kon, Web Form | ❌ | P2 — ochiq katalog → buyurtma CRM'ga |
| **Regional** | Mahalliy soliq integratsiyasi | ❌ | **P1** — onlayn-kassa (fiskal chek, OFD) va e-faktura (Didox / Faktura.uz) |
| **Integrations** | To'lov tizimlari | 🟡 Payme/Click faqat obuna | **P1** — mijoz to'lovlari uchun ham |
| | Telegram, Google Sheets | ✅ | |
| | SMS, WhatsApp | ❌ | P2 |
| **Customization** | Custom Field, Print Format Builder, Workflow, Report Builder | ❌ | P3 (chek/hujjat shablonini sozlash — P2) |
| **Setup** | Data Import / Export | 🟡 tovar, mijoz, qarz importi (009) | P2 — har ro'yxatni Excel'ga eksport |
| | Setup Wizard / Onboarding | 🟡 ro'yxatdan o'tish (050) | **P1** — boshlang'ich yo'riqnoma (5 qadam) |
| | Multi-company, Fiscal Year | ❌ | P3 |
| **Users & Permissions** | Role Permission Manager | 🟡 tayyor rollar + qo'shimcha ruxsat | P2 — egasi o'zi ruxsat belgilashi |
| | 2FA | ❌ | P2 — egasi uchun Telegram kod |
| | Activity / Version log | 🟡 audit_log bazada, oynasi yo'q | **P1** — "kim, qachon, nimani o'zgartirdi" |

### 5.2. Dizayn (interfeys) solishtiruvi

| ERPNext'da | Bizda | Xulosa |
|---|---|---|
| **Workspace** — har modul bosh sahifasi: yorliqlar, raqamli kartalar, grafiklar | Har sahifa tepasida KPI kartalar | 🟡 modul bosh sahifasi (tez yorliqlar + grafik) qo'shsa bo'ladi |
| **List View** — chap panelda filtrlar, saqlangan filtrlar, ustun tanlash, guruh sonlari, ko'p tanlab amal, 20/100/500 sahifalash | Oddiy ro'yxatlar, 1–3 ta tugma-filtr | ❌ **umumiy ro'yxat komponenti**: qidiruv + filtrlar + Excel eksport + ko'p tanlash (P1) |
| **Form View** — holat belgisi (Qoralama / Tasdiqlangan / Bekor), bo'limlar, pastda **Timeline** (o'zgarishlar, izohlar) | Yon oynalar, holat belgilari | 🟡 har hujjatga **tarix va izoh** qismi (P1) |
| **Attachments** — har hujjatga fayl yoki rasm | Yo'q | ❌ nakladnoy, chek, shartnoma rasmi (P1) |
| **Assign To, Tags, Follow** | Faqat murojaatlarda mas'ul | 🟡 P3 |
| **Print / PDF / Letterhead**, Print Format Builder | Chek, taklif, yuk xati chop etiladi | 🟡 logotip va rekvizitli shablon, PDF (P2) |
| **Awesome Bar** (Ctrl+K) | ✅ Ctrl+K qidiruv | Teng |
| **Kanban, Calendar, Gantt** | Kanban (CRM), kalendar (to'yxona, mehmonxona) | 🟡 Gantt yo'q |
| **Report View** — guruhlash, pivot, grafik, eksport | Tayyor hisobotlar, CSV faqat hisobotlarda | 🟡 P2 |
| **Notifications, Auto Email Report** | Qo'ng'iroqcha, kechki Telegram hisobot | ✅ bizniki O'zbekistonga mosroq |
| **Setup Wizard, Onboarding** | Ro'yxatdan o'tish bor, keyingi yo'riqnoma yo'q | ❌ P1 |
| **Dark mode** | ✅ | Teng |
| Mobil: ishlaydi, lekin asosan kompyuterga mo'ljallangan | **Telefon birinchi** (360 px), PWA, oflayn kassa | ✅ bizning ustunligimiz |
| O'zbek tili: tarjima to'liq emas | To'liq o'zbekcha, sohalarga mos atamalar | ✅ bizning ustunligimiz |

### 5.3. Tavsiya etilgan tartib

1. **P1 — sotuvga tayyorlik**: onlayn-kassa (fiskal chek) va e-faktura; tovar variantlari (rang/o'lcham); valyuta kassa; mijoz to'lov havolasi va qarz eslatmasi; landed cost; hujjat tarixi va izohlar; fayl biriktirish; umumiy ro'yxat (filtr + Excel eksport); boshlang'ich yo'riqnoma.
2. **P2**: QQS hisob-faktura shabloni, ichki so'rov, RFQ, mahsulot to'plami, yotib qolgan tovar hisoboti, xarajat da'vosi, xodim smenalari va bayramlar, timesheet, SMS/Telegram tarqatma, onlayn katalog, chop etish shablonlari, egasi belgilaydigan ruxsatlar, 2FA.
3. **P3**: ishlab chiqarish bosqichlari va MRP, sifat nazorati, ishga qabul va baholash, custom field / workflow / report builder, ko'p kompaniya.

## 4. Bajarilgan

- 2026-11-01: Avtoservis (062, mashina kartasi va tarixi, ehtiyot qism ombordan, mexanik ulushi, keyingi xizmat), buyurtma sexi (063, o'lchovlar, bosqichlar, avans, material, foyda), suv yetkazish (064, idish hisobi, qarz, vaqti kelganlar, kuryer puli).
- 2026-11-01: Soatlik klub (059, PlayStation, bilyard, sauna: taymer, bar), avtoturargoh (060, tarif, abonent, joylar), bog'cha (061, davomat, oylik to'lov, ovqat qaytimi).
- 2026-11-01: Kirim xarajati / landed cost (058): yo'l haqi, bojxona tovarlarga taqsimlanib tannarxga qo'shiladi, sotilgan qismi xarajatga.
- 2026-11-01: Boshlang'ich yo'riqnoma (057): sohaga qarab qadamlar, bajarilgani ma'lumotdan aniqlanadi, ro'yxatdan o'tgach ochiladi.
- 2026-11-01: Qarz eslatmasi (056): mijozga SMS/Telegram/WhatsApp orqali tayyor matn, eslatmalar jurnali, mijozning qarz holati sahifasi (kirishsiz havola, karta raqami).
- 2026-11-01: Excel eksport (tovarlar, sotuvlar, qarzlar, xarajatlar, qarz muddati, oylik, CRM mijozlar), tovar va sotuv filtrlari (055).
- 2026-11-01: Hujjat tarixi, izohlar va fayl biriktirish (054): tovar, sotuv, CRM, loyiha, taklif, xodim kartalarida.
- 2026-11-01: Dollar kassa (053): naqd to'lovda dollar, qaytim so'mda, smenada dollar alohida sanaladi, valyuta kassasi provodkasi (5020).
- 2026-11-01: Tovar variantlari (rang/o'lcham, shablon → birikmalar) va dollar narx (kunlik kurs, avtomatik qayta narxlash, yaxlitlash) — 052. Navbatda: dollar kassa (to'lov dollarda), QQS hisob-faktura.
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
