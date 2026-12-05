-- 015: retsept (masalliq hisobdan chiqadi), xizmat haqi, zal: stol → buyurtma → oshxona → to'lov; ruxsatlar, izolyatsiya.
SELECT v AS ta FROM t.ids WHERE k = 'ta' \gset
SELECT v AS ua FROM t.ids WHERE k = 'ua' \gset
SELECT v AS tb FROM t.ids WHERE k = 'tb' \gset
SELECT v AS ub FROM t.ids WHERE k = 'ub' \gset

UPDATE tenants SET modules = ARRAY['shop','restaurant'] WHERE id = :'ta';

SET ROLE app_user;
SELECT t.ctx(:'ta', :'ua');
SELECT (create_product('{"code":"RG1","name":"Guruch R","unit":"kg","sell_price":15000,"buy_price":10000,"initial_stock":10}')->>'id') AS rice \gset
SELECT (create_product('{"code":"RM1","name":"Go''sht R","unit":"kg","sell_price":100000,"buy_price":80000,"initial_stock":5}')->>'id') AS meat \gset
SELECT (create_product('{"code":"RP1","name":"Palov","sell_price":35000,"buy_price":0}')->>'id') AS plov \gset

-- Retsept: 1 porsiya = 0.2 kg guruch + 0.1 kg go'sht → tannarx 10000
SELECT t.eq((set_recipe(format('{"id":"%s","track_stock":false,"items":[{"ingredient_id":"%s","qty":0.2},{"ingredient_id":"%s","qty":0.1}]}',
  :'plov', :'rice', :'meat')::jsonb)->>'cost')::numeric, 10000::numeric, 'retsept tannarxi');
SELECT t.raises(format($$SELECT set_recipe('{"id":"%s","items":[{"ingredient_id":"%s","qty":1}]}')$$, :'plov', :'plov'), 'invalid_recipe');
SELECT t.raises(format($$SELECT set_recipe('{"id":"%s","items":[{"ingredient_id":"%s","qty":1}]}')$$, :'rice', :'plov'), 'invalid_recipe');
SELECT t.raises(format($$SELECT set_recipe('{"id":"%s","items":[{"ingredient_id":"%s","qty":0}]}')$$, :'plov', :'rice'), 'invalid_recipe');

-- Sotuv: 2 porsiya → guruch −0.4, go'sht −0.2; palov qoldig'i o'zgarmaydi; foyda 70000 − 20000
SELECT create_sale(format('{"payment_type":"naqd","items":[{"product_id":"%s","qty":2}]}', :'plov')::jsonb) AS s \gset
SELECT t.eq((:'s'::jsonb->>'profit')::bigint, 50000::bigint, 'taom foydasi masalliq tannarxidan');
SELECT t.eq((SELECT stock FROM products WHERE id = :'rice'), 9.6::numeric, 'guruch ayirildi');
SELECT t.eq((SELECT stock FROM products WHERE id = :'meat'), 4.8::numeric, 'go''sht ayirildi');
SELECT t.eq((SELECT stock FROM products WHERE id = :'plov'), 0::numeric, 'taomning o''z qoldig''i yo''q');
-- Qaytarish va bekor qilish — masalliqlar qaytadi
SELECT return_sale(format('{"sale_id":"%s","reason":"Sovib qoldi","items":[{"product_id":"%s","qty":1}]}', :'s'::jsonb->>'id', :'plov')::jsonb);
SELECT t.eq((SELECT stock FROM products WHERE id = :'rice'), 9.8::numeric, 'qaytarishda guruch qaytdi');
SELECT cancel_sale((:'s'::jsonb->>'id')::uuid, 'Bekor');
SELECT t.eq((SELECT stock FROM products WHERE id = :'meat'), 5::numeric, 'bekor qilishda go''sht qaytdi');
-- Masalliq yetmasa — sotuv to'xtaydi
SELECT t.raises(format($$SELECT create_sale('{"payment_type":"naqd","items":[{"product_id":"%s","qty":100}]}')$$, :'plov'), 'insufficient_stock');

-- Xizmat haqi: summaga qo'shiladi, qaytarishda ulushi bilan qaytadi
SELECT create_sale(format('{"payment_type":"naqd","service":7000,"items":[{"product_id":"%s","qty":2}]}', :'plov')::jsonb) AS s2 \gset
SELECT t.eq((:'s2'::jsonb->>'total')::bigint, 77000::bigint, 'xizmat haqi bilan');
SELECT t.eq((return_sale(format('{"sale_id":"%s","reason":"x","items":[{"product_id":"%s","qty":1}]}', :'s2'::jsonb->>'id', :'plov')::jsonb)->>'refund')::bigint,
  38500::bigint, 'qaytarishda xizmat haqi ulushi ham');
SELECT t.raises(format($$SELECT create_sale('{"payment_type":"naqd","service":-1,"items":[{"product_id":"%s","qty":1}]}')$$, :'plov'), 'invalid_service');

-- Zal: stol, buyurtma, oshxona
SELECT update_tenant_settings('{"service_pct":10}');
SELECT (rest_save_table('{"name":"1-stol","zone":"Zal","seats":4}')->>'id') AS tbl \gset
SELECT t.raises($$SELECT rest_save_table('{"name":"1-stol"}')$$, 'table_exists');
SELECT rest_order_open(format('{"table_id":"%s","guests":3}', :'tbl')::jsonb) AS o \gset
SELECT :'o'::jsonb->>'id' AS oid \gset
SELECT t.eq((rest_order_open(format('{"table_id":"%s"}', :'tbl')::jsonb)->>'id'), :'oid', 'band stol — o''sha buyurtma');
SELECT rest_order_add(format('{"order_id":"%s","items":[{"product_id":"%s","qty":2,"note":"achchiq"},{"product_id":"%s","qty":0.5}]}',
  :'oid', :'plov', :'rice')::jsonb);
SELECT t.raises(format($$SELECT rest_order_add('{"order_id":"%s","items":[{"product_id":"%s","qty":1.5}]}')$$, :'oid', :'plov'), 'invalid_item');
SELECT id AS item FROM rest_order_items WHERE order_id = :'oid' AND product_id = :'plov' \gset
SELECT rest_item_set(:'item', 'cooking');
SELECT t.raises(format($$SELECT rest_item_set('%s', 'served')$$, :'item'), 'invalid_status');
SELECT rest_item_set(:'item', 'ready');
SELECT t.eq((SELECT ready_at IS NOT NULL FROM rest_order_items WHERE id = :'item'), true, 'tayyor vaqti');
SELECT rest_item_set(:'item', 'served');
-- Kassir (ofitsiant o'rnida) tayyorlangan qatorni bekor qila olmaydi
SELECT (create_user('{"name":"Ofitsiant","phone":"+998905550201","role":"waiter","pin_hash":"h"}')->>'id') AS waiter \gset
SELECT t.ctx(:'ta', :'waiter');
SELECT t.raises(format($$SELECT rest_item_set('%s', 'cancelled')$$, :'item'), 'invalid_status');
SELECT t.raises(format($$SELECT rest_order_cancel('%s', 'xohlamadi')$$, :'oid'), 'forbidden');

-- To'lov: 2 palov (70000) + 0.5 kg guruch (7500) = 77500, xizmat 10% = 7750
SELECT rest_order_pay(format('{"order_id":"%s","idempotency_key":"rest-pay-0001","payment_type":"karta"}', :'oid')::jsonb) AS pay \gset
SELECT t.eq((:'pay'::jsonb->>'service')::bigint, 7750::bigint, 'xizmat haqi sozlamadan');
SELECT t.eq((:'pay'::jsonb->>'total')::bigint, 85250::bigint, 'jami');
SELECT t.eq((SELECT status FROM rest_orders WHERE id = :'oid'), 'paid', 'buyurtma yopildi');
SELECT t.eq((rest_order_pay(format('{"order_id":"%s","idempotency_key":"rest-pay-0001","payment_type":"karta"}', :'oid')::jsonb)->>'id'),
  :'pay'::jsonb->>'id', 'takror to''lov — o''sha sotuv');
SELECT t.eq((SELECT cashier_id FROM sales WHERE id = (:'pay'::jsonb->>'id')::uuid), :'waiter'::uuid, 'sotuv ofitsiant nomidan');
-- Stol bo'shadi — yangi buyurtma ochiladi
SELECT t.eq((rest_order_open(format('{"table_id":"%s"}', :'tbl')::jsonb)->>'existing')::boolean, false, 'stol bo''sh');
SELECT t.raises(format($$SELECT rest_order_add('{"order_id":"%s","items":[{"product_id":"%s","qty":1}]}')$$, :'oid', :'plov'), 'order_closed');

-- Olib ketish (stolsiz) va bekor qilish (hali tayyorlanmagan — ofitsiant ham)
SELECT rest_order_open('{}')->>'id' AS take \gset
SELECT rest_order_add(format('{"order_id":"%s","items":[{"product_id":"%s","qty":1}]}', :'take', :'plov')::jsonb);
SELECT rest_order_cancel(:'take', 'Mijoz ketdi');
SELECT t.eq((SELECT count(*) FROM rest_order_items WHERE order_id = :'take' AND status <> 'cancelled'), 0::bigint, 'qatorlar bekor');

-- Modul o'chiq do'kon va izolyatsiya
SELECT t.ctx(:'tb', :'ub');
SELECT t.raises($$SELECT rest_save_table('{"name":"X"}')$$, 'module_disabled');
SELECT t.eq((SELECT count(*) FROM rest_tables), 0::bigint, 'B stollarni ko''rmaydi');
SELECT t.eq((SELECT count(*) FROM rest_orders), 0::bigint, 'B buyurtmalarni ko''rmaydi');
SELECT t.eq((SELECT count(*) FROM recipe_items), 0::bigint, 'B retseptlarni ko''rmaydi');
RESET ROLE;
UPDATE tenants SET modules = ARRAY['shop'] WHERE id = :'ta';
