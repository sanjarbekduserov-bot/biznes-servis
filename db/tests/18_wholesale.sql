-- 017: narx turlari, qarz limiti, buyurtma → yig'ish → yetkazish (sotuv), izolyatsiya.
SELECT v AS ta FROM t.ids WHERE k = 'ta' \gset
SELECT v AS ua FROM t.ids WHERE k = 'ua' \gset
SELECT v AS tb FROM t.ids WHERE k = 'tb' \gset
SELECT v AS ub FROM t.ids WHERE k = 'ub' \gset

UPDATE tenants SET modules = ARRAY['shop','wholesale'] WHERE id = :'ta';

SET ROLE app_user;
SELECT t.ctx(:'ta', :'ua');
SELECT (create_product('{"code":"WS1","name":"Un 50 kg","sell_price":400000,"buy_price":330000,"initial_stock":100}')->>'id') AS flour \gset
SELECT (create_product('{"code":"WS2","name":"Shakar 50 kg","sell_price":600000,"buy_price":520000,"initial_stock":100}')->>'id') AS sugar \gset

-- Narx turi: ulgurji — un 370000; shakar ro'yxatda yo'q → sotuv narxi
SELECT (ws_save_price_list('{"name":"Ulgurji"}')->>'id') AS lst \gset
SELECT t.raises($$SELECT ws_save_price_list('{"name":"ulgurji"}')$$, 'price_list_exists');
SELECT ws_set_prices(format('{"list_id":"%s","items":[{"product_id":"%s","price":370000}]}', :'lst', :'flour')::jsonb);
SELECT t.eq(list_price(:'flour', :'lst'), 370000::bigint, 'ro''yxatdagi narx');
SELECT t.eq(list_price(:'sugar', :'lst'), 600000::bigint, 'ro''yxatda yo''q — sotuv narxi');

-- Mijoz: narx turi va limit 5 mln
SELECT (create_sale(format('{"payment_type":"naqd","customer":{"name":"Baraka market","phone":"+998901234500"},"items":[{"product_id":"%s","qty":1}]}', :'flour')::jsonb)->>'customer_id') AS cust \gset
SELECT ws_set_customer_terms(format('{"customer_id":"%s","price_list_id":"%s","credit_limit":5000000}', :'cust', :'lst')::jsonb);
-- Kassada shu mijozga sotuv — ulgurji narx o'zi qo'yiladi
SELECT t.eq((create_sale(format('{"payment_type":"naqd","customer":{"id":"%s"},"items":[{"product_id":"%s","qty":2}]}', :'cust', :'flour')::jsonb)->>'total')::bigint,
  740000::bigint, 'mijoz narx turi');
-- So'rovda narx turi — mijozsiz ham
SELECT t.eq((create_sale(format('{"payment_type":"naqd","price_list_id":"%s","items":[{"product_id":"%s","qty":1}]}', :'lst', :'flour')::jsonb)->>'total')::bigint,
  370000::bigint, 'so''rovdagi narx turi');
SELECT t.raises(format($$SELECT create_sale('{"payment_type":"naqd","price_list_id":"%s","items":[{"product_id":"%s","qty":1}]}')$$,
  '00000000-0000-7000-8000-000000000000', :'flour'), 'price_list_not_found');

-- Qarz limiti: 10 × 370000 = 3.7 mln — o'tadi; yana 5 × 370000 = 1.85 mln → 5.55 mln > 5 mln — rad
SELECT create_sale(format('{"payment_type":"nasiya","customer":{"id":"%s"},"items":[{"product_id":"%s","qty":10}]}', :'cust', :'flour')::jsonb);
SELECT t.raises(format($$SELECT create_sale('{"payment_type":"nasiya","customer":{"id":"%s"},"items":[{"product_id":"%s","qty":5}]}')$$, :'cust', :'flour'), 'credit_limit');
-- Limitsiz mijoz — cheksiz
SELECT ws_set_customer_terms(format('{"customer_id":"%s","credit_limit":null}', :'cust')::jsonb);
SELECT create_sale(format('{"payment_type":"nasiya","customer":{"id":"%s"},"items":[{"product_id":"%s","qty":5}]}', :'cust', :'flour')::jsonb);
SELECT ws_set_customer_terms(format('{"customer_id":"%s","credit_limit":20000000}', :'cust')::jsonb);

-- Buyurtma: agent oladi → yig'iladi → yetkaziladi (nasiya), tovar shu paytda ayiriladi
SELECT (create_user('{"name":"Agent Botir","phone":"+998905550401","role":"agent","pin_hash":"h"}')->>'id') AS agent \gset
SELECT t.ctx(:'ta', :'agent');
SELECT stock AS st0 FROM products WHERE id = :'sugar' \gset
SELECT ws_order_save(format('{"customer":{"id":"%s"},"deliver_on":"2030-01-01","address":"Chilonzor 5","items":[{"product_id":"%s","qty":3},{"product_id":"%s","qty":2}]}',
  :'cust', :'flour', :'sugar')::jsonb) AS o \gset
SELECT :'o'::jsonb->>'id' AS oid \gset
SELECT t.eq((SELECT sum(qty * price)::bigint FROM ws_order_items WHERE order_id = :'oid'), (3 * 370000 + 2 * 600000)::bigint, 'buyurtma narxlari');
SELECT t.eq((SELECT stock FROM products WHERE id = :'sugar'), :'st0'::numeric, 'buyurtmada ombor o''zgarmaydi');
SELECT ws_order_status(:'oid', 'packing');
SELECT t.raises(format($$SELECT ws_order_status('%s', 'new')$$, :'oid'), 'invalid_status');
SELECT ws_order_deliver(format('{"id":"%s","idempotency_key":"ws-deliver-0001","payment_type":"nasiya"}', :'oid')::jsonb) AS d \gset
SELECT t.eq((:'d'::jsonb->>'total')::bigint, 2310000::bigint, 'yetkazish summasi');
SELECT t.eq((SELECT stock FROM products WHERE id = :'sugar'), :'st0'::numeric - 2, 'yetkazishda ombordan chiqdi');
SELECT t.eq((SELECT status FROM ws_orders WHERE id = :'oid'), 'delivered', 'yetkazildi');
SELECT t.eq((ws_order_deliver(format('{"id":"%s","idempotency_key":"ws-deliver-0001","payment_type":"nasiya"}', :'oid')::jsonb)->>'id'),
  :'d'::jsonb->>'id', 'takror — o''sha sotuv');
SELECT t.raises(format($$SELECT ws_order_save('{"id":"%s","note":"x"}')$$, :'oid'), 'order_closed');
-- Bekor qilish
SELECT ws_order_save(format('{"customer":{"id":"%s"},"items":[{"product_id":"%s","qty":1}]}', :'cust', :'flour')::jsonb)->>'id' AS o2 \gset
SELECT ws_order_status(:'o2', 'cancelled');
SELECT t.raises(format($$SELECT ws_order_deliver('{"id":"%s","idempotency_key":"ws-deliver-0002","payment_type":"naqd"}')$$, :'o2'), 'order_closed');

-- Modul o'chiq do'kon va izolyatsiya
SELECT t.ctx(:'tb', :'ub');
SELECT t.raises($$SELECT ws_save_price_list('{"name":"X"}')$$, 'module_disabled');
SELECT t.eq((SELECT count(*) FROM price_lists), 0::bigint, 'B narx turlarini ko''rmaydi');
SELECT t.eq((SELECT count(*) FROM price_list_items), 0::bigint, 'B narxlarni ko''rmaydi');
SELECT t.eq((SELECT count(*) FROM ws_orders), 0::bigint, 'B buyurtmalarni ko''rmaydi');
SELECT t.raises(format($$SELECT create_sale('{"payment_type":"naqd","price_list_id":"%s","items":[{"product_id":"%s","qty":1}]}')$$, :'lst', :'flour'), 'product_not_found');
RESET ROLE;
UPDATE tenants SET modules = ARRAY['shop'] WHERE id = :'ta';
