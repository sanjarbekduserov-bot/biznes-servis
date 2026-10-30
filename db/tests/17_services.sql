-- 016: xizmat ko'rsatish — ustalar, navbat (usta bandligi), ish buyurtmasi (ehtiyot qism), to'lov, usta daromadi, izolyatsiya.
SELECT v AS ta FROM t.ids WHERE k = 'ta' \gset
SELECT v AS ua FROM t.ids WHERE k = 'ua' \gset
SELECT v AS tb FROM t.ids WHERE k = 'tb' \gset
SELECT v AS ub FROM t.ids WHERE k = 'ub' \gset

UPDATE tenants SET modules = ARRAY['shop','services'] WHERE id = :'ta';

SET ROLE app_user;
SELECT t.ctx(:'ta', :'ua');
SELECT local_day(now(), 'Asia/Tashkent') AS today \gset
SELECT (create_user('{"name":"Usta Ali","phone":"+998905550301","role":"master","pin_hash":"h"}')->>'id') AS m1 \gset
SELECT svc_save_master(format('{"user_id":"%s","pct":40}', :'m1')::jsonb);
SELECT (create_product('{"code":"SV1","name":"Soch olish","sell_price":50000,"buy_price":0}')->>'id') AS haircut \gset
SELECT (create_product('{"code":"SV2","name":"Soqol","sell_price":20000,"buy_price":0}')->>'id') AS beard \gset
SELECT (create_product('{"code":"PT1","name":"Ekran A52","sell_price":300000,"buy_price":200000,"initial_stock":3}')->>'id') AS screen \gset
SELECT (create_product('{"code":"SV3","name":"Ekran almashtirish","sell_price":100000,"buy_price":0}')->>'id') AS fix \gset
RESET ROLE;
UPDATE products SET track_stock = false, duration_min = 45 WHERE id = :'haircut';
UPDATE products SET track_stock = false, duration_min = 20 WHERE id = :'beard';
UPDATE products SET track_stock = false WHERE id = :'fix';
SET ROLE app_user;
SELECT t.ctx(:'ta', :'ua');

-- Navbat: 10:00, soch + soqol = 65 daqiqa → 11:05 gacha
SELECT svc_order_save(format('{"kind":"booking","customer":{"name":"Bekzod","phone":"+998901112299"},"master_id":"%s","start_at":"%sT10:00:00+05:00","items":[{"product_id":"%s","qty":1},{"product_id":"%s","qty":1}]}',
  :'m1', :'today', :'haircut', :'beard')::jsonb) AS b1 \gset
SELECT t.eq(((:'b1'::jsonb->>'end_at')::timestamptz - (:'b1'::jsonb->>'start_at')::timestamptz), interval '65 minutes', 'davomiylik');
-- Usta band: 10:30 ga boshqa bron — rad
SELECT t.raises(format($$SELECT svc_order_save('{"kind":"booking","customer":{"name":"Olim"},"master_id":"%s","start_at":"%sT10:30:00+05:00","items":[{"product_id":"%s","qty":1}]}')$$,
  :'m1', :'today', :'beard'), 'master_busy');
-- 11:05 dan — mumkin
SELECT svc_order_save(format('{"kind":"booking","customer":{"name":"Olim"},"master_id":"%s","start_at":"%sT11:05:00+05:00","items":[{"product_id":"%s","qty":1}]}',
  :'m1', :'today', :'beard')::jsonb)->>'id' AS b2 \gset
-- Kelmadi — vaqt bo'shaydi, o'sha vaqtga yangi bron
SELECT svc_order_status(:'b2', 'no_show');
SELECT svc_order_save(format('{"kind":"booking","customer":{"name":"Sardor"},"master_id":"%s","start_at":"%sT11:05:00+05:00","items":[{"product_id":"%s","qty":1}]}',
  :'m1', :'today', :'beard')::jsonb);
SELECT t.raises(format($$SELECT svc_order_status('%s', 'in_progress')$$, :'b2'), 'invalid_status');
-- Usta emas foydalanuvchi — rad
SELECT t.raises(format($$SELECT svc_order_save('{"kind":"booking","customer":{"name":"X"},"master_id":"%s","start_at":"%sT15:00:00+05:00"}')$$,
  :'ua', :'today'), 'master_not_found');

-- Keldi → to'lov: 70000, usta ulushi 40% = 28000
SELECT svc_order_status((:'b1'::jsonb->>'id')::uuid, 'in_progress');
SELECT svc_order_pay(format('{"id":"%s","idempotency_key":"svc-pay-0001","payment_type":"naqd"}', :'b1'::jsonb->>'id')::jsonb) AS pay \gset
SELECT t.eq((:'pay'::jsonb->>'total')::bigint, 70000::bigint, 'navbat to''lovi');
SELECT t.eq((SELECT status FROM svc_orders WHERE id = (:'b1'::jsonb->>'id')::uuid), 'done', 'yopildi');
SELECT t.eq((svc_order_pay(format('{"id":"%s","idempotency_key":"svc-pay-0001","payment_type":"naqd"}', :'b1'::jsonb->>'id')::jsonb)->>'id'),
  :'pay'::jsonb->>'id', 'takror — o''sha sotuv');
SELECT t.eq((SELECT name FROM customers WHERE id = (:'pay'::jsonb->>'customer_id')::uuid), 'Bekzod', 'sotuvda mijoz');

-- Ish buyurtmasi: qabul → jarayonda (ekran qo'shildi) → tayyor → nasiyaga topshirildi; ekran ombordan ayiriladi
SELECT svc_order_save(format('{"kind":"repair","customer":{"name":"Javlon","phone":"+998901113344"},"master_id":"%s","item":"Samsung A52","problem":"Ekran singan"}', :'m1')::jsonb)->>'id' AS r1 \gset
SELECT svc_order_status(:'r1', 'in_progress');
SELECT svc_order_save(format('{"id":"%s","items":[{"product_id":"%s","qty":1},{"product_id":"%s","qty":1}]}', :'r1', :'screen', :'fix')::jsonb);
SELECT t.raises(format($$SELECT svc_order_status('%s', 'no_show')$$, :'r1'), 'invalid_status');
SELECT svc_order_status(:'r1', 'ready');
SELECT (svc_order_pay(format('{"id":"%s","idempotency_key":"svc-pay-0002","payment_type":"nasiya"}', :'r1')::jsonb)->>'total')::bigint AS rt \gset
SELECT t.eq(:'rt'::bigint, 400000::bigint, 'ehtiyot qism + xizmat');
SELECT t.eq((SELECT stock FROM products WHERE id = :'screen'), 2::numeric, 'ekran ombordan ayirildi');
SELECT t.raises(format($$SELECT svc_order_save('{"id":"%s","note":"x"}')$$, :'r1'), 'order_closed');

-- Usta daromadi: xizmatlar 70000 + 100000 (ekran — qism, hisobga kirmaydi) = 170000 × 40%
SELECT svc_master_report(:'today'::date, :'today'::date) AS rep \gset
SELECT t.eq(((:'rep'::jsonb)->0->>'services')::bigint, 170000::bigint, 'xizmatlar summasi');
SELECT t.eq(((:'rep'::jsonb)->0->>'earning')::bigint, 68000::bigint, 'usta ulushi');
SELECT t.eq(((:'rep'::jsonb)->0->>'orders')::int, 2, 'buyurtmalar soni');

-- Modul o'chiq do'kon va izolyatsiya
SELECT t.ctx(:'tb', :'ub');
SELECT t.raises($$SELECT svc_order_save('{"kind":"repair","customer":{"name":"X"}}')$$, 'module_disabled');
SELECT t.eq((SELECT count(*) FROM svc_orders), 0::bigint, 'B buyurtmalarni ko''rmaydi');
SELECT t.eq((SELECT count(*) FROM svc_masters), 0::bigint, 'B ustalarni ko''rmaydi');
RESET ROLE;
UPDATE tenants SET modules = ARRAY['shop'] WHERE id = :'ta';
