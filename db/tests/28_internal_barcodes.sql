-- 027: ichki EAN-13 — nazorat raqami, kodi borlarga tegmaydi, ketma-ket, takror chaqiruv, izolyatsiya.
SELECT v AS tb FROM t.ids WHERE k = 'tb' \gset
SELECT v AS ub FROM t.ids WHERE k = 'ub' \gset
SELECT (admin_create_tenant('{"slug":"yorliq-f","name":"F market","owner":{"name":"Farhod","phone":"+998903333371","pin_hash":"x"}}')->>'tenant_id') AS tf \gset
SELECT id AS uf FROM users WHERE phone = '+998903333371' \gset

SET ROLE app_user;
SELECT t.eq(ean13_check('400638133393'), 1, 'mashhur namuna 4006381333931');
SELECT t.eq(ean13_check('590123412345'), 7, 'namuna 5901234123457');
SELECT t.ctx(:'tf', :'uf');
SELECT (create_product('{"code":"P1","name":"Olma","sell_price":12000,"unit":"kg"}')->>'id') AS p1 \gset
SELECT (create_product('{"code":"P2","name":"Nok","sell_price":15000,"unit":"kg"}')->>'id') AS p2 \gset
SELECT (create_product('{"code":"P3","name":"Sharbat","sell_price":9000,"barcodes":["4780000099998"]}')->>'id') AS p3 \gset

SELECT product_gen_barcodes(ARRAY[:'p1', :'p2', :'p3']::uuid[]) AS g \gset
SELECT t.eq(jsonb_array_length(:'g'::jsonb), 2, 'faqat kodi yo''q ikki tovar');
SELECT t.eq((SELECT code FROM barcodes WHERE product_id = :'p1'), '2000000000015', 'birinchi: 20 + 0000000001 + nazorat 5');
SELECT t.eq((SELECT code FROM barcodes WHERE product_id = :'p2'), '2000000000022', 'ikkinchi');
SELECT t.eq((SELECT count(*) FROM barcodes WHERE product_id = :'p3'), 1::bigint, 'mavjud kodga tegilmadi');
SELECT t.eq(jsonb_array_length(product_gen_barcodes(ARRAY[:'p1']::uuid[])), 0, 'takror — yangi kod yo''q');
SELECT (create_product('{"code":"P4","name":"Uzum","sell_price":20000,"unit":"kg"}')->>'id') AS p4 \gset
SELECT t.eq(product_gen_barcodes(ARRAY[:'p4']::uuid[])->0->>'code', '2000000000039', 'tartib davom etadi');

SELECT t.ctx(:'tb', :'ub');
SELECT t.eq(jsonb_array_length(product_gen_barcodes(ARRAY[:'p1']::uuid[])), 0, 'B boshqa do''kon tovariga kod bera olmaydi');
RESET ROLE;
