-- 019: texnologik karta, buyurtma → bajarildi (xom ashyo chiqadi, mahsulot kiradi), tannarx, xom ashyo yetmasa, izolyatsiya.
SELECT v AS ta FROM t.ids WHERE k = 'ta' \gset
SELECT v AS ua FROM t.ids WHERE k = 'ua' \gset
SELECT v AS tb FROM t.ids WHERE k = 'tb' \gset
SELECT v AS ub FROM t.ids WHERE k = 'ub' \gset

UPDATE tenants SET modules = ARRAY['shop','production'] WHERE id = :'ta';

SET ROLE app_user;
SELECT t.ctx(:'ta', :'ua');
SELECT (create_product('{"code":"PF1","name":"Un P","unit":"kg","sell_price":9000,"buy_price":8000,"initial_stock":100}')->>'id') AS flour \gset
SELECT (create_product('{"code":"PS1","name":"Tuz P","unit":"kg","sell_price":3000,"buy_price":2000,"initial_stock":5}')->>'id') AS salt \gset
SELECT (create_product('{"code":"PB1","name":"Non P","sell_price":4000,"buy_price":0}')->>'id') AS bread \gset

-- Karta: 1 non = 0.25 kg un + 0.005 kg tuz → 2000 + 10 = 2010
SELECT t.eq((prod_set_bom(format('{"product_id":"%s","items":[{"ingredient_id":"%s","qty":0.25},{"ingredient_id":"%s","qty":0.005}]}', :'bread', :'flour', :'salt')::jsonb)->>'unit_cost')::numeric,
  2010::numeric, 'karta tannarxi');
SELECT t.raises(format($$SELECT prod_set_bom('{"product_id":"%s","items":[{"ingredient_id":"%s","qty":1}]}')$$, :'bread', :'bread'), 'invalid_recipe');
SELECT t.raises(format($$SELECT prod_set_bom('{"product_id":"%s","items":[{"ingredient_id":"%s","qty":1}]}')$$, :'flour', :'bread'), 'invalid_recipe');
SELECT t.raises(format($$SELECT prod_order_save('{"product_id":"%s","qty":10}')$$, :'flour'), 'bom_required');

-- Buyurtma 200 ta → jarayonda → 190 ta chiqdi, qo'shimcha xarajat 19000 (ish haqi)
SELECT prod_order_save(format('{"product_id":"%s","qty":200}', :'bread')::jsonb)->>'id' AS o1 \gset
SELECT prod_order_status(:'o1', 'in_progress');
SELECT t.raises(format($$SELECT prod_order_status('%s', 'planned')$$, :'o1'), 'invalid_status');
SELECT prod_order_complete(format('{"id":"%s","produced_qty":190,"extra_cost":19000}', :'o1')::jsonb) AS d \gset
-- xom ashyo: 190 × 0.25 = 47.5 kg un (380000), 0.95 kg tuz (1900) → 381900 + 19000 = 400900 / 190 = 2110
SELECT t.eq((:'d'::jsonb->>'unit_cost')::bigint, 2110::bigint, 'birlik tannarxi');
SELECT t.eq((SELECT stock FROM products WHERE id = :'flour'), 52.5::numeric, 'un ayirildi');
SELECT t.eq((SELECT stock FROM products WHERE id = :'salt'), 4.05::numeric, 'tuz ayirildi');
SELECT t.eq((SELECT stock FROM products WHERE id = :'bread'), 190::numeric, 'non omborda');
SELECT t.eq((SELECT buy_price FROM products WHERE id = :'bread'), 2110::bigint, 'non tannarxi');
SELECT t.raises(format($$SELECT prod_order_complete('{"id":"%s","produced_qty":1}')$$, :'o1'), 'order_closed');
-- Non sotilganda xom ashyo emas, nonning o'zi ayiriladi; foyda tannarxdan
SELECT t.eq((create_sale(format('{"payment_type":"naqd","items":[{"product_id":"%s","qty":10}]}', :'bread')::jsonb)->>'profit')::bigint, (40000 - 21100)::bigint, 'sotuv foydasi');
SELECT t.eq((SELECT stock FROM products WHERE id = :'flour'), 52.5::numeric, 'sotuvda un o''zgarmadi');

-- Ikkinchi partiya — tannarx o'rtachalanadi: 180 × 2110 + 100 × 2010 / 280
SELECT prod_order_save(format('{"product_id":"%s","qty":100}', :'bread')::jsonb)->>'id' AS o2 \gset
SELECT prod_order_complete(format('{"id":"%s","produced_qty":100}', :'o2')::jsonb);
SELECT t.eq((SELECT buy_price FROM products WHERE id = :'bread'), round((180 * 2110 + 100 * 2010) / 280.0)::bigint, 'o''rtacha tannarx');

-- Xom ashyo yetmasa: tuz 3.55 kg qoldi, 1000 non uchun 5 kg kerak
SELECT prod_order_save(format('{"product_id":"%s","qty":1000}', :'bread')::jsonb)->>'id' AS o3 \gset
SELECT t.raises(format($$SELECT prod_order_complete('{"id":"%s","produced_qty":1000}')$$, :'o3'), 'insufficient_stock');
SELECT t.eq((SELECT status FROM prod_orders WHERE id = :'o3'), 'planned', 'muvaffaqiyatsiz — o''zgarmadi');
SELECT prod_order_status(:'o3', 'cancelled');

-- Modul o'chiq do'kon va izolyatsiya
SELECT t.ctx(:'tb', :'ub');
SELECT t.raises(format($$SELECT prod_order_save('{"product_id":"%s","qty":1}')$$, :'bread'), 'module_disabled');
SELECT t.eq((SELECT count(*) FROM prod_orders), 0::bigint, 'B buyurtmalarni ko''rmaydi');
SELECT t.eq((SELECT count(*) FROM prod_bom_items), 0::bigint, 'B kartalarni ko''rmaydi');
RESET ROLE;
UPDATE tenants SET modules = ARRAY['shop'] WHERE id = :'ta';
