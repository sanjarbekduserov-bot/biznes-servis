-- 047–049: avtoyuvish (mashina kartasi, navbat, boks bandligi, to'lov), TSJ (tariflar, oylik hisob, qarz, xarajat),
-- kir yuvish (qabul, narxlar, tayyor kuni, oldindan to'lov, berish faqat to'langanda), provodkalar, izolyatsiya.
SELECT v AS tb FROM t.ids WHERE k = 'tb' \gset
SELECT v AS ub FROM t.ids WHERE k = 'ub' \gset
SELECT (admin_create_tenant('{"slug":"chl-o","name":"O xizmatlar","modules":["accounting","carwash","hoa","laundry"],"owner":{"name":"Olim","phone":"+998903333461","pin_hash":"x"}}')->>'tenant_id') AS tor \gset
SELECT id AS uo FROM users WHERE phone = '+998903333461' \gset

SET ROLE app_user;
SELECT t.ctx(:'tor', :'uo');
SELECT local_day(now(), 'Asia/Tashkent') AS today \gset

-- ---- avtoyuvish
SELECT cw_box_save('{"name":"1-boks"}')->>'id' AS bx \gset
SELECT cw_service_save('{"name":"Kuzov","price":40000}')->>'id' AS s1 \gset
SELECT cw_service_save('{"name":"Salon","price":30000}')->>'id' AS s2 \gset
SELECT cw_order_create(jsonb_build_object('plate', '01 a 123 bc', 'model', 'Cobalt', 'phone', '+998901117700', 'service_ids', jsonb_build_array(:'s1', :'s2'),
  'box_id', :'bx', 'idempotency_key', 'cw-order-0001')) AS o1 \gset
SELECT t.eq((:'o1'::jsonb->>'total')::bigint, 70000::bigint, 'kuzov + salon');
SELECT t.eq((SELECT status FROM cw_orders WHERE id = (:'o1'::jsonb->>'id')::uuid), 'washing', 'boks berildi — yuvilmoqda');
SELECT t.eq((cw_order_create(jsonb_build_object('plate', '01A123BC', 'service_ids', jsonb_build_array(:'s1'), 'idempotency_key', 'cw-order-0001'))->>'replayed')::boolean, true, 'takror');
SELECT cw_order_create(jsonb_build_object('plate', '01A123BC', 'service_ids', jsonb_build_array(:'s1'))) AS o2 \gset
SELECT t.eq((SELECT count(*)::int FROM cw_cars), 1, 'bitta mashina kartasi');
SELECT t.raises(format($$SELECT cw_status('{"id":"%s","status":"washing","box_id":"%s"}')$$, :'o2'::jsonb->>'id', :'bx'), 'box_busy');
SELECT t.raises(format($$SELECT cw_pay('{"id":"%s","payment_type":"naqd"}')$$, :'o2'::jsonb->>'id'), 'invalid_status');
SELECT cw_status(jsonb_build_object('id', :'o1'::jsonb->>'id', 'status', 'done'));
SELECT t.eq((cw_pay(jsonb_build_object('id', :'o1'::jsonb->>'id', 'payment_type', 'naqd', 'discount', 10000))->>'amount')::bigint, 60000::bigint, 'chegirma bilan');
SELECT cw_status(jsonb_build_object('id', :'o2'::jsonb->>'id', 'status', 'washing', 'box_id', :'bx'));
SELECT t.eq((SELECT box_id FROM cw_orders WHERE id = (:'o2'::jsonb->>'id')::uuid), :'bx'::uuid, 'boks bo''shadi — keyingisi');

-- ---- TSJ: 2 xonadon, tarif 1 500 so'm/m² + 20 000 xonadonga + 5 000 kishiga
SELECT hoa_unit_save('{"number":"1","entrance":1,"floor":1,"area_m2":60,"owner_name":"Aliyev","residents":3}')->>'id' AS u1 \gset
SELECT hoa_unit_save('{"number":"2","entrance":1,"floor":1,"area_m2":80,"owner_name":"Karimova","residents":4}')->>'id' AS u2 \gset
SELECT t.raises($$SELECT hoa_unit_save('{"number":"1","area_m2":10}')$$, 'hoa_unit_exists');
SELECT hoa_tariff_save('{"name":"Ta''mirlash fondi","basis":"m2","rate":1500}');
SELECT hoa_tariff_save('{"name":"Tozalash","basis":"unit","rate":20000}');
SELECT hoa_tariff_save('{"name":"Chiqindi","basis":"person","rate":5000}');
SELECT t.eq((hoa_generate(:'today')->>'sum')::bigint, 285000::bigint, '(90 000+20 000+15 000) + (120 000+20 000+20 000)');
SELECT t.eq((hoa_generate(:'today')->>'charges')::int, 0, 'takrorlanmaydi');
SELECT t.eq((hoa_pay(jsonb_build_object('unit_id', :'u1', 'amount', 100000, 'payment_type', 'naqd'))->'balance'->>'debt')::bigint, 25000::bigint, '1-xonadon qarzi');
SELECT hoa_expense_add('{"kind":"tozalash","amount":80000,"method":"naqd","note":"Podyezd tozalash"}');

-- ---- kir yuvish
SELECT ld_price_save('{"name":"Ko''ylak","unit":"dona","price":15000,"days":1}')->>'id' AS p1 \gset
SELECT ld_price_save('{"name":"Gilam","unit":"m2","price":12000,"days":3}')->>'id' AS p2 \gset
SELECT ld_order_create(jsonb_build_object('customer_name', 'Malika', 'phone', '+998901118800', 'lines', jsonb_build_array(
  jsonb_build_object('price_id', :'p1', 'qty', 4), jsonb_build_object('price_id', :'p2', 'qty', 6.5, 'note', 'Qizil, dog'' bor')),
  'prepay', 50000, 'payment_type', 'naqd', 'idempotency_key', 'ld-order-0001')) AS lo \gset
SELECT t.eq((:'lo'::jsonb->>'total')::bigint, 138000::bigint, '4 × 15 000 + 6.5 × 12 000');
SELECT t.eq((:'lo'::jsonb->>'ready_on')::date, :'today'::date + 3, 'eng uzun muddat — gilam 3 kun');
SELECT ld_status(jsonb_build_object('id', :'lo'::jsonb->>'id', 'status', 'washing'));
SELECT ld_status(jsonb_build_object('id', :'lo'::jsonb->>'id', 'status', 'ready'));
SELECT t.raises(format($$SELECT ld_status('{"id":"%s","status":"issued"}')$$, :'lo'::jsonb->>'id'), 'ld_unpaid');
SELECT t.eq((ld_pay(jsonb_build_object('order_id', :'lo'::jsonb->>'id', 'payment_type', 'karta'))->>'debt')::bigint, 0::bigint, 'qolgani to''landi');
SELECT ld_status(jsonb_build_object('id', :'lo'::jsonb->>'id', 'status', 'issued'));
SELECT t.raises(format($$SELECT ld_status('{"id":"%s","status":"cancelled"}')$$, :'lo'::jsonb->>'id'), 'invalid_status');

-- ---- buxgalteriya: 9030 = avtoyuvish 60 000 + TSJ 100 000 + kir yuvish 138 000; 9420 = TSJ xarajati 80 000
SELECT t.eq((SELECT turn_ct FROM acc_turnover(:'today', :'today') WHERE code = '9030'), 298000::bigint, 'uchala modul daromadi');
SELECT t.eq((SELECT turn_dt FROM acc_turnover(:'today', :'today') WHERE code = '9420'), 80000::bigint, 'TSJ xarajati');

SELECT t.ctx(:'tb', :'ub');
SELECT t.eq((SELECT count(*) FROM cw_orders) + (SELECT count(*) FROM hoa_units) + (SELECT count(*) FROM ld_orders), 0::bigint, 'B hech narsani ko''rmaydi');
SELECT t.raises($$SELECT cw_box_save('{"name":"Z"}')$$, 'module_disabled');
RESET ROLE;
