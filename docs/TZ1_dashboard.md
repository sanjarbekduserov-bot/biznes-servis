# TZ: Biznes avtomatlashtirish tizimlari va dashboardlar

Sana: 28.10.2026 · Muallif: Suxrobbek

## 1. Loyiha haqida

Maqsad: Google Sheets asosidagi uchta tayyor tizimga (Do'kon, Xodimlar, CRM) telefon va kompyuterda qulay ishlaydigan dashboard qo'shish. Jadval ma'lumotlar bazasi bo'lib qoladi, foydalanuvchi esa asosan dashboard orqali ishlaydi.

Mahsulot OLX orqali kichik biznesga sotiladi: 300 ming – 2 mln so'm bir martalik o'rnatish, 100–150 ming so'm oylik qo'llab-quvvatlash. Har bir mijoz shablondan o'z nusxasini oladi va litsenziya bilan ishlaydi.

### Foydalanuvchilar

| Rol | Kim | Asosiy ishi | Qurilma |
| --- | --- | --- | --- |
| Egasi | Do'kon / firma rahbari | Hisobot, foyda, qarzlar, xodimlar nazorati | Telefon (80%), kompyuter |
| Sotuvchi / kassir | Do'kon xodimi | Sotish, kirim qilish | Telefon, planshet |
| Menejer | CRM foydalanuvchisi | Mijoz, buyurtma, qo'ng'iroqlar | Kompyuter, telefon |
| Xodim | Ishchi | Keldim / Ketdim belgilash | Telefon |
| Muallif (admin) | Suxrobbek | Litsenziya, mijozlar, yangilanishlar | Kompyuter |

### Atamalar

| Atama | Ma'nosi |
| --- | --- |
| Shablon (SHABLON) | Mijozlarga nusxa beriladigan asl fayl |
| Bog'langan skript | Faylning ichidagi Apps Script loyihasi |
| Web app | Skriptning `doGet` orqali brauzerda ochiladigan sahifasi |
| Litsenziya serveri | Har bir nusxaning ruxsatini tekshiruvchi alohida web app |
| Nasiya | Qarzga sotish yoki qarzga olish |
| Dashboard | Ushbu TZ bo'yicha yangi vizual ekranlar to'plami |

## 2. Joriy holat: nima qilingan

Uchala tizim ishlab turibdi. Har biri Google Sheets fayli va uning ichidagi Apps Script'dan iborat. Formulalar ruscha lokal uchun `;` ajratgich bilan yoziladi, vaqt mintaqasi Asia/Tashkent.

### 2.1 Do'kon (ombor, savdo, nasiya)

| Varaq | Ustunlar (asosiy) | Kim to'ldiradi |
| --- | --- | --- |
| Товарлар | Kod, Nomi, Kategoriya, O'lchov, Kirim narxi, Sotuv narxi, Min. qoldiq, Qoldiq, Holat, Foyda | Egasi; qoldiq formulada |
| Савдо | Sana-vaqt, Tovar, Miqdor, Summa, To'lov turi, Mijoz (nasiya), Telefon, Qaytarish muddati, Tannarx, Foyda | Sotuvchi yoki Kassa |
| Кирим | Sana-vaqt, Tovar, Miqdor, Kirim narxi, Summa, Yetkazib beruvchi, To'lov turi, To'lov muddati | Egasi |
| Тўловлар | Sana-vaqt, Kim, Tur, Summa, To'lov usuli | Egasi (qarz to'lovlari) |
| Мижоз қарзлари / Бизнинг қарзлар | Kim, Telefon, Jami nasiya, To'langan, Qolgan, Muddat, Qolgan kun, Holat | Avtomatik |
| Ҳисобот | Kunlik / oylik savdo, foyda, to'lov turlari, grafik | Avtomatik |
| Журнал | Kim, qachon, qaysi katakni o'zgartirdi | Avtomatik |

Avtomatika:

- `onEdit`: tovar tanlanganda narx va kod qo'yiladi, qoldiq yetmasa ogohlantiradi, nasiyada qaytarish muddati 7 kun qo'yiladi.
- `kechqurun` (har kuni): eski yozuvlar qulflanadi, Drive'dagi papkaga zaxira nusxa olinadi.
- `ertalab` (har kuni): muddati o'tgan yoki yaqinlashgan qarzlar egasining pochtasiga jo'natiladi.
- `jurnalYoz`: har bir o'zgarish Jurnalga yoziladi, o'chirishlar qizil bilan belgilanadi.
- Savdo varag'ida faqat bugungi yozuvlar ko'rinadi; O1 katakdan boshqa sana tanlanadi (`savdoKorsat`).
- Hisobot formulalari runtime'da lokalga moslab yoziladi (`F()` konvertor).

### 2.2 Xodimlar (davomat, oylik)

| Varaq | Ustunlar (asosiy) |
| --- | --- |
| Ходимлар | Kod, F.I.O., Lavozim, Telefon, To'lov turi, Stavka, Ish boshlanishi / tugashi, Holat |
| Давомат | Sana, Xodim, Holat, Keldi, Ketdi, Ishlagan soat, Kechikish, Erta ketdi |
| Аванс ва жарималар | Sana, Xodim, Tur, Summa, Izoh |
| Ойлик ҳисоб | Tanlangan oy bo'yicha kim qancha oladi |
| Созламалар | Ish vaqti, jarima qoidalari |

Avtomatika: davomatda kechikish va soat hisoblanadi, kunlik holat oynasi, kechki pochta hisoboti, jurnal va zaxira.

### 2.3 CRM (mijoz, buyurtma, to'lov)

| Varaq | Ustunlar (asosiy) |
| --- | --- |
| Мижозлар | Kod, Mijoz, Telefon, Manba, Buyurtmalar soni, Jami, To'lagan, Qolgan, Toifa |
| Буюртмалар | №, Qabul sanasi, Mijoz, Xizmat, Summa, Oldindan to'lov, Qolgan, Topshirish muddati, Bosqich, Mas'ul, Qolgan kun |
| Тўловлар | Sana, Buyurtma №, Mijoz, Summa, Usul |
| Мулоқот | Sana, Mijoz, Tur, Nima gaplashildi, Keyingi qadam, Keyingi aloqa sanasi, Bajarildi |
| Созламалар | Xizmatlar, bosqichlar, manbalar, mas'ullar |

Avtomatika: yangi buyurtma raqami, mijoz kartasi avtomatik to'ldiriladi, "Bugungi ishlar" ro'yxati, ertalabki eslatma.

### 2.4 Umumiy qoidalar

- Rang kodi barcha fayllarda bir xil: sariq `#FFF59D` = qo'lda yoziladi, yashil `#B6D7A8` = tanlanadi, ko'k `#A4C2F4` = avtomatik hisob.
- Har faylda suv belgisi va mualliflik qatori bor: Suxrobbek, +998 90 815 15 12.
- Mijozga tizim shablondan nusxa (`/copy` havola) orqali beriladi.

## 3. Litsenziya va Kassa (mavjud)

Har bir nusxa ishlashdan oldin muallifning serveridan ruxsat oladi. Ruxsatsiz nusxada faqat "Litsenziya" menyusi chiqadi, avtomatika ishlamaydi.

### 3.1 Litsenziya serveri

Alohida "Litsenziyalar" jadvali va unga bog'langan web app (`doGet`, kirish: Anyone).

| Ustun | Ma'nosi |
| --- | --- |
| Fayl ID | Mijoz nusxasining ID raqami |
| Mijoz / biznes, Tizim | Kimga va qaysi tizim berilgan |
| Holat | Faol · Abadiy · Kutilmoqda · O'chirilgan |
| Muddat | Faol holat qachongacha amal qiladi |
| Birinchi so'rov, Oxirgi tekshiruv | Avtomatik yoziladi |

Ishlash tartibi:

1. Mijoz faylida "Tizimni faollashtirish" bosiladi.
2. Skript serverga `id`, `n` (fayl nomi), `t` (tizim) yuboradi.
3. Noma'lum ID avtomatik "Kutilmoqda" bo'lib qo'shiladi; muallif holatni "Faol" yoki "Abadiy" qiladi.
4. Javob `ok:true` bo'lsa, ruxsat hujjat xossasiga (`LITS`) 10 kunga yoziladi.
5. "Abadiy" holatda fayl serverga boshqa murojaat qilmaydi; mijozni muallifdan butunlay ajratish shu bilan qilinadi.
6. Fayl nusxa qilinsa, ID o'zgaradi va yangi nusxa ruxsatsiz qoladi.

Himoyaning qolgan qismi: kod mijozdan yashirin (fayl egasi muallif yoki mijozga faqat muharrir huquqi), suv belgisi va litsenziya shartnomasi.

### 3.2 Kassa ekrani (Do'kon)

`Kassa.html` + `kassa_server.gs`. Jadval menyusidan oyna sifatida yoki web app havolasi orqali telefonda ochiladi.

- "Sotish" yorlig'i: qidiruv, kategoriya tugmalari, tovar kartalari, savatcha (±), to'lov turi (Naqd, Karta, Click/Payme, Nasiya), nasiyada mijoz va telefon.
- "Bugun" yorlig'i: bugungi savdo, foyda, sotuvlar soni, to'lov turlari bo'yicha bo'linish, oxirgi 15 ta sotuv.
- Server: `kassaMalumot()`, `kassaSotish()` (qoldiqni tekshiradi, `LockService` bilan Savdo'ga yozadi), `kassaBugun()`.
- Cheklov: har bir mijoz uchun web app alohida joylashtiriladi (owner only).

## 4. Yangi dashboardlar: arxitektura

Qaror: dashboard har bir mijoz faylining o'z skriptida web app sifatida ishlaydi, ma'lumot Sheets'da qoladi. Server, hosting va oylik to'lov kerak emas; mijoz jadvalni ham, dashboardni ham ishlatishi mumkin.

```mermaid
flowchart LR
  T[Telefon<br/>egasi, sotuvchi, xodim] --> UI
  K[Kompyuter<br/>egasi, menejer, admin] --> UI
  subgraph F[Mijoz fayli: Apps Script web app]
    UI[Dashboard HTML + JS<br/>telefon va desktop maketlari, PWA] --> API[API qatlami<br/>google.script.run, dash*]
    API --> S[Xizmatlar<br/>PIN va rol, litsenziya, kesh, qulf]
  end
  API --> GS[(Google Sheets<br/>yagona ma'lumot manbasi)]
  S --> L[Litsenziya serveri<br/>Faol / Abadiy]
  TR[Triggerlar<br/>ertalab, kechqurun -> Pochta, Telegram] --> S
```

Telefon va kompyuter bitta havolani ochadi; ekran o'lchamiga qarab maket o'zgaradi. Har bir so'rov avval PIN-rol va litsenziyadan o'tadi, keyin Sheets'ga yoziladi.

### 4.1 Texnik tanlov

| Qism | Texnologiya | Sabab |
| --- | --- | --- |
| Front-end | Bitta `Dashboard.html` (HTML, CSS, vanilla JS), ichki marshrutlash `#savdo`, `#qarz` | HtmlService'da tashqi build yo'q, tez ochiladi |
| Grafiklar | Chart.js 4 (cdnjs, aniq versiya) yoki qo'lda SVG | Yengil, telefonda silliq |
| Shrift | Inter (Google Fonts), zaxira: system-ui | Kirill va lotin harflari bir xil chiroyli |
| Back-end | Apps Script: `dash_*.gs` fayllari | Mavjud kod bilan bir joyda |
| Kesh | `CacheService` 60 soniya (hisobotlar uchun) | Sheets'ni kam o'qish, tezlik |
| Yozish | `LockService` + bitta qatorda `setValues` | Ikki kassir bir vaqtda sotganda to'qnashuv bo'lmaydi |
| PWA | `manifest` + "Bosh ekranga qo'shish" ko'rsatmasi | Telefonda ilova kabi ochiladi |

### 4.2 Kirish va rollar

Web app "Execute as: fayl egasi", "Access: Anyone" bilan joylashtiriladi. Kirish yangi `Фойдаланувчилар` varag'idagi 4 xonali PIN orqali.

| Rol | Ko'radi | Qila oladi |
| --- | --- | --- |
| Egasi | Hammasi | Hammasi + sozlamalar, PIN berish |
| Sotuvchi | Kassa, bugungi o'z savdolari | Sotish, kirim (agar ruxsat berilsa) |
| Menejer (CRM) | Mijozlar, buyurtmalar, bugungi ishlar | Buyurtma, to'lov, muloqot yozish |
| Xodim | Faqat o'z davomati | Keldim / Ketdim |

Qoidalar: PIN `SHA-256` xeshi saqlanadi; muvaffaqiyatli kirishda 12 soatlik token `CacheService`'ga yoziladi; 5 marta noto'g'ri PIN – 15 daqiqa blok; har bir harakat Jurnalga foydalanuvchi nomi bilan yoziladi.

### 4.3 API (google.script.run)

Har bir funksiya `token` oladi va `{ok, data}` yoki `{ok:false, xato}` qaytaradi.

| Funksiya | Tizim | Vazifasi |
| --- | --- | --- |
| `dashKirish(pin)` | Hammasi | Token va rol qaytaradi |
| `dashBosh(token, sana)` | Hammasi | Bosh ekran KPI va grafik ma'lumoti |
| `dashTovarlar(token)` | Do'kon | Tovarlar, qoldiq, holat |
| `dashSotish(token, items, tolov, mijoz)` | Do'kon | Mavjud `kassaSotish` ustiga |
| `dashKirim(token, qator)` | Do'kon | Kirim qo'shish |
| `dashQarzlar(token)` | Do'kon, CRM | Bizga va bizning qarzlar, muddat bo'yicha |
| `dashTolov(token, kim, summa, usul)` | Do'kon, CRM | Qarz to'lovini yozish |
| `dashDavomat(token, kod, harakat)` | Xodimlar | Keldi / Ketdi, vaqtni server qo'yadi |
| `dashOylik(token, oy)` | Xodimlar | Kim qancha oladi |
| `dashBuyurtmalar(token, filtr)` | CRM | Bosqich bo'yicha ro'yxat |
| `dashBuyurtmaYangila(token, no, maydon, qiymat)` | CRM | Bosqich, mas'ul, to'lov |
| `dashHisobot(token, davr)` | Hammasi | Kun, hafta, oy, yil bo'yicha |

### 4.4 Fayllar tuzilishi

```text
Mijoz fayli (Apps Script)
├─ Avtomat_skript.gs      mavjud: onEdit, triggerlar, jurnal
├─ litsenziya.gs          mavjud: litsOk, litsenziyaTekshir
├─ dash_server.gs         yangi: doGet, marshrut, kirish, kesh
├─ dash_api_<tizim>.gs    yangi: tizimga xos API
├─ Dashboard.html         yangi: maket, router
├─ css.html               yangi: dizayn tokenlari, komponentlar
└─ js.html                yangi: holat, chaqiruvlar, grafiklar
```

## 5. Dizayn tizimi

Uchala tizim bitta dizayn tizimidan foydalanadi: bir xil ranglar, shrift, kartalar va menyu. Mijoz bir tizimni o'rgansa, qolganini ham tushunadi.

### 5.1 Ranglar (yorug' va tungi rejim)

| Token | Yorug' | Tungi | Qayerda |
| --- | --- | --- | --- |
| `--bg` | #F6F7F9 | #0F1419 | Sahifa foni |
| `--surface` | #FFFFFF | #171D24 | Kartalar, oynalar |
| `--border` | #E3E7ED | #2A323C | Chegaralar, ajratgichlar |
| `--text` | #111827 | #E6EAF0 | Asosiy matn |
| `--muted` | #6B7280 | #94A3B8 | Ikkinchi darajali matn |
| `--brand` | #1F4E78 | #5B8DBE | Logo, sarlavha qatori (jadvaldagi rang bilan bir xil) |
| `--primary` | #2563EB | #60A5FA | Faol menyu, havola, tanlangan tugma |
| `--success` | #16A34A | #4ADE80 | Sotish tugmasi, foyda, "Muddatida" |
| `--warning` | #D97706 | #FBBF24 | "Yaqinlashdi", kam qoldiq |
| `--danger` | #DC2626 | #F87171 | "Muddati o'tdi", o'chirish, xato |

To'lov turlari har doim bir xil rangda: Naqd = yashil, Karta = ko'k, Click/Payme = binafsha (#7C3AED), Nasiya = to'q sariq. Rang yolg'iz ma'no tashimaydi: yonida doim matn yoki belgi bo'ladi.

### 5.2 Shrift va o'lchamlar

| Element | Telefon | Desktop | Qalinlik |
| --- | --- | --- | --- |
| KPI raqami | 24 px | 28 px | 700, `tabular-nums` |
| Sahifa sarlavhasi | 20 px | 24 px | 600 |
| Karta sarlavhasi | 15 px | 16 px | 600 |
| Asosiy matn | 15 px | 14 px | 400 |
| Yordamchi matn | 13 px | 12 px | 400 |

Shrift: Inter, zaxira `system-ui`. Pul: `1 250 000 so'm`, KPI'da qisqa `1,25 mln`. Sana: `28.10.2026`, vaqt `14:05`.

### 5.3 Oraliq, burchak, soya

- Oraliqlar 4 px setkada: 4, 8, 12, 16, 24, 32.
- Burchaklar: tugma va maydon 8 px, karta 12 px, chip 999 px.
- Soya faqat ochiladigan oyna va pastki panelda; kartalar chegara bilan ajratiladi.
- Bosiladigan joy kamida 44×44 px.

### 5.4 Ekran o'lchamlari

| Kenglik | Maket | Navigatsiya | Jadvallar |
| --- | --- | --- | --- |
| < 600 px (telefon) | 1 ustun, KPI 2×2 | Pastda 4 tugma + "Yana" | Karta-ro'yxat |
| 600–1023 px (planshet) | 2 ustun | Chapda ingichka panel (ikonlar) | Karta yoki ixcham jadval |
| ≥ 1024 px (desktop) | 12 ustunli setka, max 1440 px | Chapda 240 px menyu | To'liq jadval, saralash, qidiruv |

### 5.5 Desktop maketi

```text
+-------------------+---------------------------------------------------------------+
| Do'kon tizimi     | Bosh sahifa                     [Bugun|Hafta|Oy]   ( Egasi )  |
|                   +---------------------------------------------------------------+
| > Bosh sahifa     | +-----------+ +-----------+ +---------------+ +-----------+   |
|   Kassa           | | Savdo     | | Foyda     | | Sotuvlar soni | | Qarzlar   |   |
|   Tovarlar        | | ████████  | | ████████  | | ████████      | | ████████  |   |
|   Kirim           | +-----------+ +-----------+ +---------------+ +-----------+   |
|   Qarzlar         | +--------------------------------+ +------------------------+ |
|   Hisobotlar      | | Savdo va foyda, 30 kun         | | To'lov turlari         | |
|   Jurnal          | |  ▂▃▃▄▄▅▅▆▆▇▇██                 | |  (donut) Naqd, Karta,  | |
|                   | |                                | |  Click/Payme, Nasiya   | |
|                   | +--------------------------------+ +------------------------+ |
|                   | +--------------------------------+ +------------------------+ |
|                   | | Oxirgi savdolar                | | Diqqat talab qiladi    | |
|                   | | Vaqt  Tovar           Summa    | | ● Muddati o'tgan qarz  | |
| Sozlamalar        | | ...                            | | ● Kam qolgan tovar     | |
+-------------------+---------------------------------------------------------------+
```

Yuqorida 4 ta KPI, o'rtada grafiklar, pastda oxirgi yozuvlar va "Diqqat talab qiladi" ro'yxati. Davr filtri (Bugun, Hafta, Oy, Tanlash) butun sahifaga ta'sir qiladi.

### 5.6 Telefon maketi

```text
+------------------+   +------------------+   +------------------+
| Bosh sahifa   () |   | Kassa            |   | Qarzlar          |
+------------------+   +------------------+   +------------------+
|[Bugun|Hafta| Oy] |   | ( Tovar qidirish)|   |[Bizga|Biz to'lay]|
| +------+ +------+|   | (Hammasi)(Kateg.)|   | +--------------+ |
| |Savdo | |Foyda ||   | +------+ +------+|   | |████ [Muddati | |
| +------+ +------+|   | |████ +| |████ +||   | |██    o'tdi] ✆| |
| |Sotuv.| |Qarzl.||   | +------+ +------+|   | +--------------+ |
| +------+ +------+|   | +------+ +------+|   | |████ [Yaqin-  | |
| Savdo, 7 kun     |   | |████ +| |████ +||   | |██   lashdi] ✆| |
|  ▃▅▄▆▆▇█         |   | +------+ +------+|   | +--------------+ |
| Diqqat           |   |[Naqd|Karta|Click||   | |████ [Muddat- | |
| ● Muddati o'tgan |   |      |Nasiya]    |   | |██    ida]   ✆| |
| ● Kam qolgan     |   | Savatcha [SOTISH]|   |       To'lov (+) |
+------------------+   +------------------+   +------------------+
|Bosh Kassa Qarz ..|   |Bosh Kassa Qarz ..|   |Bosh Kassa Qarz ..|
+------------------+   +------------------+   +------------------+
```

Telefonda jadval o'rniga kartalar, asosiy tugma (Sotish, To'lov qo'shish) pastda bosh barmoq yetadigan joyda. Qarz kartasida "Qo'ng'iroq" tugmasi `tel:` havolasi bilan.

### 5.7 Komponentlar

| Komponent | Telefon | Desktop |
| --- | --- | --- |
| KPI karta | 2×2 setka, raqam + o'zgarish % | 4 tasi bir qatorda |
| Grafik karta | 7 kunlik ustunli grafik | 30 kun, savdo + foyda chizig'i |
| Ro'yxat / jadval | Karta, chapga surish = amallar | Jadval, ustun bo'yicha saralash |
| Filtr | Chip va pastdan ochiladigan panel | Tepada segment va sana tanlagich |
| Forma | Butun ekran, katta maydonlar, raqam klaviaturasi | O'ng tomondan ochiladigan panel |
| Tasdiqlash | Pastdan oyna | Markazda oyna |
| Xabar (toast) | Pastda, 3 soniya | O'ng pastda, 3 soniya |
| Holat belgisi | Rangli chip + matn | Xuddi shunday |

### 5.8 Holatlar

- Yuklanmoqda: kartalar o'rnida kulrang skelet, aylanuvchi belgi emas.
- Bo'sh: qisqa izoh + birinchi amal tugmasi ("Birinchi tovarni qo'shing").
- Xato: nima bo'lgani oddiy tilda + "Qayta urinish".
- Internet yo'q: tepada sariq chiziq; sotuv navbatga olinadi va ulanganda yuboriladi.
- Litsenziya o'chgan: butun ekran, muallif telefoni bilan.

## 6. Ekranlar: har bir dashboard

Har bir tizim 5–7 ta ekrandan iborat. Bosh sahifa egasiga 10 soniyada "bugun qanday o'tdi" degan savolga javob beradi.

### 6.1 Do'kon dashboardi

| Ekran | Nimani ko'rsatadi | Telefonda | Desktopda | Manba |
| --- | --- | --- | --- | --- |
| Bosh sahifa | Savdo, foyda, sotuvlar soni, qarzlar; 7/30 kunlik grafik; to'lov turlari; "Diqqat" ro'yxati | KPI 2×2, grafik, ogohlantirishlar | 4 KPI, 2 grafik, oxirgi savdolar | Savdo, Mijoz qarzlari, Tovarlar |
| Kassa | Mavjud Kassa ekrani yangi dizaynda; shtrix-kod bilan qidirish (telefon kamerasi yoki USB skaner, 6.7 ga qarang) | Pastda savatcha va "Sotish" | Chapda tovarlar, o'ngda savatcha | Tovarlar → Savdo |
| Tovarlar | Ro'yxat, qoldiq, holat (Kam / Tugadi), qidiruv, kategoriya filtri | Kartalar | Saralanadigan jadval, Excel'ga eksport | Tovarlar |
| Kirim | Yangi kirim formasi: tovar, miqdor, narx, yetkazib beruvchi, to'lov turi | Butun ekran forma | O'ng panel forma + oxirgi kirimlar | Kirim |
| Qarzlar | "Bizga" va "Biz to'laymiz" yorliqlari; muddat bo'yicha saralangan; to'lov yozish; qo'ng'iroq | Karta + Qo'ng'iroq tugmasi | Jadval + o'ng panel | Mijoz qarzlari, Bizning qarzlar, To'lovlar |
| Hisobotlar | Kun / hafta / oy / yil; eng ko'p sotilgan 10 tovar; foyda dinamikasi; PDF'ga chiqarish | Yorliqlar | Grafiklar to'ri | Hisobot formulalari |
| Jurnal (faqat egasi) | Kim, qachon, nimani o'zgartirdi; o'chirishlar qizil | Ro'yxat | Jadval + filtr | Jurnal |

### 6.2 Xodimlar dashboardi

| Ekran | Nimani ko'rsatadi | Telefonda | Desktopda | Manba |
| --- | --- | --- | --- | --- |
| Keldim / Ketdim (xodim) | Katta bitta tugma, joriy holat, bugungi vaqtlar; vaqtni server qo'yadi | Butun ekran | – | Davomat |
| Bugun (egasi) | Kim keldi, kim kechikdi, kim kelmadi; kechikish daqiqasi | Uch guruh kartalari | Jadval + xodimlar soni KPI | Davomat, Xodimlar |
| Xodimlar | Ro'yxat, lavozim, stavka, holat; yangi xodim qo'shish | Kartalar | Jadval + forma panel | Xodimlar |
| Avans va jarimalar | Yozish formasi, oy bo'yicha ro'yxat | Forma | Jadval | Avans va jarimalar |
| Oylik | Tanlangan oy: kim qancha oladi (ishlagan, avans, jarima, qoldiq); hisob-kitob varag'i PDF | Kartalar | Jadval + jami | Oylik hisob |
| Hisobot | Oy bo'yicha kechikishlar, eng intizomli xodimlar, ish soatlari | Grafiklar | Grafiklar to'ri | Davomat |

Qo'shimcha talab: "Keldim" tugmasi telefon joylashuvini (GPS) ixtiyoriy tekshiradi: ish joyidan 200 m'dan uzoq bo'lsa, izoh so'raydi. Bu sozlamada yoqiladi.

### 6.3 CRM dashboardi

| Ekran | Nimani ko'rsatadi | Telefonda | Desktopda | Manba |
| --- | --- | --- | --- | --- |
| Bugungi ishlar | Bugun qo'ng'iroq qilinadiganlar, muddati kelgan buyurtmalar, to'lov kutilayotganlar | Ro'yxat, "Bajarildi" bilan | Uch ustun | Muloqot, Buyurtmalar |
| Buyurtmalar (Kanban) | Bosqichlar ustunlari; kartani surib bosqichni o'zgartirish; muddat rangi | Bosqich yorliqlari + ro'yxat | Kanban doska | Buyurtmalar, Sozlamalar |
| Buyurtma kartasi | Mijoz, xizmat, summa, to'langan, qolgan, mas'ul, muloqot tarixi | Butun ekran | O'ng panel | Buyurtmalar, To'lovlar, Muloqot |
| Mijozlar | Ro'yxat, toifa (Yangi / Doimiy / VIP), jami summa, qarz; qidiruv | Kartalar | Jadval | Mijozlar |
| To'lovlar | Kutilayotgan va kelgan to'lovlar | Ro'yxat | Jadval + KPI | To'lovlar |
| Hisobot | Oylik buyurtmalar, manba bo'yicha summa, voronka (murojaat → buyurtma → topshirildi) | Grafiklar | Grafiklar to'ri | Hisobot |

### 6.4 Admin paneli (muallif uchun)

Alohida web app, faqat muallif hisobidan ochiladi. Litsenziya jadvali ustida ishlaydi.

| Ekran | Nimani ko'rsatadi |
| --- | --- |
| Mijozlar | Barcha nusxalar: mijoz, tizim, holat, muddat, oxirgi tekshiruv; 10 kundan beri tekshirilmaganlar sariq |
| Kutilmoqda | Yangi faollashtirish so'rovlari; "Faol qilish", "Abadiy", "Rad etish" tugmalari |
| To'lovlar | Kim qachon to'lagan, oylik obuna muddati, eslatma |
| Yangilanishlar | Qaysi mijozda qaysi kod versiyasi; yangi versiyani qo'llash ro'yxati |

### 6.5 Asosiy foydalanuvchi oqimlari

1. Sotuv: Kassa → tovar tanlash → miqdor → to'lov turi → Sotish → toast "Sotildi" → savatcha tozalanadi. Maqsad: 3 bosish va 10 soniyadan kam.
2. Nasiya: to'lov turi "Nasiya" → mijoz ismi (avto-to'ldirish) va telefon majburiy → qaytarish muddati 7 kun avtomatik.
3. Qarz to'lovi: Qarzlar → mijoz kartasi → "To'lov" → summa → saqlash → qolgan qarz darhol yangilanadi.
4. Davomat: xodim havolani ochadi → PIN → "Keldim" → vaqt va kechikish ko'rsatiladi.
5. CRM: yangi murojaat → mijoz (bor bo'lsa topiladi) → buyurtma → bosqich → keyingi aloqa sanasi → "Bugungi ishlar"da chiqadi.

### 6.6 Telegram bot

Qaror: Telegram bot TZ'ga kiradi. Boshida test qilayotgan (pilot) mijozlarga bepul ulab beriladi.

Bitta umumiy bot muallif hisobida bo'ladi. Bot tokeni faqat litsenziya serverida saqlanadi, mijoz faylida token bo'lmaydi.

Ulash tartibi:

1. Egasi dashboardda "Telegramni ulash" ni bosadi va 6 xonali kod oladi (10 daqiqa amal qiladi).
2. Botga `/start KOD` yuboradi.
3. Bot (litsenziya serveridagi `doPost` webhook) `chat_id` ni shu fayl ID'siga bog'lab, Litsenziyalar jadvaliga yozadi.
4. Bir faylga bir nechta qabul qiluvchi ulash mumkin (egasi, sherigi, menejer); har biriga rol beriladi.

Xabar yuborish: mijoz fayli matnni `doPost` orqali serverga yuboradi (fayl ID + maxfiy kalit), server botdan jo'natadi. Litsenziya o'chirilsa, bot ham to'xtaydi.

| Xabar / buyruq | Qachon | Tizim |
| --- | --- | --- |
| Kechki hisobot | Har kuni sozlangan soatda (standart 21:00) | Do'kon: savdo, foyda, to'lov turlari, eng ko'p sotilgan 5 tovar |
| Qarz eslatmasi | Har kuni ertalab 9:00 | Do'kon, CRM: muddati o'tgan va yaqinlashgan qarzlar, telefon havolasi bilan |
| Kam qolgan tovar | Qoldiq minimal darajadan tushganda, kuniga 1 marta | Do'kon |
| Davomat | 9:30 da kelmaganlar va kechikkanlar; kechqurun ish soatlari | Xodimlar |
| Bugungi ishlar | Har kuni ertalab | CRM: qo'ng'iroqlar, muddati kelgan buyurtmalar |
| Katta o'zgarish ogohlantirishi | Jurnalda o'chirish yoki ko'p katak o'zgarganda | Hammasi |
| `/bugun` | So'ralganda | Bugungi KPI |
| `/qarzlar` | So'ralganda | Qarzlar ro'yxati |
| `/qoldiq nom` | So'ralganda | Tovar qoldig'i |
| `/hisobot hafta` yoki `oy` | So'ralganda | Davr hisoboti |

Cheklovlar va talablar:

- Xabarlar qisqa, o'zbek tilida, raqamlar `1 250 000 so'm` formatida; har xabarda "Dashboardni ochish" tugmasi.
- Ruxsatsiz `chat_id` dan kelgan buyruqqa javob: "Siz ulanmagansiz".
- "Abadiy" (muallifdan ajratilgan) mijozlarga o'z boti ulanadi: BotFather'da yangi bot ochiladi, token mijoz faylining xossasiga yoziladi.
- Pilot davri tugagach Telegram bot narxi alohida belgilanadi.

### 6.7 Shtrix-kod: telefon kamerasi va USB skaner

Qaror: ikkala usul ham bo'ladi. Kassa va Kirim ekranida tovar shtrix-kod bilan topiladi va savatchaga qo'shiladi.

| | Telefon kamerasi | USB / Bluetooth skaner |
| --- | --- | --- |
| Qayerda | Telefon, planshet | Kompyuter, noutbuk; Android'da OTG kabel orqali |
| Qanday ishlaydi | Kassada "Skaner" tugmasi → kamera ochiladi → kod o'qilgach o'zi yopiladi | Skaner klaviatura kabi kodni yozib Enter bosadi; qidiruv maydoni doim faol turadi |
| Texnologiya | `BarcodeDetector` (Android Chrome), zaxira: ZXing JS kutubxonasi (iPhone Safari uchun) | Klaviatura hodisalari: belgilar 50 ms dan tez kelib Enter bilan tugasa – bu skaner |
| Ketma-ket sotish | "Uzluksiz rejim": har o'qilgan kod savatchaga qo'shiladi, signal va tebranish beradi | Har skanerlashda +1 dona; bir xil kod qayta o'qilsa miqdor oshadi |
| Kod turlari | EAN-13, EAN-8, UPC-A, Code 128, QR | Skaner qo'llaydigan barcha turlar |

Ma'lumot o'zgarishi: Товарлар varag'iga yangi ustun "Shtrix-kod" qo'shiladi (bir tovarda bir nechta kod bo'lsa, vergul bilan). Qidiruv avval shtrix-kod, keyin tovar kodi va nomi bo'yicha.

Qo'shimcha talablar:

- Noma'lum kod o'qilsa: "Bunday tovar yo'q" + "Yangi tovar qo'shish" tugmasi, forma kod bilan oldindan to'ldiriladi.
- Kirim ekranida ham skaner ishlaydi: kod → tovar topiladi → miqdor va narx so'raladi.
- Shtrix-kodi yo'q tovarlar (tarozidagi, uyda qadoqlangan) uchun Code 128 yorliq chiqarish: tanlangan tovarlar uchun A4 varaqda PDF.
- Kamera faqat foydalanuvchi ruxsati bilan ochiladi; ruxsat berilmasa, kodni qo'lda yozish maydoni qoladi.

Xavf: Apps Script web app iframe ichida ochiladi va ba'zi telefonlarda kameraga ruxsat cheklanishi mumkin. 1-bosqichda iPhone va Android'da sinab ko'riladi. Ishlamasa, zaxira yo'l: skaner sahifasi alohida joylashtiriladi (masalan, GitHub Pages) va dashboard API'siga token bilan murojaat qiladi.

## 7. Talablar, bosqichlar va qabul

Ish 6 bosqichda bajariladi; har bosqich oxirida ishlaydigan versiya shablonga qo'yiladi va bitta haqiqiy mijozda sinaladi.

### 7.1 Nofunksional talablar

| Talab | Me'yor |
| --- | --- |
| Birinchi ochilish | Telefonda 4G'da 3 soniyadan kam (skelet 1 soniyada) |
| Sotuv saqlanishi | 2 soniyadan kam |
| Hajm | 20 000 savdo qatori va 2 000 tovarda sekinlashmasin (arxiv: eski yillar alohida varaqqa) |
| Bir vaqtda | 3 ta kassir bir vaqtda sotganda yo'qotish yo'q (`LockService`) |
| Brauzerlar | Chrome, Safari (iOS 15+), Samsung Internet; 360 px kenglikdan boshlab |
| Til | O'zbek (kirill), keyin lotin va rus; matnlar bitta lug'at faylida |
| Xavfsizlik | PIN xesh, token 12 soat, rol tekshiruvi har bir API'da, litsenziya har 10 kunda |
| Ishonchlilik | Kunlik zaxira nusxa saqlanadi; xato bo'lsa foydalanuvchiga tushunarli xabar, Jurnalga texnik xabar |
| Kirish imkoniyati | Kontrast AA, klaviatura bilan boshqarish (desktop), shrift kattalashtirilganda buzilmasin |

### 7.2 Bosqichlar

| Bosqich | Ichida | Natija |
| --- | --- | --- |
| 1. Poydevor | `dash_server.gs`, kirish va rollar, dizayn tokenlari, menyu va maket (telefon + desktop), litsenziya ekrani | Bo'sh, lekin ishlaydigan dashboard |
| 2. Do'kon | Bosh sahifa, Kassa (yangi dizayn), shtrix-kod (kamera + USB skaner), Tovarlar, Kirim, Qarzlar, Hisobot | Do'kon to'liq dashboard bilan |
| 3. Telegram bot | Umumiy bot, webhook, ulash kodi, kechki hisobot, qarz eslatmasi, kam qoldiq, `/bugun` va boshqa buyruqlar | Pilot mijozlarga bepul ulanadi |
| 4. Xodimlar | Keldim / Ketdim, Bugun, Oylik, Avans; botda davomat xabarlari | Xodim telefoni bilan davomat |
| 5. CRM | Bugungi ishlar, Kanban, Buyurtma kartasi, Mijozlar; botda bugungi ishlar | CRM to'liq |
| 6. Admin va sotuv | Admin paneli, PWA, oflayn navbat, demo-video va OLX uchun skrinshotlar | Sotishga tayyor paket |

### 7.3 Test rejasi

- Har bir API funksiyasi uchun skript ichida `test_*()`: noto'g'ri token, yetmaydigan qoldiq, bo'sh savatcha, nasiyada ism yo'q.
- Qo'lda tekshirish: iPhone (Safari), Android (Chrome), noutbuk 1366 px va 1920 px.
- Yuk: 20 000 qatorli test fayl bilan bosh sahifa ochilish vaqti o'lchanadi.
- Litsenziya: Faol, Abadiy, Kutilmoqda, O'chirilgan va internet yo'q holatlari.
- Nusxa: shablondan yangi nusxa olinadi, faollashtiriladi, dashboard havolasi yangi joylashtiriladi.

### 7.4 Qabul qilish mezonlari

- [ ] Telefonda bitta havola orqali kirish, PIN, rolga mos menyu ishlaydi
- [ ] Kassadan sotuv Savdo varag'iga to'g'ri yoziladi, qoldiq kamayadi, Jurnalga tushadi
- [ ] Bosh sahifa raqamlari jadvaldagi Hisobot bilan bir xil
- [ ] Qarz to'lovi yozilgach, qolgan qarz va holat darhol yangilanadi
- [ ] Xodim "Keldim" bosganda kechikish to'g'ri hisoblanadi (Toshkent vaqti)
- [ ] CRM'da buyurtma bosqichi o'zgarganda jadvalda ham o'zgaradi
- [ ] Tungi rejim va 360 px kenglikda hech narsa siljimaydi
- [ ] Litsenziya o'chirilsa, dashboard 10 kun ichida yopiladi; Abadiy holatda serverga murojaat qilmaydi
- [ ] Jadvalni to'g'ridan-to'g'ri tahrirlash avvalgidek ishlaydi
- [ ] Telegram: kod bilan ulanadi, kechki hisobot va qarz eslatmasi o'z vaqtida keladi, `/bugun` raqamlari dashboard bilan bir xil
- [ ] Shtrix-kod: telefon kamerasi (iPhone va Android) va USB skaner bilan tovar 1 soniyada savatchaga tushadi; noma'lum kodda yangi tovar formasi ochiladi

### 7.5 Qabul qilingan qarorlar

- Dashboard asosiy narxga kiradi; alohida haq olinmaydi.
- Telegram bot TZ'ga kiradi; pilot (test) mijozlarga bepul ulanadi, keyin narxi alohida belgilanadi.
- Shtrix-kod ikki usulda: telefon kamerasi va USB / Bluetooth skaner (6.7).
