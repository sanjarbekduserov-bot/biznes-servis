# TZ 2.0: Biznes ilovasi va servis (Google Sheets asosida)

Sana: 28.10.2026 · Muallif: Suxrobbek

## 1. Xulosa

Maqsad: hozirgi uchta Google Sheets tizimini (Do'kon, Xodimlar, CRM) bitta markaziy ilova va obuna servisiga aylantirish. Asosiy ma'lumot bizning tez ma'lumotlar bazamizda (PostgreSQL) saqlanadi; Google Sheets mijoz uchun avtomatik yangilanadigan nusxa (ko'zgu) va eksport vositasi bo'ladi. Shu tufayli tizim minglab mijozda ham sekinlashmaydi (9-bo'lim).

Bu hujjat TZ 1.0 (dashboardlar) ustiga quriladi. Undagi ekranlar, ranglar, Telegram bot va shtrix-kod talablari o'z kuchida qoladi.

### 1.1 Nega o'zgartiramiz

| Hozirgi muammo (har mijozga alohida nusxa) | Yangi yechim (markaziy servis) |
| --- | --- |
| Kod mijoz faylida: nusxa olib sotish mumkin | Kod serverda; mijozda faqat ma'lumot. Nusxa olish ma'nosiz |
| Yangilash har faylga qo'lda | Bitta joyda yangilanadi, hammaga bir vaqtda |
| Har mijozga Kassa web app'ini alohida joylashtirish | Bitta ilova havolasi, kirish login orqali |
| Litsenziya alohida server orqali | Obuna holati ilovaning o'zida |
| Xodimlarga Google akkaunt kerak | Xodim telefon raqami + PIN bilan kiradi |
| Apps Script limitlari, sekin ochilish | PostgreSQL va kesh bilan minglab mijozda ham tez ishlaydi |

### 1.2 Asosiy qarorlar

1. **Asosiy ma'lumot – PostgreSQL.** Savdo, tovar, qarz, xodim va CRM yozuvlari tez ma'lumotlar bazasida. U minglab mijoz va soniyasiga yuzlab sotuvni ko'taradi.
2. **Google Sheets – mijozning nusxasi.** Har mijozning o'z Sheets fayliga ma'lumot avtomatik ko'chiriladi (bir necha daqiqada). Mijoz jadvalni ko'radi va eksport qiladi; xizmatdan ketsa ham ma'lumoti o'zida qoladi.
3. **Backend – markaziy servis** (Node.js + TypeScript, konteynerlarda: Google Cloud Run yoki O'zbekistondagi data-markaz).
4. **Frontend – bitta PWA ilova** (React + TypeScript). Telefonda o'rnatiladi, kompyuterda brauzerda ochiladi, oflayn sotishni qo'llaydi.
5. **Kesh va navbat – Redis.** Tez-tez so'raladigan ma'lumot xotirada; og'ir ishlar (Sheets nusxasi, Telegram, hisobotlar) fonda bajariladi.
6. **Kirish:** egasi Google akkaunt bilan, xodimlar telefon raqami + PIN + qurilmani bog'lash bilan. Rollar serverda tekshiriladi.
7. **Ko'chish:** hozirgi Apps Script mijozlarining Sheets ma'lumoti bir marta bazaga import qilinadi, keyin fayl ilovaning nusxasiga aylanadi.

## 2. Mahsulot

Ilova bitta, ichida uchta modul. Mijoz kerakli modullarni yoqadi va oylik obuna to'laydi.

### 2.1 Modullar

| Modul | Asosiy imkoniyatlar | Sheets fayli |
| --- | --- | --- |
| Do'kon | Kassa, shtrix-kod, tovarlar, kirim, nasiya, qarzlar, hisobotlar | Do'kon fayli (hozirgi tuzilma + Shtrix-kod ustuni) |
| Xodimlar | Keldim / Ketdim, davomat, avans va jarima, oylik hisob | Xodimlar fayli |
| CRM | Mijozlar, buyurtmalar (Kanban), to'lovlar, muloqot, bugungi ishlar | CRM fayli |
| Umumiy | Telegram bot, bildirishnomalar, foydalanuvchilar, sozlamalar, audit jurnali | – (tizim bazasida) |

### 2.2 Rollar

| Rol | Kim | Ruxsatlar |
| --- | --- | --- |
| Super-admin | Suxrobbek | Barcha mijozlar, obuna, yangilanishlar, qo'llab-quvvatlash rejimi (faqat o'qish, mijoz roziligi bilan) |
| Egasi | Biznes egasi | O'z biznesida hammasi: modullar, xodimlar, rollar, to'lov |
| Boshqaruvchi | Egasining o'rinbosari | Egasidek, lekin obuna va foydalanuvchilarni o'chirishsiz |
| Kassir | Sotuvchi | Kassa, o'z savdolari, kirim (ruxsat bo'lsa) |
| Menejer | CRM xodimi | Mijozlar, buyurtmalar, muloqot |
| Xodim | Ishchi | Faqat o'z davomati |

Ruxsatlar rol + amal ko'rinishida saqlanadi (`savdo.yaratish`, `qarz.tolov`, `hisobot.korish`); egasi rolga qo'shimcha ruxsat bera oladi.

### 2.3 Tariflar (taklif)

| Tarif | Ichida | Oylik narx (taklif) |
| --- | --- | --- |
| Start | 1 modul, 3 foydalanuvchi, Telegram hisobot | 150 ming so'm |
| Biznes | 3 modul, 10 foydalanuvchi, Telegram bot to'liq, shtrix-kod | 300 ming so'm |
| Pro | Bir nechta filial, cheksiz foydalanuvchi, ustuvor yordam | Kelishilgan holda |
| Pilot | Test qilayotgan birinchi mijozlar: Biznes tarifi bepul, 3 oy | 0 |

O'rnatish va o'rgatish bir martalik to'lov bilan (hozirgidek 300 ming so'mdan). Obuna to'lovi Click / Payme orqali; muddati o'tsa 7 kun ogohlantirish, keyin faqat o'qish rejimi. Ma'lumot hech qachon o'chirilmaydi.

### 2.4 MVP chegarasi

Birinchi chiqariladigan versiyada:

- Do'kon moduli to'liq (kassa, shtrix-kod, tovarlar, kirim, qarzlar, bosh sahifa, hisobot).
- Kirish: egasi (Google), kassir (telefon + PIN).
- Telegram: kechki hisobot va qarz eslatmasi.
- Oflayn sotish (internet uzilsa navbatga yoziladi).
- Super-admin paneli: mijoz qo'shish, obuna holati.

MVP'dan keyin: Xodimlar, CRM, filiallar, to'lov tizimi orqali avtomatik obuna.

## 3. Backend (senior backend)

Backend – bitta markaziy servis: har bir so'rovni tekshiradi, ma'lumotni PostgreSQL'ga yozadi, Sheets nusxasi va xabarlarni fonda yangilaydi.

```mermaid
flowchart LR
  PWA[Ilova PWA<br/>telefon, planshet, kompyuter] --> API
  TG[Telegram<br/>buyruqlar, webhook] --> API
  subgraph S[Bizning servis - konteynerlar]
    API[API servisi - Node.js<br/>REST, kirish, rollar, tranzaksiyalar] --> Q[Navbat<br/>Redis + BullMQ]
    Q --> W[Worker<br/>nusxa, xabarlar]
    SCH[Rejalashtiruvchi<br/>takroriy vazifalar] --> Q
    API --> PG[(PostgreSQL: asosiy baza<br/>savdo, tovar, qarz, xodim, CRM, foydalanuvchilar, audit)]
  end
  API -- import --> GS[(Google Sheets<br/>mijoz uchun nusxa)]
  W -- nusxa --> GS
  W --> TGA[Telegram Bot API]
```

Sotuv to'g'ridan-to'g'ri bazaga bitta tranzaksiya bilan yoziladi va qoldiq shu tranzaksiyada tekshiriladi. Sheets nusxasi fonda yangilanadi, shuning uchun Google limitlari ilova tezligiga ta'sir qilmaydi.

### 3.1 Komponentlar

| Komponent | Texnologiya | Vazifasi |
| --- | --- | --- |
| API servisi | Node.js 22, TypeScript, Fastify; konteyner (Cloud Run yoki mahalliy server) | REST API, kirish, rollar, validatsiya (Zod) |
| Worker | Xuddi shu kod, alohida konteyner | Sheets nusxasi, Telegram, hisobot agregatlari, import |
| Asosiy baza | PostgreSQL 16 (boshqariladigan: Cloud SQL yoki mahalliy), PgBouncer | Barcha biznes va tizim ma'lumoti, tranzaksiyalar |
| Kesh va navbat | Redis 7 + BullMQ | Kesh, rate limit, fon vazifalari, takrorlanuvchi vazifalar (ertalab / kechqurun) |
| Fayllar | Obyekt saqlash (Cloud Storage yoki S3-mos) | PDF hisobotlar, eksport, zaxira nusxalar |
| Maxfiy kalitlar | Secret Manager (yoki Vault) | Telegram tokeni, OAuth tokenlari, DB parollari |

### 3.2 Google Sheets nusxasi (ko'zgu)

- **Ulanish:** egasi "Faylni ulash" ni bosadi va Google Picker orqali faylini tanlaydi (yoki yangi fayl yaratiladi). Faqat `drive.file` ruxsati: servis faqat tanlangan fayllarni ko'radi.
- **Yo'nalish – bir tomonlama:** bazadan Sheets'ga. Nusxa varaqlari himoyalangan; mijoz ko'radi, filtrlaydi, eksport qiladi. O'zgartirish faqat ilova orqali, shuning uchun ziddiyat bo'lmaydi.
- **Chastota:** har mijozning o'zgarishlari 2 daqiqada bir marta, bitta `batchUpdate` bilan. Sheets API limiti loyiha bo'yicha daqiqasiga 300 so'rov, shuning uchun mijozlar ko'paysa oraliq avtomatik uzayadi (5–15 daqiqa) va nusxalash bir nechta Google Cloud loyihasiga taqsimlanadi. "Hozir yangilash" tugmasi bor.
- **Hajm:** bitta Sheets fayliga 10 mln katak sig'adi. Nusxada oxirgi 12 oy turadi, eskisi yillik arxiv faylga o'tadi.
- **Import:** Sheets yoki Excel'dan tovarlar, boshlang'ich qoldiq va qarzlarni ommaviy yuklash (shablon bo'yicha, xatolar ro'yxati bilan).
- **Mustaqillik:** Google ishlamasa ham ilova sotishda davom etadi; nusxa navbatda kutadi.

### 3.3 Yozish oqimi (sotuv misolida)

1. Ilova `POST /v1/sales` yuboradi, `Idempotency-Key` sarlavhasi bilan (qayta yuborilsa ikki marta yozilmaydi).
2. API: token, rol, obuna, validatsiya.
3. Bitta PostgreSQL tranzaksiyasi: tovar qatorlari `SELECT … FOR UPDATE` bilan qulflanadi, qoldiq tekshiriladi, sotuv, qoldiq harakati va audit yoziladi.
4. Javob `201` (maqsad: p95 150 ms dan kam).
5. Tranzaksiyadan keyin fon vazifalari: kunlik agregat, Sheets nusxasi, kerak bo'lsa Telegram (kam qoldiq).
6. Fon vazifasi xato bersa qayta urinadi; bu sotuvning o'ziga ta'sir qilmaydi.

### 3.4 Ma'lumotlar bazasi (PostgreSQL) tuzilmasi

| Jadval | Asosiy maydonlar |
| --- | --- |
| `tenants` | nom, tarif, obuna muddati, holat, modullar, vaqt mintaqasi, ulangan Sheets fayllari |
| `users`, `devices`, `sessions` | ism, telefon, rol, ruxsatlar, PIN xeshi (Argon2id), qurilma, refresh token xeshi |
| `products`, `barcodes` | kod, nom, kategoriya, o'lchov, kirim va sotuv narxi, minimal qoldiq; shtrix-kodlar |
| `stock_moves` | tovar, turi (kirim, sotuv, qaytarish, tuzatish), miqdor, vaqt – qoldiq shu yerdan hisoblanadi |
| `sales`, `sale_items` | vaqt, kassir, to'lov turi, mijoz, summa, tannarx, foyda, holat |
| `purchases`, `suppliers`, `customers`, `debts`, `payments` | kirim, yetkazib beruvchi, mijoz, qarz va to'lovlar |
| `employees`, `attendance`, `advances`, `payroll` | Xodimlar moduli |
| `crm_orders`, `crm_contacts`, `crm_activities` | CRM moduli |
| `daily_stats` | sana, savdo, foyda, sotuvlar soni, to'lov turlari – hisobotlar shu yerdan tez o'qiladi |
| `audit_log`, `sync_state`, `billing` | audit, Sheets nusxasi holati, to'lovlar |

Qoidalar: har jadvalda `tenant_id` va PostgreSQL Row Level Security (bir mijoz boshqasining qatorini ko'ra olmaydi); katta jadvallar (`sales`, `sale_items`, `stock_moves`, `audit_log`) oylar bo'yicha bo'linadi (partitsiya); pul butun so'mda `bigint`; vaqt `timestamptz`; sxema o'zgarishlari migratsiya fayllari bilan (orqaga mos).

### 3.5 API (REST, `/v1`)

| Guruh | Endpointlar |
| --- | --- |
| Kirish | `POST /auth/google`, `POST /auth/pin`, `POST /auth/refresh`, `POST /auth/logout`, `POST /devices/bind` |
| Do'kon | `GET /products`, `POST /products`, `GET /products/by-barcode/{code}`, `POST /sales`, `POST /purchases`, `GET /debts`, `POST /payments` |
| Xodimlar | `POST /attendance/check-in`, `POST /attendance/check-out`, `GET /payroll?month=` , `POST /advances` |
| CRM | `GET /orders?stage=`, `PATCH /orders/{id}`, `POST /contacts`, `GET /today` |
| Hisobot | `GET /dashboard?period=`, `GET /reports/{type}?from=&to=` |
| Operatsiya | `GET /ops/{id}` (holat), `POST /sync` (oflayn navbatni yuborish) |
| Telegram | `POST /telegram/webhook` (maxfiy sarlavha bilan), `POST /telegram/link-code` |
| To'lov | `POST /billing/click`, `POST /billing/payme` (imzo tekshiruvi bilan) |
| Admin | `GET /admin/tenants`, `PATCH /admin/tenants/{id}`, `POST /admin/support-session` |

Qoidalar: OpenAPI 3.1 hujjati koddan avtomatik; xato formati bitta (`{code, message, details}`); sahifalash `cursor` bilan; barcha vaqtlar UTC'da saqlanadi, mijoz vaqt mintaqasida ko'rsatiladi (standart Asia/Tashkent).

### 3.6 Hozirgi mijozlarni ko'chirish

1. Mavjud Apps Script fayllari ko'chish kunigacha ishlashda davom etadi.
2. Ko'chish kuni import vositasi faylni o'qiydi: tovarlar, savdolar, kirimlar, qarzlar bazaga yuklanadi. Natija solishtiriladi: qoldiq va qarz jamlari fayldagi bilan bir xil bo'lishi shart.
3. Eski skript avtomatikasi o'chiriladi; fayl endi ilovaning nusxasi sifatida yangilanadi.
4. Litsenziya "Faol" holati yangi obunaga o'tkaziladi.

## 4. Frontend (senior frontend)

Frontend – bitta PWA: telefonda ilova kabi o'rnatiladi, kompyuterda brauzerda ishlaydi, internet uzilganda ham sotishga imkon beradi.

### 4.1 Stek

| Qism | Tanlov | Sabab |
| --- | --- | --- |
| Til, freymvork | TypeScript, React 19, Vite | Keng tarqalgan, tez build, kuchli tiplash |
| Marshrutlash | TanStack Router | Tiplangan marshrutlar, kod bo'laklarga bo'linadi |
| Server holati | TanStack Query | Kesh, qayta urinish, fon yangilanishi |
| Mahalliy holat | Zustand | Savatcha, filtrlar – yengil |
| Formalar | React Hook Form + Zod (backend bilan umumiy sxemalar) | Bir xil validatsiya ikki tomonda |
| UI | Tailwind CSS + Radix UI primitivlari, o'z komponentlarimiz | Dizayn tokenlari bilan to'liq nazorat, kirish imkoniyati tayyor |
| Grafiklar | ECharts (kerakli qismlari) | Telefonda silliq, katta ma'lumotda tez |
| Oflayn | Workbox (service worker) + IndexedDB (Dexie) | Ilova fayllari keshda, operatsiyalar navbatda |
| Shtrix-kod | `BarcodeDetector`, zaxira ZXing; USB skaner – klaviatura hodisalari | TZ 1.0, 6.7 |
| Til | i18next: o'zbek (kirill), o'zbek (lotin), rus | Foydalanuvchi tanlaydi |
| Hosting | Firebase Hosting (CDN) | Backend bilan bitta loyiha, HTTPS avtomatik |

### 4.2 Tuzilma

```text
apps/web/src
├─ app/            marshrutlar, layout (telefon / desktop), provayderlar
├─ modules/
│  ├─ shop/        kassa, tovarlar, kirim, qarzlar, hisobot
│  ├─ staff/       davomat, oylik
│  └─ crm/         buyurtmalar, mijozlar, bugungi ishlar
├─ shared/ui/      tugma, karta, jadval, forma, oyna, toast (dizayn tizimi)
├─ shared/api/     OpenAPI'dan generatsiya qilingan klient
├─ shared/offline/ IndexedDB navbat, sinxronlash
└─ shared/i18n/    lug'atlar
packages/schemas   backend va frontend uchun umumiy Zod sxemalari
```

### 4.3 Oflayn ishlash

- Ilova fayllari service worker keshida: internet yo'q bo'lsa ham ochiladi.
- Tovarlar ro'yxati IndexedDB'da saqlanadi va har 5 daqiqada yangilanadi.
- Oflayn sotuv IndexedDB navbatiga `Idempotency-Key` bilan yoziladi; ulanish tiklangach `POST /sync` bilan yuboriladi. Tepada "Oflayn: 3 ta sotuv kutmoqda" chizig'i.
- Oflayn rejimda qoldiq taxminiy; server rad etsa (qoldiq yetmadi), sotuv "Ko'rib chiqish kerak" ro'yxatiga tushadi va egasiga xabar boradi.
- Oflayn rejimda faqat sotuv va davomat; hisobot va sozlamalar internet talab qiladi.

### 4.4 Tezlik byudjeti

| Ko'rsatkich | Me'yor (o'rta Android, 4G) |
| --- | --- |
| Birinchi ochilish (LCP) | 2,5 s dan kam |
| Qayta ochilish (keshdan) | 1 s dan kam |
| Bosish javobi (INP) | 200 ms dan kam |
| Boshlang'ich JS hajmi | 170 KB (gzip) dan kam; modullar kerak bo'lganda yuklanadi |
| Kassada skanerdan savatchagacha | 300 ms dan kam |

### 4.5 Sifat

- Testlar: Vitest (birlik), Testing Library (komponent), Playwright (asosiy oqimlar: kirish, sotuv, oflayn sotuv, qarz to'lovi) – telefon va desktop o'lchamlarida.
- Kirish imkoniyati: WCAG 2.2 AA, klaviatura bilan to'liq boshqarish, ekran o'quvchi uchun belgilar.
- Xatolarni kuzatish: Sentry (shaxsiy ma'lumotlarsiz).
- Kod sifati: ESLint, Prettier, `strict` TypeScript; har PR'da build, test va Lighthouse tekshiruvi.

## 5. Dizayn (senior dizayner)

Dizayn maqsadi: kompyuterni yaxshi bilmaydigan do'kon egasi ham ilovani 10 daqiqada o'zlashtirsin, kassir esa birinchi kuniyoq xatosiz sotsin. Ranglar, shrift, telefon va desktop maketlari TZ 1.0 (5-bo'lim) bo'yicha.

### 5.1 Tamoyillar

1. **Bitta ekran – bitta ish.** Kassa faqat sotadi, Kirim faqat qabul qiladi.
2. **Raqam birinchi.** Bosh sahifada egasi 3 soniyada "bugun qancha sotdim, qancha foyda" ni ko'radi.
3. **Bosh barmoq zonasi.** Telefonda asosiy tugmalar pastki uchdan birda.
4. **Xatoga yo'l qo'ymaslik.** Qoldiq yetmasa "Sotish" tugmasi o'chadi va sabab yoziladi; xavfli amal tasdiq so'raydi va 10 soniya "Bekor qilish" imkoni beradi.
5. **Oddiy til.** "Tranzaksiya" emas "sotuv", "debitor" emas "bizga qarzdor".
6. **Bir xillik.** Uchala modulda bir xil karta, jadval, forma va ranglar.

### 5.2 Birinchi tanishuv (onboarding)

1. Google bilan kirish → biznes nomi, faoliyat turi.
2. Modul tanlash (Do'kon / Xodimlar / CRM).
3. "Yangi jadval yaratish" (shablondan) yoki "Mavjud faylimni ulash".
4. Do'konda: 3 ta tovar qo'shish (skaner bilan yoki qo'lda) – namuna ma'lumot bilan.
5. Kassirni taklif qilish: telefon raqami → SMS yoki Telegram orqali havola.
6. Telegram'ni ulash.
7. "Birinchi sotuvni qiling" – interaktiv ko'rsatma.

Har qadam o'tkazib yuborilishi mumkin; bosh sahifada "Sozlash: 4/7" kartasi qoladi.

### 5.3 Dizayn topshiriqlari

| Natija | Tavsif |
| --- | --- |
| Dizayn tizimi (Figma) | Tokenlar (rang, shrift, oraliq, radius), yorug' va tungi rejim, 30+ komponent barcha holatlari bilan |
| Ekran maketlari | Har modul: telefon (360 px), planshet (768 px), desktop (1440 px); bo'sh, yuklanish, xato, oflayn holatlari |
| Prototip | Asosiy oqimlar: onboarding, sotuv, nasiya, qarz to'lovi, davomat |
| Ikonkalar va illyustratsiyalar | Bitta ikonka to'plami (Lucide), bo'sh holatlar uchun 6 ta oddiy illyustratsiya |
| Matnlar (UX writing) | Barcha tugma, xato va bildirishnoma matnlari 3 tilda |
| Brend | Ilova nomi, logotip, ilova ikonkasi, OLX va Telegram uchun bannerlar |

### 5.4 Foydalanuvchi testi

- 5 ta pilot mijoz bilan: do'kon egasi va kassir alohida.
- Vazifalar: tovar qo'shish, 3 ta sotuv (biri nasiya), qarz to'lovini yozish, kechagi foydani topish.
- O'lchanadi: vazifa bajarilishi (maqsad 90%), vaqt, xatolar, SUS so'rovnomasi (maqsad 80+ ball).
- Har bosqich oxirida takrorlanadi; topilgan muammolar keyingi bosqichga kiradi.

### 5.5 Bildirishnomalar

| Kanal | Nima uchun |
| --- | --- |
| Ilova ichida (toast, banner) | Amal natijasi, oflayn holati, obuna ogohlantirishi |
| Push (PWA) | Muddati o'tgan qarz, kam qoldiq (egasi uchun, o'chirish mumkin) |
| Telegram | Kunlik hisobot, eslatmalar (TZ 1.0, 6.6) |

## 6. Xavfsizlik (senior xavfsizlik)

Asosiy tamoyil: har bir mijozning ma'lumoti boshqasidan to'liq ajratilgan, har so'rov serverda tekshiriladi, kirish kalitlari hech qachon brauzerga yoki mijoz fayliga tushmaydi. Me'yor: OWASP ASVS 4.0, 2-daraja.

### 6.1 Tahdid modeli

| Tahdid | Misol | Himoya |
| --- | --- | --- |
| Birovning nomidan kirish | Kassir PIN'i tarqaldi | PIN + bog'langan qurilma; yangi qurilma egasi tasdig'i bilan; 5 noto'g'ri urinish – 15 daqiqa blok |
| Boshqa mijoz ma'lumotini ko'rish | So'rovda `tenant_id` almashtirildi | `tenant_id` faqat tokendan olinadi, so'rovdan emas; har so'rovda tekshiriladi; avtomatik testlar |
| Ruxsatsiz amal | Kassir qarzni o'chirmoqchi | Rol + ruxsat har endpointda; frontenddagi yashirish himoya hisoblanmaydi |
| Ma'lumotni o'zgartirib yashirish | Savdoni o'chirib pulni olish | O'chirish o'rniga "bekor qilingan" belgisi; audit jurnali o'zgartirib bo'lmaydi; egasiga Telegram xabari |
| Kalit o'g'irlanishi | Bot tokeni yoki OAuth tokeni chiqib ketdi | Secret Manager, KMS shifrlash, kalitlarni almashtirish tartibi, eng kam ruxsat |
| Hujum va ortiqcha yuklama | Login'ni terish, API'ni bosish | Rate limit (IP va foydalanuvchi bo'yicha), Cloud Armor, CAPTCHA'siz progressiv kutish |
| Veb zaifliklar | XSS, CSRF, injeksiya | React avtomatik ekranlash, qat'iy CSP, `SameSite` cookie, Zod validatsiya, Sheets formulalari uchun `=` bilan boshlanuvchi matn ekranlanadi |
| Ichki xavf | Qo'llab-quvvatlash xodimi ma'lumotga kiradi | Super-admin faqat mijoz roziligi bilan, vaqtinchalik, faqat o'qish; har kirish auditda va egasiga xabar |

### 6.2 Kirish (autentifikatsiya)

- **Egasi:** Google OAuth 2.0 / OpenID Connect (PKCE). Ixtiyoriy ikkinchi bosqich: Telegram orqali tasdiq kodi.
- **Xodimlar:** telefon raqami + 4–6 xonali PIN; PIN Argon2id bilan xeshlanadi. Birinchi kirishda qurilma bog'lanadi (egasi tasdiqlaydi).
- **Sessiya:** access token 15 daqiqa (xotirada), refresh token 30 kun (`HttpOnly`, `Secure`, `SameSite=Strict` cookie), har yangilanishda almashadi; o'g'irlangan token qayta ishlatilsa butun sessiya oilasi bekor qilinadi.
- Egasi istalgan qurilmani yoki xodimni bir tugma bilan chiqarib yubora oladi.

### 6.3 Ruxsatlar (avtorizatsiya)

- RBAC: rol → ruxsatlar to'plami (2.2); tekshiruv bitta middleware'da, standart – rad etish.
- Kassir faqat o'z smenasidagi savdolarni ko'radi; summani o'zgartira olmaydi, faqat bekor qilish so'rovini yuboradi.
- Obuna tugagan mijoz: faqat o'qish va eksport.

### 6.4 Ma'lumotni himoya qilish

| Joy | Himoya |
| --- | --- |
| Tarmoq | Faqat HTTPS (TLS 1.2+), HSTS |
| PostgreSQL, Redis, Secret Manager | Disk shifrlangan; ulanish faqat TLS orqali; OAuth refresh tokenlar alohida kalit bilan shifrlangan |
| Google Sheets | Mijozning o'z fayli; biz faqat `drive.file` ruxsati bilan tanlangan faylga kiramiz |
| Brauzer (IndexedDB) | Faqat tovar ro'yxati va oflayn navbat; chiqishda tozalanadi |
| Loglar | Telefon, ism, summa maskalanadi; loglar 30 kun saqlanadi |

### 6.5 Audit va zaxira

- Har bir yozish amali auditga: kim, qachon, qaysi qurilma, oldingi va yangi qiymat. Audit faqat qo'shiladi, o'zgartirilmaydi; 1 yil saqlanadi.
- Mijoz fayllarining kunlik nusxasi mijozning o'z Drive papkasiga (hozirgi `nusxaOlish` kabi), 14 ta oxirgi nusxa.
- PostgreSQL: uzluksiz WAL arxivi (istalgan daqiqaga tiklash) va kunlik to'liq nusxa, 30 kun; tiklash har chorakda sinab ko'riladi.

### 6.6 Qonunchilik va maxfiylik

- O'zbekistonning "Shaxsga doir ma'lumotlar to'g'risida"gi qonunining 27¹-moddasi O'zbekiston fuqarolarining shaxsiy ma'lumotlarini qayta ishlaydigan serverlar O'zbekiston hududida bo'lishini talab qiladi. 2025-yil iyulida bu talabni yumshatish taklif qilingan, lekin qabul qilingani haqida ma'lumot yo'q ([kun.uz](https://kun.uz/en/news/2025/07/22/experts-urge-uzbekistan-to-revise-data-localization-rules-to-support-innovation)).
- Bizda shaxsiy ma'lumot: mijozlarning ismi va telefoni (nasiya, CRM), xodimlar ma'lumoti. Google Sheets va Google Cloud serverlari O'zbekistondan tashqarida.
- Shuning uchun: (1) ishga tushirishdan oldin yurist xulosasi olinadi; (2) tizim bazasida shaxsiy ma'lumot minimal (foydalanuvchi telefoni xeshlanadi, ism faqat ko'rsatish uchun); (3) zarur bo'lsa, tizim bazasi va API mahalliy data-markazga ko'chiriladi – arxitektura bunga tayyor (xuddi shu konteynerlar va PostgreSQL mahalliy data-markazga qo'yiladi, 7.4).
- Mijoz bilan shartnomada: mijoz – ma'lumot egasi va operatori, biz – uning topshirig'i bilan qayta ishlovchi; maxfiylik siyosati va foydalanish shartlari ilovada.
- Google OAuth ilovasi Google tekshiruvidan o'tkaziladi (maxfiylik siyosati, domen, logotip).

### 6.7 Jarayonlar

- Har relizda: bog'liqliklar skaneri (Dependabot, `npm audit`), statik tahlil (CodeQL), maxfiy kalit skaneri.
- Ishga tushirishdan oldin tashqi pentest (kamida bir marta), keyin yiliga bir marta.
- Hodisa rejasi: aniqlash → cheklash (kalitlarni almashtirish, sessiyalarni bekor qilish) → mijozlarni 72 soat ichida xabardor qilish → tahlil va tuzatish.

## 7. DevOps: muhitlar, reliz, monitoring

Uchta alohida muhit, hammasi koddan quriladi; reliz avtomatik, lekin prod'ga faqat tasdiq bilan chiqadi.

### 7.1 Muhitlar va reliz

| Muhit | Vazifasi | Ma'lumot |
| --- | --- | --- |
| dev | Dasturchilar sinovi | Soxta mijozlar va test jadvallari |
| staging | Relizdan oldingi sinov, pilot mijozlar demo | Test jadvallari, prod nusxasi emas |
| prod | Haqiqiy mijozlar | Mijozlarning fayllari |

- Har muhit – alohida Google Cloud loyihasi; infratuzilma Terraform bilan.
- Monorepo (pnpm workspaces): `apps/api`, `apps/worker`, `apps/web`, `packages/schemas`.
- GitHub Actions: har PR'da lint, test, build, xavfsizlik skanerlari; `main` → staging avtomatik; prod – teg va qo'lda tasdiq; Cloud Run'da tez orqaga qaytarish (oldingi revizija).
- Ma'lumot sxemasi o'zgarishlari (Sheets `_meta` versiyasi) orqaga mos: yangi kod eski faylda ham ishlaydi.

### 7.2 Monitoring

| Nima | Qanday | Ogohlantirish |
| --- | --- | --- |
| Mavjudlik | Uptime tekshiruvi har daqiqada | Telegram'ga, 2 daqiqa ishlamasa |
| Xatolar | Cloud Logging + Error Reporting, frontendda Sentry | Yangi xato turi yoki 5 daqiqada 1% dan ko'p |
| Sheets kvotasi | 429 javoblar soni, navbat uzunligi | Navbat 5 daqiqadan uzoq kutsa |
| Operatsiyalar | `failed` holatdagi ops | Har biri bo'yicha egasiga va adminga |
| Biznes | Faol mijozlar, kunlik sotuvlar soni, obuna muddati | Haftalik hisobot |

Maqsad (SLO): oyiga 99,5% mavjudlik; sotuvni saqlash p95 150 ms dan kam; Sheets nusxasi 95% hollarda 5 daqiqadan kechikmaydi.

### 7.3 Xarajat (taxminiy)

- Konteynerlar, PostgreSQL, Redis va Hosting – foydalanishga qarab to'lanadi va bepul limitlarga ega. Birinchi 50 mijozgacha oylik xarajat kichik bo'lishi kutiladi; aniq hisob 1-bosqichda pilot yuklama bilan qilinadi.
- Qo'shimcha: domen, Sentry (bepul tarif), tashqi pentest (bir martalik).

### 7.4 Mahalliy server varianti

Stek (PostgreSQL, Redis, Docker konteynerlar) biror bulutga bog'lanmagan. Qonun talabi (6.6) bo'yicha server O'zbekistonda bo'lishi kerak bo'lsa, xuddi shu konteynerlar mahalliy data-markazga qo'yiladi; faqat sozlamalar o'zgaradi, kod emas.

## 8. Ish rejasi va qabul

MVP (Do'kon moduli) taxminan 12 haftada pilot mijozlarga chiqadi; uchala modul bilan ommaviy ishga tushirish – taxminan 20 hafta. Muddatlar 1 nafar full-stack dasturchi va yarim stavkali dizayner uchun taxminiy.

### 8.1 Bosqichlar

| Bosqich | Hafta (taxminiy) | Ichida | Natija |
| --- | --- | --- | --- |
| 0. Tadqiqot va dizayn | 1–2 | 5 ta do'kon egasi bilan suhbat, dizayn tizimi, Do'kon maketlari, yurist bilan maslahat (6.6) | Tasdiqlangan maketlar va qonuniy xulosa |
| 1. Poydevor | 3–5 | Monorepo, Terraform, CI/CD, kirish (Google + PIN), rollar, Sheets ulash, navbat, audit | Kirib, faylni ulab bo'ladigan bo'sh ilova |
| 2. Do'kon MVP | 6–10 | Kassa, shtrix-kod, tovarlar, kirim, qarzlar, bosh sahifa, hisobot, oflayn sotuv, Telegram hisobot | To'liq Do'kon moduli |
| 3. Pilot | 11–13 | 5 ta pilot mijoz, foydalanuvchi testi, xatolarni tuzatish, pentest | Pilotlar har kuni ishlatadi |
| 4. Xodimlar va CRM | 14–18 | Davomat, oylik, CRM Kanban, mijozlar, bugungi ishlar | Uchala modul |
| 5. Ishga tushirish | 19–20 | Click / Payme obuna, super-admin paneli, eski mijozlarni ko'chirish, sayt va OLX materiallari | Sotuvga tayyor servis |

### 8.2 Jamoa rollari

| Rol | Mas'uliyati |
| --- | --- |
| Mahsulot egasi (Suxrobbek) | Talablar, pilot mijozlar, qabul qilish, sotuv |
| Senior backend | API, worker, Sheets integratsiyasi, ma'lumot modeli |
| Senior frontend | PWA, oflayn, shtrix-kod, tezlik |
| Senior dizayner | Dizayn tizimi, maketlar, foydalanuvchi testi |
| Xavfsizlik (maslahatchi) | Tahdid modeli ko'rigi, pentest, hodisa rejasi |

Backend va frontend rolini bitta full-stack dasturchi bajarishi mumkin; xavfsizlik ko'rigi 0, 2 va 3-bosqich oxirida.

### 8.3 Qabul mezonlari (MVP)

- [ ] Egasi Google bilan kiradi, faylini ulaydi; kassir telefon + PIN bilan kiradi
- [ ] Sotuv 3 bosishda, 150 ms ichida saqlanadi; qoldiq to'g'ri kamayadi; Sheets nusxasida 2–5 daqiqada ko'rinadi
- [ ] Ikki qurilmadan bir vaqtda sotuvda qoldiq manfiy bo'lmaydi
- [ ] Internet uzilganda sotuv saqlanadi va ulanganda bir marta yoziladi
- [ ] Shtrix-kod: kamera va USB skaner ishlaydi
- [ ] Boshqa mijozning ma'lumotiga kirishga urinish 403 bilan rad etiladi (avtomatik test)
- [ ] Har yozish amali auditda; egasi audit jurnalini ko'radi
- [ ] Telegram kechki hisobot raqamlari ilova bilan bir xil
- [ ] LCP 2,5 s dan kam (o'rta Android, 4G); Lighthouse PWA tekshiruvi o'tadi
- [ ] Pentestda yuqori va o'rta darajali zaiflik qolmagan
- [ ] Yuklama testi: 2 000 ta bir vaqtdagi kassa, p95 200 ms dan kam, xatolar 0,1% dan kam (9.4)

### 8.4 Muvaffaqiyat ko'rsatkichlari

| Ko'rsatkich | Maqsad (ishga tushirishdan 3 oy keyin) |
| --- | --- |
| Faol mijozlar (haftada kamida 5 kun ishlatadi) | Pilotlarning 80% |
| Pilotdan pullik obunaga o'tish | 60% |
| Kunlik sotuvning ilova orqali ulushi | 90% (jadvalga qo'lda emas) |
| Qo'llab-quvvatlash murojaatlari | Mijoz boshiga oyiga 2 tadan kam |

## 9. Yuklama va masshtablash

Javob: agar asosiy baza Google Sheets bo'lsa, tizim bir vaqtda taxminan 70–100 ta faol do'kongacha chidaydi, keyin sotuvlar kechika boshlaydi. Shuning uchun asosiy baza PostgreSQL qilindi: u minglab do'konni ko'taradi, kod esa 30–50 mln foydalanuvchigacha bosqichma-bosqich kengayishga tayyor yoziladi (9.5, 9.6).

### 9.1 Google Sheets qayerda to'xtaydi (hisob-kitob)

- Sheets API limiti butun loyiha uchun umumiy: daqiqasiga 300 ta o'qish va 300 ta yozish ([Google](https://developers.google.com/sheets/api/limits)).
- Bitta faol do'kon tig'iz soatda taxminan 1–2 sotuv va 2–3 o'qish (tovarlar, bosh sahifa) = daqiqasiga 3–5 so'rov.
- 300 ÷ 4 ≈ 75: bir vaqtda 70–100 ta faol do'kondan keyin navbat cho'ziladi. Har Sheets so'rovi 0,3–2 soniya oladi.
- Bitta faylga 10 mln katak sig'adi ([Google Workspace Updates](https://workspaceupdates.googleblog.com/2022/03/ten-million-cells-google-sheets.html)). Lekin butun ustunlarga yozilgan formulalar (SUMIFS) 50–100 ming qatordan keyin sezilarli sekinlashadi; kuniga 300 qator yozadigan do'konda bu 6–12 oy.

### 9.2 Ikki variantni solishtirish

|  | A: Sheets asosiy baza | B: PostgreSQL asosiy, Sheets nusxa (tanlandi) |
| --- | --- | --- |
| Bir vaqtda faol do'konlar | 70–100 atrofida | Minglab; serverlar qo'shib o'stiriladi |
| Sotuvni saqlash vaqti | 0,5–3 s, tig'izda undan ko'p | 50–150 ms |
| Bir do'kon ma'lumoti chegarasi | Formulalar 50–100 ming qatordan sekinlashadi | Yuz millionlab qator (partitsiya bilan) |
| Ikki kassir bir vaqtda | Navbat bilan qiyin hal qilinadi | Tranzaksiya va qulf bilan aniq |
| Hisobot tezligi | Formulalarga bog'liq | Tayyor kunlik agregatlardan, 100 ms atrofida |
| Google ishlamasa | Ilova to'xtaydi | Ilova ishlaydi, nusxa keyin yangilanadi |
| Qonun talabi (6.6) | Hal qilib bo'lmaydi | Server O'zbekistonga ko'chiriladi |

Raqamlar hisob-kitob va tajribaga asoslangan taxmin; aniq qiymatlar 9.4 dagi yuklama testida o'lchanadi.

### 9.3 O'sish bosqichlari

| Mijozlar soni | Infratuzilma |
| --- | --- |
| 0–500 | API 1–3 nusxa (avtomatik), PostgreSQL 2 vCPU / 8 GB, Redis 1 GB |
| 500–3 000 | API 2–10 nusxa, PostgreSQL 4–8 vCPU + o'qish replikasi, PgBouncer |
| 3 000–20 000 | PostgreSQL 16 vCPU + 2 replika, hisobotlar replikadan, Sheets nusxasi uchun alohida worker'lar va bir nechta Google loyiha |
| 20 000+ | 9.5 ga qarang: taqsimlangan PostgreSQL, Kafka, ClickHouse, Kubernetes; mijozlarni bir nechta baza klasteriga bo'lish (`tenant_id` bo'yicha) |

Har bosqichga o'tish oldindan belgilangan ko'rsatkich bilan: DB protsessori 60% dan, p95 javob 200 ms dan oshsa.

### 9.4 Tezlik qoidalari va yuklama testi

- Indekslar: har bir katta jadvalda `(tenant_id, created_at)`; shtrix-kod bo'yicha noyob indeks.
- Hisobotlar xom savdolardan emas, `daily_stats` agregatlaridan; uzun davr hisobotlari replikadan.
- Kesh: tovarlar ro'yxati va bosh sahifa Redis'da, yozuvdan keyin darhol yangilanadi.
- Ro'yxatlar sahifalab (`cursor`), bir so'rovda 100 qatordan ko'p emas.
- Har mijozga so'rov chegarasi (rate limit): bitta "shovqinli" mijoz boshqalarni sekinlashtirmaydi.
- API holatsiz (stateless): yuklama oshsa, yangi nusxalar avtomatik qo'shiladi.
- Yuklama testi (k6): 2 000 ta bir vaqtdagi kassa, har biri daqiqasiga 2 sotuv + bosh sahifa; maqsad p95 200 ms dan kam, xatolar 0,1% dan kam. 1-bosqich oxirida va har katta relizdan oldin o'tkaziladi.

### 9.5 30–50 mln foydalanuvchigacha masshtab

Maqsad: tizim 50 mln ro'yxatdan o'tgan foydalanuvchida ham sekinlashmasin. Buning uchun hamma narsani birinchi kundan qurish shart emas: kod hozirdan shunga tayyor yoziladi (9.6), infratuzilma esa ko'rsatkichlar oshgani sari bosqichma-bosqich kengaytiriladi. Agar "30–50 mln" yozuv (qator) nazarda tutilgan bo'lsa, buni 9.3 dagi birinchi bosqichlar bemalol ko'taradi.

#### Yuklama modeli (taxmin)

| Ko'rsatkich | Qiymat | Qanday hisoblandi |
| --- | --- | --- |
| Ro'yxatdan o'tgan foydalanuvchilar | 50 mln | Maqsad |
| Kunlik faol foydalanuvchilar | 5 mln | 10% |
| Tig'iz paytda bir vaqtda | 250 ming | Kunlik faollarning 5% |
| So'rovlar, tig'izda | 25 ming / soniya | Har foydalanuvchi 10 soniyada 1 so'rov |
| Yozishlar, tig'izda | 5 ming / soniya | So'rovlarning 20% |
| Kunlik yangi yozuvlar | 200–400 mln qator | Sotuv qatorlari, qoldiq harakatlari, audit |
| Ma'lumot o'sishi | Oyiga 2–4 TB | Indekslar bilan |

Loyihalash zaxira bilan, 2 barobar: 50 ming so'rov / soniya, 10 ming yozish / soniya.

#### Arxitektura: hozir va 50 mln bosqichida

| Qatlam | 3 000 mijozgacha (MVP) | 50 mln foydalanuvchi |
| --- | --- | --- |
| Ilova serverlari | Cloud Run, 1–10 nusxa | Kubernetes, 100–300 pod, avtomatik masshtab, 3 zona |
| Asosiy baza | Bitta PostgreSQL + replika | Taqsimlangan PostgreSQL (Citus): `tenant_id` bo'yicha 32–64 shard, har birida replika |
| Hisobotlar | `daily_stats` jadvali | ClickHouse (analitik baza), hodisalar oqimidan to'ldiriladi |
| Hodisalar va fon ishlari | Redis + BullMQ | Kafka: sotuv → hisobot, Telegram, audit, eksport |
| Kesh | Bitta Redis | Redis Cluster (6–12 tugun) |
| Arxiv | Obyekt saqlash | 13 oydan eski ma'lumot arxivga (Parquet), kerak bo'lsa qaytariladi |
| Kirish nuqtasi | Load balancer | Global load balancer + CDN + WAF |
| Google Sheets | Avtomatik nusxa, 2–5 daqiqa | Faqat so'rov bo'yicha eksport (Sheets yoki Excel): Google limiti millionlab faylni avtomatik yangilashga yetmaydi |
| Monitoring | Logging + Sentry | OpenTelemetry, Prometheus va Grafana, 24/7 navbatchilik |

#### Ishonchlilik maqsadlari (50 mln bosqichi)

| Ko'rsatkich | Maqsad |
| --- | --- |
| Mavjudlik (SLO) | 99,95% |
| Javob vaqti | p95 200 ms, p99 500 ms dan kam |
| Ma'lumot yo'qotish (RPO) | 1 daqiqadan kam |
| Tiklanish vaqti (RTO) | 30 daqiqadan kam |
| Bitta shard yoki zona ishdan chiqsa | Boshqa mijozlarga ta'sir yo'q, avtomatik almashtirish |

#### Yuklama testi

- Taqsimlangan k6: 50 ming so'rov / soniya, 1 soat; p95 200 ms dan kam, xatolar 0,1% dan kam.
- 24 soatlik barqarorlik testi (xotira oqishi, sekinlashish yo'qligi).
- Shard, Redis tugun va butun zona o'chirilganda tiklanish sinovi – har chorakda.

Xarajat va jamoa (taxmin): bu bosqichda infratuzilma oyiga o'n minglab dollar darajasida; 5–10 kishilik muhandislar jamoasi va 24/7 navbatchilik kerak bo'ladi. Shuning uchun keyingi bosqichga faqat ko'rsatkichlar talab qilganda o'tiladi.

### 9.6 Hozirdan yoziladigan qoidalar (keyin qayta yozmaslik uchun)

1. Har jadvalda `tenant_id` birinchi kalit; bir nechta mijozni qamrab oluvchi so'rov yo'q – shard qilishga tayyor.
2. ID'lar UUIDv7: bir nechta serverda yaratiladi va vaqt bo'yicha tartiblanadi.
3. Hodisalar "outbox" jadvali orqali chiqariladi; keyin shu jadval Kafka'ga ulanadi, kod o'zgarmaydi.
4. Hisobotlar asosiy bazadan emas, agregat yoki replikadan o'qiladi.
5. API holatsiz; sessiya va kesh Redis'da.
6. Barcha fon ishlari idempotent (qayta bajarilsa natija o'zgarmaydi).
7. Har mijozga so'rov va hajm kvotasi.
8. Katta mijozni alohida shardga ko'chirish vositasi (tenant migratsiyasi) 3 000 mijoz bosqichidayoq tayyorlanadi.

## 10. Xavflar va manbalar

| Xavf | Ehtimol | Ta'sir | Choralar |
| --- | --- | --- | --- |
| Ma'lumot lokalizatsiyasi talabi (6.6) | O'rta | Yuqori | Yurist xulosasi 0-bosqichda; mahalliy server varianti (7.4) |
| Sheets API kvotasi yoki sekinligi | O'rta | O'rta | Asosiy ma'lumot PostgreSQL'da; Sheets faqat fon nusxasi, oralig'i yuklamaga qarab uzayadi |
| Google OAuth tekshiruvi cho'zilishi | O'rta | O'rta | `drive.file` ruxsati, tekshiruvni 1-bosqichda boshlash |
| Mijoz jadval tuzilmasini buzadi (ustun o'chiradi) | Yuqori | O'rta | `_meta` va ustun nomlari tekshiruvi, "Tuzatish" tugmasi, kunlik nusxa |
| Telefon kamerasi PWA'da ishlamasligi | Past | Past | USB skaner va qo'lda kiritish; brauzerlar bo'yicha sinov |
| Bitta dasturchiga bog'liqlik | Yuqori | Yuqori | Hujjatlashtirilgan kod, OpenAPI, Terraform, avtomatik testlar |
| Pilot mijozlar faol emas | O'rta | Yuqori | Bepul Biznes tarifi, shaxsan o'rgatish, haftalik qo'ng'iroq |

### Manbalar

- [Google Sheets API: usage limits](https://developers.google.com/sheets/api/limits) – daqiqasiga 300 so'rov loyiha bo'yicha, 60 tadan foydalanuvchi bo'yicha.
- [Google Workspace Updates: Sheets'da 10 mln katak](https://workspaceupdates.googleblog.com/2022/03/ten-million-cells-google-sheets.html) – bitta fayl hajmi chegarasi.
- [kun.uz: ma'lumot lokalizatsiyasi qoidalari bo'yicha muhokama, 2025-yil iyul](https://kun.uz/en/news/2025/07/22/experts-urge-uzbekistan-to-revise-data-localization-rules-to-support-innovation).
- TZ 1.0: Biznes avtomatlashtirish tizimlari va dashboardlar (ekranlar, dizayn tokenlari, Telegram bot, shtrix-kod).
