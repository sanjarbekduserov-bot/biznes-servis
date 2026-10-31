-- 026: tavsiya (min qoldiq, kunlik sotuv, qadoqqa yaxlitlash, yo'ldagi miqdor), buyurtma holatlari, qisman va to'liq qabul
-- (kirim, qoldiq, idempotent), USD kurs bilan, izolyatsiya.
SELECT v AS tb FROM t.ids WHERE k = 'tb' \gset
SELECT v AS ub FROM t.ids WHERE k = 'ub' \gset
SELECT (admin_create_tenant('{"slug":"buyurtma-e","name":"E market","owner":{"name":"Elyor","phone":"+998903333361","pin_hash":"x"}}')->>'tenant_id') AS te \gset
SELECT id AS ue FROM users WHERE phone = '+998903333361' \gset

SET ROLE app_user;
SELECT t.ctx(:'te', :'ue');
SELECT (create_product('{"code":"A1","name":"Yog''","sell_price":13000,"buy_price":10000,"initial_stock":2,"min_stock":5}')->>'id') AS a \gset
SELECT set_product_pack(jsonb_build_object('id', :'a', 'pack_unit', 'quti', 'pack_size', 12));
SELECT (create_product('{"code":"B1","name":"Tuz","sell_price":3000,"buy_price":2000,"initial_stock":100,"min_stock":5}')->>'id') AS b \gset
SELECT (create_product('{"code":"C1","name":"Suv","sell_price":4000,"buy_price":2500,"initial_stock":60}')->>'id') AS c \gset
-- 54 ta suv sotildi → kunlik 1.8, qoldiq 6 < 7 kunlik
SELECT create_sale(jsonb_build_object('payment_type','naqd','items', jsonb_build_array(jsonb_build_object('product_id',:'c','qty',54))));
-- Yog' oldin "Ulgurji baza"dan olingan — tavsiyada shu ta'minotchi
SELECT create_purchase(jsonb_build_object('payment_type','naqd','supplier','Ulgurji baza','items', jsonb_build_array(jsonb_build_object('product_id',:'a','qty',1,'buy_price',10000))));
SELECT id AS sup FROM suppliers WHERE name = 'Ulgurji baza' \gset

CREATE TEMP TABLE sg AS SELECT * FROM po_suggest(14);
SELECT t.eq((SELECT suggest FROM sg WHERE product_id = :'a'), 12::numeric, 'yog'': 10 − 3 = 7 → 1 quti (12)');
SELECT t.eq((SELECT supplier_id FROM sg WHERE product_id = :'a'), :'sup'::uuid, 'oxirgi kirimdagi ta''minotchi');
SELECT t.eq((SELECT suggest FROM sg WHERE product_id = :'c'), 20::numeric, 'suv: 1.8 × 14 = 25.2 − 6 → 20 (butun)');
SELECT t.eq((SELECT count(*) FROM sg WHERE product_id = :'b'), 0::bigint, 'tuz yetarli — tavsiya yo''q');

-- Buyurtma: qoralama → yuborildi
SELECT po_save(jsonb_build_object('supplier_id', :'sup', 'items', jsonb_build_array(
  jsonb_build_object('product_id', :'a', 'qty', 12, 'price', 10500), jsonb_build_object('product_id', :'c', 'qty', 20, 'price', 2400)))) AS po \gset
SELECT (:'po'::jsonb->>'id') AS o \gset
SELECT t.raises(format($$SELECT po_save('{"supplier_id":"%s","items":[{"product_id":"%s","qty":1,"price":1},{"product_id":"%s","qty":2,"price":1}]}')$$, :'sup', :'a', :'a'), 'duplicate_item');
SELECT t.raises(format($$SELECT po_receive('{"order_id":"%s","payment_type":"naqd","items":[{"product_id":"%s","qty":1}]}')$$, :'o', :'a'), 'po_not_open');
SELECT po_status(:'o', 'sent');
SELECT t.raises(format($$SELECT po_save('{"id":"%s","supplier_id":"%s","items":[{"product_id":"%s","qty":1,"price":1}]}')$$, :'o', :'sup', :'a'), 'po_not_draft');
SELECT t.eq((SELECT count(*) FROM po_suggest(14) WHERE product_id = :'a'), 0::bigint, 'yo''ldagi buyurtma hisobga olindi');
SELECT t.eq((SELECT supplier_id FROM products WHERE id = :'c'), :'sup'::uuid, 'suvga ta''minotchi eslab qolindi');

-- Qisman qabul: yog' 12, suv 5 → partial; ikki marta bosilsa — bitta kirim
SELECT po_receive(jsonb_build_object('order_id', :'o', 'payment_type', 'nasiya', 'idempotency_key', 'po-r-1', 'items', jsonb_build_array(
  jsonb_build_object('product_id', :'a', 'qty', 12), jsonb_build_object('product_id', :'c', 'qty', 5)))) AS r1 \gset
SELECT t.eq(:'r1'::jsonb->>'status', 'partial', 'qisman qabul');
SELECT t.eq((:'r1'::jsonb->>'total')::bigint, 138000::bigint, 'kirim: 12 × 10 500 + 5 × 2 400');
SELECT t.eq((po_receive(jsonb_build_object('order_id', :'o', 'payment_type', 'nasiya', 'idempotency_key', 'po-r-1', 'items', jsonb_build_array(
  jsonb_build_object('product_id', :'a', 'qty', 12))))->>'purchase_id'), :'r1'::jsonb->>'purchase_id', 'takroriy — o''sha kirim');
SELECT t.eq((SELECT stock FROM products WHERE id = :'a'), 15::numeric, 'yog'' qoldig''i 3 + 12');
SELECT t.eq((SELECT payment_type FROM purchases WHERE id = (:'r1'::jsonb->>'purchase_id')::uuid), 'nasiya', 'ta''minotchiga qarz');
SELECT t.raises(format($$SELECT po_receive('{"order_id":"%s","payment_type":"naqd","items":[{"product_id":"%s","qty":1}]}')$$, :'o', :'b'), 'product_not_in_order');
-- Qolgan 15 suv, boshqa narxda → received
SELECT po_receive(jsonb_build_object('order_id', :'o', 'payment_type', 'naqd', 'items', jsonb_build_array(
  jsonb_build_object('product_id', :'c', 'qty', 15, 'price', 2600)))) AS r2 \gset
SELECT t.eq(:'r2'::jsonb->>'status', 'received', 'to''liq qabul');
SELECT t.eq((SELECT count(*) FROM po_receipts WHERE order_id = :'o'), 2::bigint, 'ikki kirim');
SELECT t.raises(format($$SELECT po_status('%s', 'cancelled')$$, :'o'), 'invalid_status');

-- USD buyurtma: 1.25 $ × 12 800 = 16 000 so'm
SELECT t.raises(format($$SELECT po_save('{"supplier_id":"%s","currency":"USD","items":[{"product_id":"%s","qty":1,"price":1}]}')$$, :'sup', :'b'), 'rate_required');
SELECT po_save(jsonb_build_object('supplier_id', :'sup', 'currency', 'USD', 'rate', 12800, 'items', jsonb_build_array(
  jsonb_build_object('product_id', :'b', 'qty', 10, 'price', 1.25))))->>'id' AS ou \gset
SELECT po_status(:'ou', 'sent');
SELECT t.eq((po_receive(jsonb_build_object('order_id', :'ou', 'payment_type', 'naqd', 'items', jsonb_build_array(
  jsonb_build_object('product_id', :'b', 'qty', 10))))->>'total')::bigint, 160000::bigint, 'dollar kurs bo''yicha so''mga');

-- Izolyatsiya
SELECT t.ctx(:'tb', :'ub');
SELECT t.eq((SELECT count(*) FROM po_orders), 0::bigint, 'B buyurtmalarni ko''rmaydi');
SELECT t.eq((SELECT count(*) FROM po_items), 0::bigint, 'B qatorlarni ko''rmaydi');
SELECT t.eq((SELECT count(*) FROM po_receipts), 0::bigint, 'B qabullarni ko''rmaydi');
RESET ROLE;
