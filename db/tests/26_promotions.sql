-- 025: aksiyalar (2+1, toifaga %, chek summasidan %), muddat va o'chirilgan aksiya, bonus yig'ish va to'lash,
-- bekor qilish va qaytarishda ball qaytishi, sotuv summalari (discount = qo'lda + aksiya + bonus), izolyatsiya.
SELECT v AS tb FROM t.ids WHERE k = 'tb' \gset
SELECT v AS ub FROM t.ids WHERE k = 'ub' \gset
SELECT (admin_create_tenant('{"slug":"aksiya-d","name":"D market","owner":{"name":"Doston","phone":"+998903333351","pin_hash":"x"}}')->>'tenant_id') AS td \gset
SELECT id AS ud FROM users WHERE phone = '+998903333351' \gset

SET ROLE app_user;
SELECT t.ctx(:'td', :'ud');
SELECT local_day(now(), 'Asia/Tashkent') AS today \gset
SELECT (create_product('{"code":"K1","name":"Cola 1L","category":"Ichimlik","sell_price":10000,"buy_price":7000,"initial_stock":100}')->>'id') AS cola \gset
SELECT (create_product('{"code":"N1","name":"Non","category":"Non","sell_price":4000,"buy_price":3000,"initial_stock":100}')->>'id') AS bread \gset

SELECT promo_save(format('{"name":"Cola 2+1","kind":"bundle","buy_qty":2,"free_qty":1,"product_ids":["%s"]}', :'cola')::jsonb);
SELECT promo_save('{"name":"Non -10%","kind":"percent","percent":10,"category":"Non"}');
SELECT promo_save('{"name":"50 000 dan -5%","kind":"threshold","percent":5,"min_total":50000}');
SELECT promo_save(format('{"name":"Eski aksiya","kind":"percent","percent":90,"ends_on":"%s"}', :'today'::date - 1)::jsonb);
SELECT promo_save('{"name":"O''chiq","kind":"percent","percent":80,"active":false}');
SELECT t.raises($$SELECT promo_save('{"name":"X","kind":"bundle","buy_qty":2}')$$, 'new row');

-- 3 cola (1 tasi bepul) + 5 non (−10%): 50 000 − 10 000 − 2 000 = 38 000; qolgan 38 000 < 50 000 — threshold yo'q
SELECT create_sale(jsonb_build_object('promo',true,'payment_type','naqd','items', jsonb_build_array(
  jsonb_build_object('product_id',:'cola','qty',3), jsonb_build_object('product_id',:'bread','qty',5)))) AS s1 \gset
SELECT t.eq((:'s1'::jsonb->>'promo_discount')::bigint, 12000::bigint, 'aksiya chegirmasi');
SELECT t.eq((:'s1'::jsonb->>'total')::bigint, 38000::bigint, 'jami');
SELECT t.eq(jsonb_array_length(:'s1'::jsonb->'promo'->'lines'), 2, 'ikki qatorga aksiya');
SELECT t.eq((SELECT discount FROM sales WHERE id = (:'s1'::jsonb->>'id')::uuid), 12000::bigint, 'sales.discount aksiyani o''z ichiga oladi');

-- 6 cola + 10 non: 100 000 − 20 000 − 4 000 = 76 000 ≥ 50 000 → −5% (3 800) = 72 200; qo'lda chegirma ham
SELECT create_sale(jsonb_build_object('promo',true,'payment_type','karta','discount',200,'items', jsonb_build_array(
  jsonb_build_object('product_id',:'cola','qty',6), jsonb_build_object('product_id',:'bread','qty',10)))) AS s2 \gset
SELECT t.eq((:'s2'::jsonb->'promo'->'threshold'->>'discount')::bigint, 3800::bigint, 'chek summasidan aksiya');
SELECT t.eq((:'s2'::jsonb->>'total')::bigint, 72000::bigint, 'jami (qo''lda 200 bilan)');
SELECT t.eq((SELECT discount FROM sales WHERE id = (:'s2'::jsonb->>'id')::uuid), 28000::bigint, 'jami chegirma');
SELECT t.raises(format($$SELECT create_sale('{"promo":true,"payment_type":"naqd","discount":20001,"items":[{"product_id":"%s","qty":3}]}')$$, :'cola'), 'invalid_discount');

-- Bonus: 5% yig'ish, chekning 50% gacha to'lash
SELECT update_tenant_settings('{"bonus_pct":5,"bonus_max_pct":50}');
SELECT t.raises($$SELECT update_tenant_settings('{"bonus_pct":60}')$$, 'invalid_setting');
SELECT create_sale(jsonb_build_object('promo',true,'payment_type','naqd','customer','{"name":"Malika","phone":"+998905550011"}'::jsonb,
  'items', jsonb_build_array(jsonb_build_object('product_id',:'cola','qty',3), jsonb_build_object('product_id',:'bread','qty',5)))) AS b1 \gset
SELECT (:'b1'::jsonb->>'customer_id') AS cust \gset
SELECT t.eq((:'b1'::jsonb->>'bonus_earned')::bigint, 1900::bigint, '38 000 dan 5%');
SELECT t.eq(bonus_balance(:'cust'), 1900::bigint, 'ball balansi');
SELECT t.raises(format($$SELECT create_sale('{"payment_type":"naqd","bonus_use":5000,"customer":{"id":"%s"},"items":[{"product_id":"%s","qty":1}]}')$$, :'cust', :'bread'), 'bonus_too_big');
SELECT t.raises(format($$SELECT create_sale('{"payment_type":"naqd","bonus_use":100,"items":[{"product_id":"%s","qty":1}]}')$$, :'bread'), 'customer_required');
-- 5 non: 18 000; ball 1 900 → 16 100; yangi ball 805
SELECT create_sale(jsonb_build_object('promo',true,'payment_type','naqd','bonus_use',1900,'customer', jsonb_build_object('id', :'cust'),
  'items', jsonb_build_array(jsonb_build_object('product_id',:'bread','qty',5)))) AS b2 \gset
SELECT t.eq((:'b2'::jsonb->>'total')::bigint, 16100::bigint, 'ball bilan to''landi');
SELECT t.eq((:'b2'::jsonb->>'bonus_balance')::bigint, 805::bigint, 'yangi balans');
-- Nasiyadan ball yig'ilmaydi
SELECT t.eq((create_sale(jsonb_build_object('promo',true,'payment_type','nasiya','customer', jsonb_build_object('id', :'cust'),
  'items', jsonb_build_array(jsonb_build_object('product_id',:'bread','qty',1))))->>'bonus_earned')::bigint, 0::bigint, 'nasiyada ball yo''q');

-- Bekor qilish: ishlatilgan 1 900 qaytadi, yig'ilgan 805 olinadi
SELECT cancel_sale((:'b2'::jsonb->>'id')::uuid, 'xato');
SELECT t.eq(bonus_balance(:'cust'), 1900::bigint, 'bekor — ball tiklandi');
-- Qisman qaytarish: 3 cola (30 000, aksiya bilan 20 000 to'langan) dan 3 tasi — ball ulushi olinadi
SELECT return_sale(format('{"sale_id":"%s","reason":"Qaytdi","items":[{"product_id":"%s","qty":3}]}', :'b1'::jsonb->>'id', :'cola')::jsonb) AS rt \gset
SELECT t.eq(bonus_balance(:'cust'), 1900::bigint - round(1900 * (:'rt'::jsonb->>'refund')::numeric / 38000)::bigint, 'qaytarish — ulushi olindi');
SELECT bonus_adjust(format('{"customer_id":"%s","amount":500,"note":"Tug''ilgan kun"}', :'cust')::jsonb);
SELECT t.raises(format($$SELECT bonus_adjust('{"customer_id":"%s","amount":-999999}')$$, :'cust'), 'invalid_bonus');

-- 028: promo belgisisiz (restoran, xizmat, ulgurji to'lovi) — aksiya qo'llanmaydi
SELECT t.eq((create_sale(jsonb_build_object('payment_type','naqd','items', jsonb_build_array(
  jsonb_build_object('product_id',:'cola','qty',3))))->>'total')::bigint, 30000::bigint, 'promo belgisisiz — aksiyasiz');

-- Izolyatsiya
SELECT t.ctx(:'tb', :'ub');
SELECT t.eq((SELECT count(*) FROM promotions), 0::bigint, 'B aksiyalarni ko''rmaydi');
SELECT t.eq((SELECT count(*) FROM bonus_moves), 0::bigint, 'B ballarni ko''rmaydi');
RESET ROLE;
