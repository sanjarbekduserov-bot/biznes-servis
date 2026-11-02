// Backend va frontend uchun umumiy sxemalar (TZ 2.0, 4.1: bir xil validatsiya ikki tomonda).
import { z } from 'zod';

export const Phone = z.string().regex(/^\+998\d{9}$/, "Telefon +998XXXXXXXXX ko'rinishida bo'lsin");
export const Pin = z.string().regex(/^\d{4,6}$/, "PIN 4–6 ta raqam");
export const Slug = z.string().regex(/^[a-z0-9-]{3,40}$/, "Do'kon kodi: kichik lotin harflari, raqam, '-'");
export const Uuid = z.string().uuid();
export const Money = z.number().int().nonnegative().max(1_000_000_000_000);
export const Qty = z.number().positive().max(1_000_000);
export const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
// Query bayrog'i: ?x=1 / ?x=true → true; yo'q yoki 0/false → false (z.coerce.boolean "0" ni true qiladi)
export const Flag = z.enum(['0', '1', 'true', 'false']).optional().transform((v) => v === '1' || v === 'true');

export const PaymentType = z.enum(['naqd', 'karta', 'click_payme', 'nasiya']);
export type PaymentType = z.infer<typeof PaymentType>;
export const Unit = z.enum(['dona', 'kg', 'litr', 'metr', 'quti']);
export const Role = z.enum(['owner', 'manager', 'cashier', 'crm_manager', 'staff', 'waiter', 'cook', 'master', 'agent', 'teacher', 'foreman', 'bookkeeper', 'accountant', 'receptionist', 'doctor', 'courier', 'driver', 'technician']);
export const ROLE_LABELS: Record<z.infer<typeof Role>, string> = {
  owner: 'Egasi', manager: 'Boshqaruvchi', cashier: 'Kassir', crm_manager: 'Menejer', staff: 'Xodim', waiter: 'Ofitsiant', cook: 'Oshpaz', master: 'Usta', agent: 'Savdo agenti', teacher: "O'qituvchi", foreman: 'Prorab', bookkeeper: 'Buxgalter', accountant: 'Hisobchi', receptionist: 'Administrator (qabul)', doctor: 'Shifokor', courier: 'Kuryer', driver: 'Haydovchi', technician: 'Texnik usta',
};

// ---- modullar reestri (ERPNext "Domain" lari kabi): API, veb va super-admin shu ro'yxatdan oladi
export const MODULE_IDS = ['shop', 'staff', 'crm', 'restaurant', 'services', 'wholesale', 'pharmacy', 'production', 'education', 'projects', 'bookkeeping', 'accounting', 'membership', 'hotel', 'clinic', 'rental', 'delivery', 'warranty', 'fleet', 'events', 'travel', 'maintenance', 'installment', 'pawn', 'farm', 'carwash', 'hoa', 'laundry', 'timeclub', 'parking', 'kindergarten', 'autoservice', 'atelier', 'water'] as const;
export const ModuleId = z.enum(MODULE_IDS);
export type ModuleId = z.infer<typeof ModuleId>;
export const MODULES: Record<ModuleId, { name: string; about: string }> = {
  shop: { name: "Do'kon", about: 'kassa, ombor, kirim, nasiya, hisobotlar' },
  staff: { name: 'Xodimlar', about: 'davomat, oylik' },
  crm: { name: 'CRM', about: 'buyurtmalar doskasi, mijozlar' },
  restaurant: { name: 'Restoran', about: 'zal va stollar, oshxona, retsept, xizmat haqi' },
  services: { name: "Xizmat ko'rsatish", about: 'navbat/bron, ish buyurtmasi, ustalar va ularning ulushi' },
  wholesale: { name: 'Ulgurji savdo', about: 'narx turlari, qarz limiti, buyurtma → yetkazish, savdo agentlari' },
  pharmacy: { name: 'Dorixona', about: "dori ma'lumoti, analoglar, retseptli dori va jurnal, muddati o'tganlar" },
  production: { name: 'Ishlab chiqarish', about: 'texnologik karta, ishlab chiqarish buyurtmasi, xom ashyo sarfi, tannarx' },
  education: { name: "O'quv markazi", about: "guruhlar, o'quvchilar, davomat jurnali, oylik to'lov va qarzdorlar" },
  projects: { name: 'Loyihalar', about: "obyektlar, vazifalar, xarajatlar (ombordan material), mijoz to'lovlari, foyda" },
  bookkeeping: { name: 'Buxgalteriya firmasi', about: "mijoz korxonalar, hisobot kalendari va muddatlar, buxgalterlar, abonent to'lovi" },
  hotel: { name: 'Mehmonxona', about: "xonalar, bronlar, bandlik taxtasi, joylashish va chiqish, to'lovlar" },
  clinic: { name: 'Klinika', about: "bemorlar, shifokorga navbat, qabul yozuvi (tashxis, retsept), to'lovlar" },
  rental: { name: 'Ijara', about: "obyektlar, ijarachilar, shartnomalar, oylik hisob, to'lov va qarzlar" },
  delivery: { name: 'Yetkazib berish', about: "buyurtmalar, hududlar va narxlar, kuryerlar, yo'lda / yetkazildi, kuryer puli va topshirish" },
  warranty: { name: 'IMEI va kafolat', about: 'seriya raqami (IMEI) bilan sotish, kafolat muddati, kafolat murojaatlari va almashtirish' },
  fleet: { name: 'Transport', about: "mashinalar, haydovchilar, reyslar, yoqilg'i va ta'mir xarajatlari, mashina foydasi, mijoz qarzi" },
  events: { name: "To'yxona va tadbirlar", about: "zallar, menyular, bron kalendari (kunduzi / kechqurun), mehmonlar soni, avans va to'lovlar" },
  travel: { name: 'Turizm agentligi', about: "turlar, joylar soni, turistlar broni (pasport), to'lov va qarz, tur foydasi" },
  maintenance: { name: 'Texnik xizmat', about: "mijozlar, xizmat shartnomalari, tashriflar rejasi (har N oyda), usta hisoboti, to'lov va qarz" },
  installment: { name: "Muddatli to'lov", about: "bo'lib to'lashga savdo: ustama, boshlang'ich to'lov, oylik jadval, kechikkanlar, kafil" },
  pawn: { name: 'Lombard', about: "garov evaziga qarz: baholash, oylik foiz, muddat uzaytirish, qaytarib olish, muddati o'tganini sotish" },
  farm: { name: "Fermer xo'jaligi", about: "dalalar, ekin mavsumlari, xarajatlar, hosil, sotuv, gektaridan hosil va tannarx" },
  carwash: { name: 'Avtoyuvish', about: "boks navbati, xizmatlar, mashina raqami bo'yicha tarix, yuvuvchi ulushi, kunlik tushum" },
  hoa: { name: 'Uy-joy shirkati (TSJ)', about: "xonadonlar, tariflar (m², xonadon, kishi), oylik hisob, qarzdorlar, shirkat xarajatlari" },
  autoservice: { name: 'Avtoservis', about: "mashina kartasi va ta'mirlar tarixi, ish buyurtmasi, ehtiyot qism ombordan, mexanik ulushi, keyingi xizmat eslatmasi" },
  atelier: { name: 'Buyurtma sexi', about: "tikuvchilik, mebel: mijoz o'lchovlari, bosqichlar, avans, topshirish kuni, material xarajati va foyda" },
  water: { name: 'Suv yetkazish', about: "mijozlar, buyurtma va kuryer, idish hisobi, qarz, vaqti kelganlar, kuryer puli" },
  timeclub: { name: 'Soatlik klub', about: "PlayStation, bilyard, kompyuter, sauna: taymer, daqiqa bo'yicha hisob, bar" },
  parking: { name: 'Avtoturargoh', about: "kirish-chiqish, bepul vaqt, soatlik va sutkalik narx, abonentlar, bo'sh joylar" },
  kindergarten: { name: "Bog'cha", about: "guruhlar, bolalar, kunlik davomat, oylik to'lov, kelmagan kunga ovqat puli qaytimi, qarzdorlar" },
  laundry: { name: 'Kir yuvish va ximchistka', about: "narxlar (dona, m², kg), qabul chiptasi, tayyor bo'lish kuni, berish, olib ketilmaganlar" },
  membership: { name: "A'zolik va abonementlar", about: "tariflar, a'zolar, abonement sotish, kirishda tashrif, muddati tugaganlar" },
  accounting: { name: 'Moliya-buxgalteriya', about: "hisoblar rejasi, provodkalar (amallardan avtomatik), oborot-saldo, balans, foyda-zarar" },
};
// Boshlang'ich yo'riqnoma (057): soha moduliga qarab qadamlar. key — bazadagi onboarding_status() kaliti (bajarilgani ma'lumotdan aniqlanadi),
// path — o'tiladigan bo'lim. optional — foydali, lekin "tayyor" hisobiga kirmaydi.
export interface OnboardingStep { key: string; title: string; hint: string; path: string; optional?: boolean }
export const ONBOARDING: Partial<Record<ModuleId, OnboardingStep[]>> = {
  shop: [
    { key: 'products', title: "Tovarlarni qo'shing", hint: "Bittalab yoki Sozlamalar → «Eski fayldan yuklash» orqali hammasini birdan.", path: '#/tovarlar' },
    { key: 'sales', title: 'Birinchi sotuvni qiling', hint: "Kassada tovarni tanlang yoki shtrix-kodni skanerlang, to'lov turini belgilab soting.", path: '#/kassa' },
    { key: 'purchases', title: 'Kirim qiling', hint: "Ta'minotchidan kelgan tovarni yozing — qoldiq va tannarx o'zi hisoblanadi.", path: '#/kirim', optional: true },
    { key: 'currency_rates', title: 'Dollar kursini kiriting', hint: "Tovarni dollarda olsangiz: kurs o'zgarganda narxlar o'zi yangilanadi.", path: '#/tovarlar', optional: true },
    { key: 'pay_card', title: "To'lov kartasini yozing", hint: "Qarz eslatmasida mijozga karta raqamingiz ko'rinadi.", path: '#/sozlamalar', optional: true },
  ],
  staff: [{ key: 'employees', title: "Xodimlarni qo'shing", hint: 'Maoshi va ish vaqti bilan — davomat va oylik shundan hisoblanadi.', path: '#/xodimlar', optional: true }],
  crm: [{ key: 'crm_contacts', title: "Birinchi mijozni qo'shing", hint: "Mijozlar va buyurtmalar doskasi bir joyda.", path: '#/crm', optional: true }],
  restaurant: [
    { key: 'rest_tables', title: "Zal va stollarni qo'shing", hint: 'Ofitsiant buyurtmani stol bo\'yicha oladi.', path: '#/zal' },
    { key: 'recipe_items', title: 'Taomlarga retsept yozing', hint: "Tovar oynasida: sotilganda masalliq ombordan o'zi chiqadi.", path: '#/tovarlar', optional: true },
  ],
  services: [
    { key: 'svc_masters', title: "Ustalarni qo'shing", hint: 'Ulushi bilan — daromad hisoboti shundan chiqadi.', path: '#/xizmat' },
    { key: 'svc_orders', title: 'Birinchi navbat yoki buyurtma', hint: "Mijozni usta va vaqtga yozing.", path: '#/xizmat' },
  ],
  wholesale: [
    { key: 'price_lists', title: 'Narx turlarini yarating', hint: 'Masalan: ulgurji, diler. Mijozga biriktiriladi.', path: '#/ulgurji' },
    { key: 'ws_orders', title: 'Birinchi buyurtma', hint: "Buyurtma → yig'ish → yetkazish.", path: '#/ulgurji', optional: true },
  ],
  production: [
    { key: 'prod_bom_items', title: 'Texnologik karta tuzing', hint: '1 dona mahsulotga qancha xom ashyo ketadi.', path: '#/ishlab-chiqarish' },
    { key: 'prod_orders', title: 'Birinchi ishlab chiqarish buyurtmasi', hint: "Bajarilganda xom ashyo chiqadi, mahsulot kiradi, tannarx hisoblanadi.", path: '#/ishlab-chiqarish' },
  ],
  education: [
    { key: 'edu_groups', title: 'Guruh oching', hint: "O'qituvchi, kunlar va oylik narx bilan.", path: '#/guruhlar' },
    { key: 'edu_students', title: "O'quvchilarni qo'shing", hint: "Guruhga yozing — to'lov va qarz o'zi hisoblanadi.", path: '#/oquvchilar' },
  ],
  projects: [{ key: 'proj_projects', title: 'Birinchi loyihani oching', hint: 'Shartnoma, byudjet va muddat bilan.', path: '#/loyihalar' }],
  bookkeeping: [{ key: 'bk_clients', title: "Mijoz korxonani qo'shing", hint: "Soliq rejimiga qarab hisobot kalendari o'zi tuziladi.", path: '#/korxonalar' }],
  membership: [
    { key: 'ms_plans', title: 'Tariflarni yarating', hint: 'Masalan: 1 oy, 3 oy, 12 tashrif.', path: '#/azolar' },
    { key: 'ms_members', title: "A'zolarni qo'shing", hint: 'Karta kodi bilan — kirishda skaner qilinadi.', path: '#/azolar' },
  ],
  hotel: [
    { key: 'hb_rooms', title: "Xonalarni qo'shing", hint: 'Turi va narxi bilan.', path: '#/mehmonxona' },
    { key: 'hb_bookings', title: 'Birinchi bron', hint: 'Bandlik taxtasida ko\'rinadi.', path: '#/mehmonxona' },
  ],
  clinic: [
    { key: 'cl_services', title: "Xizmatlarni qo'shing", hint: "Qabul turlari va narxlari.", path: '#/navbat' },
    { key: 'cl_patients', title: "Bemorlarni qo'shing", hint: "Tibbiy yozuvlar bemor kartasida saqlanadi.", path: '#/bemorlar' },
    { key: 'cl_appointments', title: 'Birinchi navbat', hint: 'Shifokor va vaqtni tanlang.', path: '#/navbat', optional: true },
  ],
  rental: [
    { key: 'rt_units', title: "Obyektlarni qo'shing", hint: "Do'kon, ofis, xonadon.", path: '#/ijara' },
    { key: 'rt_leases', title: 'Shartnoma tuzing', hint: "Oylik hisob o'zi yoziladi, qarzdorlar ko'rinadi.", path: '#/ijara' },
  ],
  delivery: [
    { key: 'dl_zones', title: 'Hududlarni kiriting', hint: 'Yetkazish narxi va kuryer haqi bilan.', path: '#/yetkazish' },
    { key: 'dl_orders', title: 'Birinchi buyurtma', hint: "Kuryerga biriktiring — puli hisoblanib boradi.", path: '#/yetkazish', optional: true },
  ],
  warranty: [{ key: 'sn_units', title: 'IMEI bilan kirim qiling', hint: "Qaysi telefon kimga sotilgani va kafolati ko'rinadi.", path: '#/imei', optional: true }],
  fleet: [
    { key: 'fl_vehicles', title: "Mashinalarni qo'shing", hint: 'Davlat raqami va haydovchisi bilan.', path: '#/transport' },
    { key: 'fl_trips', title: 'Birinchi reys', hint: "Xarajat va to'lovlardan mashina foydasi chiqadi.", path: '#/transport' },
  ],
  events: [
    { key: 'ev_halls', title: "Zallarni qo'shing", hint: "Sig'imi va narxi bilan.", path: '#/toyxona' },
    { key: 'ev_menus', title: 'Menyularni yarating', hint: 'Kishi boshiga narx.', path: '#/toyxona' },
    { key: 'ev_bookings', title: 'Birinchi bron', hint: "Kalendarda ko'rinadi, avansni yozing.", path: '#/toyxona', optional: true },
  ],
  travel: [
    { key: 'tr_tours', title: 'Tur yarating', hint: 'Sana, joylar soni, narx va tannarx.', path: '#/turlar' },
    { key: 'tr_bookings', title: 'Birinchi turist', hint: 'Pasport va to\'lov bilan.', path: '#/turlar', optional: true },
  ],
  maintenance: [
    { key: 'mt_clients', title: "Mijozlarni qo'shing", hint: 'Xizmat ko\'rsatiladigan korxonalar.', path: '#/servis' },
    { key: 'mt_contracts', title: 'Shartnoma tuzing', hint: "Tashriflar rejasi o'zi yaratiladi.", path: '#/servis' },
  ],
  installment: [{ key: 'in_contracts', title: 'Birinchi shartnoma', hint: "Ustama va muddat bilan — oylik jadval o'zi tuziladi.", path: '#/muddatli' }],
  pawn: [{ key: 'pw_loans', title: 'Birinchi garov', hint: 'Baho, qarz va foiz bilan.', path: '#/lombard' }],
  farm: [
    { key: 'fm_fields', title: "Dalalarni qo'shing", hint: 'Maydoni (ga) bilan.', path: '#/fermer' },
    { key: 'fm_seasons', title: 'Mavsum oching', hint: 'Ekin va yil; xarajat, hosil va sotuvni shu mavsumga yozasiz.', path: '#/fermer' },
  ],
  carwash: [
    { key: 'cw_boxes', title: "Bokslarni qo'shing", hint: 'Nechta mashina bir vaqtda yuviladi.', path: '#/moyka' },
    { key: 'cw_services', title: 'Xizmat narxlarini kiriting', hint: 'Kuzov, kompleks, salon.', path: '#/moyka' },
    { key: 'cw_orders', title: 'Birinchi mashina', hint: 'Davlat raqamini yozing — mashina kartasi o\'zi ochiladi.', path: '#/moyka', optional: true },
  ],
  hoa: [
    { key: 'hoa_units', title: "Xonadonlarni qo'shing", hint: 'Maydoni va yashovchilar soni bilan.', path: '#/tsj' },
    { key: 'hoa_tariffs', title: 'Tariflarni kiriting', hint: "Oylik badal shundan hisoblanadi.", path: '#/tsj' },
  ],
  autoservice: [
    { key: 'as_orders', title: 'Birinchi mashinani qabul qiling', hint: "Davlat raqamini yozing — mashina kartasi o'zi ochiladi, keyingi safar tarixi ko'rinadi.", path: '#/avtoservis' },
    { key: 'products', title: "Ehtiyot qismlarni qo'shing", hint: "Tovarlarda: buyurtmaga qo'shilganda ombordan o'zi chiqadi.", path: '#/tovarlar', optional: true },
  ],
  atelier: [{ key: 'at_orders', title: 'Birinchi buyurtmani oling', hint: "Mijoz, o'lchovlar, narx, avans va topshirish kuni.", path: '#/atelye' }],
  water: [
    { key: 'wd_clients', title: "Mijozlarni qo'shing", hint: 'Telefon va manzil bilan; narxi umumiydan farq qilsa, alohida yoziladi.', path: '#/suv' },
    { key: 'wd_orders', title: 'Birinchi buyurtma', hint: 'Kuryerga bering; yetkazilganda idish va naqd yoziladi.', path: '#/suv' },
  ],
  timeclub: [
    { key: 'tc_stations', title: "Joylarni qo'shing", hint: 'PlayStation, bilyard stoli, kompyuter, sauna — soatlik narxi bilan.', path: '#/klub' },
    { key: 'tc_sessions', title: 'Birinchi seansni boshlang', hint: "Joyni bosing — taymer ishga tushadi, to'xtatganda summa o'zi chiqadi.", path: '#/klub' },
  ],
  parking: [
    { key: 'pk_settings', title: 'Tarifni kiriting', hint: 'Joylar soni, bepul vaqt, soatlik va sutkalik narx.', path: '#/turargoh' },
    { key: 'pk_entries', title: 'Birinchi mashina', hint: 'Davlat raqamini yozing — chiqishda narx o\'zi hisoblanadi.', path: '#/turargoh' },
  ],
  kindergarten: [
    { key: 'kg_groups', title: 'Guruhlarni oching', hint: 'Tarbiyachi, oylik narx, sig\'im va kunlik ovqat puli bilan.', path: '#/bogcha' },
    { key: 'kg_children', title: "Bolalarni qo'shing", hint: "Ota-ona telefoni bilan; oylik hisob va qarz o'zi yuritiladi.", path: '#/bogcha' },
  ],
  laundry: [
    { key: 'ld_prices', title: 'Narxlarni kiriting', hint: 'Dona, m² yoki kg bo\'yicha.', path: '#/kiryuvish' },
    { key: 'ld_orders', title: 'Birinchi qabul', hint: 'Chipta raqami va tayyor bo\'lish kuni o\'zi chiqadi.', path: '#/kiryuvish', optional: true },
  ],
  accounting: [
    { key: 'acc_entries', title: "Boshlang'ich qoldiqlarni kiriting", hint: "Provodkalar jurnalida; sotuv va kirim provodkalari o'zi yoziladi.", path: '#/jurnal', optional: true },
    { key: 'fa_assets', title: "Asosiy vositalarni qo'shing", hint: "Eskirish har oy o'zi hisoblanadi.", path: '#/vositalar', optional: true },
  ],
};
// Har qanday do'konga
export const ONBOARDING_COMMON: OnboardingStep[] = [
  { key: 'users_more', title: "Xodimlarga kirish bering", hint: 'Sozlamalar → Foydalanuvchilar: kassir, boshqaruvchi — har biri o\'z PIN kodi bilan.', path: '#/sozlamalar', optional: true },
  { key: 'telegram_chats', title: 'Telegram hisobotni ulang', hint: 'Har kuni kechqurun savdo hisoboti va qarzdorlar telefoningizga keladi.', path: '#/sozlamalar', optional: true },
];
// Do'kon modullari uchun qadamlar: modul tartibida, oxirida umumiylari
export function onboardingSteps(modules: readonly string[]): (OnboardingStep & { module: string })[] {
  const out: (OnboardingStep & { module: string })[] = [];
  const ids = MODULE_IDS.filter((m) => modules.includes(m));
  for (const m of ids) for (const st of ONBOARDING[m] ?? []) out.push({ ...st, module: MODULES[m].name });
  for (const st of ONBOARDING_COMMON) out.push({ ...st, module: 'Umumiy' });
  return out;
}
// Soha shabloni: yangi do'kon yaratilganda soha tanlanadi — modullar avtomatik
export const INDUSTRIES = {
  shop: { name: "Do'kon, minimarket", modules: ['shop', 'staff', 'crm'] },
  restaurant: { name: 'Restoran, kafe', modules: ['shop', 'restaurant', 'staff'] },
  wholesale: { name: 'Ulgurji savdo, distribyutor', modules: ['shop', 'wholesale', 'crm', 'staff'] },
  services: { name: "Xizmat ko'rsatish: salon, ustaxona", modules: ['shop', 'services', 'crm', 'staff'] },
  pharmacy: { name: 'Dorixona', modules: ['shop', 'pharmacy', 'staff'] },
  production: { name: 'Ishlab chiqarish: nonvoyxona, sex', modules: ['shop', 'production', 'staff'] },
  education: { name: "O'quv markazi, kurslar", modules: ['shop', 'education', 'staff'] },
  projects: { name: "Qurilish, ta'mirlash, loyihalar", modules: ['shop', 'projects', 'staff'] },
  bookkeeping: { name: 'Buxgalteriya firmasi (autsorsing)', modules: ['bookkeeping', 'staff'] },
  membership: { name: 'Sport zali, klub, basseyn', modules: ['membership', 'shop', 'staff', 'crm'] },
  hotel: { name: 'Mehmonxona, hostel', modules: ['hotel', 'shop', 'staff'] },
  clinic: { name: 'Klinika, stomatologiya', modules: ['clinic', 'staff', 'crm'] },
  rental: { name: 'Ijara: savdo markazi, ofislar', modules: ['rental', 'staff', 'accounting'] },
  delivery: { name: "Yetkazib berish xizmati, onlayn do'kon", modules: ['delivery', 'shop', 'staff', 'crm'] },
  warranty: { name: "Telefon va maishiy texnika do'koni", modules: ['shop', 'warranty', 'staff', 'crm'] },
  fleet: { name: 'Yuk tashish, transport kompaniyasi', modules: ['fleet', 'staff', 'accounting'] },
  events: { name: "To'yxona, banket zali", modules: ['events', 'staff', 'crm', 'accounting'] },
  travel: { name: 'Turizm agentligi', modules: ['travel', 'staff', 'crm', 'accounting'] },
  maintenance: { name: 'Servis: konditsioner, lift, qozon', modules: ['maintenance', 'shop', 'staff', 'crm'] },
  installment: { name: "Maishiy texnika, mebel (bo'lib to'lash)", modules: ['shop', 'installment', 'staff', 'crm', 'accounting'] },
  pawn: { name: 'Lombard', modules: ['pawn', 'staff', 'accounting'] },
  farm: { name: "Fermer xo'jaligi", modules: ['farm', 'staff', 'accounting'] },
  carwash: { name: 'Avtoyuvish (moyka)', modules: ['carwash', 'shop', 'staff'] },
  hoa: { name: 'Uy-joy shirkati (TSJ)', modules: ['hoa', 'staff', 'accounting'] },
  laundry: { name: 'Kir yuvish, ximchistka, gilam yuvish', modules: ['laundry', 'staff', 'crm'] },
  autoservice: { name: 'Avtoservis (STO), ustaxona', modules: ['autoservice', 'shop', 'staff'] },
  atelier: { name: 'Atelye, tikuvchilik, mebel buyurtmasi', modules: ['atelier', 'staff'] },
  water: { name: 'Suv yetkazib berish', modules: ['water', 'staff'] },
  timeclub: { name: 'PlayStation, bilyard, kompyuter klubi, sauna', modules: ['timeclub', 'staff'] },
  parking: { name: 'Avtoturargoh (parkovka)', modules: ['parking', 'staff'] },
  kindergarten: { name: "Xususiy bog'cha", modules: ['kindergarten', 'staff'] },
} as const satisfies Record<string, { name: string; modules: readonly ModuleId[] }>;
export type IndustryId = keyof typeof INDUSTRIES;
export type Role = z.infer<typeof Role>;

// ---- kirish
export const PinLogin = z.object({
  tenant: Slug,
  phone: Phone,
  pin: Pin,
  device_id: Uuid.optional(),
  device_name: z.string().max(80).optional(),
});
export type PinLogin = z.infer<typeof PinLogin>;

export const GoogleLogin = z.object({ id_token: z.string().min(20).max(4096) });

export const AuthResult = z.object({
  access_token: z.string(),
  expires_in: z.number(),
  user: z.object({ id: Uuid, name: z.string(), role: Role, tenant_id: Uuid, permissions: z.array(z.string()) }),
});
export type AuthResult = z.infer<typeof AuthResult>;

// ---- tovar
// Qadoq (014): "1 quti = 12 dona"; pack_size 0 — qadoq yo'q. Qadoq shtrix-kodi pack_size dona qo'shadi.
const PackFields = {
  pack_unit: z.string().trim().max(20).optional(),
  pack_size: z.number().min(0).max(100000).optional(),
  pack_barcode: z.union([z.string().regex(/^[0-9A-Za-z-]{4,64}$/), z.literal('')]).optional(),
};
export const ProductCreate = z.object({
  code: z.string().trim().min(1).max(40),
  name: z.string().trim().min(1).max(200),
  category: z.string().max(80).default(''),
  unit: Unit.default('dona'),
  buy_price: Money.default(0),
  sell_price: Money,
  min_stock: z.number().nonnegative().default(0),
  initial_stock: z.number().nonnegative().default(0),
  barcodes: z.array(z.string().regex(/^[0-9A-Za-z-]{4,64}$/)).max(20).default([]),
}).extend(PackFields);
export type ProductCreate = z.infer<typeof ProductCreate>;

export const Product = z.object({
  id: Uuid, code: z.string(), name: z.string(), category: z.string(), unit: Unit,
  buy_price: z.number(), sell_price: z.number(), min_stock: z.number(), stock: z.number(),
  barcodes: z.array(z.string()),
  last_buy_price: z.number().optional(), pack_unit: z.string().optional(), pack_size: z.number().optional(),
  pack_barcode: z.string().nullable().optional(),
  scanned_pack: z.boolean().optional(),     // qadoq shtrix-kodi skanerlandi
  track_stock: z.boolean().optional(),      // false — qoldig'i yuritilmaydi (taom, xizmat)
  has_recipe: z.boolean().optional(),       // retseptli taom: sotilganda masalliqlar ayiriladi
  duration_min: z.number().optional(),      // xizmat davomiyligi (navbat uchun)
  inn: z.string().optional(), manufacturer: z.string().optional(), dosage_form: z.string().optional(),
  rx: z.boolean().optional(),               // dorixona: retsept bilan beriladi
  has_variants: z.boolean().optional(),     // 052: shablon (o'zi sotilmaydi) — variantlari sotiladi
  variant_of: z.string().nullable().optional(),
  attrs: z.record(z.string(), z.string()).optional(),   // variant belgilari: {Rang: "Qora", O'lcham: "41"}
  usd_price: z.number().nullable().optional(),          // dollarda narx — kurs o'zgarsa so'mdagisi yangilanadi
});
export type Product = z.infer<typeof Product>;

// ---- sotuv
export const CustomerRef = z.union([
  z.object({ id: Uuid }),
  z.object({ name: z.string().trim().min(1).max(120), phone: Phone.optional() }),
]);

export const SaleCreate = z.object({
  payment_type: PaymentType,
  items: z.array(z.object({ product_id: Uuid, qty: Qty })).min(1).max(200),
  customer: CustomerRef.optional(),
  due_date: IsoDate.optional(),
  offline_created_at: z.string().datetime({ offset: true }).optional(),
  discount: Money.optional(),                              // chegirma, so'mda
  service: Money.optional(),                               // xizmat haqi (restoran), so'mda
  price_list_id: Uuid.optional(),                          // narx turi (ulgurji); berilmasa — mijozniki
  bonus_use: Money.optional(),                              // bonus ball bilan to'lanadigan qism (mijoz kerak)
  promo: z.boolean().optional(),                            // aksiyalarni qo'llash (kassa); restoran/xizmat/ulgurji to'lovida yo'q
  usd: z.object({                                           // 053: naqd sotuvning dollar bilan to'langan qismi (qaytim so'mda)
    cash: z.number().positive().max(99_999), rate: z.number().positive().max(999_999),
  }).optional(),
  prescription: z.object({                                  // dorixona: retseptli dori uchun
    number: z.string().trim().min(1).max(40), doctor: z.string().trim().min(2).max(120),
    issued_on: IsoDate.optional(), patient: z.string().max(120).optional(),
  }).optional(),
}).refine((s) => s.payment_type !== 'nasiya' || !!s.customer, {
  message: 'Nasiya uchun mijoz kerak', path: ['customer'],
}).refine((s) => !s.usd || s.payment_type === 'naqd', {
  message: "Dollar faqat naqd to'lovda", path: ['usd'],
});
export type SaleCreate = z.infer<typeof SaleCreate>;

export const SaleResult = z.object({
  id: Uuid, total: z.number(), profit: z.number(), payment_type: PaymentType, discount: z.number().optional(),
  customer_id: Uuid.nullable(), due_date: z.string().nullable(), created_at: z.string(),
  replayed: z.boolean().optional(),
  promo_discount: z.number().optional(), bonus_used: z.number().optional(), bonus_earned: z.number().optional(),
  bonus_balance: z.number().nullable().optional(),
  usd_cash: z.number().optional(), usd_rate: z.number().optional(), usd_change: z.number().optional(),   // 053
});
export type SaleResult = z.infer<typeof SaleResult>;

export const SaleCancel = z.object({ reason: z.string().trim().min(2).max(300) });

// Qisman qaytarish: sotuvdagi ayrim tovarlar
export const SaleReturn = z.object({
  reason: z.string().trim().min(2).max(300),
  items: z.array(z.object({ product_id: Uuid, qty: Qty })).min(1).max(200),
});
export type SaleReturn = z.infer<typeof SaleReturn>;

// ---- kirim
export const PurchaseCreate = z.object({
  payment_type: PaymentType,
  supplier_id: Uuid.optional(),
  supplier: z.string().max(120).default(''),
  supplier_phone: Phone.optional(),
  due_date: IsoDate.optional(),
  items: z.array(z.object({ product_id: Uuid, qty: Qty, buy_price: Money, expiry_date: IsoDate.optional() })).min(1).max(500),
});
export type PurchaseCreate = z.infer<typeof PurchaseCreate>;

// ---- to'lov
export const PaymentCreate = z.object({
  customer_id: Uuid,
  amount: Money.refine((v) => v > 0, "Summa 0 dan katta bo'lsin"),
  method: z.enum(['naqd', 'karta', 'click_payme']),
  note: z.string().max(300).default(''),
});
export type PaymentCreate = z.infer<typeof PaymentCreate>;

// ---- hisobot
export const Dashboard = z.object({
  day: z.string(), revenue: z.number(), profit: z.number(), sales_count: z.number(),
  by_payment: z.record(z.string(), z.number()), low_stock: z.number(),
});
export type Dashboard = z.infer<typeof Dashboard>;

// ---- 2-bosqich: tovarni tahrirlash, inventarizatsiya
export const ProductUpdate = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  category: z.string().max(80).optional(),
  unit: Unit.optional(),
  buy_price: Money.optional(),
  sell_price: Money.optional(),
  min_stock: z.number().nonnegative().optional(),
  archived: z.boolean().optional(),
  ...PackFields,
}).refine((v) => Object.keys(v).length > 0, "Kamida bitta maydon o'zgarsin");
export type ProductUpdate = z.infer<typeof ProductUpdate>;

export const Barcode = z.string().regex(/^[0-9A-Za-z-]{4,64}$/);
export const StockAdjust = z.object({
  actual_stock: z.number().nonnegative().max(100_000_000),
  reason: z.string().trim().min(2).max(300),
});

// ---- yetkazib beruvchiga to'lov
export const SupplierPaymentCreate = z.object({
  supplier_id: Uuid,
  amount: Money.refine((v) => v > 0, "Summa 0 dan katta bo'lsin"),
  method: z.enum(['naqd', 'karta', 'click_payme']),
  note: z.string().max(300).default(''),
});

// ---- kassa smenasi va xarajatlar (013)
const Usd = z.number().min(0).max(9_999_999);
export const ShiftOpen = z.object({ opening_cash: Money, opening_usd: Usd.optional(), note: z.string().max(300).optional() });
export const ShiftClose = z.object({ closing_cash: Money, closing_usd: Usd.optional(), note: z.string().max(300).optional() });
export const ExpenseCategory = z.enum(['ijara', 'kommunal', 'maosh', 'transport', 'soliq', 'xojalik', 'boshqa']);
export type ExpenseCategory = z.infer<typeof ExpenseCategory>;
export const ExpenseCreate = z.object({
  category: ExpenseCategory,
  amount: Money.refine((v) => v > 0, "Summa 0 dan katta bo'lsin"),
  method: z.enum(['naqd', 'karta', 'click_payme']).default('naqd'),
  note: z.string().max(300).default(''),
  day: IsoDate.optional(),
});
export type ExpenseCreate = z.input<typeof ExpenseCreate>;

// ---- foydalanuvchilar
export const UserCreate = z.object({
  name: z.string().trim().min(1).max(120),
  phone: Phone,
  role: Role,
  pin: Pin,
});
export const UserUpdate = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  role: Role.optional(),
  status: z.enum(['active', 'disabled']).optional(),
  pin: Pin.optional(),
}).refine((v) => Object.keys(v).length > 0, "Kamida bitta maydon o'zgarsin");

// ---- sozlamalar
export const SettingsUpdate = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  timezone: z.string().max(60).optional(),
  nasiya_days: z.number().int().min(0).max(365).optional(),
  payable_days: z.number().int().min(0).max(365).optional(),
  report_hour: z.number().int().min(0).max(23).optional(),
  reminder_hour: z.number().int().min(0).max(23).optional(),
  work_days: z.number().int().min(1).max(31).optional(),     // oylik hisob: oydagi ish kunlari
  max_discount_pct: z.number().int().min(0).max(100).optional(), // kassir chegirmasi chegarasi, %
  service_pct: z.number().int().min(0).max(30).optional(),         // restoran xizmat haqi, %
  bonus_pct: z.number().int().min(0).max(50).optional(),           // bonus: sotuvdan necha % ball yig'iladi (0 — o'chiq)
  bonus_max_pct: z.number().int().min(0).max(100).optional(),      // bonus: chekning necha foizini ball bilan to'lash mumkin
  leave_days: z.number().int().min(0).max(60).optional(),           // yillik ta'til me'yori, kalendar kun
});

// ---- 3-bosqich: Xodimlar moduli
export const SalaryType = z.enum(['monthly', 'daily', 'hourly']);
export const HHMM = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Vaqt SS:DD ko\'rinishida');
export const EmployeeCreate = z.object({
  name: z.string().trim().min(1).max(120),
  phone: Phone.optional(),
  position: z.string().trim().max(80).optional(),
  user_id: Uuid.optional(),
  salary_type: SalaryType.default('monthly'),
  salary_amount: Money.default(0),
  work_start: HHMM.default('09:00'),
});
export type EmployeeCreate = z.input<typeof EmployeeCreate>;
export const EmployeeUpdate = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  phone: Phone.nullable().optional(),
  position: z.string().trim().max(80).optional(),
  user_id: Uuid.nullable().optional(),
  salary_type: SalaryType.optional(),
  salary_amount: Money.optional(),
  work_start: HHMM.optional(),
  status: z.enum(['active', 'fired']).optional(),
}).refine((v) => Object.keys(v).length > 0, "Kamida bitta maydon o'zgarsin");
export const AttendanceMark = z.object({
  action: z.enum(['in', 'out']),
  employee_id: Uuid.optional(),
  at: z.string().datetime({ offset: true }).optional(),   // oflayn navbatdan: qurilma vaqti
});
export type AttendanceMark = z.infer<typeof AttendanceMark>;
export const SalaryAdjustmentCreate = z.object({
  employee_id: Uuid,
  kind: z.enum(['advance', 'fine', 'bonus']),
  amount: Money.refine((v) => v > 0, "Summa 0 dan katta bo'lsin"),
  day: IsoDate.optional(),
  note: z.string().max(300).default(''),
});
export const SalaryPay = z.object({
  employee_id: Uuid,
  month: IsoDate,
  amount: Money.refine((v) => v > 0, "Summa 0 dan katta bo'lsin"),
  method: z.enum(['naqd', 'karta', 'click_payme']).default('naqd'),
});
export const PayrollRow = z.object({
  employee_id: Uuid, name: z.string(), position: z.string(), salary_type: SalaryType, salary_amount: z.number(),
  days: z.number(), hours: z.number(), late_days: z.number(),
  earned: z.number(), bonus: z.number(), fine: z.number(), advance: z.number(), paid: z.number(), to_pay: z.number(),
});
export type PayrollRow = z.infer<typeof PayrollRow>;

// ---- 3-bosqich: CRM moduli
export const CrmStage = z.enum(['new', 'contacted', 'proposal', 'won', 'lost']);
export type CrmStage = z.infer<typeof CrmStage>;
export const CrmContactSave = z.object({
  name: z.string().trim().min(1).max(120),
  phone: Phone.optional(),
  company: z.string().trim().max(120).optional(),
  source: z.string().trim().max(60).optional(),
  note: z.string().max(1000).optional(),
  owner_id: Uuid.optional(),
});
export const CrmContactUpdate = CrmContactSave.partial().extend({ phone: Phone.nullable().optional() })
  .refine((v) => Object.keys(v).length > 0, "Kamida bitta maydon o'zgarsin");
export const CrmOrderCreate = z.object({
  title: z.string().trim().min(1).max(200),
  amount: Money.default(0),
  stage: CrmStage.default('new'),
  contact_id: Uuid.optional(),
  contact: z.object({ name: z.string().trim().min(1).max(120), phone: Phone.optional() }).optional(),
  assignee_id: Uuid.optional(),
  due_date: IsoDate.optional(),
}).refine((v) => v.contact_id || v.contact, { message: 'Mijozni tanlang yoki yozing', path: ['contact'] });
export type CrmOrderCreate = z.input<typeof CrmOrderCreate>;
export const CrmOrderUpdate = z.object({
  version: z.number().int().positive(),
  stage: CrmStage.optional(),
  title: z.string().trim().min(1).max(200).optional(),
  amount: Money.optional(),
  assignee_id: Uuid.nullable().optional(),
  due_date: IsoDate.nullable().optional(),
  lost_reason: z.string().trim().max(300).optional(),
});
export type CrmOrderUpdate = z.infer<typeof CrmOrderUpdate>;
export const CrmPaymentCreate = z.object({
  amount: Money.refine((v) => v > 0, "Summa 0 dan katta bo'lsin"),
  method: z.enum(['naqd', 'karta', 'click_payme']).default('naqd'),
});
export const CrmActivityCreate = z.object({
  contact_id: Uuid.optional(),
  order_id: Uuid.optional(),
  kind: z.enum(['call', 'meeting', 'note', 'task']),
  text: z.string().trim().min(1).max(2000),
  due_at: z.string().datetime({ offset: true }).optional(),
}).refine((v) => v.contact_id || v.order_id, { message: 'Mijoz yoki buyurtma kerak', path: ['contact_id'] })
  .refine((v) => v.kind !== 'task' || v.due_at, { message: 'Vazifa uchun muddat kerak', path: ['due_at'] });
export type CrmActivityCreate = z.input<typeof CrmActivityCreate>;
export const CrmOrder = z.object({
  id: Uuid, contact_id: Uuid, contact: z.string(), phone: z.string().nullable(), title: z.string(), amount: z.number(),
  paid: z.number(), stage: CrmStage, assignee_id: Uuid.nullable(), assignee: z.string().nullable(),
  due_date: z.string().nullable(), version: z.number(), updated_at: z.string(),
});
export type CrmOrder = z.infer<typeof CrmOrder>;

// ---- admin
export const TenantCreate = z.object({
  slug: Slug,
  name: z.string().trim().min(1).max(120),
  plan: z.enum(['pilot', 'start', 'biznes', 'pro']).default('pilot'),
  modules: z.array(ModuleId).min(1).default(['shop']),
  industry: z.enum(Object.keys(INDUSTRIES) as [IndustryId, ...IndustryId[]]).optional(),
  subscription_until: IsoDate.optional(),
  owner: z.object({ name: z.string().trim().min(1).max(120), phone: Phone, pin: Pin }),
});
export type TenantCreate = z.infer<typeof TenantCreate>;

// ---- xato formati (TZ 3.5)
export const ApiError = z.object({ code: z.string(), message: z.string(), details: z.unknown().optional() });
export type ApiError = z.infer<typeof ApiError>;

// ---- restoran (015)
export const RecipeSet = z.object({
  track_stock: z.boolean().optional(),
  items: z.array(z.object({ ingredient_id: Uuid, qty: Qty })).max(50).optional(),
});
export const RestTableSave = z.object({
  name: z.string().trim().min(1).max(40).optional(),
  zone: z.string().trim().max(40).optional(),
  seats: z.number().int().min(1).max(100).optional(),
  sort: z.number().int().optional(),
  archived: z.boolean().optional(),
});
export const RestOrderOpen = z.object({ table_id: Uuid.optional(), guests: z.number().int().min(1).max(200).optional(), note: z.string().max(300).optional() });
export const RestOrderAdd = z.object({
  items: z.array(z.object({ product_id: Uuid, qty: z.number().positive().max(1000), note: z.string().max(200).optional() })).min(1).max(100),
});
export const RestItemStatus = z.object({ status: z.enum(['cooking', 'ready', 'served', 'cancelled']) });
export const RestOrderPay = z.object({
  payment_type: PaymentType,
  discount: Money.optional(),
  service: Money.optional(),
  customer: CustomerRef.optional(),
  due_date: IsoDate.optional(),
}).refine((v) => v.payment_type !== 'nasiya' || !!v.customer, { message: 'Nasiya uchun mijoz kerak', path: ['customer'] });

// ---- xizmat ko'rsatish (016)
export const SvcMasterSave = z.object({ user_id: Uuid, pct: z.number().int().min(0).max(100).optional(), active: z.boolean().optional() });
export const SvcOrderSave = z.object({
  kind: z.enum(['booking', 'repair']).optional(),
  customer: CustomerRef.optional(),
  master_id: Uuid.nullable().optional(),
  start_at: z.string().datetime({ offset: true }).optional(),
  item: z.string().max(200).optional(),
  problem: z.string().max(1000).optional(),
  note: z.string().max(500).optional(),
  items: z.array(z.object({ product_id: Uuid, qty: Qty })).max(50).optional(),
});
export const SvcOrderStatus = z.object({ status: z.enum(['in_progress', 'ready', 'cancelled', 'no_show']) });
export const SvcOrderPay = z.object({ payment_type: PaymentType, discount: Money.optional(), due_date: IsoDate.optional() });

// ---- ulgurji savdo (017)
export const PriceListSave = z.object({ name: z.string().trim().min(1).max(60).optional(), archived: z.boolean().optional() });
export const PricesSet = z.object({ items: z.array(z.object({ product_id: Uuid, price: Money.nullable() })).min(1).max(500) });
export const CustomerTerms = z.object({ price_list_id: Uuid.nullable().optional(), credit_limit: Money.nullable().optional() });
export const WsOrderSave = z.object({
  customer: CustomerRef.optional(),
  deliver_on: IsoDate.nullable().optional(),
  address: z.string().max(300).optional(),
  note: z.string().max(500).optional(),
  items: z.array(z.object({ product_id: Uuid, qty: Qty })).max(200).optional(),
});
export const WsOrderStatus = z.object({ status: z.enum(['packing', 'cancelled']) });
export const WsOrderDeliver = z.object({ payment_type: PaymentType, discount: Money.optional(), due_date: IsoDate.optional() });

// ---- dorixona (018)
export const DrugInfo = z.object({
  inn: z.string().trim().max(120).optional(), manufacturer: z.string().trim().max(120).optional(),
  dosage_form: z.string().trim().max(80).optional(), rx: z.boolean().optional(),
});

// ---- ishlab chiqarish (019)
export const ProdBomSet = z.object({ items: z.array(z.object({ ingredient_id: Uuid, qty: z.number().positive().max(100000) })).max(60) });
export const ProdOrderSave = z.object({
  product_id: Uuid.optional(), qty: Qty.optional(), due_on: IsoDate.nullable().optional(), note: z.string().max(500).optional(),
});
export const ProdOrderStatus = z.object({ status: z.enum(['in_progress', 'cancelled']) });
export const ProdOrderComplete = z.object({ produced_qty: Qty, extra_cost: Money.optional() });

// ---- o'quv markazi (020)
const EduText = (n: number) => z.string().trim().max(n);
export const EduGroupSave = z.object({
  name: z.string().trim().min(1).max(120).optional(), subject: EduText(120).optional(), teacher_id: Uuid.nullable().optional(),
  fee: Money.optional(), days: z.array(z.number().int().min(1).max(7)).max(7).optional(),
  start_time: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(), room: EduText(60).optional(), archived: z.boolean().optional(),
});
export const EduStudentSave = z.object({
  name: z.string().trim().min(1).max(120).optional(), phone: EduText(20).optional(), parent_name: EduText(120).optional(),
  parent_phone: EduText(20).optional(), note: EduText(500).optional(), archived: z.boolean().optional(),
  group_id: Uuid.optional(), discount_pct: z.number().int().min(0).max(100).optional(),
});
export const EduEnroll = z.object({ student_id: Uuid, joined_on: IsoDate.optional(), discount_pct: z.number().int().min(0).max(100).optional() });
export const EduUnenroll = z.object({ student_id: Uuid, left_on: IsoDate.optional() });
export const EduAttendance = z.object({
  day: IsoDate, items: z.array(z.object({ student_id: Uuid, status: z.enum(['present', 'absent', 'late']) })).min(1).max(100),
});
export const EduPayment = z.object({
  student_id: Uuid, group_id: Uuid.optional(), month: IsoDate.optional(), amount: Money.refine((v) => v > 0),
  payment_type: z.enum(['naqd', 'karta', 'click_payme']), note: EduText(300).optional(),
});

// ---- loyihalar (021)
const PjText = (n: number) => z.string().trim().max(n);
export const ProjSave = z.object({
  name: z.string().trim().min(1).max(160).optional(), client_name: PjText(120).optional(), client_phone: PjText(20).optional(),
  address: PjText(300).optional(), contract: Money.optional(), budget: Money.optional(), start_on: IsoDate.nullable().optional(),
  due_on: IsoDate.nullable().optional(), manager_id: Uuid.nullable().optional(), note: PjText(1000).optional(),
  status: z.enum(['planned', 'active', 'paused', 'done', 'cancelled']).optional(),
});
export const ProjTaskSave = z.object({
  title: z.string().trim().min(1).max(200).optional(), assignee_id: Uuid.nullable().optional(), status: z.enum(['todo', 'doing', 'done']).optional(),
  weight: z.number().int().min(1).max(100).optional(), due_on: IsoDate.nullable().optional(), sort: z.number().int().optional(),
});
export const ProjCostAdd = z.object({
  kind: z.enum(['material', 'labor', 'equipment', 'other']), amount: Money.optional(), product_id: Uuid.optional(), qty: Qty.optional(),
  note: PjText(300).optional(), spent_on: IsoDate.optional(),
});
export const ProjPaymentAdd = z.object({
  amount: Money.refine((v) => v > 0), payment_type: z.enum(['naqd', 'karta', 'click_payme', 'otkazma']), note: PjText(300).optional(), paid_on: IsoDate.optional(),
});

// ---- buxgalteriya firmasi (022)
const BkText = (n: number) => z.string().trim().max(n);
export const BkRegime = z.enum(['umumiy', 'aylanma', 'yatt']);
export const BkClientSave = z.object({
  name: z.string().trim().min(1).max(160).optional(), inn: z.string().regex(/^(\d{9}|\d{14})?$/, "STIR 9 xonali (YaTT uchun JShShIR 14 xonali)").optional(),
  regime: BkRegime.optional(), has_staff: z.boolean().optional(), director: BkText(120).optional(), phone: BkText(20).optional(),
  accountant_id: Uuid.nullable().optional(), fee: Money.optional(), start_on: IsoDate.optional(),
  status: z.enum(['active', 'paused', 'closed']).optional(), note: BkText(1000).optional(),
});
export const BkTaskSave = z.object({
  title: z.string().trim().min(1).max(200).optional(), status: z.enum(['todo', 'doing', 'done']).optional(),
  assignee_id: Uuid.nullable().optional(), due_on: IsoDate.optional(), note: BkText(500).optional(),
});
export const BkRuleSave = z.object({
  code: z.string().regex(/^[a-z0-9_]{1,30}$/).optional(), title: z.string().trim().min(1).max(120).optional(),
  regimes: z.array(BkRegime).min(1).optional(), staff_only: z.boolean().optional(), period: z.enum(['month', 'quarter', 'year']).optional(),
  due_offset: z.number().int().min(0).max(12).optional(), due_day: z.number().int().min(1).max(31).optional(), active: z.boolean().optional(),
});
export const BkPaymentAdd = z.object({
  amount: Money.refine((v) => v > 0), payment_type: z.enum(['naqd', 'karta', 'click_payme', 'otkazma']), note: BkText(300).optional(), paid_on: IsoDate.optional(),
});

// ---- moliya-buxgalteriya (023)
const AccCode = z.string().regex(/^\d{4}$/, "Hisob kodi 4 xonali raqam");
export const AccEntryPost = z.object({
  day: IsoDate, memo: z.string().trim().min(1).max(300),
  lines: z.array(z.object({ dt: AccCode, ct: AccCode, amount: Money.refine((v) => v > 0), note: z.string().trim().max(200).optional() })).min(1).max(50),
});
export const AccAccountSave = z.object({
  code: AccCode, name: z.string().trim().min(1).max(120).optional(), kind: z.enum(['A', 'P', 'AP']).optional(), archived: z.boolean().optional(),
});

// ---- aksiyalar va bonus (025)
export const PromoKind = z.enum(['percent', 'bundle', 'threshold']);
export const PromoSave = z.object({
  name: z.string().trim().min(1).max(120).optional(), kind: PromoKind.optional(),
  percent: z.number().int().min(1).max(100).nullable().optional(), buy_qty: z.number().int().min(1).max(1000).nullable().optional(),
  free_qty: z.number().int().min(1).max(1000).nullable().optional(), min_total: Money.refine((v) => v > 0).nullable().optional(),
  product_ids: z.array(Uuid).max(500).optional(), category: z.string().trim().max(80).optional(),
  starts_on: IsoDate.nullable().optional(), ends_on: IsoDate.nullable().optional(), active: z.boolean().optional(),
});
export const BonusAdjust = z.object({ amount: z.number().int().refine((v) => v !== 0).refine((v) => Math.abs(v) <= 1_000_000_000), note: z.string().trim().max(200).optional() });
export interface Promotion {
  id: string; name: string; kind: z.infer<typeof PromoKind>; percent: number | null; buy_qty: number | null; free_qty: number | null;
  min_total: number | null; product_ids: string[]; category: string; starts_on: string | null; ends_on: string | null; active: boolean;
}
export interface PromoLine { product_id: string; promo_id: string; name: string; discount: number }
export interface PromoResult { discount: number; lines: PromoLine[]; threshold: { promo_id: string; name: string; discount: number } | null }

// Aksiyalar hisobi — bazadagi promo_calc (025) bilan bir xil: kassa oflaynda ham chegirmani ko'rsatadi, server baribir qayta hisoblaydi.
// Har qatorga eng foydali percent/bundle, ustiga (qolgan summa min_total dan oshsa) eng foydali threshold. day — 'YYYY-MM-DD'.
export function promoCalc(items: { product_id: string; qty: number; price: number; category: string }[], promos: Promotion[], day: string): PromoResult {
  const live = promos.filter((p) => p.active && (!p.starts_on || p.starts_on <= day) && (!p.ends_on || p.ends_on >= day))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const lines: PromoLine[] = [];
  let base = 0, ltot = 0;
  for (const it of items) {
    const amt = Math.round(it.qty * it.price);
    base += amt;
    let best = 0, pick: Promotion | null = null;
    for (const p of live) {
      if (p.kind === 'threshold') continue;
      const all = p.product_ids.length === 0 && p.category === '';
      if (!all && !p.product_ids.includes(it.product_id) && !(p.category !== '' && p.category === it.category)) continue;
      const d = p.kind === 'percent' ? Math.round((amt * p.percent!) / 100)
        : Math.round(Math.floor(it.qty / (p.buy_qty! + p.free_qty!)) * p.free_qty! * it.price);
      if (d > best) { best = d; pick = p; }
    }
    if (pick && best > 0) { lines.push({ product_id: it.product_id, promo_id: pick.id, name: pick.name, discount: best }); ltot += best; }
  }
  let threshold: PromoResult['threshold'] = null;
  for (const p of live) {
    if (p.kind !== 'threshold' || p.min_total! > base - ltot) continue;
    const d = Math.round(((base - ltot) * p.percent!) / 100);
    if (d > 0 && (!threshold || d > threshold.discount)) threshold = { promo_id: p.id, name: p.name, discount: d };
  }
  return { discount: ltot + (threshold?.discount ?? 0), lines, threshold };
}

// ---- ta'minotchiga buyurtma (026)
const PoQty = z.number().positive().max(10_000_000);
export const PoSave = z.object({
  supplier_id: Uuid, currency: z.enum(['UZS', 'USD']).default('UZS'), rate: z.number().positive().max(10_000_000).optional(),
  expected_on: IsoDate.nullable().optional(), note: z.string().trim().max(500).optional(),
  items: z.array(z.object({ product_id: Uuid, qty: PoQty, price: z.number().min(0).max(1_000_000_000_000) })).min(1).max(300),
}).refine((v) => v.currency === 'UZS' || !!v.rate, { message: 'Dollar kursini kiriting', path: ['rate'] });
export const PoReceive = z.object({
  payment_type: PaymentType, due_date: IsoDate.optional(),
  items: z.array(z.object({ product_id: Uuid, qty: PoQty, price: z.number().min(0).max(1_000_000_000_000).optional(), expiry_date: IsoDate.optional() })).min(1).max(300),
});

// ---- asosiy vositalar (029)
export const FaCategory = z.enum(['0130', '0150', '0160', '0170', '0180']);
export const FaSave = z.object({
  name: z.string().trim().min(1).max(160).optional(), category: FaCategory.optional(), inv_no: z.string().trim().max(40).optional(),
  cost: Money.refine((v) => v > 0).optional(), salvage: Money.optional(), acquired_on: IsoDate.optional(),
  useful_months: z.number().int().min(1).max(600).optional(), pay_method: z.enum(['naqd', 'otkazma', 'nasiya', 'boshlangich']).optional(),
  location: z.string().trim().max(120).optional(), employee_id: Uuid.nullable().optional(), note: z.string().trim().max(500).optional(),
});
export const FaDispose = z.object({
  disposed_on: IsoDate, kind: z.enum(['sold', 'written_off']), sale_price: Money.optional(), sale_method: z.enum(['naqd', 'otkazma']).optional(),
}).refine((v) => v.kind === 'written_off' || (!!v.sale_price && !!v.sale_method), { message: 'Sotuv narxi va usulini kiriting', path: ['sale_price'] });

// ---- tijorat takliflari (030)
export const QuoteSave = z.object({
  customer_id: Uuid.nullable().optional(), customer_name: z.string().trim().max(160).optional(), customer_phone: z.union([Phone, z.literal('')]).optional(),
  valid_until: IsoDate.optional(), note: z.string().trim().max(1000).optional(),
  items: z.array(z.object({ product_id: Uuid, qty: z.number().positive().max(1_000_000), price: Money.optional() })).min(1).max(200),
});
// ---- ta'tillar (031)
export const LeaveKind = z.enum(['tatil', 'kasal', 'ozi']);
export const LeaveRequest = z.object({
  employee_id: Uuid, kind: LeaveKind, from_on: IsoDate, to_on: IsoDate, note: z.string().trim().max(300).optional(), approve: z.boolean().optional(),
}).refine((v) => v.to_on >= v.from_on, { message: "Tugash sanasi boshlanishidan oldin bo'lmasin", path: ['to_on'] });

// ---- byudjet (032)
export const BudgetSet = z.object({
  year: z.number().int().min(2000).max(2100),
  items: z.array(z.object({ code: z.string().regex(/^9\d{3}$/), month: z.number().int().min(1).max(12), amount: Money })).max(1200),
});
// ---- murojaatlar (033)
export const TicketSave = z.object({
  customer_id: Uuid.nullable().optional(), customer_name: z.string().trim().max(160).optional(), customer_phone: z.union([Phone, z.literal('')]).optional(),
  subject: z.string().trim().min(1).max(200).optional(), description: z.string().trim().max(4000).optional(),
  channel: z.enum(['telefon', 'telegram', 'dokon', 'instagram', 'boshqa']).optional(), priority: z.enum(['low', 'normal', 'high', 'urgent']).optional(),
  assignee_id: Uuid.nullable().optional(),
});
// ---- a'zolik (034)
export const MsPlanSave = z.object({
  name: z.string().trim().min(1).max(120).optional(), days: z.number().int().min(1).max(1100).optional(),
  visits: z.number().int().min(1).max(1000).nullable().optional(), price: Money.optional(), archived: z.boolean().optional(),
});
export const MsMemberSave = z.object({
  name: z.string().trim().min(1).max(120).optional(), phone: z.union([Phone, z.literal('')]).optional(),
  card_code: z.string().trim().regex(/^([0-9A-Za-z-]{3,40})?$/).optional(), note: z.string().trim().max(300).optional(),
});
export const MsSell = z.object({ plan_id: Uuid, start_on: IsoDate.optional(), payment_type: z.enum(['naqd', 'karta', 'click_payme']) });

// ---- mehmonxona (035)
export const HbRoomSave = z.object({
  number: z.string().trim().min(1).max(20).optional(), kind: z.string().trim().max(60).optional(), beds: z.number().int().min(1).max(20).optional(),
  price: Money.optional(), state: z.enum(['clean', 'dirty', 'repair']).optional(), archived: z.boolean().optional(),
});
export const HbBook = z.object({
  room_id: Uuid, guest_name: z.string().trim().min(1).max(160), guest_phone: z.union([Phone, z.literal('')]).optional(), document: z.string().trim().max(40).optional(),
  guests: z.number().int().min(1).max(20).optional(), check_in: IsoDate, check_out: IsoDate, price: Money.optional(),
  source: z.enum(['qongiroq', 'keldi', 'booking', 'telegram', 'boshqa']).optional(), note: z.string().trim().max(300).optional(),
}).refine((v) => v.check_out > v.check_in, { message: "Ketish sanasi kelishdan keyin bo'lsin", path: ['check_out'] });
// ---- klinika (036)
export const ClPatientSave = z.object({
  name: z.string().trim().min(1).max(160).optional(), phone: z.union([Phone, z.literal('')]).optional(), birth_date: IsoDate.nullable().optional(),
  gender: z.enum(['m', 'f']).nullable().optional(), note: z.string().trim().max(500).optional(),
});
export const ClServiceSave = z.object({
  name: z.string().trim().min(1).max(120).optional(), price: Money.optional(), duration_min: z.number().int().min(5).max(480).optional(), archived: z.boolean().optional(),
});
export const ClBook = z.object({ patient_id: Uuid, doctor_id: Uuid, service_id: Uuid, start_at: z.string().datetime({ offset: true }) });
// ---- ijara (037)
export const RtUnitSave = z.object({
  name: z.string().trim().min(1).max(60).optional(), kind: z.enum(['dokon', 'ofis', 'kvartira', 'ombor', 'boshqa']).optional(),
  area: z.number().positive().max(1_000_000).nullable().optional(), rent: Money.optional(), archived: z.boolean().optional(),
});
export const RtRenterSave = z.object({
  name: z.string().trim().min(1).max(160).optional(), phone: z.union([Phone, z.literal('')]).optional(), inn: z.string().regex(/^(\d{9}|\d{14})?$/).optional(),
  note: z.string().trim().max(300).optional(),
});
export const RtLeaseCreate = z.object({
  unit_id: Uuid, renter_id: Uuid, start_on: IsoDate, end_on: IsoDate.optional(), rent: Money.refine((v) => v > 0), deposit: Money.optional(),
  due_day: z.number().int().min(1).max(28).optional(), note: z.string().trim().max(300).optional(),
});
// ---- yetkazib berish (038)
export const DlZoneSave = z.object({
  name: z.string().trim().min(1).max(80).optional(), fee: Money.optional(), courier_fee: Money.optional(), archived: z.boolean().optional(),
});
export const DlOrderCreate = z.object({
  customer_name: z.string().trim().min(1).max(160), phone: Phone, address: z.string().trim().min(1).max(300), zone_id: Uuid.optional(),
  amount: Money.optional(), fee: Money.optional(), courier_fee: Money.optional(), pay_mode: z.enum(['naqd', 'oldindan']).optional(),
  deliver_on: IsoDate.optional(), courier_id: Uuid.optional(), note: z.string().trim().max(300).optional(),
});
// ---- IMEI va kafolat (039)
export const SnReceive = z.object({
  product_id: Uuid, serials: z.array(z.string().trim().regex(/^[0-9A-Za-z/-]{3,40}$/, 'Seriya raqami 3–40 belgi: raqam va harf')).min(1).max(500),
  warranty_months: z.number().int().min(0).max(120).optional(), received_on: IsoDate.optional(), note: z.string().trim().max(300).optional(),
});
export const SnSell = z.object({
  serials: z.array(z.string().trim().min(3).max(40)).min(1).max(100), payment_type: z.enum(['naqd', 'karta', 'click_payme', 'nasiya']),
  customer: z.object({ name: z.string().trim().max(160).optional(), phone: Phone.optional() }).optional(), discount: Money.optional(),
});
export const WcStatus = z.object({
  status: z.enum(['in_repair', 'ready', 'closed']), outcome: z.enum(['repaired', 'replaced', 'rejected']).optional(), resolution: z.string().trim().max(1000).optional(),
  new_serial: z.string().trim().min(3).max(40).optional(), cost: Money.optional(), payment_type: z.enum(['naqd', 'karta', 'click_payme']).optional(),
});
// ---- transport (040)
export const FlVehicleSave = z.object({
  plate: z.string().trim().regex(/^[0-9A-Za-z ]{4,14}$/, 'Davlat raqami: 01A777AA').optional(), model: z.string().trim().max(80).optional(),
  kind: z.enum(['yuk', 'yengil', 'avtobus', 'maxsus']).optional(), capacity: z.number().positive().max(1000).nullable().optional(),
  driver_id: Uuid.nullable().optional(), archived: z.boolean().optional(),
});
export const FlTripSave = z.object({
  vehicle_id: Uuid.optional(), driver_id: Uuid.nullable().optional(), customer_name: z.string().trim().min(1).max(160).optional(),
  customer_phone: z.union([Phone, z.literal('')]).optional(), route_from: z.string().trim().min(1).max(120).optional(), route_to: z.string().trim().min(1).max(120).optional(),
  cargo: z.string().trim().max(200).optional(), trip_on: IsoDate.optional(), price: Money.optional(), km: z.number().int().min(0).max(100000).nullable().optional(),
  note: z.string().trim().max(300).optional(),
});
export const FlCostAdd = z.object({
  vehicle_id: Uuid, trip_id: Uuid.optional(), kind: z.enum(['yoqilgi', 'tamir', 'ehtiyot', 'jarima', 'yol', 'boshqa']),
  amount: Money.refine((v) => v > 0), liters: z.number().positive().max(10000).optional(), odometer: z.number().int().min(0).max(10_000_000).optional(),
  method: z.enum(['naqd', 'karta', 'click_payme', 'otkazma']), spent_on: IsoDate.optional(), note: z.string().trim().max(200).optional(),
});
// ---- to'yxona (041)
export const EvHallSave = z.object({
  name: z.string().trim().min(1).max(80).optional(), capacity: z.number().int().min(1).max(10000).optional(), price: Money.optional(), archived: z.boolean().optional(),
});
export const EvMenuSave = z.object({
  name: z.string().trim().min(1).max(80).optional(), price: Money.optional(), items: z.string().trim().max(1000).optional(), archived: z.boolean().optional(),
});
export const EvBook = z.object({
  hall_id: Uuid.optional(), event_on: IsoDate.optional(), shift: z.enum(['kunduzi', 'kechqurun']).optional(),
  kind: z.enum(['toy', 'nahor', 'tugilgan_kun', 'korporativ', 'boshqa']).optional(), customer_name: z.string().trim().min(1).max(160).optional(),
  phone: Phone.optional(), guests: z.number().int().min(1).max(10000).optional(), menu_id: Uuid.nullable().optional(), per_person: Money.optional(),
  hall_price: Money.optional(), extras: Money.optional(), extras_note: z.string().trim().max(500).optional(), note: z.string().trim().max(500).optional(),
});
// ---- turizm (042)
export const TrTourSave = z.object({
  name: z.string().trim().min(1).max(120).optional(), destination: z.string().trim().min(1).max(120).optional(), start_on: IsoDate.optional(), end_on: IsoDate.optional(),
  seats: z.number().int().min(1).max(1000).optional(), price: Money.optional(), cost: Money.optional(), includes: z.string().trim().max(1000).optional(),
  status: z.enum(['open', 'closed', 'cancelled']).optional(),
});
export const TrBook = z.object({
  tour_id: Uuid, customer_name: z.string().trim().min(1).max(160), phone: Phone,
  passport: z.string().trim().regex(/^([A-Za-z]{2}\d{7})?$/, 'Pasport: AA1234567').optional(), persons: z.number().int().min(1).max(100),
  price: Money.optional(), note: z.string().trim().max(300).optional(),
});
// ---- texnik xizmat (043)
export const MtClientSave = z.object({
  name: z.string().trim().min(1).max(160).optional(), phone: z.union([Phone, z.literal('')]).optional(), address: z.string().trim().max(300).optional(),
});
export const MtContractCreate = z.object({
  client_id: Uuid, object: z.string().trim().min(1).max(200), every_months: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(6), z.literal(12)]),
  fee: Money, start_on: IsoDate, end_on: IsoDate.optional(), technician_id: Uuid.optional(), note: z.string().trim().max(300).optional(),
});
// ---- muddatli to'lov (044)
export const InCreate = z.object({
  customer_name: z.string().trim().min(1).max(160), phone: Phone, passport: z.string().trim().regex(/^([A-Za-z]{2}\d{7})?$/, 'Pasport: AA1234567').optional(),
  address: z.string().trim().max(300).optional(), guarantor: z.string().trim().max(160).optional(), guarantor_phone: z.union([Phone, z.literal('')]).optional(),
  product_id: Uuid.optional(), item: z.string().trim().max(200).optional(), qty: z.number().positive().max(100000).optional(), price: Money.optional(),
  markup_pct: z.number().min(0).max(200).optional(), down_payment: Money.optional(), months: z.number().int().min(1).max(36), start_on: IsoDate.optional(),
  payment_type: z.enum(['naqd', 'karta', 'click_payme', 'otkazma']).optional(), note: z.string().trim().max(300).optional(),
});
// ---- lombard (045)
export const PwIssue = z.object({
  customer_name: z.string().trim().min(1).max(160), phone: Phone, passport: z.string().trim().regex(/^[A-Za-z]{2}\d{7}$/, 'Pasport: AA1234567'),
  item: z.string().trim().min(1).max(300), category: z.enum(['oltin', 'telefon', 'texnika', 'avto', 'boshqa']).optional(), weight_g: z.number().positive().max(100000).optional(),
  appraised: Money.refine((v) => v > 0), amount: Money.refine((v) => v > 0), rate_pct: z.number().positive().max(30), term_days: z.number().int().min(1).max(365).optional(),
  issue_method: z.enum(['naqd', 'karta', 'click_payme', 'otkazma']).optional(), note: z.string().trim().max(300).optional(),
});
// ---- fermer (046)
export const FmFieldSave = z.object({
  name: z.string().trim().min(1).max(80).optional(), area_ha: z.number().positive().max(100000).optional(), location: z.string().trim().max(200).optional(), archived: z.boolean().optional(),
});
export const FmCostAdd = z.object({
  season_id: Uuid, kind: z.enum(['urug', 'ogit', 'kimyo', 'yoqilgi', 'suv', 'ish_haqi', 'texnika', 'boshqa']), amount: Money.refine((v) => v > 0),
  qty: z.number().positive().max(10_000_000).optional(), unit: z.string().trim().max(10).optional(), method: z.enum(['naqd', 'karta', 'click_payme', 'otkazma']),
  spent_on: IsoDate.optional(), note: z.string().trim().max(200).optional(),
});
export const FmSell = z.object({
  season_id: Uuid, buyer: z.string().trim().min(1).max(160), phone: z.union([Phone, z.literal('')]).optional(), qty_kg: z.number().positive().max(100_000_000),
  price: Money.refine((v) => v > 0), payment_type: z.enum(['naqd', 'karta', 'click_payme', 'otkazma']), sold_on: IsoDate.optional(),
});
// ---- avtoyuvish (047)
export const CwServiceSave = z.object({
  name: z.string().trim().min(1).max(80).optional(), price: Money.optional(), duration_min: z.number().int().min(5).max(480).optional(), archived: z.boolean().optional(),
});
export const CwOrderCreate = z.object({
  plate: z.string().trim().regex(/^[0-9A-Za-z ]{4,14}$/, 'Davlat raqami: 01A123BC'), model: z.string().trim().max(80).optional(), owner_name: z.string().trim().max(160).optional(),
  phone: z.union([Phone, z.literal('')]).optional(), service_ids: z.array(Uuid).min(1).max(20), box_id: Uuid.optional(), washer_id: Uuid.optional(),
  washer_pct: z.number().int().min(0).max(100).optional(), note: z.string().trim().max(300).optional(),
});
// ---- TSJ (048)
export const HoaUnitSave = z.object({
  number: z.string().trim().min(1).max(20).optional(), entrance: z.number().int().min(1).max(50).nullable().optional(), floor: z.number().int().min(-5).max(200).nullable().optional(),
  area_m2: z.number().positive().max(100000).optional(), owner_name: z.string().trim().max(160).optional(), phone: z.union([Phone, z.literal('')]).optional(),
  residents: z.number().int().min(0).max(50).optional(), archived: z.boolean().optional(),
});
export const HoaTariffSave = z.object({
  name: z.string().trim().min(1).max(80).optional(), basis: z.enum(['m2', 'unit', 'person']).optional(), rate: Money.refine((v) => v > 0).optional(), active: z.boolean().optional(),
});
// ---- avtoservis (062), buyurtma sexi (063), suv yetkazish (064)
export const AsOrderCreate = z.object({
  plate: z.string().trim().regex(/^[0-9A-Za-z ]{4,14}$/, 'Davlat raqami: 01A123BC'), model: z.string().trim().max(80).optional(), year: z.number().int().min(1950).max(2100).optional(),
  vin: z.string().trim().max(20).optional(), owner_name: z.string().trim().max(160).optional(), phone: z.union([Phone, z.literal('')]).optional(), mileage: z.number().int().min(0).max(5_000_000).optional(),
  complaint: z.string().trim().max(1000).optional(), mechanic_id: Uuid.optional(), mechanic_pct: z.number().int().min(0).max(100).optional(),
});
export const AtOrderCreate = z.object({
  customer: z.object({ name: z.string().trim().min(2).max(160), phone: Phone, measurements: z.record(z.string().max(40), z.string().max(40)).optional(), note: z.string().trim().max(500).optional() }),
  title: z.string().trim().min(1).max(160), details: z.string().trim().max(2000).optional(), price: Money, due_on: IsoDate, master_id: Uuid.optional(),
  prepay: Money.optional(), payment_type: z.enum(['naqd', 'karta', 'click_payme']).optional(),
});
export const WdClientSave = z.object({
  name: z.string().trim().min(1).max(160).optional(), phone: Phone.optional(), address: z.string().trim().max(300).optional(), price: Money.nullable().optional(),
  interval_days: z.number().int().min(1).max(90).nullable().optional(), bottles_start: z.number().int().min(0).max(100000).optional(), archived: z.boolean().optional(),
});
// ---- soatlik klub (059), avtoturargoh (060), bog'cha (061)
export const TcStationSave = z.object({
  name: z.string().trim().min(1).max(40).optional(), kind: z.enum(['playstation', 'bilyard', 'kompyuter', 'sauna', 'boshqa']).optional(), hour_price: Money.optional(), archived: z.boolean().optional(),
});
export const TcItemSave = z.object({ name: z.string().trim().min(1).max(80).optional(), price: Money.optional(), archived: z.boolean().optional() });
export const PkSettingsSave = z.object({
  capacity: z.number().int().min(1).max(100000).optional(), free_min: z.number().int().min(0).max(600).optional(),
  hour_price: Money.optional(), day_price: Money.optional(), sub_price: Money.optional(),
});
export const PkSubCreate = z.object({
  plate: z.string().trim().regex(/^[0-9A-Za-z ]{4,14}$/, 'Davlat raqami: 01A123BC'), owner_name: z.string().trim().max(160).optional(), phone: z.union([Phone, z.literal('')]).optional(),
  months: z.number().int().min(1).max(12).default(1), amount: Money.optional(), payment_type: z.enum(['naqd', 'karta', 'click_payme']),
});
export const KgGroupSave = z.object({
  name: z.string().trim().min(1).max(60).optional(), teacher_id: z.union([Uuid, z.literal('')]).optional(), price: Money.optional(), meal_refund: Money.optional(),
  capacity: z.number().int().min(1).max(500).optional(), archived: z.boolean().optional(),
});
export const KgChildSave = z.object({
  name: z.string().trim().min(2).max(160).optional(), birth_date: IsoDate.optional(), parent_name: z.string().trim().max(160).optional(), parent_phone: Phone.optional(),
  group_id: Uuid.optional(), discount_pct: z.number().int().min(0).max(100).optional(), start_on: IsoDate.optional(), left_on: IsoDate.nullable().optional(), note: z.string().trim().max(500).optional(),
});
// ---- kir yuvish (049)
export const LdPriceSave = z.object({
  name: z.string().trim().min(1).max(80).optional(), unit: z.enum(['dona', 'm2', 'kg']).optional(), price: Money.optional(), days: z.number().int().min(0).max(60).optional(),
  archived: z.boolean().optional(),
});
export const LdOrderCreate = z.object({
  customer_name: z.string().trim().min(1).max(160), phone: Phone,
  lines: z.array(z.object({ price_id: Uuid, qty: z.number().positive().max(100000), note: z.string().trim().max(200).optional() })).min(1).max(100),
  ready_on: IsoDate.optional(), delivery: z.boolean().optional(), address: z.string().trim().max(300).optional(), note: z.string().trim().max(300).optional(),
  prepay: Money.optional(), payment_type: z.enum(['naqd', 'karta', 'click_payme']).optional(),
});
// ---- mijozning o'zi ro'yxatdan o'tishi (050)
export const SignupCreate = z.object({
  industry: z.enum(Object.keys(INDUSTRIES) as [IndustryId, ...IndustryId[]]),
  name: z.string().trim().min(2, "Do'kon nomini yozing").max(120),
  slug: Slug,
  owner: z.object({ name: z.string().trim().min(2, 'Ismingizni yozing').max(120), phone: Phone, pin: Pin }),
  // Bot to'ldiradigan yashirin maydon — bo'sh bo'lishi kerak
  website: z.string().max(0).optional(),
});
export type SignupCreate = z.infer<typeof SignupCreate>;
