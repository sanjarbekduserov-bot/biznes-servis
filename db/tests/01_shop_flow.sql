-- Do'kon oqimi: tovar, sotuv, idempotency, nasiya, to'lov, bekor qilish, kirim, hisobot.
SELECT v AS ta FROM t.ids WHERE k = 'ta' \gset
SELECT v AS ua FROM t.ids WHERE k = 'ua' \gset

SET ROLE app_user;
SELECT t.ctx(:'ta', :'ua');

-- Tovarlar
SELECT (create_product('{"code":"N1","name":"Non","sell_price":4000,"buy_price":3000,"initial_stock":10,"barcodes":["4780000000011"]}')->>'id') AS p1 \gset
SELECT (create_product('{"code":"S1","name":"Sut 1L","unit":"litr","sell_price":12000,"buy_price":10000,"initial_stock":3,"min_stock":5}')->>'id') AS p2 \gset
SELECT t.raises($$SELECT create_product('{"code":"N1","name":"Takror","sell_price":1}')$$, 'product_code_taken');
SELECT t.raises($$SELECT create_product('{"code":"N2","name":"Boshqa","sell_price":1,"barcodes":["4780000000011"]}')$$, 'barcode_taken');

-- Oddiy sotuv: 2 non + 1 sut, naqd
SELECT create_sale(jsonb_build_object('idempotency_key','sale-key-0001','payment_type','naqd',
  'items', jsonb_build_array(jsonb_build_object('product_id',:'p1','qty',2), jsonb_build_object('product_id',:'p2','qty',1)))) AS s1 \gset
SELECT t.eq((:'s1'::jsonb->>'total')::bigint, 20000::bigint, 'sotuv summasi');
SELECT t.eq((:'s1'::jsonb->>'profit')::bigint, 4000::bigint, 'sotuv foydasi');
SELECT t.eq((SELECT stock FROM products WHERE id = :'p1'), 8.000::numeric, 'non qoldig''i');
SELECT t.eq((SELECT stock FROM products WHERE id = :'p2'), 2.000::numeric, 'sut qoldig''i');
SELECT t.eq((SELECT count(*) FROM sale_items WHERE sale_id = (:'s1'::jsonb->>'id')::uuid), 2::bigint, 'savdo qatorlari');
SELECT t.eq((SELECT sum(qty) FROM stock_moves WHERE product_id = :'p1'), 8.000::numeric, 'harakatlar yig''indisi = qoldiq');

-- Bir xil tovar ikki qatorda kelsa — qo'shiladi
SELECT create_sale(jsonb_build_object('payment_type','karta',
  'items', jsonb_build_array(jsonb_build_object('product_id',:'p1','qty',1), jsonb_build_object('product_id',:'p1','qty',1)))) AS s1b \gset
SELECT t.eq((SELECT count(*) FROM sale_items WHERE sale_id = (:'s1b'::jsonb->>'id')::uuid), 1::bigint, 'birlashgan qator');
SELECT t.eq((SELECT stock FROM products WHERE id = :'p1'), 6.000::numeric, 'non qoldig''i 2');

-- Idempotency: shu kalit va shu so'rov — o'sha javob, yangi savdo yo'q
SELECT create_sale(jsonb_build_object('idempotency_key','sale-key-0001','payment_type','naqd',
  'items', jsonb_build_array(jsonb_build_object('product_id',:'p1','qty',2), jsonb_build_object('product_id',:'p2','qty',1)))) AS s1r \gset
SELECT t.eq(:'s1r'::jsonb->>'id', :'s1'::jsonb->>'id', 'takroriy javob o''sha savdo');
SELECT t.eq((:'s1r'::jsonb->>'replayed')::boolean, true, 'replayed belgisi');
SELECT t.eq((SELECT count(*) FROM sales), 2::bigint, 'takrorda yangi savdo yo''q');
-- Shu kalit, boshqa so'rov — rad
SELECT t.raises(format($$SELECT create_sale('{"idempotency_key":"sale-key-0001","payment_type":"naqd","items":[{"product_id":"%s","qty":1}]}')$$, :'p1'), 'idempotency_mismatch');

-- Qoldiq yetmasa — rad, hech narsa o'zgarmaydi
SELECT t.raises(format($$SELECT create_sale('{"payment_type":"naqd","items":[{"product_id":"%s","qty":3}]}')$$, :'p2'), 'insufficient_stock');
SELECT t.eq((SELECT stock FROM products WHERE id = :'p2'), 2.000::numeric, 'xatodan keyin qoldiq o''zgarmagan');
SELECT t.raises(format($$SELECT create_sale('{"payment_type":"naqd","items":[{"product_id":"%s","qty":0}]}')$$, :'p1'), 'invalid_qty');
SELECT t.raises($$SELECT create_sale('{"payment_type":"naqd","items":[{"product_id":"00000000-0000-7000-8000-000000000000","qty":1}]}')$$, 'product_not_found');
SELECT t.raises($$SELECT create_sale('{"payment_type":"bitcoin","items":[]}')$$, 'invalid_payment_type');
SELECT t.raises($$SELECT create_sale('{"payment_type":"naqd","items":[]}')$$, 'items_count');

-- Nasiya: mijozsiz — rad; ism + telefon bilan — mijoz yaratiladi, muddat 7 kun
SELECT t.raises(format($$SELECT create_sale('{"payment_type":"nasiya","items":[{"product_id":"%s","qty":1}]}')$$, :'p1'), 'customer_required');
SELECT create_sale(jsonb_build_object('payment_type','nasiya','customer', '{"name":"Vali","phone":"+998903333333"}'::jsonb,
  'items', jsonb_build_array(jsonb_build_object('product_id',:'p1','qty',3)))) AS s2 \gset
SELECT (:'s2'::jsonb->>'customer_id') AS c1 \gset
SELECT t.eq((:'s2'::jsonb->>'due_date')::date, local_day(now(), 'Asia/Tashkent') + 7, 'nasiya muddati');
SELECT t.eq(customer_balance(:'c1'), 12000::bigint, 'mijoz qarzi');

-- To'lov: qarzdan ortiq — rad; qisman — qoldiq kamayadi
SELECT t.raises(format($$SELECT add_payment('{"customer_id":"%s","amount":50000,"method":"naqd"}')$$, :'c1'), 'overpayment');
SELECT t.eq((add_payment(jsonb_build_object('customer_id',:'c1','amount',5000,'method','naqd'))->>'balance')::bigint, 7000::bigint, 'to''lovdan keyin qarz');

-- Bekor qilish: tovar qaytadi, ikkinchi marta — rad
SELECT t.eq((SELECT stock FROM products WHERE id = :'p1'), 3.000::numeric, 'bekordan oldin');
SELECT cancel_sale((:'s2'::jsonb->>'id')::uuid, 'Mijoz qaytardi');
SELECT t.eq((SELECT stock FROM products WHERE id = :'p1'), 6.000::numeric, 'bekordan keyin qaytdi');
SELECT t.raises(format($$SELECT cancel_sale('%s', 'yana')$$, :'s2'::jsonb->>'id'), 'sale_already_cancelled');
SELECT t.raises(format($$SELECT cancel_sale('%s', '')$$, :'s1'::jsonb->>'id'), 'reason_required');

-- Kirim: qoldiq oshadi, kirim narxi yangilanadi
SELECT create_purchase(jsonb_build_object('payment_type','naqd','supplier','Non zavodi',
  'items', jsonb_build_array(jsonb_build_object('product_id',:'p1','qty',20,'buy_price',3200)))) AS pu \gset
SELECT t.eq((:'pu'::jsonb->>'total')::bigint, 64000::bigint, 'kirim summasi');
SELECT t.eq((SELECT stock FROM products WHERE id = :'p1'), 26.000::numeric, 'kirimdan keyin qoldiq');
SELECT t.eq((SELECT last_buy_price FROM products WHERE id = :'p1'), 3200::bigint, 'oxirgi kirim narxi');
-- 014: tannarx o'rtachalanadi: (6 × 3000 + 20 × 3200) / 26
SELECT t.eq((SELECT buy_price FROM products WHERE id = :'p1'), 3154::bigint, 'o''rtacha tannarx');

-- Bosh sahifa: bekor qilingan savdo hisobga kirmaydi
SELECT dashboard_day(local_day(now(), 'Asia/Tashkent')) AS d \gset
SELECT t.eq((:'d'::jsonb->>'sales_count')::int, 2, 'bugungi sotuvlar soni');
SELECT t.eq((:'d'::jsonb->>'revenue')::bigint, 28000::bigint, 'bugungi tushum');
SELECT t.eq((:'d'::jsonb->'by_payment'->>'karta')::bigint, 8000::bigint, 'karta bo''yicha');
SELECT t.eq((:'d'::jsonb->>'low_stock')::int, 1, 'kam qolgan tovar');

-- Audit: yozuvlar bor va o'zgartirib bo'lmaydi
SELECT t.eq((SELECT count(*) > 5 FROM audit_log), true, 'audit yozuvlari');
SELECT t.raises($$UPDATE audit_log SET action = 'x'$$, 'permission denied');
RESET ROLE;
SELECT t.raises($$UPDATE audit_log SET action = 'x'$$, 'audit_log faqat');

-- Outbox: hodisalar yozilgan
SELECT t.eq((SELECT count(*) FROM outbox WHERE topic = 'sale.created'), 3::bigint, 'sale.created hodisalari');

-- Worker: agregat idempotent
SET ROLE app_worker;
SELECT refresh_daily_stats(:'ta', local_day(now(), 'Asia/Tashkent'));
SELECT refresh_daily_stats(:'ta', local_day(now(), 'Asia/Tashkent'));
SELECT t.eq((SELECT revenue FROM daily_stats WHERE tenant_id = :'ta'), 28000::bigint, 'daily_stats tushum');
SELECT t.eq((SELECT sales_count FROM daily_stats WHERE tenant_id = :'ta'), 2, 'daily_stats soni');
RESET ROLE;
