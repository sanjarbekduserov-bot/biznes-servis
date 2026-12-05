# Tizimni o'z kompyuteringizda sinab ko'rish

Server kerak emas. Butun tizim (baza, API, worker, ilova) kompyuteringizda bitta buyruq bilan ishga tushadi.
Ichida tayyor **demo do'kon** bor: 30 ta tovar, 30 kunlik sotuvlar, qarzlar, xodimlar, CRM buyurtmalari.

## 1. Bir martalik tayyorgarlik (15–20 daqiqa)

1. **Docker Desktop** o'rnating: https://www.docker.com/products/docker-desktop/ → Windows uchun yuklab oling, o'rnating, kompyuterni qayta yoqing.
   Docker Desktop'ni oching va pastki chap burchakda "Engine running" yozuvini kuting.
2. **Kodni yuklab oling:** https://github.com/sanjarbekduserov-bot/biznes-servis → yashil **Code** tugmasi → **Download ZIP**.
   ZIP'ni ochib, papkani masalan `C:\biznes-servis` ga qo'ying.

## 2. Ishga tushirish

1. `C:\biznes-servis` papkasini oching. Manzil qatoriga `powershell` deb yozib Enter bosing — qora oyna ochiladi.
2. Quyidagini yozing va Enter bosing:

   ```powershell
   docker compose -f docker-compose.demo.yml up --build
   ```

3. Birinchi marta 5–10 daqiqa ketadi (internetdan kerakli narsalar yuklanadi). Oxirida shunday yozuv chiqadi:
   `demo do'koni tayyor: kod "demo"...` — keyin oynani yopmang.
4. Brauzerda oching: **http://localhost:5173**

To'xtatish: qora oynada `Ctrl + C`. Keyingi safar 2-qadamdagi buyruq bir necha soniyada ishga tushadi.
Hamma ma'lumotni o'chirib, demo do'konni boshidan yaratish:

```powershell
docker compose -f docker-compose.demo.yml down -v
```

## 3. Kirish ma'lumotlari

Do'kon kodi: **demo**

| Kim | Telefon | PIN | Nimani ko'radi |
| --- | --- | --- | --- |
| Egasi | +998900000001 | 1111 | Hammasi |
| Kassir | +998900000002 | 2222 | Kassa, qarzlar, o'z davomati |
| Xodim | +998900000003 | 3333 | Faqat "Keldim / Ketdim" |
| CRM menejer | +998900000004 | 4444 | CRM, o'z davomati |

Kassir, xodim va menejer birinchi marta kirganda **"qurilma tasdiqlanmagan"** chiqadi — bu xavfsizlik.
Egasi bilan kirib, **Sozlamalar → Tasdiq kutayotgan qurilmalar → Tasdiqlash** bosing, keyin qayta kiring.
Bitta brauzerda egasi kirgan bo'lsa, xodim bilan kirganda **"Qurilma ID boshqa foydalanuvchiga tegishli"** chiqishi mumkin: xodimni boshqa brauzerda yoki maxfiy oynada (Ctrl+Shift+N) sinang.

**Super-admin paneli:** http://localhost:5173/#/admin — kalit: `demo-admin-kalit-0123456789abcdef0123`

**Telefondan sinash:** telefon va kompyuter bitta Wi-Fi'da bo'lsin. Kompyuterning IP manzilini bilish uchun PowerShell'da
`ipconfig` yozing (masalan `192.168.1.5`), telefonda `http://192.168.1.5:5173` oching.
Eslatma: telefon kamerasi bilan shtrix-kod o'qish faqat serverda (https) ishlaydi; sinovda kod qo'lda yoziladi yoki USB skaner ishlatiladi.

**Demo kafe (restoran moduli):** kod `kafe` — egasi +998900000011 / 1111, ofitsiant +998900000012 / 2222, oshpaz +998900000013 / 3333.
Ofitsiant va oshpaz birinchi kirganda egasi Sozlamalar → qurilmalarda tasdiqlaydi.

**Demo dorixona (dorixona moduli):** kod `dorixona` — egasi +998900000041 / 1111, farmatsevt +998900000042 / 2222.

**Demo nonvoyxona (ishlab chiqarish moduli):** kod `nonvoyxona` — egasi +998900000051 / 1111, sotuvchi +998900000052 / 2222.

**Demo o'quv markazi:** kod `oquv` — egasi +998900000061 / 1111, o'qituvchilar +998900000062 / 2222 va +998900000063 / 3333, administrator +998900000064 / 2222.

**Moliya-buxgalteriya:** demo do'konda (kod `demo`) yoqilgan — egasi yoki hisobchi +998900000005 / 2222.

**Demo buxgalteriya firmasi:** kod `buxgalteriya` — egasi +998900000081 / 1111, buxgalterlar +998900000082 / 2222 va +998900000083 / 3333.

**Demo qurilish firmasi (loyihalar moduli):** kod `qurilish` — egasi +998900000071 / 1111, prorablar +998900000072 / 2222 va +998900000073 / 3333.

**Demo ulgurji ombor (ulgurji savdo moduli):** kod `ulgurji` — egasi +998900000031 / 1111, agent +998900000032 / 2222, omborchi +998900000033 / 3333.

**Demo salon (xizmat ko'rsatish moduli):** kod `salon` — egasi +998900000021 / 1111, ustalar +998900000022 / 2222 va +998900000023 / 3333.

## 4. Nimalarni sinab ko'rish kerak (ro'yxat)

**Kassa (egasi yoki kassir)**
- [ ] Tovar qidirish, savatchaga qo'shish, "Sotish" — Bosh sahifada savdo oshdi
- [ ] Shtrix-kod: qidiruvga `4780000010011` yozing — Non chiqadi, bosib qo'shing (USB skaner esa darhol savatchaga qo'shadi)
- [ ] Nasiya: to'lov turi "Nasiya", mijoz ismi — Qarzlarda paydo bo'ldi
- [ ] Internetni o'chirib (brauzerda F12 → Network → Offline) 2 ta sotuv, yoqing — sotuvlar yuborildi
- [ ] Chegirma: savatchada "Chegirma (so'm)" — Jami kamaydi. Kassir 10% dan ko'p bera olmaydi (Sozlamalarda o'zgaradi)
- [ ] Kg tovar (masalan Shakar): bosing — oyna ochiladi. `100 g`, `500 g` tugmalari yoki grammni yozing → summa chiqadi; summani yozing (masalan `5000`) → gramm chiqadi
- [ ] Savatchada kg tovar: grammni o'zingiz yozing (`350`) yoki +/− (100 g dan); ko'k summani bosib summa bo'yicha kiritish. Donali tovarga kasr yozib bo'lmaydi
- [ ] Chek: sotgandan keyin pastdagi xabarda "Chek" — chek ochildi, "Chop etish" printerga chiqaradi
- [ ] Sotuvlar (kassadagi 🧾 tugma yoki menyuda "Sotuvlar"): sotuvni bosing → "Qaytarish" (bir nechta tovar) yoki "Bekor qilish"
- [ ] Smena: kassada "Smenani ochish" (kassadagi pul), bir nechta sotuv, "Xarajat" (naqd), "Smenani yopish" — sanalgan pulni yozing, kamomad yoki ortiqcha ko'rinadi; Sotuvlar → Smenalar da tarix
- [ ] Qadoq: Tovarlar → Coca-Cola → "Qadoq": quti, 6 dona, shtrix-kod. Kassada qadoq shtrix-kodini skanerlang — 6 dona qo'shiladi; Kirimda "quti bilan" tugmasi
- [ ] Muddati: Kirimda tovar qatoriga "Muddati" sanasini yozing — Tovarlar → "Muddati" va Bosh sahifada "Muddati yaqin tovarlar"
- [ ] Tannarx: tovarni boshqa narxda kirim qiling — Tovarlarda tannarx o'rtachalanadi, "Oxirgi kirim" ko'rsatiladi
- [ ] Xarajatlar bo'limi: ijara/kommunal qo'shing — Hisobotlarda "Xarajatlar" va "Sof foyda"
- [ ] Internetsiz ochish: bir marta kiring, keyin internetni o'chirib ilovani qayta oching — kassa ochiladi, sotuvlar navbatga tushadi

**Tovarlar va kirim**
- [ ] "Kam qolgan" filtri (Pomidor, Tish pastasi)
- [ ] Yangi tovar, narxni o'zgartirish, inventarizatsiya (sabab bilan)
- [ ] Kirim: yetkazib beruvchidan nasiyaga — "Biz to'laymiz" yorlig'ida

**Hisobotlar**
- [ ] 7 kun / 30 kun, grafikda kunni bosish, eng ko'p sotilgan tovarlar, kassirlar
- [ ] "Excel'ga yuklab olish" — fayl Excel'da to'g'ri ochildi

**Filiallar** (demo'da 2 ta: Asosiy va Chilonzor)
- [ ] Yuqoridagi tanlovda filialni almashtiring — qoldiq, bosh sahifa va hisobot shu filialga o'zgaradi
- [ ] Tovarlar → Ko'chirish: Asosiydan Chilonzorga 5 dona
- [ ] Sozlamalar → Foydalanuvchilar: kassirni Chilonzorga biriktiring — u faqat shu filialda sotadi
- [ ] Sozlamalar → Filiallar: yangi filial qo'shish

**Xodimlar**
- [ ] Bugun: kim keldi, kim kechikdi; boshqaruvchi "Keldi" belgilaydi
- [ ] Oylik: avans, jarima, bonus, "To'lash"
- [ ] Xodim (+998900000003) bilan kirib "Keldim" bosish

**CRM**
- [ ] Bugungi ishlar (muddati o'tgan vazifa bor), "Bajarildi"
- [ ] Buyurtmalar doskasi: kompyuterda sichqoncha bilan bosqichdan bosqichga sudrash
- [ ] Yangi buyurtma, mijoz kartasi, to'lov

**Restoran (kod `kafe`)**
- [ ] Ofitsiant: Zal → bo'sh stolni bosing → "Taom qo'shish" → taomlar, izoh → "Oshxonaga yuborish"
- [ ] Oshpaz: Oshxona → "Boshlash", "Tayyor" — zalda stolda "tayyor" belgisi chiqadi; ofitsiant "Berildi"
- [ ] To'lov: xizmat haqi 10% avtomatik, chegirma, chek; stol bo'shaydi; Tovarlarda masalliqlar kamaygan
- [ ] Egasi: Tovarlar → taom → "Retsept" (masalliqlar, tannarx); Sozlamalar → Restoran: stollar, xizmat haqi
- [ ] Super-admin: yangi do'kon → "Soha: Restoran, kafe" — restoran modullari o'zi yoqiladi

**Xizmat ko'rsatish (kod `salon`)**
- [ ] Xizmatlar → Navbat: ustalar ustunlarida bugungi navbatlar; "Navbat" — mijoz, usta, vaqt, xizmat. Usta band vaqtga yozib bo'lmaydi
- [ ] Navbatni bosing → "Keldi" → "To'lov" — chek; "Kelmadi" — vaqt bo'shaydi
- [ ] Ish buyurtmalari: "Qabul qilish" (nima, muammo) → "Boshlash" → qism/xizmat qo'shish → "Tayyor" → "Topshirish"; "Varaqa" — qabul varaqasini chop etish
- [ ] Ustalar: ulush % ni o'zgartiring; "Shu oy daromadi" — har usta qancha topgani
- [ ] Tovarlar → xizmat → "Bu xizmat", davomiyligi (daqiqa)

**Ulgurji savdo (kod `ulgurji`)**
- [ ] Ulgurji → Narx turlari: "Ulgurji", "Yirik ulgurji"; narxlarni o'zgartiring yoki "To'ldirish" (chakanadan N% arzon)
- [ ] Mijozlar: narx turi va qarz limitini o'zgartiring; limitdan oshganlari qizil
- [ ] Buyurtmalar: "Buyurtma" — mijoz, sana, manzil, tovarlar (narx mijozning narx turidan) → "Yig'ishga" → "Yetkazildi" (naqd yoki nasiya); "Yuk xati" chop etish
- [ ] Limitdan oshsa nasiyaga berilmaydi; Kassada "Narx: Ulgurji" tanlab sotish
- [ ] Agent bilan kiring: faqat o'z buyurtmalari, yetkaza olmaydi (omborchi yetkazadi)

**Dorixona (kod `dorixona`)**
- [ ] Dorixona → Analoglar: "Panadol" — bir xil moddali dorilar arzonidan, qoldig'i bilan
- [ ] Muddati: o'tganlari qizil — "Hisobdan chiqarish"; yaqinlari (90 kun)
- [ ] Kassa: "Rx" belgili dori (Amoksitsillin) — retsept raqami va shifokorsiz sotib bo'lmaydi; Retseptlar jurnalida ko'rinadi
- [ ] Tovarlar → dori → "Dori ma'lumoti": modda, ishlab chiqaruvchi, shakli, "Faqat retsept bilan"

**Ishlab chiqarish (kod `nonvoyxona`)**
- [ ] Ishlab chiqarish → Texnologik kartalar: non, bulochka, tort — 1 dona xom ashyosi, tannarx va foyda
- [ ] Buyurtmalar: "To'y buyurtmasi" (10 tort) — qizil "yetmaydi: Tuxum"; bajarib bo'lmaydi
- [ ] Bulochka (jarayonda) → "Bajarildi": chiqqan sonini va qo'shimcha xarajatni yozing — 1 dona tannarxi chiqadi, un ombordan kamayadi, bulochka qo'shiladi
- [ ] Yangi buyurtma: mahsulot va sonini tanlang — kerakli xom ashyo va ombordagi qoldiq ko'rinadi

**O'quv markazi (kod `oquv`)**
- [ ] O'quvchilar: yuqorida "Shu oy to'landi", "Qarz", qarzdorlar soni; "Qarzdorlar" — eng ko'p qarzi bor birinchi
- [ ] O'quvchi qatorida "To'lov" — summa qarzdan avtomatik, oy va to'lov turi; qolgan qarz chiqadi
- [ ] O'quvchini bosing: guruhlari, keldi/kelmadi soni, to'lovlar tarixi; to'lovni bekor qilish (faqat egasi)
- [ ] Guruhlar → guruhni bosing → jurnal: har o'quvchiga Keldi / Kechikdi / Kelmadi → "Saqlash"; sana o'zgartirib o'tgan darsni ham yozsa bo'ladi
- [ ] Guruhga o'quvchi qo'shish (chegirma % bilan), guruhdan chiqarish — keyingi oydan to'lov hisoblanmaydi
- [ ] O'qituvchi (+998900000062 / 2222) bilan kiring: faqat o'z guruhlari, qarzlarni ko'rmaydi

**Loyihalar (kod `qurilish`)**
- [ ] Loyihalar: yuqorida faol loyihalar, shartnomalar, mijozlardan tushgan, mijozlar qarzi; muddati o'tgan loyiha qizil
- [ ] Loyihani bosing: shartnoma, xarajat / byudjet, tushgan, foyda, bajarilish foizi
- [ ] Vazifalar: katakchani bosing — Kutilmoqda → Jarayonda → Bajarildi; foiz o'zgaradi
- [ ] Xarajatlar → Material → "Ombordan olish": sementni tanlang, miqdor — summa tannarxdan, ombor kamayadi; "Bekor" — omborga qaytadi
- [ ] Ish haqi / Texnika / Boshqa — summa va izoh bilan
- [ ] Mijoz to'lovlari: avans qabul qiling — mijoz qarzi kamayadi
- [ ] Prorab (+998900000072 / 2222) bilan kiring: faqat o'z obyektlari, shartnoma va foydani ko'rmaydi, xarajat yoza oladi

**Demo sport zali:** kod `fitnes` — egasi +998900000091 / 1111, qabul administratori +998900000092 / 2222.

**Sport zali (kod `fitnes`)**
- [ ] "Kirish": K-1002 yozing — kirdi, qolgan tashrif; K-1006 — "abonement yo'q" (muddati tugagan)
- [ ] "A'zolar va tariflar": filtrlar (faol, 7 kunda tugaydi, tugagan); a'zoni bosing — abonement soting
- [ ] "Tariflar": yangi tarif (kunlar, tashriflar, narx); egasi — arxivlash
- [ ] Moliyaviy hisobotlarda abonement tushumi (9030)

**Demo mehmonxona:** kod `mehmonxona` — egasi +998900000101 / 1111, qabul +998900000102 / 2222.
**Demo klinika:** kod `klinika` — egasi +998900000111 / 1111, qabulxona +998900000112 / 2222, shifokorlar +998900000113 / 3333 va +998900000114 / 2222.
**Demo ijara (savdo markazi):** kod `ijara` — egasi +998900000121 / 1111.

**Mehmonxona (kod `mehmonxona`)**
- [ ] "Bandlik taxtasi": xonalar va kunlar, mehmonlar rangli chiziqda; bo'sh katakni bosing — yangi bron
- [ ] Bandi bor xonaga o'sha kunlarga bron — "xona band" xatosi
- [ ] Bronni oching: "Joylashtirish", to'lov; to'lanmagan bo'lsa "Chiqdi" bermaydi; chiqqach xona "Tozalash kerak"
- [ ] "Xonalar": holatni o'zgartirish (toza / tozalash kerak / ta'mirda); egasi — narx va yangi xona

**Klinika (kod `klinika`)**
- [ ] "Navbat": bugungi qabullar soat bo'yicha; kun va shifokor tanlash; "+ Navbat" — bemor qidiring yoki yangisini yozing
- [ ] Bir shifokorga bir vaqtga ikkita navbat — "shifokor band" xatosi
- [ ] Qabulni oching: Keldi → qabul yozuvi (shikoyat, tashxis, retsept) → "Qabulni yakunlash" → to'lov
- [ ] Allergiyasi bor bemorda qizil "Diqqat" yozuvi; oldingi qabullar tarixi
- [ ] Shifokor (+998900000113 / 3333) bilan kiring: faqat o'z navbatlari; qabulxona (+998900000112) tibbiy yozuvni ko'rmaydi
- [ ] "Bemorlar": qidiruv, bemor kartasi, xizmatlar va narxlar

**Ijara (kod `ijara`)**
- [ ] "Shartnomalar": qarzi borlar yuqorida, "to'lov kechikdi"; "Shu oy ijarasini hisoblash" — ikkinchi marta bossangiz takrorlamaydi
- [ ] Shartnomani oching: to'lov qabul qiling — qarz kamayadi; to'lovni bekor qilish; shartnomani tugatish — obyekt bo'shaydi
- [ ] "Obyektlar": 8 ta, 2 tasi bo'sh; bo'sh obyektga yangi shartnoma
- [ ] Moliyaviy hisobotlarda ijara tushumi (9030)

**Demo yetkazib berish:** kod `yetkazish` — egasi +998900000131 / 1111, dispetcher +998900000132 / 2222, kuryerlar +998900000133 / 3333 va +998900000134 / 3333.
**Demo telefon do'koni:** kod `telefon` — egasi +998900000141 / 1111, kassir +998900000142 / 2222.
**Demo transport:** kod `transport` — egasi +998900000151 / 1111, haydovchilar +998900000152 / 3333 va +998900000153 / 3333.
(Kassir, kuryer, haydovchi birinchi kirganda qurilmani egasi tasdiqlaydi.)

**Yetkazib berish (kod `yetkazish`)**
- [ ] "Buyurtmalar": kuryersizlar qizil chiziqli; "+ Buyurtma" — hudud tanlansa yetkazish narxi o'zi qo'yiladi
- [ ] Buyurtmani oching: kuryer tanlang → "Yo'lga chiqdi" → "Yetkazildi" (olingan naqd) yoki "Qaytdi" (sabab bilan)
- [ ] "Kuryerlar": har kuryerning qo'lidagi puli; kuryerni bosing — "Qabul qildim", topshirgan pullari tarixi
- [ ] "Hududlar va narxlar": yangi hudud, yetkazish narxi va kuryer haqi
- [ ] Kuryer bilan kiring: faqat o'z buyurtmalari, qo'lidagi pul va shu oy haqi; bekor qila olmaydi

**IMEI va kafolat (kod `telefon`)**
- [ ] "Qidiruv": IMEI'ning oxirgi 4–5 raqami yoki mijoz telefoni bilan toping; kafolat muddati va murojaatlar tarixi
- [ ] "IMEI bilan sotish": IMEI'ni yozing (yoki skanerlang) → mijoz telefoni → to'lov → "Sotish"; Sotuvlar va Tovarlar qoldig'ida ham ko'rinadi
- [ ] Sotilgan IMEI'ni qayta sotib bo'lmaydi; "Sotuvlar"da sotuvni bekor qilsangiz — IMEI yana omborda
- [ ] "Kafolat murojaatlari": murojaatni oching → "Ta'mirga berildi" → "Topshirildi" (ta'mirlandi / almashtirildi — yangi IMEI / rad etildi)
- [ ] Kafolati tugagan telefonda ta'mir pullik — summa va to'lov turi; moliyaviy hisobotda 9030
- [ ] "Ro'yxatga olish" (egasi): tovarni tanlang, IMEI'larni har qatorga bittadan yozing

**Transport (kod `transport`)**
- [ ] Yuqorida: yo'ldagi mashinalar, shu oy tushum va foyda, xarajat, mijozlar qarzi
- [ ] "Reyslar" → "+ Reys": mashina, qayerdan → qayerga, mijoz, narx; reysni oching → "Yo'lga chiqdi" → km yozib "Yetib bordi"
- [ ] Bitta mashina ikkita reysda bir vaqtda yo'lda bo'lolmaydi
- [ ] Reys ichida: yoqilg'i (litr bilan) va boshqa xarajatlar, mijozdan to'lov — qarz kamayadi
- [ ] "Mashinalar": har mashinaning shu oy tushumi, xarajati, foydasi; haydovchini almashtirish
- [ ] Haydovchi bilan kiring: faqat o'z reyslari, narx va to'lovlarni ko'rmaydi; yoqilg'i xarajatini yoza oladi

**Demo to'yxona:** kod `toyxona` — egasi +998900000161 / 1111.
**Demo turizm agentligi:** kod `turizm` — egasi +998900000171 / 1111.
**Demo texnik xizmat:** kod `servis` — egasi +998900000181 / 1111, ustalar +998900000182 / 3333 va +998900000183 / 3333.

**To'yxona (kod `toyxona`)**
- [ ] "Kalendar": oy bo'yicha, har zal uchun kunduzgi (☀) va kechki (☾) smena; keyingi oyga o'ting — bronlar
- [ ] Bo'sh katakni bosing → buyurtmachi, mehmonlar, menyu, qo'shimcha → jami o'zi hisoblanadi → "Bron qilish"
- [ ] Band smenaga ikkinchi bron — "zal band"; zal sig'imidan ko'p mehmon — xato
- [ ] Bronni oching: avans qabul qiling, mehmonlar sonini o'zgartiring (jami qayta hisoblanadi), "Tasdiqlash"
- [ ] To'lovi bor bronni bekor qilib bo'lmaydi — avval to'lovni bekor qiling
- [ ] "Zallar va menyular": yangi zal va menyu

**Turizm (kod `turizm`)**
- [ ] Turlar: har birida band joylar chizig'i, sotildi / to'landi, kutilgan foyda
- [ ] Turni oching → "Turist yozish": ism, telefon, pasport, kishilar soni; joy yetmasa — xato
- [ ] Turist qatorida "To'lov"; to'lovsiz bronni bekor qilish — joy bo'shaydi
- [ ] "+ Tur": yo'nalish, sanalar, joylar, narx va tannarx

**Texnik xizmat (kod `servis`)**
- [ ] "Tashriflar": kechikkanlar qizil; tashrifni oching → hisobot yozib "Bajardim" — mijozga hisoblanadi; "Boshqa kunga", "Kelolmadim"
- [ ] "Shartnomalar": qarz, keyingi tashrif; shartnomani oching — to'lov, usta almashtirish, tugatish
- [ ] "+ Shartnoma": mijoz, nimaga xizmat, har necha oyda, narx — 3 oylik tashriflar o'zi rejalashtiriladi
- [ ] Usta (+998900000182 / 3333) bilan kiring: faqat o'z tashriflari, narxlarni ko'rmaydi

**Demo muddatli to'lov:** kod `muddatli` — egasi +998900000191 / 1111, kassir +998900000192 / 2222.
**Demo lombard:** kod `lombard` — egasi +998900000201 / 1111.
**Demo fermer:** kod `fermer` — egasi +998900000211 / 1111.

**Muddatli to'lov (kod `muddatli`)**
- [ ] Ro'yxat: kechikkanlar qizil va yuqorida; qidiruv — ism, telefon yoki shartnoma raqami
- [ ] Shartnomani oching: tovar, ustama, kafil, to'lov jadvali (to'langan / kechikdi / kutilmoqda), to'lov qabul qiling
- [ ] "+ Shartnoma": tovarni ombordan tanlang, ustama %, boshlang'ich to'lov, muddat — jami va oylik o'zi chiqadi; ombor qoldig'i kamayadi
- [ ] To'liq to'langan shartnoma "Yopilgan"ga o'tadi; to'lovsiz shartnomani bekor qilsangiz tovar omborga qaytadi
- [ ] Kassir (+998900000192 / 2222): to'lov qabul qiladi, yangi shartnoma tuza olmaydi

**Lombard (kod `lombard`)**
- [ ] Garovlar: muddati o'tganlar qizil; har birida hisoblangan foiz
- [ ] Garovni oching: "Foizni to'lab uzaytirish" — muddat bugundan qayta; "Qaytarib olish" — qarz + foiz
- [ ] Muddati o'tgan garov → "Lombardga o'tkazish" → "Sotuvga" bo'limida sotish (foyda yoki zarar ko'rsatiladi)
- [ ] "+ Garov": pasport majburiy, qarz bahodan oshmaydi, kunlik foiz oldindan ko'rinadi

**Fermer (kod `fermer`)**
- [ ] Dalalar va mavsumlar; har mavsum foydasi; yuqorida jami maydon, xarajat, sotuv, ombordagi hosil
- [ ] Mavsumni oching: xarajat (urug', o'g'it...), hosil (kg), sotuv (omborda bor hosildan ko'p sotib bo'lmaydi)
- [ ] Hisobot: gektaridan hosil, 1 kg tannarxi, foyda; "Mavsumni yopish"

**Demo avtoyuvish:** kod `moyka` — egasi +998900000221 / 1111, kassir +998900000222 / 2222.
**Demo TSJ:** kod `tsj` — egasi +998900000231 / 1111.
**Demo kir yuvish:** kod `kiryuvish` — egasi +998900000241 / 1111, qabulchi +998900000242 / 2222.

**Avtoyuvish (kod `moyka`)**
- [ ] Ish taxtasi: yuqorida bokslar (bo'sh / band, necha daqiqa), mashinalar kartochkada; bugungi tushum
- [ ] "+ Mashina": raqamni yozing — doimiy mijoz bo'lsa "N marta kelgan" chiqadi; xizmatlar, boks, yuvuvchi
- [ ] Mashinani oching: "Yuvishni boshlash" (band boksni tanlab bo'lmaydi) → "Tayyor" → to'lov
- [ ] "Yuvuvchilar": davr bo'yicha har yuvuvchining mashinalari, tushumi va ulushi
- [ ] Kassir (+998900000222 / 2222): chegirma bera olmaydi, xizmat narxini o'zgartira olmaydi

**TSJ (kod `tsj`)**
- [ ] Xonadonlar: qarzdorlar qizil; "Qarzdorlar" filtri; xonadonni oching — to'lov qabul qiling, oylik hisob tafsiloti
- [ ] "Tariflar": m² uchun, xonadonga, kishi boshiga; "Shu oy badalini hisoblash" — ikki marta bossangiz takrorlamaydi
- [ ] "Xarajatlar": farrosh, lift, qorovul... — yuqorida yig'ilgan pul va qoldiq

**Kir yuvish (kod `kiryuvish`)**
- [ ] "+ Qabul": mijoz, buyumlar (palto, gilam m², kir kg), izoh (rangi, dog'i), oldindan to'lov — tayyor kuni o'zi qo'yiladi
- [ ] Buyurtmani oching: "Yuvishga berildi" → "Tayyor" → to'lov → "Mijozga berildi" (to'lanmasa bermaydi)
- [ ] "Tayyor" bo'limida 7 kundan ko'p turganlari — yuqorida "mijozga qo'ng'iroq"
- [ ] Qidiruv: chipta raqami, ism yoki telefon; "Narxlar" (egasi) — yangi buyum narxi

**Yangi mijozning o'zi ro'yxatdan o'tishi**
- [ ] Kirish sahifasida "Yangi do'kon ochish — 14 kun bepul" → sohani tanlang
- [ ] Do'kon nomini yozing — kod o'zi chiqadi (masalan "Sog'lom Hayot" → `soglom-hayot`), "✓ Bo'sh" yozuvi; band kodga ochmaydi
- [ ] Ism, telefon, PIN (ikki marta) → "Do'konni ochish" — darhol bosh sahifaga kiradi, menyuda sohaga kerakli bo'limlar
- [ ] Super-admin panelida (`/#/admin`) yangi do'kon "pilot" tarifida, obuna 14 kundan keyin tugaydi
- [ ] Serverda o'chirib qo'yish: `.env` da `SIGNUP_ENABLED=false`

**Inventarizatsiya, qaytarish, qarz muddati (kod `demo`)**
- [ ] "Inventarizatsiya" → "Sanoqni boshlash" (toifa ixtiyoriy) → shtrix-kodni skanerlang (har o'qish +1) yoki "Sanalgan" ustuniga son yozing
- [ ] "Farqi borlar": kam (qizil) va ortiqcha, so'mda; yuqorida jami kamomad va ortiqcha
- [ ] "Sanoqni yakunlash va qo'llash" — qoldiqlar to'g'rilanadi; "Tovarlar"da tekshiring
- [ ] "Ta'minotchiga qaytarish" → ta'minotchi, tovar, son, sabab; "Qarzimizdan ayiriladi" — "Qarzlar"da ta'minotchi qarzi kamayadi, ombor kamayadi
- [ ] "Qarzlar muddati": mijozlar va ta'minotchilar qarzi 0–30 / 31–60 / 61–90 / 90+ kun, muddati o'tganlar qizil

**Byudjet va murojaatlar (kod `demo`)**
- [ ] "Byudjet": har oy uchun reja yozing — pastda haqiqiy summa; xarajat oshsa qizil
- [ ] "Murojaatlar": 3 ta ochiq, muddat; murojaatni oching — mas'ul, muhimlik, holat, izoh (ichki yoki javob)

**Asosiy vositalar, takliflar, ta'tillar (kod `demo`)**
- [ ] "Asosiy vositalar": 3 ta vosita, to'plangan eskirish va qoldiq qiymat; vositani bosing — eskirish jadvali; "Sotish / hisobdan chiqarish"
- [ ] Yangi vosita qo'shing (masalan konditsioner, 3 yil) — oylik eskirish ko'rinadi; Moliyaviy hisobotlar → balansda 01xx va 02xx
- [ ] "Tijorat takliflari": №1 (kafe) — "Chop etish", "Telegram"; №2 — "Sotish": sotuv taklif summasida, ombordan chiqadi
- [ ] Yangi taklif tuzing: mijoz, tovarlar, kelishilgan narx (chakanadan past), muddat
- [ ] "Ta'tillar": xodimlar qoldig'i (21 kun), kutilayotgan arizani tasdiqlang; yangi ariza — yillik ta'til, kasallik, o'z hisobidan

**Yorliqlar (kod `demo`)**
- [ ] "Yorliqlar (shtrix-kod)": tovar qidirib qo'shing, o'lchamni tanlang (58×40, 40×30, 30×20 yoki A4), nusxa soni
- [ ] "Chop etish" — yangi oynada yorliqlar; termoprinterda qog'oz o'lchamini yorliqqa, chetlarni "Yo'q" qiling
- [ ] Chop etilgan yorliqni kassada skaner bilan o'qib ko'ring — tovar savatchaga tushishi kerak
- [ ] Kirim saqlangandan keyin "Yorliq chop etish" — kelgan tovarlar, miqdoricha
- [ ] Shtrix-kodi yo'q tovar: "Shtrix-kod yaratish" — 20… bilan boshlanadigan kod beriladi

**Ta'minotchiga buyurtma (kod `demo`)**
- [ ] "Ta'minotchiga buyurtma" → "Tavsiya": kam qolgan tovarlar ta'minotchi bo'yicha, tavsiya miqdori (qadoqqa yaxlitlangan)
- [ ] "Buyurtma tuzish" — qoralama ochiladi; miqdor/narxni o'zgartiring, "Saqlash"
- [ ] "Yuborish (Telegram)" — ta'minotchiga matn; yoki "Nusxa", "Chop etish"
- [ ] №1 (ichimliklar, qisman kelgan) → "Qabul qilish" → kelgan miqdor → "Omborga kirim": qoldiq oshadi, nasiya — ta'minotchiga qarz
- [ ] Dollarda buyurtma: "Dollar ($)" va kurs — qabulda narx so'mga o'giriladi

**Aksiyalar va bonus (kod `demo`)**
- [ ] "Aksiyalar va bonus" bo'limi: Coca-Cola 2 + 1, sut mahsulotlari −10%, 150 000 so'mdan −3% — faol
- [ ] Kassada 3 ta Coca-Cola soling — savatchada "Aksiya: Coca-Cola 2 + 1  −14 000"
- [ ] Mijoz telefoni +998933332211 (Nodira, 15 000 ball) — "Bonus bilan to'lash" → "Hammasi"; sotgandan keyin yangi ball yoziladi
- [ ] Yangi telefon kiritsangiz — ism so'raladi, keyingi xariddan ball yig'iladi
- [ ] Yangi aksiya qo'shing (masalan "Non −5%", toifa "Non"), o'chirib-yoqib ko'ring

**Moliya-buxgalteriya (kod `demo`)**
- [ ] Moliyaviy hisobotlar: foyda va zarar (daromad, tannarx, xarajatlar, sof foyda), balans (aktiv = passiv), oborot-saldo
- [ ] Hisob qatorini bosing — hisob kartochkasi: har bir provodka va qarama-qarshi hisob
- [ ] Provodkalar jurnali: sotuv, kirim, to'lovlar avtomatik ko'rinadi; "Provodka" — shablondan tanlab qo'lda yozing
- [ ] Qo'lda yozuvni "Storno" qiling — teskari yozuv paydo bo'ladi
- [ ] "O'tgan oygacha yopish" — yopilgan kunga yozib bo'lmaydi; ochish faqat egasida
- [ ] Hisoblar rejasi: o'z hisobingizni qo'shing (masalan 5011 — "Kassa: 2-filial")

**Buxgalteriya firmasi (kod `buxgalteriya`)**
- [ ] Hisobot kalendari: oy bo'yicha topshirish kunlari, yuqorida muddati o'tganlar (qizil); oyni ‹ › bilan almashtiring
- [ ] Katakchani bosing — Kutilmoqda → Jarayonda → Bajarildi; korxona nomini bossangiz — korxona kartasi
- [ ] "Hisobot turlari": QQS, foyda solig'i, JShDS… — kunini o'zgartiring yoki o'chiring, yangi tur qo'shing
- [ ] Mijoz korxonalar: STIR, soliq rejimi, buxgalter, ochiq va kechikkan vazifalar, qarz
- [ ] Yangi korxona qo'shing (rejim "Umumiy", xodimlari bor) — kalendarda QQS va JShDS hisobotlari paydo bo'ladi
- [ ] Korxona → To'lovlar: abonent to'lovini qabul qiling — qarz kamayadi
- [ ] Buxgalter (+998900000082 / 2222) bilan kiring: faqat o'z korxonalari, to'lov va qarzni ko'rmaydi

**Variantlar va dollar narx (kod `demo`)**
- [ ] Tovarlar → yuqoridagi "$ 12 850 so'm" tugmasi: kursni 13 000 qiling — dollar narxli tovarlar narxi o'zi o'zgaradi
- [ ] "Krossovka Sport" (belgisi "variantlar") ni oching: 8 ta variant — rangi, o'lchami, qoldig'i
- [ ] "Variant qo'shish" → O'lchamga ", 44" qo'shing → 2 ta yangi variant yaratiladi
- [ ] Yangi tovar qo'shing (qoldig'i 0) → oching → "Variantlarga ajratish": Rang "Oq, Qora", O'lcham "S, M, L" → 6 ta variant
- [ ] Kassada "Krossovka" qidiring: faqat variantlar chiqadi (shablonning o'zi sotilmaydi)
- [ ] Tovar oynasida "Dollarda narx" yozing — so'mdagi narx kurs bo'yicha hisoblanadi

**Dollar kassa (kod `demo`)**
- [ ] Kassa → "Smenani ochish": so'm va "Kassadagi dollar" ni yozing
- [ ] Tovar tanlang, to'lov "Naqd", "Dollar bilan ($)" ga 20 yozing — pastda so'mdagi qiymati va qaytim chiqadi; "Hammasi $" — chekni to'liq yopadigan dollar
- [ ] Soting — chekda "Dollar $20 × kurs" va "Qaytim" ko'rinadi
- [ ] "Smenani yopish": kassada bo'lishi kerak so'm va dollar alohida; sanalgan dollarni 1 kam yozing — "Dollar kamomadi: $1"

**Izohlar, fayllar va tarix (kod `demo`)**
- [ ] Tovarlar → "Krossovka Sport" ni oching → pastda "Izohlar, fayllar va tarix": egasi va kassirning izohlari bor
- [ ] Izoh yozing → "Yozish"; "Fayl" — telefon rasmi yoki PDF biriktiring, ustiga bossangiz ochiladi
- [ ] "Tarix" — tovar qachon, kim tomonidan yaratilgan va o'zgartirilgan (narxlar bilan)
- [ ] Kassir bilan kiring: o'z izohini o'chira oladi, egasinikini — yo'q
- [ ] Shu panel sotuv (Sotuvlar → chek), CRM mijoz, loyiha, tijorat taklifi va xodim oynalarida ham bor

**Excel va filtrlar (kod `demo`)**
- [ ] Tovarlar → "Saralash" (qoldiq, narx, marja, ombordagi summa) va "Tugagan" filtri
- [ ] "Excel" tugmasi — fayl yuklanadi; Excel'da oching: sarlavha qotirilgan, filtr tugmalari bor, narxlar "1 234 567" ko'rinishida
- [ ] Sotuvlar → "Naqd", "Karta", "Nasiya", "Bekor" filtrlari va "Excel" (tanlangan kun)
- [ ] Qarzlar, Xarajatlar, Qarzdorlik muddati, Xodimlar → Oylik, CRM → Mijozlar — har birida "Excel"

**Qarz eslatmasi (kod `demo`)**
- [ ] Sozlamalar → "Qarz eslatmasi": karta raqami va telefon yozilgan; matnni o'zgartirib ko'ring
- [ ] Qarzlar → "Eslatilmagan" filtri; qarzdor qatoridagi qo'ng'iroqcha tugmasi → tayyor matn
- [ ] "SMS" (telefonda SMS ilovasi ochiladi), "Telegram" (kontakt tanlaysiz), "WhatsApp", "Nusxa"
- [ ] Yuborgach ro'yxatda "eslatildi bugun" yozuvi chiqadi; oynada "Eslatmalar tarixi"
- [ ] "Mijoz sahifasi" — mijoz ko'radigan sahifa: qarz, muddat, xaridlar, to'lovlar, karta va "Nusxa" tugmasi
- [ ] "Havolani yangilash" — eski havola endi ochilmaydi

**Boshlang'ich yo'riqnoma**
- [ ] Kirish sahifasi → "Yangi do'kon ochish": soha tanlab do'kon oching — darhol "Yo'riqnoma" ochiladi, 0%
- [ ] Har sahifa tepasida "Boshlash: 0/… Keyingi qadam" lavhasi; X bilan yashiriladi, "Yo'riqnoma" bo'limidan qayta yoqiladi
- [ ] Bitta tovar qo'shing — qadamga belgi o'zi qo'yiladi, foiz oshadi
- [ ] Demo do'konda (kod `demo`) lavha chiqmaydi, "Yo'riqnoma"da 100%

**Kirim xarajati (kod `demo`)**
- [ ] Kirim → o'ng tomonda "Kirimlar" (kunni tanlang) → qatordagi "+ Xarajat"
- [ ] Yo'l haqi, summa yozing — pastda har tovar tannarxi qancha bo'lishi chiqadi; "Summasiga qarab" / "Soniga qarab" ni almashtiring
- [ ] Saqlang — Tovarlarda kirim narxi oshgan; naqd bo'lsa smenada "Kirim xarajati (naqd)" ayiriladi
- [ ] "Bekor" — eski tannarx qaytadi (tovar keyin sotilgan bo'lsa bekor bo'lmaydi)

**Demo soatlik klub:** kod `klub` — egasi +998900000251 / 1111, kassir +998900000252 / 2222.
**Demo turargoh:** kod `parkovka` — egasi +998900000261 / 1111, kassir +998900000262 / 2222.
**Demo bog'cha:** kod `bogcha` — egasi +998900000271 / 1111, kassir +998900000272 / 2222, tarbiyachi +998900000273 / 2222.

**Soatlik klub (kod `klub`)**
- [ ] Joylar taxtasi: band joylarda vaqt va summa; vaqti tugaganlar qizil
- [ ] Bo'sh joyni bosing — seans boshlanadi; band joyni bosing — bar qo'shish, boshqa joyga o'tkazish, "To'xtatish va to'lash"
- [ ] "Joy va bar narxlari": yangi joy, narx o'zgartirish (ochiq seansga ta'sir qilmaydi); "Hisobot": joylar bo'yicha daromad

**Avtoturargoh (kod `parkovka`)**
- [ ] Raqam yozing → "Kirish"; o'sha raqamni qayta yozsangiz tugma "Chiqish" bo'ladi, narx o'zi chiqadi
- [ ] 15 daqiqagacha bepul; abonent mashina (01A777AA) bepul chiqadi
- [ ] "Abonentlar": yangi abonent, uzaytirish; "Tarif": narxlar va joylar soni; joy to'lsa kirish bo'lmaydi

**Bog'cha (kod `bogcha`)**
- [ ] Bolalar: qarzdorlar filtri; bola kartasi — hisoblangan, to'lovlar, "To'lash"
- [ ] "Shu oy to'lovini hisoblash" — takror bossangiz ikki marta hisoblanmaydi
- [ ] Davomat: "Kelmadi" belgilang — qarz ovqat puliga kamayadi
- [ ] Tarbiyachi bilan kiring: faqat o'z guruhi davomati, pul ko'rinmaydi

**Demo avtoservis:** kod `sto` — egasi +998900000281 / 1111, kassir +998900000282 / 2222, mexanik +998900000283 / 2222.
**Demo atelye:** kod `atelye` — egasi +998900000291 / 1111, kassir +998900000292 / 2222, usta +998900000293 / 2222.
**Demo suv:** kod `suv` — egasi +998900000301 / 1111, operator +998900000302 / 2222, kuryer +998900000303 / 2222.

**Avtoservis (kod `sto`)**
- [ ] "Mashina qabuli": davlat raqami yozing; eski mashina bo'lsa ma'lumoti o'zi chiqadi
- [ ] Buyurtma oynasi: ish qo'shing, ehtiyot qism qo'shing (ombor qoldig'i kamayadi), o'chirsangiz qaytadi
- [ ] Ta'mirda → Tayyor → to'lov → "Topshirish" (keyingi xizmat sanasini yozing); to'liq to'lanmasa tugma yopiq
- [ ] "Keyingi xizmat": vaqti kelgan mashinalar; "Mexaniklar": ish summasi va 40% ulush

**Buyurtma sexi (kod `atelye`)**
- [ ] Yangi buyurtma: mijoz, o'lchovlar, narx, avans, topshirish kuni; kuni o'tganlar ajralib turadi
- [ ] Bosqichlar: Yangi → Ishda → Primerka → Tayyor → Topshirildi
- [ ] Material xarajati qo'shing — buyurtma foydasi kamayadi; o'sha mijozga yangi buyurtmada o'lchovlar tayyor chiqadi

**Suv yetkazish (kod `suv`)**
- [ ] Mijozlar: "Vaqti kelgan" va "Qarzdorlar" filtri; "Buyurtma", "To'lov"
- [ ] Kuryer bilan kiring: faqat o'z buyurtmalari; "Yetkazildi" — nechta berildi, nechta idish qaytdi, naqd
- [ ] Mijoz olganidan ko'p idish qaytarib bo'lmaydi (xato chiqadi); yangi mijozda "Mijozda hozir bor idish" yoziladi
- [ ] Mijozdagi idish soni va qarz o'zgaradi; egasi kuryer pulini qabul qiladi (ortiq summa o'tmaydi)

**Sozlamalar**
- [ ] Foydalanuvchi qo'shish, o'chirish
- [ ] Eski fayldan yuklash: shablonni yuklab oling, to'ldiring, "Tekshirish" → "Yuklash"

**Super-admin**
- [ ] Yangi do'kon (pilot) — u bilan ilovaga kirish
- [ ] Modulni o'chirish — do'konda sahifani yangilang, bo'lim menyudan yo'qoldi
- [ ] Muddatni o'tgan sanaga qo'yish va holatni "Faqat o'qish" — do'konda qizil ogohlantirish

Sinovda bunda ishlamaydi (kalit kerak, keyin ulanadi): Telegram bot, Click/Payme to'lovi, Google Sheets nusxasi.

## 5. Xato topsangiz

Qaysi ekranda, nimani bosdingiz, nima chiqdi — skrinshot bilan yozing. Qora oynadagi oxirgi qatorlar ham foydali.

## 6. Tez-tez uchraydigan muammolar

| Nima chiqdi | Sababi | Nima qilish kerak |
| --- | --- | --- |
| `no configuration file provided` | PowerShell noto'g'ri papkada (ZIP ichida ichma-ich papka) | `docker-compose.demo.yml` turgan papkani oching va o'sha yerda PowerShell oching |
| `error during connect`, `docker daemon` | Docker Desktop ishlamayapti | Docker Desktop'ni oching, "Engine running" ni kuting |
| `port is already allocated` | 5173 yoki 8080 portni boshqa dastur egallagan | Kompyuterni qayta yoqing yoki o'sha dasturni yoping |
| Kirishda "Kutilmagan xato", qora oynada `read-only file system` yoki `no space left on device` | **C: diskda joy qolmagan.** Docker o'z diskini "faqat o'qish" holatiga o'tkazadi, baza hech narsa yoza olmaydi | Pastdagi "Disk to'lgan" bo'limi |
| Avval kirgan edim, endi "Sessiya tugadi" | `down -v` dan keyin demo do'kon qaytadan yaratildi | Qayta kiring (kod `demo`, PIN `1111`) |

### Disk to'lgan

Docker kamida **10 GB** bo'sh joy talab qiladi. C: diskda joy kam bo'lsa:

1. **Joy bo'shating:** Korzinani tozalang; `Win + R` → `%temp%` → hammasini o'chiring (band fayllarni o'tkazib yuboring).
2. **Docker'ni boshqa diskka ko'chiring** (masalan D:): Docker Desktop → ⚙️ Settings → Resources → Advanced →
   **Disk image location** → `D:\Docker` → **Apply & restart**.
3. Docker ishga tushgach, keraksiz keshni tozalang va demo'ni qayta ishga tushiring:

   ```powershell
   docker builder prune -f
   ```

   ```powershell
   docker compose -f docker-compose.demo.yml up
   ```

Baza ishga tushmasa, demo'ni boshidan yarating: `docker compose -f docker-compose.demo.yml down -v`, keyin yana `up`.
