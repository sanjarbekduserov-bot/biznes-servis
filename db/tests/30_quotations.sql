-- 030: tijorat taklifi — narx, holatlar, sotuvga aylantirish (chegirma farqi, idempotent, ombor), chakanadan qimmat — rad.
SELECT v AS tb FROM t.ids WHERE k = 'tb' \gset
SELECT v AS ub FROM t.ids WHERE k = 'ub' \gset
SELECT (admin_create_tenant('{"slug":"taklif-h","name":"H savdo","owner":{"name":"Hamid","phone":"+998903333391","pin_hash":"x"}}')->>'tenant_id') AS th \gset
SELECT id AS uh FROM users WHERE phone = '+998903333391' \gset

SET ROLE app_user;
SELECT t.ctx(:'th', :'uh');
SELECT local_day(now(), 'Asia/Tashkent') AS today \gset
SELECT (create_product('{"code":"S1","name":"Stul","sell_price":250000,"buy_price":180000,"initial_stock":40}')->>'id') AS chair \gset
SELECT (create_product('{"code":"S2","name":"Stol","sell_price":900000,"buy_price":650000,"initial_stock":5}')->>'id') AS desk \gset

-- 20 stul × 230 000 + 2 stol (narx berilmagan — chakana 900 000) = 6 400 000
SELECT q_save(jsonb_build_object('customer_name','"Ziyo" o''quv markazi','customer_phone','+998901234567','note','Yetkazib berish bepul',
  'items', jsonb_build_array(jsonb_build_object('product_id',:'chair','qty',20,'price',230000), jsonb_build_object('product_id',:'desk','qty',2)))) AS q \gset
SELECT (:'q'::jsonb->>'id') AS qid \gset
SELECT t.eq((:'q'::jsonb->>'total')::bigint, 6400000::bigint, 'taklif summasi');
SELECT t.eq((SELECT valid_until FROM q_quotes WHERE id = :'qid'), :'today'::date + 14, 'standart muddat 14 kun');
SELECT t.raises(format($$SELECT q_convert('{"id":"%s","payment_type":"naqd"}')$$, :'qid'), 'quote_not_accepted');
SELECT t.raises($$SELECT q_save('{"customer_name":"","items":[{"product_id":"00000000-0000-7000-8000-000000000000","qty":1}]}')$$, 'customer_name_required');

-- Yuborildi → qabul qilindi → sotuv: chakana 6 800 000 − chegirma 400 000 = 6 400 000
SELECT q_status(:'qid', 'sent');
SELECT q_status(:'qid', 'accepted');
SELECT q_convert(jsonb_build_object('id', :'qid', 'payment_type', 'karta', 'idempotency_key', 'quote-conv-0001')) AS s \gset
SELECT t.eq((:'s'::jsonb->>'total')::bigint, 6400000::bigint, 'sotuv = taklif summasi');
SELECT t.eq((SELECT discount FROM sales WHERE id = (:'s'::jsonb->>'id')::uuid), 400000::bigint, 'farq — chegirma');
SELECT t.eq((SELECT stock FROM products WHERE id = :'chair'), 20::numeric, 'ombordan chiqdi');
SELECT t.eq((q_convert(jsonb_build_object('id', :'qid', 'payment_type', 'karta', 'idempotency_key', 'quote-conv-0001'))->>'id'), :'s'::jsonb->>'id', 'takroriy — o''sha sotuv');
SELECT t.eq((SELECT status FROM q_quotes WHERE id = :'qid'), 'converted', 'holat');
SELECT t.eq((SELECT customer_id IS NOT NULL FROM q_quotes WHERE id = :'qid'), true, 'mijoz bazaga qo''shildi');
SELECT t.raises(format($$SELECT q_save('{"id":"%s","customer_name":"X","items":[{"product_id":"%s","qty":1}]}')$$, :'qid', :'chair'), 'quote_closed');

-- Chakanadan qimmat taklif — sotuvga aylanmaydi; ombor yetmasa — xato
SELECT q_save(jsonb_build_object('customer_name','Ali','items', jsonb_build_array(jsonb_build_object('product_id',:'desk','qty',1,'price',950000))))->>'id' AS q2 \gset
SELECT q_status(:'q2', 'accepted');
SELECT t.raises(format($$SELECT q_convert('{"id":"%s","payment_type":"naqd"}')$$, :'q2'), 'quote_above_list');
SELECT q_save(jsonb_build_object('customer_name','Vali','items', jsonb_build_array(jsonb_build_object('product_id',:'desk','qty',10))))->>'id' AS q3 \gset
SELECT q_status(:'q3', 'sent');
SELECT t.raises(format($$SELECT q_convert('{"id":"%s","payment_type":"naqd"}')$$, :'q3'), 'insufficient_stock');
SELECT q_status(:'q3', 'rejected');
SELECT t.raises(format($$SELECT q_status('%s', 'accepted')$$, :'q3'), 'invalid_status');

SELECT t.ctx(:'tb', :'ub');
SELECT t.eq((SELECT count(*) FROM q_quotes), 0::bigint, 'B takliflarni ko''rmaydi');
SELECT t.eq((SELECT count(*) FROM q_items), 0::bigint, 'B qatorlarni ko''rmaydi');
RESET ROLE;
