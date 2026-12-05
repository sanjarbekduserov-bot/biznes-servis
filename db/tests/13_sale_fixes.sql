-- 012: donali tovar butun son, nasiya muddati, chegirma, qisman qaytarish.
SELECT v AS ta FROM t.ids WHERE k = 'ta' \gset
SELECT v AS ua FROM t.ids WHERE k = 'ua' \gset

SET ROLE app_user;
SELECT t.ctx(:'ta', :'ua');
SELECT local_day(now(), 'Asia/Tashkent') AS today \gset
SELECT (create_product('{"code":"QF1","name":"Sovun","unit":"dona","sell_price":5000,"buy_price":4000,"initial_stock":20}')->>'id') AS pd \gset
SELECT (create_product('{"code":"QF2","name":"Guruch","unit":"kg","sell_price":20000,"buy_price":16000,"initial_stock":20}')->>'id') AS pk \gset

-- Donali tovar: kasr miqdor rad etiladi, kg — mumkin
SELECT t.raises(format($$SELECT create_sale('{"payment_type":"naqd","items":[{"product_id":"%s","qty":0.5}]}')$$, :'pd'), 'qty_whole');
SELECT t.eq((create_sale(format('{"payment_type":"naqd","items":[{"product_id":"%s","qty":0.5}]}', :'pk')::jsonb)->>'total')::bigint,
  10000::bigint, 'kg: 0.5 sotiladi');
SELECT t.raises(format($$SELECT create_purchase('{"payment_type":"naqd","items":[{"product_id":"%s","qty":1.5,"buy_price":4000}]}')$$, :'pd'), 'qty_whole');

-- Nasiya muddati o'tmishda bo'lmaydi (sotuv va kirim)
SELECT t.raises(format($$SELECT create_sale('{"payment_type":"nasiya","customer":{"name":"Muddat"},"due_date":"%s","items":[{"product_id":"%s","qty":1}]}')$$,
  (:'today'::date - 1)::text, :'pd'), 'due_date_past');
SELECT t.raises(format($$SELECT create_purchase('{"payment_type":"nasiya","supplier":"Ulgurji","due_date":"%s","items":[{"product_id":"%s","qty":1,"buy_price":4000}]}')$$,
  (:'today'::date - 1)::text, :'pd'), 'due_date_past');
SELECT t.eq((create_sale(format('{"payment_type":"nasiya","customer":{"name":"Muddat"},"due_date":"%s","items":[{"product_id":"%s","qty":1}]}',
  :'today', :'pd')::jsonb)->>'due_date'), :'today', 'bugungi muddat mumkin');

-- Chegirma: egasi cheklovsiz, summadan oshmaydi
SELECT t.raises(format($$SELECT create_sale('{"payment_type":"naqd","discount":60000,"items":[{"product_id":"%s","qty":10}]}')$$, :'pd'), 'invalid_discount');
SELECT create_sale(format('{"payment_type":"naqd","discount":10000,"items":[{"product_id":"%s","qty":4},{"product_id":"%s","qty":2}]}', :'pd', :'pk')::jsonb) AS s \gset
SELECT :'s'::jsonb->>'id' AS sid \gset
SELECT t.eq((:'s'::jsonb->>'total')::bigint, 50000::bigint, 'chegirma: 60000 - 10000');
SELECT t.eq((SELECT discount FROM sales WHERE id = :'sid'), 10000::bigint, 'chegirma saqlandi');
SELECT t.eq((SELECT profit FROM sales WHERE id = :'sid'), (50000 - 16000 - 32000)::bigint, 'foyda chegirmadan keyin');

-- Kassir: sozlamadagi foizgacha (standart 10%)
SELECT (create_user('{"name":"Kassir F","phone":"+998905550001","role":"cashier","pin_hash":"h"}')->>'id') AS cash \gset
SELECT t.ctx(:'ta', :'cash');
SELECT t.raises(format($$SELECT create_sale('{"payment_type":"naqd","discount":600,"items":[{"product_id":"%s","qty":1}]}')$$, :'pd'), 'discount_too_big');
SELECT t.eq((create_sale(format('{"payment_type":"naqd","discount":500,"items":[{"product_id":"%s","qty":1}]}', :'pd')::jsonb)->>'total')::bigint,
  4500::bigint, 'kassir 10% gacha');
SELECT t.ctx(:'ta', :'ua');
SELECT t.raises($$SELECT update_tenant_settings('{"max_discount_pct":101}')$$, 'invalid_setting');

-- Qisman qaytarish: 4 sovundan 2 tasi. Chegirma ulushi ayiriladi: 10000 * 50000/60000 = 8333
SELECT stock AS st_before FROM products WHERE id = :'pd' \gset
SELECT return_sale(format('{"idempotency_key":"ret-0001","sale_id":"%s","reason":"Yaroqsiz","items":[{"product_id":"%s","qty":2}]}', :'sid', :'pd')::jsonb) AS r \gset
SELECT t.eq((:'r'::jsonb->>'refund')::bigint, 8333::bigint, 'qaytarilgan pul chegirmaga mutanosib');
SELECT t.eq((SELECT total FROM sales WHERE id = :'sid'), (50000 - 8333)::bigint, 'sotuv summasi kamaydi');
SELECT t.eq((SELECT discount FROM sales WHERE id = :'sid'), (10000 - (10000 - 8333))::bigint, 'chegirma ulushi kamaydi');
SELECT t.eq((SELECT profit FROM sales WHERE id = :'sid'), ((50000 - 8333) - (16000 - 8000 + 32000))::bigint, 'foyda qayta hisoblandi');
SELECT t.eq((SELECT stock FROM products WHERE id = :'pd'), :'st_before'::numeric + 2, 'qoldiq tiklandi');
SELECT t.eq((SELECT returned_qty FROM sale_items WHERE sale_id = :'sid' AND product_id = :'pd'), 2::numeric, 'qaytarilgan miqdor yozildi');
-- Takror so'rov — natija o'zgarmaydi
SELECT t.eq((return_sale(format('{"idempotency_key":"ret-0001","sale_id":"%s","reason":"Yaroqsiz","items":[{"product_id":"%s","qty":2}]}', :'sid', :'pd')::jsonb)->>'refund')::bigint,
  8333::bigint, 'idempotent');
SELECT t.eq((SELECT stock FROM products WHERE id = :'pd'), :'st_before'::numeric + 2, 'takror qoldiqni o''zgartirmadi');

SELECT t.raises(format($$SELECT return_sale('{"sale_id":"%s","reason":"x","items":[{"product_id":"%s","qty":3}]}')$$, :'sid', :'pd'), 'return_too_much');
SELECT t.raises(format($$SELECT return_sale('{"sale_id":"%s","reason":"x","items":[{"product_id":"%s","qty":0.5}]}')$$, :'sid', :'pd'), 'qty_whole');
SELECT t.raises(format($$SELECT return_sale('{"sale_id":"%s","reason":"","items":[{"product_id":"%s","qty":1}]}')$$, :'sid', :'pd'), 'reason_required');
SELECT t.raises(format($$SELECT return_sale('{"sale_id":"%s","reason":"x","items":[{"product_id":"%s","qty":2},{"product_id":"%s","qty":2}]}')$$, :'sid', :'pd', :'pk'), 'return_all');

-- Qaytarishdan keyin bekor qilish — qolgan tovarlar omborga qaytadi
SELECT stock AS st2 FROM products WHERE id = :'pk' \gset
SELECT cancel_sale(:'sid', 'Butunlay qaytdi');
SELECT t.eq((SELECT stock FROM products WHERE id = :'pd'), :'st_before'::numeric + 4, 'bekor: qolgan 2 sovun ham qaytdi');
SELECT t.eq((SELECT stock FROM products WHERE id = :'pk'), :'st2'::numeric + 2, 'bekor: guruch qaytdi');
SELECT t.raises(format($$SELECT return_sale('{"sale_id":"%s","reason":"x","items":[{"product_id":"%s","qty":1}]}')$$, :'sid', :'pd'), 'sale_already_cancelled');

-- Nasiya sotuvdan qaytarish mijoz qarzini kamaytiradi
SELECT create_sale(format('{"payment_type":"nasiya","customer":{"name":"Qarzdor F"},"items":[{"product_id":"%s","qty":3}]}', :'pd')::jsonb) AS ns \gset
SELECT return_sale(format('{"sale_id":"%s","reason":"Qaytardi","items":[{"product_id":"%s","qty":1}]}', :'ns'::jsonb->>'id', :'pd')::jsonb);
SELECT t.eq(customer_balance((:'ns'::jsonb->>'customer_id')::uuid), 10000::bigint, 'qarz 15000 dan 10000 ga');

-- Boshqa do'kon sotuvini qaytara olmaydi
SELECT v AS tb FROM t.ids WHERE k = 'tb' \gset
SELECT v AS ub FROM t.ids WHERE k = 'ub' \gset
SELECT t.ctx(:'tb', :'ub');
SELECT t.raises(format($$SELECT return_sale('{"sale_id":"%s","reason":"x","items":[{"product_id":"%s","qty":1}]}')$$, :'ns'::jsonb->>'id', :'pd'), 'sale_not_found');
RESET ROLE;

-- Sozlama: oldingi kalitlar (work_days) ham saqlanadi
SET ROLE app_user;
SELECT t.ctx(:'ta', :'ua');
SELECT t.eq((update_tenant_settings('{"work_days":24,"max_discount_pct":15}')->'settings'->>'work_days')::int, 24, 'work_days saqlanadi');
SELECT t.eq(tenant_setting_int('max_discount_pct', 10), 15, 'chegirma foizi saqlanadi');
RESET ROLE;
