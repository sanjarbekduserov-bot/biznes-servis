-- 053: dollar kassa — naqd sotuvning dollar qismi, kurs faqat kiritilganlardan, qaytim chegarasi, smenada dollar, provodka.
SELECT (admin_create_tenant('{"slug":"usd-k","name":"Dollar kassa","modules":["shop"],"owner":{"name":"Ulug''bek","phone":"+998903333531","pin_hash":"x"}}')->>'tenant_id') AS tk \gset
SELECT id AS uk FROM users WHERE phone = '+998903333531' \gset

SET ROLE app_user;
SELECT t.ctx(:'tk', :'uk');
SELECT (create_product('{"code":"TV","name":"Televizor","sell_price":650000,"buy_price":500000,"initial_stock":10}')->>'id') AS tv \gset
SELECT set_usd_rate('{"rate":12800}');
SELECT (shift_open('{"opening_cash":100000,"opening_usd":20}')->>'id') AS sh \gset

SELECT (create_sale(jsonb_build_object('payment_type', 'naqd', 'items', jsonb_build_array(jsonb_build_object('product_id', :'tv', 'qty', 1))))->>'id') AS s1 \gset
SELECT t.raises(format($$SELECT sale_set_usd('{"sale_id":"%s","usd_cash":50,"usd_rate":13000}')$$, :'s1'), 'invalid_rate');
SELECT t.eq((sale_set_usd(jsonb_build_object('sale_id', :'s1', 'usd_cash', 50, 'usd_rate', 12800))->>'usd_uzs')::bigint, 640000::bigint, '50 × 12 800');
-- Takror (idempotent sotuv) — o'sha qiymat bilan xato yo'q; boshqa qiymat — xato
SELECT t.eq((sale_set_usd(jsonb_build_object('sale_id', :'s1', 'usd_cash', 50, 'usd_rate', 12800))->>'change')::bigint, 0::bigint, 'takror');
SELECT t.raises(format($$SELECT sale_set_usd('{"sale_id":"%s","usd_cash":60,"usd_rate":12800}')$$, :'s1'), 'usd_already_set');

SELECT (create_sale(jsonb_build_object('payment_type', 'karta', 'items', jsonb_build_array(jsonb_build_object('product_id', :'tv', 'qty', 1))))->>'id') AS s2 \gset
SELECT t.raises(format($$SELECT sale_set_usd('{"sale_id":"%s","usd_cash":10,"usd_rate":12800}')$$, :'s2'), 'usd_cash_only');

SELECT (create_sale(jsonb_build_object('payment_type', 'naqd', 'items', jsonb_build_array(jsonb_build_object('product_id', :'tv', 'qty', 1))))->>'id') AS s3 \gset
-- 200 $ = 2 560 000, qaytim 1 910 000 — 100 dollardan ko'p
SELECT t.raises(format($$SELECT sale_set_usd('{"sale_id":"%s","usd_cash":200,"usd_rate":12800}')$$, :'s3'), 'usd_too_much');
-- 100 $ = 1 280 000, qaytim 630 000 so'm
SELECT t.eq((sale_set_usd(jsonb_build_object('sale_id', :'s3', 'usd_cash', 100, 'usd_rate', 12800))->>'change')::bigint, 630000::bigint, 'qaytim so''mda');

-- Smena: so'm = 100 000 + 1 300 000 (naqd) − 640 000 − 1 280 000 = −520 000 (qaytim so'mdan); dollar = 20 + 150
SELECT t.eq((shift_summary(:'sh')->>'expected_usd')::numeric, 170::numeric, 'kutilgan dollar');
SELECT t.eq((shift_summary(:'sh')->>'expected_cash')::bigint, -520000::bigint, 'kutilgan so''m');
SELECT t.eq((SELECT sum(amount)::bigint FROM acc_auto_lines WHERE source = 'valyuta_kassa'), 1920000::bigint, 'provodka 5020 / 5010');
-- Bekor qilingan sotuvning dollar qismi hisobdan chiqadi
SELECT cancel_sale(:'s3', 'xato');
SELECT t.eq((shift_summary(:'sh')->>'expected_usd')::numeric, 70::numeric, 'bekordan keyin');
SELECT t.eq((shift_close(jsonb_build_object('shift_id', :'sh', 'closing_cash', 110000, 'closing_usd', 69))->>'difference_usd')::numeric, -1::numeric, 'dollar kamomadi');
SELECT t.eq((SELECT expected_usd FROM cash_shifts WHERE id = :'sh'), 70::numeric, 'saqlandi');
RESET ROLE;
