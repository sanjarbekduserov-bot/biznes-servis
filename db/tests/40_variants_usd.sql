-- 052: variantlar (birikmalar, takrorlanmaydi, shablon sotilmaydi, variant oddiy tovardek), dollar narx va kurs (qayta narxlash, yaxlitlash).
SELECT v AS tb FROM t.ids WHERE k = 'tb' \gset
SELECT v AS ub FROM t.ids WHERE k = 'ub' \gset
SELECT (admin_create_tenant('{"slug":"var-q","name":"Q kiyim","modules":["shop"],"owner":{"name":"Qodir","phone":"+998903333491","pin_hash":"x"}}')->>'tenant_id') AS tq \gset
SELECT id AS uq FROM users WHERE phone = '+998903333491' \gset

SET ROLE app_user;
SELECT t.ctx(:'tq', :'uq');
SELECT (create_product('{"code":"KR","name":"Krossovka Nike","category":"Poyabzal","sell_price":900000,"buy_price":600000}')->>'id') AS tp \gset
SELECT product_make_variants(jsonb_build_object('template_id', :'tp', 'attributes', '{"Rang":["Qora","Oq"],"O''lcham":["40","41","42"]}'::jsonb)) AS v \gset
SELECT t.eq((:'v'::jsonb->>'created')::int, 6, '2 rang × 3 o''lcham');
SELECT t.eq((SELECT (has_variants, track_stock)::text FROM products WHERE id = :'tp'), '(t,f)', 'shablonga aylandi');
SELECT t.eq((SELECT name FROM products WHERE variant_of = :'tp' AND attrs = '{"Rang":"Qora","O''lcham":"41"}'), 'Krossovka Nike — 41 / Qora', 'variant nomi');
SELECT t.eq((SELECT count(DISTINCT code)::int FROM products WHERE variant_of = :'tp'), 6, 'kodlari noyob');
-- Yangi o'lcham qo'shilsa — faqat yetishmaganlari
SELECT t.eq((product_make_variants(jsonb_build_object('template_id', :'tp', 'attributes', '{"Rang":["Qora","Oq"],"O''lcham":["40","41","42","43"]}'::jsonb))->>'created')::int, 2, 'faqat 43');
-- Qoldig'i bor tovarni shablonga aylantirib bo'lmaydi
SELECT (create_product('{"code":"SH","name":"Shim","sell_price":200000,"initial_stock":5}')->>'id') AS sh \gset
SELECT t.raises(format($$SELECT product_make_variants('{"template_id":"%s","attributes":{"O''lcham":["S","M"]}}')$$, :'sh'), 'template_has_stock');
-- Variantga kirim va sotuv — oddiy tovardek; shablonni sotib bo'lmaydi
SELECT id AS v41 FROM products WHERE variant_of = :'tp' AND attrs = '{"Rang":"Qora","O''lcham":"41"}' \gset
SELECT create_purchase(jsonb_build_object('payment_type', 'naqd', 'items', jsonb_build_array(jsonb_build_object('product_id', :'v41', 'qty', 3, 'buy_price', 600000))));
SELECT create_sale(jsonb_build_object('payment_type', 'naqd', 'items', jsonb_build_array(jsonb_build_object('product_id', :'v41', 'qty', 1))));
SELECT t.eq((SELECT stock FROM products WHERE id = :'v41'), 2::numeric, 'variant qoldig''i');
SELECT t.raises(format($$SELECT create_sale('{"payment_type":"naqd","items":[{"product_id":"%s","qty":1}]}')$$, :'tp'), 'variant_required');
SELECT t.raises(format($$SELECT create_purchase('{"payment_type":"naqd","items":[{"product_id":"%s","qty":1,"buy_price":1}]}')$$, :'tp'), 'variant_required');

-- ---- dollar narx
SELECT t.raises(format($$SELECT product_set_usd('{"id":"%s","usd_price":75}')$$, :'tp'), 'rate_missing');
SELECT t.eq((set_usd_rate('{"rate":12650}')->>'repriced')::int, 0, 'hali dollar narxli tovar yo''q');
SELECT t.eq((product_set_usd(jsonb_build_object('id', :'tp', 'usd_price', 75))->>'sell_price')::bigint, 949000::bigint, '75 × 12 650 = 948 750 → 949 000');
SELECT t.eq((SELECT count(*)::int FROM products WHERE variant_of = :'tp' AND usd_price = 75 AND sell_price = 949000), 8, 'variantlarga ham');
-- Kurs ko'tarildi — hammasi qayta narxlanadi; 100 so'mga yaxlitlash
SELECT t.eq((set_usd_rate('{"rate":12800,"round_to":100}')->>'repriced')::int, 9, 'shablon + 8 variant');
SELECT t.eq((SELECT sell_price FROM products WHERE id = :'v41'), 960000::bigint, '75 × 12 800');
SELECT t.eq(usd_rate(), 12800::numeric, 'joriy kurs');
-- Bitta variantning o'z narxi: shablon o'zgarsa unga tegmaydi
SELECT product_set_usd(jsonb_build_object('id', :'v41', 'usd_price', 80));
SELECT product_set_usd(jsonb_build_object('id', :'tp', 'usd_price', 70));
SELECT t.eq((SELECT usd_price FROM products WHERE id = :'v41'), 80::numeric, 'o''z narxi saqlandi');
SELECT t.eq((SELECT count(*)::int FROM products WHERE variant_of = :'tp' AND usd_price = 70), 7, 'qolganlari yangilandi');

SELECT t.ctx(:'tb', :'ub');
SELECT t.eq((SELECT count(*) FROM currency_rates), 0::bigint, 'B kursni ko''rmaydi');
RESET ROLE;
