-- 058: kirim xarajati — taqsimlash, o'rtacha tannarx, sotilgan qism, smena, provodka, bekor qilish, izolyatsiya.
SELECT v AS tb FROM t.ids WHERE k = 'tb' \gset
SELECT v AS ub FROM t.ids WHERE k = 'ub' \gset
SELECT (admin_create_tenant('{"slug":"land-c","name":"Import","modules":["shop"],"owner":{"name":"Laziz","phone":"+998903333581","pin_hash":"x"}}')->>'tenant_id') AS tl \gset
SELECT id AS ul FROM users WHERE phone = '+998903333581' \gset

SET ROLE app_user;
SELECT t.ctx(:'tl', :'ul');
SELECT (create_product('{"code":"A","name":"Choynak","sell_price":200000,"buy_price":0}')->>'id') AS pa \gset
SELECT (create_product('{"code":"B","name":"Piyola","sell_price":30000,"buy_price":0}')->>'id') AS pb \gset
-- Kirim: 10 × 100 000 = 1 000 000; 100 × 10 000 = 1 000 000
SELECT (create_purchase(jsonb_build_object('payment_type', 'naqd', 'items', jsonb_build_array(
  jsonb_build_object('product_id', :'pa', 'qty', 10, 'buy_price', 100000),
  jsonb_build_object('product_id', :'pb', 'qty', 100, 'buy_price', 10000))))->>'id') AS pu \gset

-- Ko'rsatish: summa bo'yicha yarmi-yarmi; miqdor bo'yicha 10:100
SELECT t.eq((SELECT share FROM landed_alloc(:'pu', 400000, 'amount') WHERE name = 'Choynak'), 200000::bigint, 'summa bo''yicha');
SELECT t.eq((SELECT share FROM landed_alloc(:'pu', 110000, 'qty') WHERE name = 'Piyola'), 100000::bigint, 'miqdor bo''yicha');
-- Yaxlitlash: yig'indi aynan summa
SELECT t.eq((SELECT sum(share)::bigint FROM landed_alloc(:'pu', 100001, 'qty')), 100001::bigint, 'yig''indi aniq');

SELECT t.raises(format($$SELECT landed_add('{"purchase_id":"%s","kind":"transport","amount":0,"method":"naqd"}')$$, :'pu'), 'invalid_amount');
SELECT t.raises(format($$SELECT landed_add('{"purchase_id":"%s","kind":"sayohat","amount":5,"method":"naqd"}')$$, :'pu'), 'invalid_item');
SELECT t.raises(format($$SELECT landed_add('{"purchase_id":"%s","kind":"transport","amount":5,"method":"nasiya"}')$$, :'pu'), 'invalid_payment_type');
SELECT t.raises(format($$SELECT landed_add('{"purchase_id":"%s","kind":"transport","amount":5,"method":"naqd"}')$$, :'ul'), 'purchase_not_found');

SELECT (shift_open('{"opening_cash":1000000}')->>'id') AS sh \gset
SELECT (landed_add(jsonb_build_object('purchase_id', :'pu', 'kind', 'transport', 'amount', 400000, 'method', 'naqd', 'split', 'amount', 'idempotency_key', 'land-c-1'))->>'id') AS l1 \gset
SELECT t.eq((SELECT buy_price FROM products WHERE id = :'pa'), 120000::bigint, 'choynak: 100 000 + 200 000 / 10');
SELECT t.eq((SELECT buy_price FROM products WHERE id = :'pb'), 12000::bigint, 'piyola: 10 000 + 200 000 / 100');
SELECT t.eq((landed_add(jsonb_build_object('purchase_id', :'pu', 'kind', 'transport', 'amount', 400000, 'method', 'naqd', 'split', 'amount', 'idempotency_key', 'land-c-1'))->>'replayed')::boolean, true, 'idempotent');
SELECT t.eq((SELECT buy_price FROM products WHERE id = :'pa'), 120000::bigint, 'takrorda o''zgarmadi');
SELECT t.eq((shift_summary(:'sh')->>'cash_landed')::bigint, 400000::bigint, 'smena: chiqim');
SELECT t.eq((shift_summary(:'sh')->>'expected_cash')::bigint, 600000::bigint, 'smena: kutilgan naqd');
SELECT t.eq((SELECT amount FROM acc_auto_lines WHERE source = 'kirim_xarajati' AND dt = '2910'), 400000::bigint, 'provodka 2910');

-- Bekor qilish: hali harakat yo'q — eski tannarx
SELECT landed_cancel(:'l1');
SELECT t.eq((SELECT buy_price FROM products WHERE id = :'pa'), 100000::bigint, 'bekor: choynak');
SELECT t.eq((shift_summary(:'sh')->>'cash_landed')::bigint, 0::bigint, 'bekor: smena');
SELECT t.eq((SELECT count(*) FROM acc_auto_lines WHERE source = 'kirim_xarajati'), 0::bigint, 'bekor: provodka');

-- Yarmi sotilgan: 5 ta choynak sotildi. Xarajat summa bo'yicha 400 000 → choynakka 200 000: 100 000 omborga, 100 000 tannarxga
SELECT create_sale(jsonb_build_object('payment_type', 'naqd', 'items', jsonb_build_array(jsonb_build_object('product_id', :'pa', 'qty', 5))));
SELECT (landed_add(jsonb_build_object('purchase_id', :'pu', 'kind', 'bojxona', 'amount', 400000, 'method', 'karta', 'split', 'amount'))->>'id') AS l2 \gset
SELECT t.eq((SELECT to_cogs FROM landed_costs WHERE id = :'l2'), 100000::bigint, 'sotilgan qism');
SELECT t.eq((SELECT buy_price FROM products WHERE id = :'pa'), 120000::bigint, 'qolgan 5 ta: 100 000 + 100 000 / 5');
SELECT t.eq((SELECT amount FROM acc_auto_lines WHERE source = 'kirim_xarajati' AND dt = '9120'), 100000::bigint, 'provodka 9120');
SELECT t.eq((SELECT ct FROM acc_auto_lines WHERE source = 'kirim_xarajati' AND dt = '9120'), '5110', 'karta — hisob');
SELECT t.eq((expenses_period((now() AT TIME ZONE 'Asia/Tashkent')::date, (now() AT TIME ZONE 'Asia/Tashkent')::date)->'by_category'->>'kirim_xarajati')::bigint, 100000::bigint, 'sof foydaga');
-- Keyin sotuv bo'lsa bekor qilib bo'lmaydi
SELECT create_sale(jsonb_build_object('payment_type', 'naqd', 'items', jsonb_build_array(jsonb_build_object('product_id', :'pa', 'qty', 1))));
SELECT t.raises(format($$SELECT landed_cancel('%s')$$, :'l2'), 'landed_has_moves');

-- Tuzatish: shablon "kam qolgan"ga kirmaydi, variantlari kiradi
SELECT (create_product('{"code":"KM","name":"Ko''ylak","sell_price":100000,"buy_price":50000,"min_stock":2}')->>'id') AS pk \gset
SELECT product_make_variants(jsonb_build_object('template_id', :'pk', 'attributes', '{"Rang":["Oq"]}'::jsonb));
SELECT t.eq((SELECT count(*)::int FROM jsonb_array_elements(low_stock_list(:'tl')) x WHERE x->>'name' = 'Ko''ylak'), 0, 'shablon yo''q');
SELECT t.eq((SELECT count(*)::int FROM jsonb_array_elements(low_stock_list(:'tl')) x WHERE x->>'name' LIKE 'Ko''ylak —%'), 1, 'variant bor');

SELECT t.ctx(:'tb', :'ub');
SELECT t.eq((SELECT count(*) FROM landed_costs), 0::bigint, 'B ko''rmaydi');
SELECT t.raises(format($$SELECT landed_cancel('%s')$$, :'l2'), 'not_found');
RESET ROLE;
