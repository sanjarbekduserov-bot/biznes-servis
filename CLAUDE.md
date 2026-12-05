# CLAUDE.md — Claude Code uchun loyiha holati va davom ettirish qo'llanmasi

Bu fayl Claude Code'da avtomatik o'qiladi. Qoidalar: `AGENTS.md` (buzib bo'lmaydigan xavfsizlik qoidalari — albatta o'qing).
To'liq talablar: `docs/TZ2.md`. Sinash yo'riqnomasi (o'zbekcha, egasi uchun): `docs/SINAB_KORISH.md`.

## Egasi bilan ishlash

- Mahsulot egasi: **Suxrobbek** (Toshkent). Inglizchani yaxshi bilmaydi — **javoblar faqat o'zbek tilida**,
  u oxirgi marta qaysi yozuvda yozgan bo'lsa (lotin yoki kirill), shu yozuvda. Oddiy so'zlar, qadam-baqadam.
- Dasturchi emas: buyruqlarni to'liq, nusxa olib qo'yiladigan qilib bering (Windows, PowerShell, Docker Desktop).
- Ishni so'ramasdan bajaring; faqat qaytarib bo'lmaydigan qarorlarda so'rang.
- Commit muallifi: `Suxrobbek <sanjarbekduserov@gmail.com>`. Commit xabarlari o'zbekcha: `feat(web): ...`, `fix(db): ...`.

## Mahsulot

Kichik biznes uchun ko'p mijozli (multi-tenant) ilova, OLX orqali sotiladi. Modullar: **Do'kon** (kassa, tovarlar,
kirim, qarzlar, hisobotlar, filiallar), **Xodimlar** (davomat, oylik), **CRM** (buyurtmalar doskasi, mijozlar).
Obuna: Payme/Click. Super-admin paneli: `/#/admin`.

## Holat (2026-10-29)

Tayyor va CI'da yashil (testlar + e2e + docker demo):
1. 1–2-bosqich: do'kon, oflayn kassa (IndexedDB navbat), Telegram hisobot, RLS.
2. 3-bosqich: Xodimlar (004), CRM (005), obuna Payme/Click (006, 008), Google Sheets nusxasi (007).
3. 4-bosqich: eski fayldan import (009), super-admin paneli.
4. 5-bosqich: hisobotlar (010), filiallar (011), demo (`docker-compose.demo.yml` + `db/demo/seed.sql`).
5. Dizayn "Lojuvard" — to'liq qayta ishlangan (`apps/web/src/styles.css` tokenlari, `shared/ui/kit.tsx`:
   Avatar, Kpi, Ring, Empty, PageBar, Tabs). Yuqori panel: Ctrl+K qidiruv va bildirishnomalar (`app/Topbar.tsx`).
   Barcha ekranlar: KPI kartalar, jadvallar, avatarlar. API: `/v1/crm/stats`, `/v1/attendance/range`.
6. Kassa tuzatishlari (012): chegirma, qisman qaytarish, chek, "Sotuvlar" bo'limi, internetsiz kirish, tarozi tovari (gramm/summa).
7. ERPNext tahlili (`docs/ERPNEXT_TAHLIL.md` — yo'l xaritasi). 1-navbat bajarildi (013): kassa smenasi (Z-hisobot), xarajatlar, sof foyda.
8. 2-navbat bajarildi (014): o'rtacha tannarx, qadoq (quti→dona, qadoq shtrix-kodi), yaroqlilik muddati (FIFO, Telegram).
9. Modullar reestri va soha shabloni (`packages/schemas`: MODULES, INDUSTRIES, ROLE_LABELS). Restoran moduli (015): zal, stollar,
   buyurtma → oshxona → to'lov, retsept (masalliq hisobdan chiqadi, `stock_apply`), xizmat haqi, rollar waiter/cook.
   Demo kafe: kod `kafe` (`db/demo/seed_cafe.sql`).
10. Xizmat ko'rsatish moduli (016): navbat/bron (usta bandligi), ish buyurtmasi (qabul → tayyor → topshirildi, ehtiyot qism),
   ustalar va ulushi, daromad hisoboti, rol master. Vaqt do'kon mintaqasida. Demo salon: kod `salon` (`db/demo/seed_salon.sql`).
11. Ulgurji savdo moduli (017): narx turlari (create_sale narxni mijoz yoki so'rovdagi narx turidan oladi), qarz limiti,
   buyurtma → yig'ish → yetkazish (sotuv), yuk xati, rol agent; kassada narx turi tanlash. Demo: kod `ulgurji`.
12. Dorixona moduli (018): dori ma'lumoti (inn, ishlab chiqaruvchi, shakli, rx), analoglar, retseptli dori faqat retsept bilan
   (sale_items triggeri, app.rx_prescription; POST /v1/sales prescription bilan → pharm_create_sale), retseptlar jurnali,
   muddati o'tganlarni hisobdan chiqarish. IndexedDB ochilishi osilsa — 3 s da xotira zaxirasi. Demo: kod `dorixona`.
13. Ishlab chiqarish moduli (019): texnologik karta (prod_bom_items, 1 dona uchun), buyurtma reja → jarayonda → bajarildi
   (prod_order_complete: xom ashyo chiqadi, mahsulot kiradi, tannarx = (xom ashyo + qo'shimcha) / chiqqan, o'rtacha buy_price).
   Demo: kod `nonvoyxona`.
14. O'quv markazi moduli (020): guruhlar (o'qituvchi, kunlar, oylik narx), o'quvchilar (chegirma %), davomat jurnali
   (31 kun orqaga), hisob: guruhda bo'lgan har oy uchun to'liq narx (edu_charged), qarz = hisoblangan − to'langan (edu_balance),
   to'lov idempotent. Rol teacher — faqat o'z guruhlari (API groupGuard). Demo: kod `oquv`.
15. Loyihalar moduli (021): loyiha (shartnoma, byudjet, muddat, prorab), vazifalar (og'irlik bo'yicha bajarilish foizi),
   xarajatlar (material ombordan — stock_moves 'loyiha', bekor qilinsa qaytadi; ish haqi, texnika, boshqa), mijoz to'lovlari,
   proj_summary (foyda, kassa, mijoz qarzi). Rol foreman — o'z obyektlari, pul ko'rsatkichlarisiz. Demo: kod `qurilish`.
16. Buxgalteriya firmasi (autsorsing) moduli (022): mijoz korxonalar (STIR, soliq rejimi umumiy/aylanma/YaTT, xodimi bormi,
   mas'ul buxgalter, abonent to'lovi), hisobot turlari (bk_rules — davri va topshirish kuni, firma tahrirlaydi; standartlari
   taxminiy), kalendar (bk_generate(oy): shu oyda tugaydigan davrlar hisobotlari + oy abonenti; takrorlamaydi; veb kirishda
   o'tgan va shu oy uchun chaqiradi), qarz = hisoblangan − to'langan. Rol bookkeeper — o'z korxonalari, holat va izohni
   o'zgartiradi, pulni ko'rmaydi. Demo: kod `buxgalteriya`.
17. Moliya-buxgalteriya moduli (023): BHMS 21 asosida standart hisoblar (acc_std_accounts, umumiy) + do'konning o'z hisoblari,
   provodka = Dt/Kt/summa juftligi. Qo'lda yozuvlar (acc_post, idempotent; o'chirilmaydi — acc_reverse storno; acc_lock —
   yopilgan davr, orqaga faqat egasi). Avtomatik provodkalar saqlanmaydi — acc_auto_lines ko'rinishi amallardan hisoblaydi
   (sotuv, tannarx, to'lovlar, kirim, xarajat, oylik, o'quv/loyiha/abonent, ombor boshlang'ich va tuzatish — hozirgi tannarxda; ishlab chiqarish — 024: 2010 orqali).
   Hisobotlar: acc_turnover → API'da foyda-zarar (9xxx ikki xonasi) va balans (9xxx natijasi o'z mablag'iga). Rol accountant
   (Hisobchi). Demo do'konda yoqilgan, hisobchi +998900000005 / 2222.
18. Aksiyalar va bonus (025): promotions (percent — tovar/toifa/hammasi %, bundle — N+M bepul, threshold — chek summasidan %),
   har qatorga eng foydalisi + bitta threshold; narx turi bilan sotuvda yo'q. Hisob — promo_calc (SQL) va promoCalc
   (@biznes/schemas, kassa oflaynda) bir xil. Bonus: bonus_pct (yig'ish, nasiyadan emas), bonus_max_pct (chekdan to'lash),
   bonus_moves; bekor/qaytarishda trigger ballni qaytaradi. sales.discount = qo'lda + aksiya + bonus. create_sale — 028 da:
   aksiya faqat so'rovda promo = true bo'lsa (kassa); restoran/xizmat/ulgurji buyurtma to'lovi aksiyasiz.
   Yangi ruxsat promo.manage — eski tokenlarda yo'q, qayta kirish yoki token yangilanishi kerak.
19. Ta'minotchiga buyurtma (026): po_suggest (30 kunlik o'rtacha sotuv, min_stock, 14 kunga, qadoqqa yaxlitlash, ochiq buyurtmalar —
   qoralama ham — ayiriladi; ta'minotchi: products.supplier_id yoki oxirgi kirim), po_orders/po_items (UZS yoki USD + kurs),
   draft → sent → partial → received / cancelled, po_receive → create_purchase (narx × kurs), po_receipts (idempotent).
   Matn (Telegram/chop etish) — API orderText. Veb: #/buyurtmalar.
20. Yorliqlar (027): shtrix-kod brauzerda chiziladi (apps/web/src/shared/barcode.ts — EAN-13 to'g'ri nazoratli 13 xona,
   aks holda Code128 B/C; kutubxonasiz, testlangan). Kodi yo'q tovarga product_gen_barcodes — ichki EAN-13 "20…".
   Veb #/yorliqlar: 58×40, 40×30, 30×20 mm (termoprinter) yoki A4 24 ta; kirimdan ?purchase=<id>.
21. Asosiy vositalar (029, moliya ichida): fa_assets, to'g'ri chiziqli eskirish fa_schedule (olingan oydan keyingi oydan, oy oxiri),
   provodkalar acc_auto_lines'da: olish (01xx / to'lov), eskirish (9420 / 02xx), chiqarish (02xx, 9430 / 01xx; sotuv 50xx / 9390).
   Veb #/vositalar. Tijorat takliflari (030): q_quotes/q_items, draft → sent → accepted/rejected → converted; q_convert → create_sale
   (narx farqi chegirma; chakanadan qimmat — quote_above_list). Ruxsat quote.manage. Veb #/takliflar (chop etish, Telegram).
   Ta'tillar (031): hr_leaves (tatil/kasal/ozi), pending → approved/rejected/cancelled, ustma-ust tushmaydi, hr_leave_balance
   (sozlama leave_days, standart 21). Xodim o'ziga ariza beradi, staff.manage tasdiqlaydi. Veb #/tatillar.
22. Byudjet (032, moliya): acc_budgets (yil, oy, 9xxx hisob), acc_budget_report — reja va haqiqiy (provodkalardan). Veb #/byudjet.
   Murojaatlar (033, CRM): hd_tickets (SLA: urgent 4 / high 24 / normal 72 / low 168 soat), holatlar, hd_comments (ichki yoki javob).
   Veb #/murojaatlar. A'zolik (034, modul membership, soha "Sport zali"): ms_plans, ms_members (karta kodi), ms_subs (uzaytirish —
   faol tugagach), ms_checkin (karta/telefon/raqam; 60 s ichida takror — o'sha tashrif), to'lov provodkasi 9030. Rol receptionist,
   kassir ham membership.desk. Veb #/kirish, #/azolar. Demo: kod `fitnes`. Chiqishda React Query keshi tozalanadi. Keyingi soha modullari — docs/ERPNEXT_TAHLIL.md, 3-bo'lim.
23. Mehmonxona (035, modul hotel): hb_rooms (holat clean/dirty/repair), hb_bookings (kechalar, ustma-ust bron yo'q — room_busy),
   kirdi/chiqdi (chiqishda to'liq to'lov yoki force; xona dirty bo'ladi), hb_payments. Veb #/mehmonxona (bandlik taxtasi).
   Klinika (036, modul clinic, rol doctor): bemorlar, xizmatlar, navbat (shifokor bandligi — doctor_busy), qabul yozuvi
   (shikoyat/tashxis/retsept — faqat shifokor va egasi ko'radi), to'lov. Veb #/navbat, #/bemorlar. Ijara (037, modul rental):
   obyektlar, ijarachilar, shartnoma (to'lov kuni, depozit), rt_generate(oy) — oylik hisob, to'lov (kelajak sanasi yo'q), qarz.
   Uchala to'lov provodkasi 9030. Vaqt va "bugun" — do'kon mintaqasida (useTenant().timezone). Demo: `mehmonxona`, `klinika`, `ijara`.
24. Yetkazib berish (038, modul delivery, rol courier): hududlar (narx, kuryer haqi), buyurtma (tovar summasi, yetkazish, naqd/oldindan)
   → kuryerga → yo'lda → yetkazildi (naqd olinadi) / qaytdi (sabab bilan). Kuryer puli = yetkazilganda olingan − topshirilgan (dl_handover,
   ortiq — handover_too_big). Buxgalteriyaga yozilmaydi (tovar kassada sotilgan bo'lishi mumkin). Kuryer API'da faqat o'z buyurtmalari.
   IMEI va kafolat (039, modul warranty): sn_receive (IMEI ro'yxati, qoldiq kirimda), sn_sell → create_sale (qoldiq, tushum, provodka
   kassadagidek), sotuv bekor — trigger IMEI'ni omborga qaytaradi; wc_claims: qabul → ta'mirda → tayyor → topshirildi (ta'mirlandi /
   almashtirildi — eski nuqsonli, yangisi mijozga / rad etildi); kafolatdan tashqari ta'mir pullik (9030). Transport (040, modul fleet,
   rol driver): mashinalar, reyslar (reja → yo'lda → bajarildi; bir mashina bitta reysda yo'lda — vehicle_busy), xarajatlar (9130),
   to'lovlar (9030), mashina foydasi. Haydovchi — o'z reyslari, narx/to'lovsiz. Veb #/yetkazish, #/imei, #/transport.
   Demo: `yetkazish`, `telefon`, `transport`.
25. To'yxona (041, modul events): zallar (sig'im, narx), menyular (kishi boshiga), bron — sana + smena (kunduzi/kechqurun; bitta faol bron —
   hall_busy, unique index), jami = mehmon × menyu + zal + qo'shimcha (generated), bron → tasdiqlandi → o'tkazildi (kuni kelgach) / bekor
   (to'lov bo'lsa yo'q — event_has_payments). Veb #/toyxona: oylik kalendar (kun × zal). Turizm (042, modul travel): turlar (joylar, narx,
   tannarx), bron (pasport AA1234567, kishilar; joy yetmasa no_seats), bekor (to'lovsiz), tur foydasi. Veb #/turlar. Texnik xizmat (043,
   modul maintenance, rol technician): mijozlar, shartnoma (har 1/2/3/6/12 oyda, tashrif narxi, usta), mt_generate — tashriflar rejasi
   (shartnoma tuzilganda 3 oy oldinga), usta "bajardim" (hisobot; summani o'zgartira olmaydi), qarz = bajarilgan − to'langan, tugatish —
   keyingi rejadagilar bekor. Veb #/servis. Uchala to'lov 9030 (043 acc_auto_lines). Demo: `toyxona`, `turizm`, `servis`.
26. Muddatli to'lov (044, modul installment): shartnoma (mijoz, pasport, kafil; tovar ombordan — stock_moves 'muddatli' + products.stock,
   yoki matn), jami = narx × (1 + ustama %), oylik 1000 so'mga yaxlit (qoldiq oxirgi oyga), in_schedule, in_balance (qarz, kechikkan =
   boshlang'ich + kuni kelgan oyliklar − to'langan, keyingi to'lov), to'liq to'lansa yopiladi, bekor — to'lovsiz, tovar qaytadi.
   Provodka: Dt 4010 / Kt 9020, tannarx 9120/2910, to'lov kassa/4010. Kassir — installment.pay (faqat to'lov). Veb #/muddatli.
   Lombard (045, modul pawn): garov (pasport majburiy), qarz ≤ baho, foiz kunbay (qarz × %/30 × kun, kamida 1 kun, interest_from dan),
   foiz to'lab uzaytirish, qaytarib olish, muddat o'tgach lombardga o'tkazish → sotish; faqat oxirgi to'lov bekor qilinadi (prev_from).
   Provodka: 4790 (qarz), foiz va sotuv foydasi 9390, zarar 9430. Veb #/lombard. Fermer (046, modul farm): dalalar (ga), mavsumlar
   (ekin, yil), xarajatlar (9110), hosil (kg), sotuv (omborda bor hosildan; 9010), fm_summary (gektaridan hosil, 1 kg tannarxi, foyda),
   yopilgan mavsumga yozib bo'lmaydi. Veb #/fermer. Demo: `muddatli`, `lombard`, `fermer`.
27. Avtoyuvish (047, modul carwash): bokslar, xizmatlar, mashina kartasi (davlat raqami bo'shliqsiz katta harf; buyurtmada topiladi yoki
   yaratiladi), buyurtma navbat → yuvilmoqda (boks bo'sh bo'lsin — box_busy) → tayyor → to'langan (chegirma — faqat carwash.manage),
   yuvuvchi va ulushi % (sozlama carwash_pct, 30), /cw/report — yuvuvchilar hisoboti. Kassir — carwash.desk. Veb #/moyka.
   TSJ (048, modul hoa): xonadonlar, tariflar (m2 / unit / person), hoa_generate(oy) — takrorlanmaydi, to'lov (9030), xarajatlar (9420),
   qarzdorlar. Veb #/tsj. Kir yuvish (049, modul laundry): narxlar (dona/m2/kg, necha kunda), qabul (chipta = raqam, tayyor kuni —
   eng uzun muddat), received → washing → ready → issued (to'liq to'lovsiz faqat force, laundry.manage), olib ketilmaganlar (7 kun).
   Kassir — laundry.desk. Veb #/kiryuvish. Uchala tushum 9030 (049 acc_auto_lines). Demo: `moyka`, `tsj`, `kiryuvish`.
28. Mijozning o'zi ro'yxatdan o'tishi (050): /#/royxat — soha tanlash (INDUSTRIES → modullar) → do'kon nomi, kod (nomdan avtomatik,
   apps/web/src/shared/slug.ts; bo'shligi tekshiriladi), egasi, telefon, PIN → do'kon ochiladi va darhol kiradi. API /v1/signup
   (ochiq, sysDb: public_signup / public_slug_free — SECURITY DEFINER, faqat app_system), IP bo'yicha soatlik cheklov
   (SIGNUP_RATE_PER_HOUR), yashirin "website" maydoni, yopiq kodlar (admin, demo...), bitta telefon sutkasiga 3 / jami 5 do'kon,
   tarif pilot, sinov SIGNUP_TRIAL_DAYS (14). SIGNUP_ENABLED=false — yopiladi. Kirish sahifasida "Yangi do'kon ochish" havolasi.
29. ERPNext bilan solishtirish natijasi (051): inventarizatsiya hujjati (inv_counts/lines — surat, skaner +1 shtrix-kod yoki tovar kodi
   bilan, farq = sanalgan − suratdagi, qo'llash 'tuzatish' harakati bilan; filialda bitta ochiq sanoq) #/inventarizatsiya;
   ta'minotchiga qaytarish (purchase_returns, stock_moves 'taminotchiga', nasiya — supplier_balance va /payables dan ayiriladi;
   provodka 6010 yoki kassa / 2910) #/qaytarish; qarzdorlik muddati ar_aging / ap_aging (FIFO, 0–30/31–60/61–90/90+, muddati
   o'tgan) #/qarz-muddati. Hali yo'q (ERPNext'da bor): valyuta (USD) kassa, QQS hisob-faktura, xodim xarajat da'volari, timesheet,
   ichki so'rov (material request), ta'minotchi narx so'rovi (RFQ), onlayn katalog.
30. Variantlar va dollar narx (052): products.has_variants (shablon — sotilmaydi, kirim qilinmaydi: trigger variant_required),
   variant_of + attrs (jsonb, takrorlanmaydi), product_make_variants (belgilar birikmasi, qayta chaqirilsa faqat yetishmagani; nomi
   "Shablon — qiymatlar / kalit tartibida"; qoldig'i/harakati bor tovar shablon bo'lmaydi — template_has_stock). currency_rates (kunlik
   USD kursi, round_to), set_usd_rate — usd_price'li tovarlar qayta narxlanadi; product_set_usd — shablondan o'z narxi bo'lmagan
   variantlarga o'tadi. API: /products/:id/variants, /products/:id/usd, /currency/usd; ro'yxatda ?sellable=1 (kassa va tanlash
   oynalari — shablonsiz). Veb: Tovarlar → "$ kurs" tugmasi, tovar oynasida dollar narx va variantlar paneli. Demo: "Krossovka Sport".
31. Dollar kassa (053): sotuv so'mda, naqd to'lovning dollar qismi sales.usd_cash/usd_rate (sale_set_usd — create_sale bilan bir
   tranzaksiyada, POST /v1/sales body.usd {cash, rate}; kurs faqat currency_rates'dan, 30 kun — oflayn navbat uchun; qaytim so'mda,
   100 dollardan oshmaydi — usd_too_much; takrorda o'sha qiymat xatosiz). Smena: opening_usd/closing_usd/expected_usd, kutilgan so'm
   dollar qismiga kamayadi. Provodka 'valyuta_kassa' Dt 5020 / Kt 5010 (5020 standart hisoblarga qo'shildi). Veb: kassada "Dollar
   bilan ($)" (kurs localStorage'da — oflayn), chekda dollar va qaytim, smena oynalarida dollar. Hisob — apps/web/src/shared/usd.ts.
32. Hujjat faoliyati (054): doc_comments, doc_files (bytea bazada, 5 MB, do'konga 500 MB — storage_full; o'chirilsa mazmuni bo'shatiladi),
   tarix — audit_log (entity + entity_id). Turlar: product, customer, supplier, sale, purchase, crm_contact, crm_order, project, quote,
   employee (doc_check — jadval xaritasi). API /v1/docs/:entity/:id (+ /comments, /files); ruxsat turiga qarab — routes/docs.ts DOC_PERMS.
   Fayl turi baytlardan (sniffMime: JPEG/PNG/WEBP/PDF/xlsx/docx), yuklab olish faqat attachment + nosniff. O'z izohi/faylini yoki
   egasi/boshqaruvchi o'chiradi. Veb: shared/DocActivity.tsx (katta rasm brauzerda 1600 px gacha kichrayadi) — tovar, sotuv,
   CRM kontakt, loyiha, taklif, xodim oynalarida.
33. Excel eksport (055, faqat veb): apps/web/src/shared/xlsx.ts — kutubxonasiz .xlsx (siqilmagan ZIP + CRC32, inlineStr, pul "#,##0",
   sana Excel seriyasi, qotirilgan sarlavha, avtofiltr; openpyxl bilan tekshirilgan), shared/ui/ExportButton.tsx. Tugma: Tovarlar
   (joriy filtr, barcha sahifalar; + "Tugagan" filtri va saralash), Sotuvlar (+ to'lov turi / bekor filtri), Qarzlar, Xarajatlar,
   Qarzdorlik muddati, Oylik, CRM mijozlar. Fayl nomida sana bo'lmasa bugungi sana qo'shiladi.
34. Qarz eslatmasi (056): egasiga Telegram ro'yxati (debts_due, 003) bor edi; endi mijozning o'ziga. debt_reminders (jurnal: kanal sms /
   telegram / whatsapp / call / copy, o'sha paytdagi qarz), /v1/debts da last_reminder_at/channel/reminders. Matn — shablon
   (settings.debt_template; update_tenant_texts: debt_template, pay_card, contact_phone; PUT /v1/settings/texts), apps/web/src/shared/
   reminder.ts (fillTemplate, sms:/wa.me/t.me havolalari — kassir telefonidan, kalitsiz). Qarz holati sahifasi: debt_links (token API'da
   randomBytes(16) base64url, mijozga bitta faol, yangilash eskisini o'chiradi), ochiq GET /v1/public/debt/:token → public_debt_statement
   (SECURITY DEFINER, faqat app_system, mijoz telefonisiz), veb #/qarz/<token> kirishsiz. Veb: Qarzlar → qo'ng'iroqcha tugmasi
   (modules/shop/Remind.tsx), "Eslatilmagan" filtri (muddati o'tgan/yaqin, 3 kundan beri eslatilmagan); Sozlamalar → "Qarz eslatmasi".
35. Boshlang'ich yo'riqnoma (057): qadamlar — @biznes/schemas ONBOARDING (modul bo'yicha), ONBOARDING_COMMON, onboardingSteps(modules);
   optional qadamlar foizga kirmaydi. Bajarilgani ma'lumotdan: onboarding_status() (jadvalda yozuv bormi; yangi qadam qo'shsangiz kalitini
   shu ro'yxatga ham — stage34 tekshiradi, yo'li App.tsx da borligini onboarding.test.ts). GET /v1/onboarding, POST /v1/onboarding/hide
   (tenant.manage). Veb #/boshlash, har sahifa tepasida lavha (asosiy qadamlar tugagach yoki yashirilsa — yo'q), ro'yxatdan o'tgach shu yerga.
36. Kirim xarajati (058, landed cost): landed_costs + landed_cost_lines (prev_price/new_price), landed_alloc — summa yoki miqdor bo'yicha
   (yig'indi aniq), qoldiqdagi qism o'rtacha tannarxga (buy_price), sotilgani to_cogs. landed_add (idempotent), landed_cancel — keyin stock_moves yoki
   yangi xarajat bo'lsa landed_has_moves. Provodka 'kirim_xarajati': Dt 2910 / Dt 9120, Kt kassa/hisob. Naqdi smenada cash_landed; to_cogs
   sof foydaga — expenses_period by_category.kirim_xarajati. API /purchases/:id/landed (+ /preview), /landed/:id/cancel; /purchases da landed.
   Veb: Kirim → kun tanlash, "+ Xarajat" (modules/shop/Landed.tsx).
37. Soatlik klub (059, modul timeclub): tc_stations (soatlik narx), tc_items (bar), tc_sessions (bitta joyda bitta ochiq — station_busy, narx boshida qotadi,
   planned_min — taymer ogohlantirishi), tc_pay (daqiqa yuqoriga, 100 so'mga yuqoriga; chegirma — timeclub.manage), bekor: kassir 5 daqiqagacha va barsiz. Veb #/klub.
   Avtoturargoh (060, modul parking): pk_settings (joylar, bepul daqiqa, soatlik, sutkalik chegara, abonent), pk_entries (car_inside, parking_full), pk_fee, pk_bill, pk_exit,
   pk_subs (uzaytirish — amaldagisi tugagach; abonent bepul chiqadi). Veb #/turargoh. Bog'cha (061, modul kindergarten): kg_groups (tarbiyachi, narx, meal_refund, sig'im — kg_group_full),
   kg_children, kg_generate(oy), kg_attendance (31 kun; kelmagan kunga refund), kg_balance = hisoblangan − refund − to'langan, kg_pay. Tarbiyachi (kindergarten.teach, rol teacher) — faqat o'z
   guruhi, pulsiz (API groupGuard); kassir kindergarten.pay. Veb #/bogcha. Uchala tushum 9030 (061 acc_auto_lines). Demo: `klub`, `parkovka`, `bogcha`.
38. Avtoservis (062, modul autoservice): as_cars (davlat raqami — buyurtmada topiladi yoki yaratiladi, ta'mirlar tarixi), as_orders, as_lines (ish yoki qism; qism ombordan —
   stock_moves 'avtoservis', o'chirilsa/bekor bo'lsa qaytadi), received ↔ repair → ready → issued (to'liq to'lovsiz faqat force, manage), as_set_mechanic, ulush % (sozlama autoservice_pct, 40),
   next_service_on — keyingi xizmat ro'yxati. Rol master — autoservice.work, kassir — .desk. Provodka: to'lov 9030, qism 9120/2910. Veb #/avtoservis. Buyurtma sexi (063, modul atelier): at_customers
   (o'lchovlar jsonb, birlashadi), at_orders new → work → fitting → ready → issued / cancelled, avans, at_costs (material, 9130), foyda. Veb #/atelye. Suv yetkazish (064, modul water):
   wd_settings (narx, interval), wd_clients (o'z narxi), wd_orders new → way → done / cancelled, yetkazishda idish va naqd, wd_bottles, wd_debt, vaqti kelganlar, kuryer puli (wd_handover), kuryer —
   o'z buyurtmalari. To'lov 9030. Veb #/suv. Idish manfiy bo'lmaydi (065: bottles_start — oldindan turgani, wd_bottles_too_many). Demo: `sto`, `atelye`, `suv`.

## Agentlar (tools/agentlar)

- Ekranda ko'rinadigan agentlar (Playwright + Chrome): lex.uz / buxgalter.uz / soliq.uz'dan soliq imtiyozlari → jadval → Excel.
  pnpm workspace'ga kirmaydi: `cd tools/agentlar && npm install && npm start` (`npm run sinov` — internetsiz). Yo'riqnoma: `docs/AGENTLAR.md`.
  Claude ixtiyoriy (`ANTHROPIC_API_KEY`). Bulut sessiyasidan lex.uz/soliq.uz/buxgalter.uz yopiq — saytlarni egasi sinaydi.

## Keyingi ishlar (egasi kelishgan tartib)

1. Egasi demo'ni o'z kompyuterida sinaydi (Docker Desktop, Windows). Muammo: ZIP ichida ichma-ich papka bo'lishi mumkin —
   `docker-compose.demo.yml` turgan papkada ishga tushirish kerak. Xatolarni skrinshot bilan yuboradi — tuzatish.
2. Server o'rnatish: TAYYORLANGAN — `deploy/` (docker-compose.prod.yml: postgres, redis, migrate, api, worker, Caddy — https
   avtomatik; install.sh — Docker, tasodifiy sirlar deploy/.env ga, faervol, kunlik zaxira cron; update.sh — zaxira + yangilash;
   backup.sh / restore.sh). Rollar parollari deploy/db-passwords.sh (initdb). Qo'llanma: docs/SERVER_ORNATISH.md. Mahalliy sinovdan
   o'tgan (DOMAIN=localhost, 8443): migratsiya, https, ro'yxatdan o'tish, Secure cookie, zaxira va tiklash. Egasidan: VPS, domen.
3. Kalitlar (keyin): Payme, Click, Google service account (Sheets), Telegram bot tokeni — ulash va sinash.

## Buyruqlar

```bash
pnpm install
pnpm --filter @biznes/schemas build
PGPASSWORD=postgres bash db/tests/run.sh       # baza testlari
pnpm -r typecheck
pnpm --filter @biznes/api test
pnpm --filter @biznes/web test                  # vitest
pnpm -r build
pnpm demo                                       # demo do'kon (kod "demo", egasi +998900000001 / 1111)
docker compose -f docker-compose.demo.yml up --build   # hammasi bitta buyruqda → http://localhost:5173
```

## CI va dizaynni tekshirish

- `.github/workflows/ci.yml`: `test` (db, typecheck, API, vitest, build, demo seed, Playwright e2e, skrinshotlar, audit)
  va `demo-docker`. E2E qurilma — Pixel 7 (telefon); matn/rol nomlarini o'zgartirsangiz `e2e/tests/*.spec.ts` ni tekshiring.
- Skrinshotlar (`e2e/tests/screens.spec.ts`, SCREENS=1) CI'da `ci-screens` tarmog'iga yuklanadi:
  `git clone -b ci-screens <repo> shots` — telefon (390px) va kompyuter (1440px) ko'rinishlari. Dizayn o'zgarsa —
  skrinshotni ko'rib tekshiring, keyin egasiga yuboring.
- CI serveri UTC'da: skrinshotlardagi vaqtlar Toshkentdan 5 soat orqada — bu xato emas.

## Eslatmalar

- Migratsiyalar faqat oldinga (yangi `012_*.sql`), funksiyalar oxirida REVOKE/GRANT (AGENTS.md 5-qoida).
- API faqat `app_user`; to'lov va admin — `app_system` (`deps.sysDb`).
- pg: INT8/NUMERIC → Number, DATE → satr. Bitta client'da parallel so'rov yo'q — `inSeq()` ishlating.
- Kompozit PK jadvalda `GROUP BY` — barcha ustunlar yoki `tenant_id, id`.
- Web: hash-marshrut, `#/bo'lim?param=...` (masalan `#/crm?contact=<id>`, `#/tovarlar?low=1`, `#/xodimlar?tab=grid`).
