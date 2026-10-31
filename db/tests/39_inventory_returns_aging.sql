-- 051: inventarizatsiya (surat, skaner bilan qo'shish, farq, qo'llash, bitta ochiq sanoq), ta'minotchiga qaytarish (qoldiq, qarz,
-- provodka), qarzdorlik muddati (FIFO bo'yicha 0–30 / 31–60 / 61–90 / 90+), izolyatsiya.
SELECT v AS tb FROM t.ids WHERE k = 'tb' \gset
SELECT v AS ub FROM t.ids WHERE k = 'ub' \gset
SELECT (admin_create_tenant('{"slug":"ira-p","name":"P do''kon","modules":["shop","accounting"],"owner":{"name":"Po''lat","phone":"+998903333481","pin_hash":"x"}}')->>'tenant_id') AS tp \gset
SELECT id AS up FROM users WHERE phone = '+998903333481' \gset

SET ROLE app_user;
SELECT t.ctx(:'tp', :'up');
SELECT local_day(now(), 'Asia/Tashkent') AS today \gset
SELECT (create_product('{"code":"A1","name":"Choy","category":"Ichimlik","sell_price":20000,"buy_price":15000,"initial_stock":50}')->>'id') AS pa \gset
SELECT (create_product('{"code":"B1","name":"Shakar","category":"Oziq","sell_price":12000,"buy_price":10000,"initial_stock":30}')->>'id') AS pb \gset

-- ---- inventarizatsiya
SELECT inv_count_start('{"note":"Oy oxiri"}') AS c \gset
SELECT t.eq((:'c'::jsonb->>'lines')::int, 2, 'ikkala tovar suratga olindi');
SELECT t.raises($$SELECT inv_count_start('{}')$$, 'count_open');
-- Choy: skaner bilan 3 + 45 = 48 (2 ta kam); shakar: 31 (1 ta ortiq)
SELECT inv_count_set(jsonb_build_object('count_id', :'c'::jsonb->>'id', 'product_id', :'pa', 'add', 3));
SELECT t.eq((inv_count_set(jsonb_build_object('count_id', :'c'::jsonb->>'id', 'product_id', :'pa', 'add', 45))->>'counted')::numeric, 48::numeric, 'skaner qo''shib boradi');
SELECT inv_count_set(jsonb_build_object('count_id', :'c'::jsonb->>'id', 'product_id', :'pb', 'counted', 31));
-- Sanoq paytida 5 ta choy sotildi — farq buzilmaydi
SELECT create_sale(jsonb_build_object('payment_type', 'naqd', 'items', jsonb_build_array(jsonb_build_object('product_id', :'pa', 'qty', 5))));
SELECT inv_count_apply((:'c'::jsonb->>'id')::uuid) AS a \gset
SELECT t.eq((:'a'::jsonb->>'shortage')::bigint, 30000::bigint, 'kamomad 2 × 15 000');
SELECT t.eq((:'a'::jsonb->>'surplus')::bigint, 10000::bigint, 'ortiqcha 1 × 10 000');
SELECT t.eq((SELECT stock FROM products WHERE id = :'pa'), 43::numeric, '50 − 5 sotuv − 2 kam');
SELECT t.eq((SELECT stock FROM products WHERE id = :'pb'), 31::numeric, 'shakar 31');
SELECT t.raises(format($$SELECT inv_count_apply('%s')$$, :'c'::jsonb->>'id'), 'count_closed');
SELECT t.eq((inv_count_start('{}')->>'lines')::int, 2, 'yopilgach yangisini boshlash mumkin');

-- ---- ta'minotchiga qaytarish: nasiya kirim 20 × 15 000 = 300 000; 4 tasi nuqsonli — qarzdan ayiriladi
SELECT resolve_supplier('{"name":"Baraka Savdo"}') AS sup \gset
SELECT create_purchase(jsonb_build_object('supplier_id', :'sup', 'payment_type', 'nasiya',
  'items', jsonb_build_array(jsonb_build_object('product_id', :'pa', 'qty', 20, 'buy_price', 15000)))) AS pu \gset
SELECT t.eq(supplier_balance(:'sup'), 300000::bigint, 'qarzimiz 300 000');
SELECT create_purchase_return(jsonb_build_object('supplier_id', :'sup', 'purchase_id', :'pu'::jsonb->>'id', 'refund_method', 'nasiya', 'reason', 'Qadoq yirtiq',
  'items', jsonb_build_array(jsonb_build_object('product_id', :'pa', 'qty', 4)), 'idempotency_key', 'pr-ret-0001')) AS r \gset
SELECT t.eq((:'r'::jsonb->>'total')::bigint, 60000::bigint, 'kirim narxi bo''yicha 4 × 15 000');
SELECT t.eq((:'r'::jsonb->>'supplier_balance')::bigint, 240000::bigint, 'qarz kamaydi');
SELECT t.eq((create_purchase_return(jsonb_build_object('supplier_id', :'sup', 'refund_method', 'nasiya', 'reason', 'x',
  'items', jsonb_build_array(jsonb_build_object('product_id', :'pa', 'qty', 4)), 'idempotency_key', 'pr-ret-0001'))->>'replayed')::boolean, true, 'takror');
SELECT t.eq((SELECT stock FROM products WHERE id = :'pa'), 59::numeric, '43 + 20 − 4');
SELECT t.raises(format($$SELECT create_purchase_return('{"supplier_id":"%s","refund_method":"naqd","reason":"x","items":[{"product_id":"%s","qty":1000}]}')$$, :'sup', :'pa'), 'insufficient_stock');
SELECT t.raises(format($$SELECT create_purchase_return('{"supplier_id":"%s","refund_method":"naqd","reason":"","items":[{"product_id":"%s","qty":1}]}')$$, :'sup', :'pa'), 'reason_required');

-- ---- qarzdorlik muddati: mijoz nasiyalari 45 kun oldin 60 000 va bugun 60 000; 30 000 to'landi → eski qarzdan
SELECT create_sale(jsonb_build_object('payment_type', 'nasiya', 'customer', jsonb_build_object('name', 'Olim', 'phone', '+998901110011'),
  'due_date', :'today'::date + 1, 'items', jsonb_build_array(jsonb_build_object('product_id', :'pb', 'qty', 5)))) AS s1 \gset
UPDATE sales SET created_at = created_at - interval '45 days', due_date = :'today'::date - 15 WHERE id = (:'s1'::jsonb->>'id')::uuid;
SELECT create_sale(jsonb_build_object('payment_type', 'nasiya', 'customer', jsonb_build_object('name', 'Olim', 'phone', '+998901110011'),
  'items', jsonb_build_array(jsonb_build_object('product_id', :'pb', 'qty', 5))));
SELECT id AS cust FROM customers WHERE phone = '+998901110011' \gset
SELECT add_payment(jsonb_build_object('customer_id', :'cust', 'amount', 30000, 'method', 'naqd'));
SELECT t.eq((SELECT (total, d0_30, d31_60, coalesce(d61_90, 0), coalesce(d90, 0), overdue)::text FROM ar_aging(:'today') WHERE customer_id = :'cust'),
  '(90000,60000,30000,0,0,30000)', '30 000 eski (31–60, muddati o''tgan) + 60 000 yangi');
-- Ta'minotchi: 240 000 qolgan, hammasi 0–30 kunlik
SELECT t.eq((SELECT (total, d0_30)::text FROM ap_aging(:'today') WHERE supplier_id = :'sup'), '(240000,240000)', 'ta''minotchi qarzi');

-- ---- provodka: qaytarish Dt 6010 / Kt 2910 = 60 000
SELECT t.eq((SELECT sum(amount)::bigint FROM acc_auto_lines WHERE source = 'taminotchiga_qaytarish' AND dt = '6010' AND ct = '2910'), 60000::bigint, 'qaytarish provodkasi');

SELECT t.ctx(:'tb', :'ub');
SELECT t.eq((SELECT count(*) FROM inv_counts) + (SELECT count(*) FROM purchase_returns), 0::bigint, 'B hech narsani ko''rmaydi');
RESET ROLE;
