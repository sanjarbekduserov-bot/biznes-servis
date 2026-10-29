-- 2-bosqich: sozlamalar, tovarni tahrirlash, inventarizatsiya, yetkazib beruvchi qarzi,
-- foydalanuvchilar, qurilmalar, Telegram bog'lash va worker hisobotlari.
SELECT v AS ta FROM t.ids WHERE k = 'ta' \gset
SELECT v AS ua FROM t.ids WHERE k = 'ua' \gset
SELECT v AS tb FROM t.ids WHERE k = 'tb' \gset
SELECT v AS ub FROM t.ids WHERE k = 'ub' \gset

SET ROLE app_user;
SELECT t.ctx(:'ta', :'ua');

-- Sozlamalar
SELECT t.eq((update_tenant_settings('{"nasiya_days": 10, "report_hour": 20}')->'settings'->>'nasiya_days')::int, 10, 'nasiya_days');
SELECT t.raises($$SELECT update_tenant_settings('{"report_hour": 30}')$$, 'invalid_setting');
SELECT t.raises($$SELECT update_tenant_settings('{"timezone": "Mars/Base"}')$$, 'invalid_setting');

-- Tovar: tahrirlash, shtrix-kod, inventarizatsiya
SELECT (create_product('{"code":"T1","name":"Choy","sell_price":15000,"buy_price":11000,"initial_stock":10}')->>'id') AS p \gset
SELECT update_product(jsonb_build_object('id', :'p', 'sell_price', 16000, 'min_stock', 3));
SELECT t.eq((SELECT sell_price FROM products WHERE id = :'p'), 16000::bigint, 'yangi narx');
SELECT t.eq((SELECT stock FROM products WHERE id = :'p'), 10.000::numeric, 'tahrirda qoldiq o''zgarmaydi');
SELECT add_barcode(:'p', '4780000000777');
SELECT t.raises(format($$SELECT add_barcode('%s', '4780000000777')$$, :'p'), 'barcode_taken');
SELECT remove_barcode(:'p', '4780000000777');
SELECT t.raises(format($$SELECT remove_barcode('%s', '4780000000777')$$, :'p'), 'barcode_not_found');
SELECT t.raises(format($$SELECT adjust_stock('{"product_id":"%s","actual_stock":7}')$$, :'p'), 'reason_required');
SELECT t.eq((adjust_stock(jsonb_build_object('product_id', :'p', 'actual_stock', 7, 'reason', 'Inventarizatsiya'))->>'delta')::numeric, -3::numeric, 'tuzatish farqi');
SELECT t.eq((SELECT stock FROM products WHERE id = :'p'), 7.000::numeric, 'tuzatilgan qoldiq');
SELECT t.eq((SELECT sum(qty) FROM stock_moves WHERE product_id = :'p'), 7.000::numeric, 'harakatlar = qoldiq');

-- Nasiya muddati sozlamadan (10 kun)
SELECT create_sale(jsonb_build_object('payment_type','nasiya','customer','{"name":"Sardor"}'::jsonb,
  'items', jsonb_build_array(jsonb_build_object('product_id', :'p', 'qty', 1)))) AS s \gset
SELECT t.eq((:'s'::jsonb->>'due_date')::date, local_day(now(), 'Asia/Tashkent') + 10, 'nasiya muddati sozlamadan');

-- Kirim nasiyaga: yetkazib beruvchisiz — rad; nom bilan — yaratiladi; qarz va to'lov
SELECT t.raises(format($$SELECT create_purchase('{"payment_type":"nasiya","items":[{"product_id":"%s","qty":5,"buy_price":10000}]}')$$, :'p'), 'supplier_required');
SELECT create_purchase(jsonb_build_object('payment_type','nasiya','supplier','Choy ombori','supplier_phone','+998905555555',
  'items', jsonb_build_array(jsonb_build_object('product_id', :'p', 'qty', 5, 'buy_price', 10000))));
SELECT create_purchase(jsonb_build_object('payment_type','nasiya','supplier','choy OMBORI',
  'items', jsonb_build_array(jsonb_build_object('product_id', :'p', 'qty', 1, 'buy_price', 10000))));
SELECT id AS sup FROM suppliers WHERE lower(name) = 'choy ombori' \gset
SELECT t.eq((SELECT count(*) FROM suppliers WHERE lower(name) = 'choy ombori'), 1::bigint, 'nom katta-kichik harf farqisiz bitta');
SELECT t.eq(supplier_balance(:'sup'), 60000::bigint, 'bizning qarz');
SELECT t.eq((SELECT due_date FROM purchases WHERE supplier_id = :'sup' LIMIT 1), local_day(now(), 'Asia/Tashkent') + 7, 'kirim muddati');
SELECT t.raises(format($$SELECT add_supplier_payment('{"supplier_id":"%s","amount":70000,"method":"naqd"}')$$, :'sup'), 'overpayment');
SELECT t.eq((add_supplier_payment(jsonb_build_object('supplier_id', :'sup', 'amount', 20000, 'method', 'karta'))->>'balance')::bigint, 40000::bigint, 'to''lovdan keyin');
-- Eski format: naqd kirim, yetkazib beruvchi nomi bilan — ishlaydi
SELECT t.eq((create_purchase(jsonb_build_object('payment_type','naqd','supplier','Boshqa',
  'items', jsonb_build_array(jsonb_build_object('product_id', :'p', 'qty', 1, 'buy_price', 9000))))->>'total')::bigint, 9000::bigint, 'naqd kirim');

-- Foydalanuvchilar
SELECT (create_user('{"name":"Kassir 1","phone":"+998906666666","role":"cashier","pin_hash":"h"}')->>'id') AS cashier \gset
SELECT t.raises($$SELECT create_user('{"name":"X","phone":"+998906666666","role":"cashier","pin_hash":"h"}')$$, 'phone_taken');
-- Yagona egasini o'chirib bo'lmaydi
SELECT t.raises(format($$SELECT update_user('{"id":"%s","status":"disabled"}')$$, :'ua'), 'last_owner');
SELECT t.raises(format($$SELECT update_user('{"id":"%s","role":"cashier"}')$$, :'ua'), 'last_owner');

-- Kassir kontekstida: egasini qo'sha olmaydi, egasini o'zgartira olmaydi
SELECT t.ctx(:'ta', :'cashier');
SELECT t.raises($$SELECT create_user('{"name":"Y","phone":"+998907777777","role":"owner","pin_hash":"h"}')$$, 'forbidden_role');
SELECT t.raises(format($$SELECT update_user('{"id":"%s","name":"Buzildi"}')$$, :'ua'), 'forbidden_role');

-- Qurilma: kassir yangi qurilmasi — tasdiqlanmagan
SELECT t.eq(register_device('01900000-0000-7000-8000-00000000c001', 'Kassa telefon'), false, 'kassir qurilmasi kutadi');
SELECT t.eq(register_device('01900000-0000-7000-8000-00000000c001', 'Kassa telefon'), false, 'hali ham kutadi');
-- Kassir sessiyasi
INSERT INTO sessions (tenant_id, user_id, family_id, token_hash, device_id, expires_at)
VALUES (:'ta', :'cashier', gen_random_uuid(), '\xc0ffee', '01900000-0000-7000-8000-00000000c001', now() + interval '1 day');

SELECT t.ctx(:'ta', :'ua');
SELECT t.eq(register_device('01900000-0000-7000-8000-00000000a001', 'Egasi'), true, 'egasi qurilmasi darhol');
SELECT t.raises($$SELECT register_device('01900000-0000-7000-8000-00000000c001', 'O''g''irlangan ID')$$, 'device_conflict');
SELECT decide_device('01900000-0000-7000-8000-00000000c001', true);
SELECT t.ctx(:'ta', :'cashier');
SELECT t.eq(register_device('01900000-0000-7000-8000-00000000c001', 'Kassa telefon'), true, 'tasdiqlangandan keyin');
SELECT t.ctx(:'ta', :'ua');
SELECT decide_device('01900000-0000-7000-8000-00000000c001', false);
SELECT t.eq((SELECT revoked_at IS NOT NULL FROM sessions WHERE token_hash = '\xc0ffee'), true, 'rad etilsa sessiya yopiladi');

-- PIN o'zgarsa — sessiyalar yopiladi
INSERT INTO sessions (tenant_id, user_id, family_id, token_hash, expires_at)
VALUES (:'ta', :'cashier', gen_random_uuid(), '\xbeef', now() + interval '1 day');
SELECT update_user(jsonb_build_object('id', :'cashier', 'pin_hash', 'yangi'));
SELECT t.eq((SELECT revoked_at IS NOT NULL FROM sessions WHERE token_hash = '\xbeef'), true, 'PIN almashsa sessiya yopiladi');
SELECT t.eq((SELECT count(*) FROM audit_log WHERE action = 'user.update' AND data ? 'pin_hash'), 0::bigint, 'PIN xeshi auditga yozilmaydi');

-- Telegram: kod → bog'lash; kod bir martalik; boshqa do'kon chatni ko'rmaydi
SELECT (telegram_link_code()->>'code') AS code \gset
SELECT t.eq((SELECT count(*) FROM telegram_link_codes), 1::bigint, 'kod yaratildi');
SELECT t.eq((telegram_link(:'code', 123456789, 'Ali do''kon')->>'ok')::boolean, true, 'bog''landi');
SELECT t.eq((telegram_link(:'code', 999, 'Begona')->>'ok')::boolean, false, 'kod ikkinchi marta ishlamaydi');
SELECT t.eq((SELECT tenant_id FROM telegram_chat_owner(123456789)), :'ta'::uuid, 'chat egasi');
SELECT t.ctx(:'tb', :'ub');
SELECT t.eq((SELECT count(*) FROM telegram_chats), 0::bigint, 'B A ning chatini ko''rmaydi');
SELECT t.eq((SELECT count(*) FROM suppliers), 0::bigint, 'B A ning yetkazib beruvchisini ko''rmaydi');
RESET ROLE;
-- Muddati o'tgan kod ishlamaydi
INSERT INTO telegram_link_codes VALUES ('000001', :'ta', :'ua', now() - interval '1 minute');
SELECT t.eq((telegram_link('000001', 555, 'x')->>'ok')::boolean, false, 'eskirgan kod');

-- Worker: hisobot va eslatmalar
SET ROLE app_worker;
SELECT t.eq((report_day(:'ta', local_day(now(), 'Asia/Tashkent'))->>'sales_count')::int >= 1, true, 'kunlik hisobot');
SELECT t.eq(jsonb_array_length(report_day(:'ta', local_day(now(), 'Asia/Tashkent'))->'top') >= 1, true, 'top tovarlar');
SELECT t.eq(jsonb_typeof(debts_due(:'ta', local_day(now(), 'Asia/Tashkent') + 30)), 'array', 'qarz eslatmasi');
SELECT t.eq(jsonb_array_length(debts_due(:'ta', local_day(now(), 'Asia/Tashkent') + 30)) >= 1, true, 'muddati yaqin qarz bor');
SELECT t.eq(jsonb_array_length(low_stock_list(:'ta')) >= 1, true, 'kam qoldiq ro''yxati');
SELECT t.eq(telegram_mark_sent(:'ta', 'report', local_day(now(), 'Asia/Tashkent')), true, 'birinchi belgi');
SELECT t.eq(telegram_mark_sent(:'ta', 'report', local_day(now(), 'Asia/Tashkent')), false, 'ikkinchi marta yuborilmaydi');
SELECT t.eq((SELECT count(*) FROM telegram_due('report') WHERE tenant_id = :'ta' ), 0::bigint, 'yuborilgan kun qayta chiqmaydi');
RESET ROLE;

-- app_user Telegram buyruqlarida boshqa do'kon ma'lumotini ololmaydi (RLS)
SET ROLE app_user;
SELECT t.ctx(:'tb', :'ub');
SELECT t.eq((report_day(:'ta', local_day(now(), 'Asia/Tashkent'))->>'sales_count')::int, 0, 'B A hisobotini ololmaydi');
SELECT t.eq(jsonb_array_length(low_stock_list(:'ta')), 0, 'B A kam qoldig''ini ololmaydi');
SELECT t.eq(jsonb_array_length(debts_due(:'ta', local_day(now(), 'Asia/Tashkent') + 30)), 0, 'B A qarzlarini ololmaydi');
RESET ROLE;

-- Worker so'rovlari (scheduler.ts va handlers.ts dagi)
SET ROLE app_worker;
SELECT t.eq((SELECT count(*) FROM (SELECT tenant_id, day::text, chat_ids::text[] FROM telegram_due('debts')) z) >= 0, true, 'telegram_due debts');
SELECT t.eq((SELECT count(*) FROM telegram_chats c JOIN users u ON u.tenant_id = c.tenant_id AND u.id = :'ua'
             WHERE c.tenant_id = :'ta'), 1::bigint, 'device.pending xabari uchun chat');
DELETE FROM telegram_sends WHERE tenant_id = :'ta' AND kind = 'report';
SELECT t.eq((SELECT count(*) FROM telegram_due('report') WHERE tenant_id = :'ta') <= 1, true, 'belgi o''chirilgach qayta navbatda');
RESET ROLE;
