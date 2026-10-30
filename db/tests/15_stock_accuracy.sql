-- 014: o'rtacha tannarx, qadoq (quti → dona), yaroqlilik muddati (FIFO), izolyatsiya.
SELECT v AS ta FROM t.ids WHERE k = 'ta' \gset
SELECT v AS ua FROM t.ids WHERE k = 'ua' \gset
SELECT v AS tb FROM t.ids WHERE k = 'tb' \gset
SELECT v AS ub FROM t.ids WHERE k = 'ub' \gset

SET ROLE app_user;
SELECT t.ctx(:'ta', :'ua');
SELECT local_day(now(), 'Asia/Tashkent') AS today \gset

-- O'rtacha tannarx: 10 × 1000 + 10 × 2000 → 1500; oxirgi kirim 2000
SELECT (create_product('{"code":"MA1","name":"Yog''","sell_price":3000,"buy_price":1000,"initial_stock":10}')->>'id') AS p \gset
SELECT create_purchase(format('{"payment_type":"naqd","items":[{"product_id":"%s","qty":10,"buy_price":2000}]}', :'p')::jsonb);
SELECT t.eq((SELECT buy_price FROM products WHERE id = :'p'), 1500::bigint, 'o''rtacha tannarx');
SELECT t.eq((SELECT last_buy_price FROM products WHERE id = :'p'), 2000::bigint, 'oxirgi kirim narxi');
SELECT t.eq((create_sale(format('{"payment_type":"naqd","items":[{"product_id":"%s","qty":2}]}', :'p')::jsonb)->>'profit')::bigint,
  (6000 - 3000)::bigint, 'sotuv foydasi o''rtacha tannarxdan');
-- 18 × 1500 + 2 × 1200 → 1470
SELECT create_purchase(format('{"payment_type":"naqd","items":[{"product_id":"%s","qty":2,"buy_price":1200}]}', :'p')::jsonb);
SELECT t.eq((SELECT buy_price FROM products WHERE id = :'p'), 1470::bigint, 'yana o''rtacha');
-- Qoldiq nol bo'lsa — yangi narx
SELECT (create_product('{"code":"MA2","name":"Bo''sh","sell_price":3000,"buy_price":900}')->>'id') AS p0 \gset
SELECT create_purchase(format('{"payment_type":"naqd","items":[{"product_id":"%s","qty":5,"buy_price":1100}]}', :'p0')::jsonb);
SELECT t.eq((SELECT buy_price FROM products WHERE id = :'p0'), 1100::bigint, 'qoldiqsiz — kirim narxi');

-- Qadoq: 1 quti = 12 dona, qadoq shtrix-kodi
SELECT set_product_pack(format('{"id":"%s","pack_unit":"quti","pack_size":12,"pack_barcode":"PACK0001"}', :'p')::jsonb);
SELECT t.eq((SELECT pack_size FROM products WHERE id = :'p'), 12::numeric, 'qadoq hajmi');
SELECT t.raises(format($$SELECT add_barcode('%s', 'PACK0001')$$, :'p0'), 'barcode_taken');
SELECT add_barcode(:'p0', 'ODDIY001');
SELECT t.raises(format($$SELECT set_product_pack('{"id":"%s","pack_unit":"quti","pack_size":6,"pack_barcode":"ODDIY001"}')$$, :'p'), 'barcode_taken');
SELECT t.raises(format($$SELECT set_product_pack('{"id":"%s","pack_unit":"quti","pack_size":0.5}')$$, :'p'), 'invalid_pack');
SELECT set_product_pack(format('{"id":"%s","pack_unit":"","pack_size":0}', :'p')::jsonb);
SELECT t.eq((SELECT pack_barcode IS NULL AND pack_size = 0 FROM products WHERE id = :'p'), true, 'qadoq o''chirildi');

-- Muddati: eski kirim 10 ta (+30 kun), yangi kirim 5 ta (+3 kun)
SELECT (create_product('{"code":"EX1","name":"Qatiq","sell_price":8000,"buy_price":6000}')->>'id') AS q \gset
SELECT create_purchase(format('{"payment_type":"naqd","items":[{"product_id":"%s","qty":10,"buy_price":6000,"expiry_date":"%s"}]}',
  :'q', (:'today'::date + 30)::text)::jsonb)->>'id' AS pur1 \gset
RESET ROLE;
UPDATE purchases SET created_at = now() - interval '2 days' WHERE id = :'pur1';
SET ROLE app_user;
SELECT t.ctx(:'ta', :'ua');
SELECT create_purchase(format('{"payment_type":"naqd","items":[{"product_id":"%s","qty":5,"buy_price":6000,"expiry_date":"%s"}]}',
  :'q', (:'today'::date + 3)::text)::jsonb);

SELECT expiring_goods(:'ta', 60) AS e \gset
SELECT t.eq((SELECT sum((x->>'qty')::numeric) FROM jsonb_array_elements(:'e'::jsonb) x WHERE x->>'name' = 'Qatiq'), 15::numeric, 'ikkala partiya');
SELECT t.eq((SELECT (x->>'qty')::numeric FROM jsonb_array_elements(expiring_goods(:'ta', 7)) x WHERE x->>'name' = 'Qatiq'), 5::numeric, '7 kun ichida — yangi partiya');
-- 12 ta sotildi → qoldiq 3, FIFO: eski partiya tugadi, qolgani yangi partiyadan
SELECT create_sale(format('{"payment_type":"naqd","items":[{"product_id":"%s","qty":12}]}', :'q')::jsonb);
SELECT expiring_goods(:'ta', 60) AS e2 \gset
SELECT t.eq((SELECT count(*) FROM jsonb_array_elements(:'e2'::jsonb) x WHERE x->>'name' = 'Qatiq'), 1::bigint, 'faqat yangi partiya qoldi');
SELECT t.eq((SELECT (x->>'qty')::numeric FROM jsonb_array_elements(:'e2'::jsonb) x WHERE x->>'name' = 'Qatiq'), 3::numeric, 'qolgan 3 ta');
SELECT t.eq((SELECT (x->>'days_left')::int FROM jsonb_array_elements(:'e2'::jsonb) x WHERE x->>'name' = 'Qatiq'), 3, 'qolgan kun');

-- Izolyatsiya: B do'kon A ning muddatli tovarlarini ko'rmaydi (RLS), A ning tenant_id'sini bersa ham
SELECT t.ctx(:'tb', :'ub');
SELECT t.eq(jsonb_array_length(expiring_goods(:'ta', 60)), 0, 'B A ni ko''rmaydi');
SELECT t.raises(format($$SELECT set_product_pack('{"id":"%s","pack_unit":"quti","pack_size":2}')$$, :'p'), 'product_not_found');
RESET ROLE;
