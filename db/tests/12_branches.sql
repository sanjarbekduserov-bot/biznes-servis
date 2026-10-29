-- 5-bosqich: filiallar — asosiy filial, ko'chirish, filial bo'yicha sotuv/qaytarish/inventarizatsiya,
-- kassir biriktirilgan filial, jamlar mosligi, hisobot filtri, arxiv, izolyatsiya.
SELECT v AS ta FROM t.ids WHERE k = 'ta' \gset
SELECT v AS ua FROM t.ids WHERE k = 'ua' \gset
SELECT v AS tb FROM t.ids WHERE k = 'tb' \gset
SELECT v AS ub FROM t.ids WHERE k = 'ub' \gset
UPDATE tenants SET status = 'active' WHERE id IN (:'ta', :'tb');

SET ROLE app_user;
SELECT t.ctx(:'ta', :'ua');
SELECT t.eq((SELECT count(*) FROM branches WHERE is_main), 1::bigint, 'asosiy filial bor');
SELECT current_branch() AS main \gset
SELECT t.eq((SELECT is_main FROM branches WHERE id = :'main'), true, 'standart — asosiy');

SELECT (save_branch('{"name":"Chilonzor","address":"Bunyodkor 1"}')->>'id') AS b2 \gset
SELECT t.raises($$SELECT save_branch('{"name":"chilonzor"}')$$, 'branch_exists');
SELECT (create_product('{"code":"BR1","name":"Filial tovari","sell_price":5000,"buy_price":3000,"initial_stock":20}')->>'id') AS p \gset
SELECT t.eq((SELECT stock FROM branch_stock WHERE branch_id = :'main' AND product_id = :'p'), 20.000::numeric, 'boshlang''ich qoldiq asosiyda');

-- Filial 2 da tovar yo'q — sotib bo'lmaydi
SELECT set_config('app.branch_id', :'b2', false);
SELECT t.eq(current_branch(), :'b2'::uuid, 'tanlangan filial');
SELECT t.raises(format($$SELECT create_sale('{"payment_type":"naqd","items":[{"product_id":"%s","qty":1}]}')$$, :'p'), 'insufficient_stock');

-- Ko'chirish: asosiydan 8 ta
SELECT t.raises(format($$SELECT transfer_stock('{"from_branch":"%s","to_branch":"%s","items":[{"product_id":"%s","qty":50}]}')$$, :'main', :'b2', :'p'), 'insufficient_stock');
SELECT transfer_stock(jsonb_build_object('from_branch', :'main', 'to_branch', :'b2', 'items', jsonb_build_array(jsonb_build_object('product_id', :'p', 'qty', 8))));
SELECT t.eq((SELECT stock FROM branch_stock WHERE branch_id = :'b2' AND product_id = :'p'), 8.000::numeric, 'filialga keldi');
SELECT t.eq((SELECT stock FROM products WHERE id = :'p'), 20.000::numeric, 'jami o''zgarmadi');

-- Kassir filial 2 ga biriktirilgan: so'rovdagi filial e'tiborsiz
SELECT (create_user('{"name":"Filial kassiri","phone":"+998901777001","role":"cashier","pin_hash":"x"}')->>'id') AS uc \gset
SELECT set_user_branch(:'uc', :'b2');
SELECT t.ctx(:'ta', :'uc');
SELECT set_config('app.branch_id', :'main', false);
SELECT t.eq(current_branch(), :'b2'::uuid, 'kassir faqat o''z filialida');
SELECT (create_sale(jsonb_build_object('payment_type','naqd','items', jsonb_build_array(jsonb_build_object('product_id', :'p', 'qty', 3))))->>'id') AS s \gset
SELECT t.eq((SELECT branch_id FROM sales WHERE id = :'s'), :'b2'::uuid, 'sotuv filialda');
SELECT t.eq((SELECT stock FROM branch_stock WHERE branch_id = :'b2' AND product_id = :'p'), 5.000::numeric, 'filial qoldig''i kamaydi');
SELECT t.eq((SELECT stock FROM branch_stock WHERE branch_id = :'main' AND product_id = :'p'), 12.000::numeric, 'asosiy o''zgarmadi');
SELECT t.eq((SELECT stock FROM products WHERE id = :'p'), 17.000::numeric, 'jami kamaydi');
SELECT t.raises($$SELECT transfer_stock('{"to_branch":"00000000-0000-0000-0000-000000000000","items":[]}')$$, 'forbidden');

-- Qaytarish (egasi asosiy filialda turib bekor qiladi) — tovar sotuv filialiga qaytadi
SELECT t.ctx(:'ta', :'ua');
SELECT set_config('app.branch_id', '', false);
SELECT cancel_sale(:'s', 'Xato');
SELECT t.eq((SELECT stock FROM branch_stock WHERE branch_id = :'b2' AND product_id = :'p'), 8.000::numeric, 'qaytarish sotuv filialiga');

-- Inventarizatsiya filial bo'yicha
SELECT set_config('app.branch_id', :'b2', false);
SELECT t.eq((adjust_stock(jsonb_build_object('product_id', :'p', 'actual_stock', 6, 'reason', 'Sanoq'))->>'delta')::numeric, -2::numeric, 'filial farqi');
SELECT t.eq((SELECT stock FROM products WHERE id = :'p'), 18.000::numeric, 'jami tuzatildi');

-- Invariant: har tovar uchun filiallar jami = products.stock
SELECT t.eq((SELECT count(*) FROM products p WHERE p.stock <> coalesce((SELECT sum(stock) FROM branch_stock b WHERE b.product_id = p.id), 0)),
  0::bigint, 'filiallar jami = umumiy qoldiq');

-- Hisobot filial bo'yicha
SELECT create_sale(jsonb_build_object('payment_type','karta','items', jsonb_build_array(jsonb_build_object('product_id', :'p', 'qty', 2))));
SELECT t.eq((report_period(local_day(now(), 'Asia/Tashkent'), local_day(now(), 'Asia/Tashkent'), :'b2')->'totals'->>'revenue')::bigint,
  10000::bigint, 'filial hisobotida faqat shu filial');
SELECT t.eq((report_period(local_day(now(), 'Asia/Tashkent'), local_day(now(), 'Asia/Tashkent'), :'b2')->'stock_value'->>'buy')::bigint,
  12000::bigint, 'filial ombori qiymati (4 × 3000)');
SELECT t.eq((report_period(local_day(now(), 'Asia/Tashkent'), local_day(now(), 'Asia/Tashkent'))->'totals'->>'revenue')::bigint >= 10000, true, 'umumiy hisobot');

-- Arxiv: qoldiq bor — yo'q; asosiy — yo'q
SELECT t.raises(format($$SELECT save_branch('{"id":"%s","archived":true}')$$, :'b2'), 'branch_has_stock');
SELECT t.raises(format($$SELECT save_branch('{"id":"%s","archived":true}')$$, :'main'), 'main_branch');

-- B do'kon: A filiallarini ko'rmaydi, A filial ID'sini bersa ham o'z asosiysida qoladi
SELECT t.ctx(:'tb', :'ub');
SELECT set_config('app.branch_id', :'b2', false);
SELECT t.eq((SELECT count(*) FROM branches), 1::bigint, 'B faqat o''z filiali');
SELECT t.eq((SELECT is_main FROM branches WHERE id = current_branch()), true, 'begona filial ID e''tiborsiz');
SELECT t.raises(format($$SELECT transfer_stock('{"from_branch":"%s","to_branch":"%s","items":[{"product_id":"%s","qty":1}]}')$$, :'main', :'b2', :'p'), 'branch_not_found');
SELECT set_config('app.branch_id', '', false);
RESET ROLE;

-- Yangi do'konga asosiy filial avtomatik
SELECT (admin_create_tenant('{"slug":"filial-test","name":"F","owner":{"name":"X","phone":"+998901777002","pin_hash":"x"}}')->>'tenant_id') AS tn \gset
SELECT t.eq((SELECT count(*) FROM branches WHERE tenant_id = :'tn' AND is_main), 1::bigint, 'yangi do''kon — asosiy filial');
