-- 059–061: soatlik klub, avtoturargoh, bog'cha — hisob, band joy, abonent, davomat qaytimi, qarz, provodka, izolyatsiya.
SELECT v AS tb FROM t.ids WHERE k = 'tb' \gset
SELECT v AS ub FROM t.ids WHERE k = 'ub' \gset
SELECT (admin_create_tenant('{"slug":"club-t","name":"Klub","modules":["timeclub","parking","kindergarten"],"owner":{"name":"Temur","phone":"+998903333591","pin_hash":"x"}}')->>'tenant_id') AS tt \gset
SELECT id AS ut FROM users WHERE phone = '+998903333591' \gset

SET ROLE app_user;
SELECT t.ctx(:'tt', :'ut');
-- Hisob-kitob funksiyalari
SELECT t.eq(tc_amount(30000, 90), 45000::bigint, '1,5 soat');
SELECT t.eq(tc_amount(25000, 7), 3000::bigint, '100 so''mga yuqoriga: 2917 → 3000');
SELECT t.eq(pk_fee(10, 15, 5000, 40000), 0::bigint, 'bepul vaqt');
SELECT t.eq(pk_fee(61, 15, 5000, 40000), 10000::bigint, '2 soat');
SELECT t.eq(pk_fee(600, 15, 5000, 40000), 40000::bigint, 'sutkalik chegara');
SELECT t.eq(pk_fee(1500, 15, 5000, 40000), 45000::bigint, '1 sutka + 1 soat');

-- ---- soatlik klub
SELECT (tc_station_save('{"name":"PS-1","kind":"playstation","hour_price":30000}')->>'id') AS s1 \gset
SELECT (tc_station_save('{"name":"Bilyard","kind":"bilyard","hour_price":60000}')->>'id') AS s2 \gset
SELECT t.raises($$SELECT tc_station_save('{"name":"PS-1","hour_price":1}')$$, 'station_exists');
SELECT (tc_item_save('{"name":"Cola","price":8000}')->>'id') AS i1 \gset
SELECT (tc_start(jsonb_build_object('station_id', :'s1', 'customer', 'Bobur', 'planned_min', 60, 'idempotency_key', 'tc-1'))->>'id') AS se \gset
SELECT t.eq((tc_start(jsonb_build_object('station_id', :'s1', 'idempotency_key', 'tc-1'))->>'replayed')::boolean, true, 'idempotent');
SELECT t.raises(format($$SELECT tc_start('{"station_id":"%s"}')$$, :'s1'), 'station_busy');
SELECT tc_extra_add(jsonb_build_object('session_id', :'se', 'item_id', :'i1', 'qty', 2));
SELECT t.eq((SELECT extras_amount FROM tc_sessions WHERE id = :'se'), 16000::bigint, 'bar');
SELECT tc_extra_add(jsonb_build_object('session_id', :'se', 'item_id', :'i1', 'qty', 1));
SELECT tc_extra_remove(:'se', 2);
SELECT t.eq((SELECT extras_amount FROM tc_sessions WHERE id = :'se'), 16000::bigint, 'bar: o''chirildi');
-- Narx o'zgarsa ochiq seansga ta'sir qilmaydi
SELECT tc_station_save(jsonb_build_object('id', :'s1', 'hour_price', 90000));
SELECT t.eq((SELECT hour_price FROM tc_sessions WHERE id = :'se'), 30000::bigint, 'narx qotdi');
SELECT tc_move(:'se', :'s2');
SELECT (tc_start(jsonb_build_object('station_id', :'s1'))->>'id') AS se2 \gset
SELECT t.raises(format($$SELECT tc_move('%s', '%s')$$, :'se', :'s1'), 'station_busy');
-- 30 daqiqa o'ynadi: 15 000 + bar 16 000 − 1 000
UPDATE tc_sessions SET started_at = now() - interval '29 minutes 30 seconds' WHERE id = :'se';
SELECT tc_pay(jsonb_build_object('id', :'se', 'payment_type', 'naqd', 'discount', 1000)) AS pay \gset
SELECT t.eq((:'pay'::jsonb->>'minutes')::int, 30, 'daqiqalar');
SELECT t.eq((:'pay'::jsonb->>'total')::bigint, 30000::bigint, 'jami');
SELECT t.eq((tc_pay(jsonb_build_object('id', :'se', 'payment_type', 'naqd'))->>'replayed')::boolean, true, 'to''lov idempotent');
SELECT t.raises(format($$SELECT tc_extra_add('{"session_id":"%s","item_id":"%s"}')$$, :'se', :'i1'), 'session_closed');
SELECT t.raises(format($$SELECT tc_cancel('%s', '  ')$$, :'se2'), 'reason_required');
SELECT tc_cancel(:'se2', 'Xato bosildi');
SELECT t.eq((SELECT amount FROM acc_auto_lines WHERE source = 'soatlik_klub'), 30000::bigint, 'provodka klub');

-- ---- avtoturargoh
SELECT pk_settings_save('{"capacity":2,"free_min":15,"hour_price":5000,"day_price":40000,"sub_price":300000}');
SELECT (pk_enter('{"plate":"01 a 123 bc","idempotency_key":"pk-1"}')->>'id') AS e1 \gset
SELECT t.eq((SELECT plate FROM pk_entries WHERE id = :'e1'), '01A123BC', 'raqam me''yorlandi');
SELECT t.raises($$SELECT pk_enter('{"plate":"01A123BC"}')$$, 'car_inside');
SELECT t.raises($$SELECT pk_enter('{"plate":"x"}')$$, 'invalid_plate');
SELECT (pk_enter('{"plate":"10B456CD"}')->>'id') AS e2 \gset
SELECT t.raises($$SELECT pk_enter('{"plate":"30C789DE"}')$$, 'parking_full');
UPDATE pk_entries SET entered_at = now() - interval '2 hours 10 minutes' WHERE id = :'e1';
SELECT t.eq((pk_bill(:'e1')->>'amount')::bigint, 15000::bigint, '3 soat');
SELECT t.raises(format($$SELECT pk_exit('{"id":"%s"}')$$, :'e1'), 'invalid_payment_type');
SELECT t.eq((pk_exit(jsonb_build_object('id', :'e1', 'payment_type', 'karta'))->>'amount')::bigint, 15000::bigint, 'chiqish');
SELECT t.eq((pk_exit(jsonb_build_object('id', :'e1', 'payment_type', 'karta'))->>'replayed')::boolean, true, 'chiqish idempotent');
-- Bepul vaqtda to'lovsiz
SELECT t.eq((pk_exit(jsonb_build_object('id', :'e2'))->>'amount')::bigint, 0::bigint, 'bepul');
-- Abonent: bepul chiqadi; uzaytirish amaldagisi tugagach
SELECT pk_sub_add('{"plate":"01A123BC","owner_name":"Aziz","phone":"+998901112233","months":1,"payment_type":"naqd"}') AS sub \gset
SELECT t.eq((:'sub'::jsonb->>'amount')::bigint, 300000::bigint, 'abonent narxi');
SELECT t.eq((pk_sub_add('{"plate":"01A123BC","months":1,"payment_type":"naqd"}')->>'start_on')::date, (:'sub'::jsonb->>'end_on')::date + 1, 'uzaytirish');
SELECT (pk_enter('{"plate":"01A123BC"}')->>'id') AS e3 \gset
UPDATE pk_entries SET entered_at = now() - interval '5 hours' WHERE id = :'e3';
SELECT t.eq((pk_exit(jsonb_build_object('id', :'e3'))->>'subscribed')::boolean, true, 'abonent bepul');
SELECT t.eq((SELECT sum(amount)::bigint FROM acc_auto_lines WHERE source LIKE 'turargoh%'), 615000::bigint, 'provodka turargoh');

-- ---- bog'cha
SELECT (kg_group_save('{"name":"Quyoncha","price":1000000,"meal_refund":20000,"capacity":2}')->>'id') AS g1 \gset
SELECT t.raises($$SELECT kg_group_save('{"name":"Quyoncha","price":1}')$$, 'kg_group_exists');
SELECT (kg_child_save(jsonb_build_object('name', 'Ali', 'parent_phone', '+998901230001', 'group_id', :'g1', 'discount_pct', 10))->>'id') AS c1 \gset
SELECT (kg_child_save(jsonb_build_object('name', 'Vali', 'parent_phone', '+998901230002', 'group_id', :'g1'))->>'id') AS c2 \gset
SELECT t.raises(format($$SELECT kg_child_save('{"name":"Sobir","parent_phone":"+998901230003","group_id":"%s"}')$$, :'g1'), 'kg_group_full');
SELECT t.eq((kg_generate(local_day(now(), 'Asia/Tashkent'))->>'sum')::bigint, 1900000::bigint, 'oylik: 900 000 + 1 000 000');
SELECT t.eq((kg_generate(local_day(now(), 'Asia/Tashkent'))->>'charges')::int, 0, 'takrorlanmaydi');
SELECT t.eq(kg_balance(:'c1'), 900000::bigint, 'chegirma bilan qarz');
-- Davomat: kelmadi — ovqat puli ayiriladi; keyin to'g'rilansa qaytadi
SELECT kg_attendance_mark(jsonb_build_object('group_id', :'g1', 'marks', jsonb_build_array(jsonb_build_object('child_id', :'c1', 'present', false), jsonb_build_object('child_id', :'c2', 'present', true))));
SELECT t.eq(kg_balance(:'c1'), 880000::bigint, 'kelmagan kun');
SELECT kg_attendance_mark(jsonb_build_object('group_id', :'g1', 'marks', jsonb_build_array(jsonb_build_object('child_id', :'c1', 'present', true))));
SELECT t.eq(kg_balance(:'c1'), 900000::bigint, 'to''g''rilandi');
SELECT t.raises(format($$SELECT kg_attendance_mark('{"group_id":"%s","day":"2099-01-01","marks":[]}')$$, :'g1'), 'invalid_day');
SELECT (kg_pay(jsonb_build_object('child_id', :'c1', 'amount', 500000, 'payment_type', 'naqd', 'idempotency_key', 'kg-1'))->>'id') AS p1 \gset
SELECT t.eq((kg_pay(jsonb_build_object('child_id', :'c1', 'amount', 500000, 'payment_type', 'naqd', 'idempotency_key', 'kg-1'))->>'replayed')::boolean, true, 'to''lov idempotent');
SELECT t.eq(kg_balance(:'c1'), 400000::bigint, 'to''lovdan keyin');
SELECT t.eq((SELECT amount FROM acc_auto_lines WHERE source = 'bogcha_tolovi'), 500000::bigint, 'provodka bog''cha');
SELECT kg_pay_cancel(:'p1');
SELECT t.eq(kg_balance(:'c1'), 900000::bigint, 'to''lov bekor');
SELECT t.eq((onboarding_status()->'done'->>'kg_groups')::boolean, true, 'yo''riqnoma kaliti');

SELECT t.ctx(:'tb', :'ub');
SELECT t.eq((SELECT count(*) FROM kg_children), 0::bigint, 'B ko''rmaydi');
SELECT t.raises($$SELECT tc_station_save('{"name":"X","hour_price":1}')$$, 'module_disabled');
RESET ROLE;
