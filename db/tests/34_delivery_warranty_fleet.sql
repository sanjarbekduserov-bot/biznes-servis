-- 038–040: yetkazib berish (holatlar, kuryer puli, topshirish), seriya raqami va kafolat (sotuv, bekor qilish, murojaat,
-- almashtirish, pullik ta'mir), transport (reys, mashina bandligi, xarajat, to'lov, qarz), provodkalar, izolyatsiya.
SELECT v AS tb FROM t.ids WHERE k = 'tb' \gset
SELECT v AS ub FROM t.ids WHERE k = 'ub' \gset
SELECT (admin_create_tenant('{"slug":"dwf-l","name":"L logistika","modules":["shop","accounting","delivery","warranty","fleet"],"owner":{"name":"Laziz","phone":"+998903333431","pin_hash":"x"}}')->>'tenant_id') AS tl \gset
SELECT id AS ul FROM users WHERE phone = '+998903333431' \gset

SET ROLE app_user;
SELECT t.ctx(:'tl', :'ul');
SELECT local_day(now(), 'Asia/Tashkent') AS today \gset
SELECT (create_user('{"name":"Kuryer Bobur","phone":"+998903333432","role":"courier","pin_hash":"x"}')->>'id') AS cr \gset
SELECT (create_user('{"name":"Haydovchi Akmal","phone":"+998903333433","role":"driver","pin_hash":"x"}')->>'id') AS dr \gset

-- ---- yetkazib berish
SELECT dl_zone_save('{"name":"Chilonzor","fee":20000,"courier_fee":12000}')->>'id' AS z1 \gset
SELECT t.raises($$SELECT dl_zone_save('{"name":"Chilonzor"}')$$, 'zone_exists');
SELECT dl_order_create(jsonb_build_object('customer_name','Aziz','phone','+998901112233','address','Chilonzor 9-kvartal','zone_id',:'z1','amount',300000)) AS o1 \gset
SELECT t.eq((SELECT (fee, courier_fee, status) FROM dl_orders WHERE id = (:'o1'::jsonb->>'id')::uuid)::text, '(20000,12000,new)', 'narx hududdan, yangi');
SELECT t.raises(format($$SELECT dl_status('{"id":"%s","status":"on_way"}')$$, :'o1'::jsonb->>'id'), 'invalid_status');
SELECT dl_assign(jsonb_build_object('id', :'o1'::jsonb->>'id', 'courier_id', :'cr'));
SELECT dl_status(jsonb_build_object('id', :'o1'::jsonb->>'id', 'status', 'on_way'));
SELECT t.eq((dl_status(jsonb_build_object('id', :'o1'::jsonb->>'id', 'status', 'delivered'))->>'collected')::bigint, 320000::bigint, 'naqd: tovar + yetkazish');
-- Oldindan to'langan, kuryerga darhol biriktirilgan; ikkinchisi qaytdi (sababsiz — yo'q)
SELECT dl_order_create(jsonb_build_object('customer_name','Dilya','phone','+998901112234','address','Yunusobod','zone_id',:'z1','amount',150000,'pay_mode','oldindan','courier_id',:'cr')) AS o2 \gset
SELECT t.eq((SELECT status FROM dl_orders WHERE id = (:'o2'::jsonb->>'id')::uuid), 'assigned', 'kuryer bilan — biriktirilgan');
SELECT dl_status(jsonb_build_object('id', :'o2'::jsonb->>'id', 'status', 'on_way'));
SELECT t.eq((dl_status(jsonb_build_object('id', :'o2'::jsonb->>'id', 'status', 'delivered'))->>'collected')::bigint, 0::bigint, 'oldindan — naqd yo''q');
SELECT dl_order_create(jsonb_build_object('customer_name','Sobir','phone','+998901112235','address','Sergeli','amount',90000,'fee',15000,'courier_id',:'cr')) AS o3 \gset
SELECT dl_status(jsonb_build_object('id', :'o3'::jsonb->>'id', 'status', 'on_way'));
SELECT t.raises(format($$SELECT dl_status('{"id":"%s","status":"returned"}')$$, :'o3'::jsonb->>'id'), 'reason_required');
SELECT dl_status(jsonb_build_object('id', :'o3'::jsonb->>'id', 'status', 'returned', 'reason', 'Mijoz telefonni olmadi'));
SELECT t.eq(dl_courier_cash(:'cr'), 320000::bigint, 'kuryer qo''lida 320 000');
SELECT t.raises(format($$SELECT dl_handover('{"courier_id":"%s","amount":400000}')$$, :'cr'), 'handover_too_big');
SELECT t.eq((dl_handover(jsonb_build_object('courier_id', :'cr', 'amount', 300000, 'idempotency_key', 'dl-ho-0001'))->>'cash')::bigint, 20000::bigint, 'topshirdi 300 000');
SELECT t.eq((dl_handover(jsonb_build_object('courier_id', :'cr', 'amount', 300000, 'idempotency_key', 'dl-ho-0001'))->>'replayed')::boolean, true, 'takror so''rov');
SELECT t.eq(dl_courier_cash(:'cr'), 20000::bigint, 'qoldi 20 000');

-- ---- seriya raqami va kafolat
SELECT (create_product('{"code":"P15","name":"Telefon X15","sell_price":3000000,"buy_price":2400000,"initial_stock":3}')->>'id') AS ph \gset
SELECT t.eq((sn_receive(jsonb_build_object('product_id', :'ph', 'serials', jsonb_build_array('356000000000011', '356000000000029', ' 356000000000037 '), 'warranty_months', 12))->>'count')::int, 3, '3 ta IMEI');
SELECT t.raises(format($$SELECT sn_receive('{"product_id":"%s","serials":["356000000000011"]}')$$, :'ph'), 'serial_exists');
SELECT sn_sell(jsonb_build_object('serials', jsonb_build_array('356000000000011'), 'payment_type', 'karta', 'customer', jsonb_build_object('name', 'Rustam', 'phone', '+998901119988'), 'idempotency_key', 'sn-sell-0001')) AS s1 \gset
SELECT t.eq((:'s1'::jsonb->>'total')::bigint, 3000000::bigint, 'sotuv summasi');
SELECT t.eq((SELECT stock FROM products WHERE id = :'ph'), 2::numeric, 'qoldiq kamaydi');
SELECT t.eq((sn_sell(jsonb_build_object('serials', jsonb_build_array('356000000000011'), 'payment_type', 'karta', 'customer', jsonb_build_object('name', 'Rustam', 'phone', '+998901119988'), 'idempotency_key', 'sn-sell-0001'))->>'replayed')::boolean, true, 'takror — yangi sotuv yo''q');
SELECT t.raises($$SELECT sn_sell('{"serials":["356000000000011"],"payment_type":"naqd"}')$$, 'serial_not_available');
SELECT t.eq((SELECT (status, sn_warranty_until(sold_on, warranty_months)) FROM sn_units WHERE serial = '356000000000011')::text,
  format('(sold,%s)', (:'today'::date + interval '12 months')::date), 'sotilgan, kafolat 12 oy');
-- Ikkinchi sotuv bekor qilinsa — IMEI yana omborda
SELECT sn_sell('{"serials":["356000000000029"],"payment_type":"naqd"}') AS s2 \gset
SELECT cancel_sale((:'s2'::jsonb->>'id')::uuid, 'xato');
SELECT t.eq((SELECT (status, sale_id IS NULL) FROM sn_units WHERE serial = '356000000000029')::text, '(in_stock,t)', 'bekor — omborda');
-- Kafolat: qabul → ta'mirda → almashtirildi
SELECT t.raises($$SELECT wc_claim_create('{"serial":"356000000000029","complaint":"x"}')$$, 'serial_not_sold');
SELECT wc_claim_create('{"serial":"356000000000011","complaint":"Ekran o''chib qoladi"}') AS c1 \gset
SELECT t.eq((:'c1'::jsonb->>'in_warranty')::boolean, true, 'kafolatda');
SELECT t.raises($$SELECT wc_claim_create('{"serial":"356000000000011","complaint":"yana"}')$$, 'claim_open');
SELECT wc_status(jsonb_build_object('id', :'c1'::jsonb->>'id', 'status', 'in_repair'));
SELECT t.raises(format($$SELECT wc_status('{"id":"%s","status":"closed","outcome":"repaired","cost":100000,"payment_type":"naqd"}')$$, :'c1'::jsonb->>'id'), 'invalid_amount');
SELECT wc_status(jsonb_build_object('id', :'c1'::jsonb->>'id', 'status', 'closed', 'outcome', 'replaced', 'new_serial', '356000000000029', 'resolution', 'Yangisiga almashtirildi'));
SELECT t.eq((SELECT string_agg(serial || ':' || status, ',' ORDER BY serial) FROM sn_units)::text,
  '356000000000011:defective,356000000000029:sold,356000000000037:in_stock', 'eskisi nuqsonli, yangisi mijozda');
SELECT t.eq((SELECT customer_phone FROM sn_units WHERE serial = '356000000000029'), '+998901119988', 'mijoz o''tdi');
-- Kafolat tugagan: pullik ta'mir
UPDATE sn_units SET sold_on = :'today'::date - 400 WHERE serial = '356000000000029';
SELECT wc_claim_create('{"serial":"356000000000029","complaint":"Batareya"}') AS c2 \gset
SELECT t.eq((:'c2'::jsonb->>'in_warranty')::boolean, false, 'kafolat tugagan');
SELECT wc_status(jsonb_build_object('id', :'c2'::jsonb->>'id', 'status', 'closed', 'outcome', 'repaired', 'cost', 250000, 'payment_type', 'naqd'));

-- ---- transport
SELECT fl_vehicle_save(jsonb_build_object('plate', '01 a 777 aa', 'model', 'Isuzu NPR', 'capacity', 5, 'driver_id', :'dr'))->>'id' AS v1 \gset
SELECT t.raises($$SELECT fl_vehicle_save('{"plate":"01A777AA"}')$$, 'vehicle_exists');
SELECT fl_trip_save(jsonb_build_object('vehicle_id', :'v1', 'customer_name', '"Baraka" MChJ', 'route_from', 'Toshkent', 'route_to', 'Samarqand', 'trip_on', :'today', 'price', 4000000)) AS t1 \gset
SELECT t.eq((SELECT driver_id FROM fl_trips WHERE id = (:'t1'::jsonb->>'id')::uuid), :'dr'::uuid, 'haydovchi mashinadan');
SELECT fl_trip_save(jsonb_build_object('vehicle_id', :'v1', 'customer_name', 'Olim', 'route_from', 'Toshkent', 'route_to', 'Chirchiq', 'trip_on', :'today', 'price', 800000)) AS t2 \gset
SELECT fl_trip_status(jsonb_build_object('id', :'t1'::jsonb->>'id', 'status', 'on_way'));
SELECT t.raises(format($$SELECT fl_trip_status('{"id":"%s","status":"on_way"}')$$, :'t2'::jsonb->>'id'), 'vehicle_busy');
SELECT t.raises(format($$SELECT fl_trip_save('{"id":"%s","price":1}')$$, :'t1'::jsonb->>'id'), 'trip_closed');
SELECT fl_trip_status(jsonb_build_object('id', :'t1'::jsonb->>'id', 'status', 'done', 'km', 310));
SELECT fl_cost_add(jsonb_build_object('vehicle_id', :'v1', 'trip_id', :'t1'::jsonb->>'id', 'kind', 'yoqilgi', 'amount', 900000, 'liters', 75, 'method', 'naqd', 'idempotency_key', 'fl-cost-0001'));
SELECT t.eq((fl_cost_add(jsonb_build_object('vehicle_id', :'v1', 'kind', 'yoqilgi', 'amount', 900000, 'method', 'naqd', 'idempotency_key', 'fl-cost-0001'))->>'replayed')::boolean, true, 'xarajat takrori');
SELECT t.raises(format($$SELECT fl_cost_add('{"vehicle_id":"%s","kind":"yol","amount":1,"method":"naqd","spent_on":"%s"}')$$, :'v1', :'today'::date + 1), 'invalid_date');
SELECT t.eq((fl_pay(jsonb_build_object('trip_id', :'t1'::jsonb->>'id', 'amount', 3000000, 'payment_type', 'otkazma'))->>'debt')::bigint, 1000000::bigint, 'qarz 1 mln');
SELECT fl_pay(jsonb_build_object('trip_id', :'t2'::jsonb->>'id', 'amount', 100000, 'payment_type', 'naqd'));
SELECT t.raises(format($$SELECT fl_trip_status('{"id":"%s","status":"cancelled"}')$$, :'t2'::jsonb->>'id'), 'trip_has_payments');

-- ---- buxgalteriya: 9030 = kafolat 250 000 + transport 3 100 000; 9130 = 900 000; sotuv 3 000 000 (9020)
SELECT t.eq((SELECT turn_ct FROM acc_turnover(:'today', :'today') WHERE code = '9030'), 3350000::bigint, 'kafolat va transport daromadi');
SELECT t.eq((SELECT turn_dt FROM acc_turnover(:'today', :'today') WHERE code = '9130'), 900000::bigint, 'transport xarajati');
SELECT t.eq((SELECT turn_ct FROM acc_turnover(:'today', :'today') WHERE code = '9020'), 3000000::bigint, 'IMEI sotuvi kassadagidek');

SELECT t.ctx(:'tb', :'ub');
SELECT t.eq((SELECT count(*) FROM dl_orders) + (SELECT count(*) FROM sn_units) + (SELECT count(*) FROM fl_trips), 0::bigint, 'B hech narsani ko''rmaydi');
SELECT t.raises($$SELECT fl_vehicle_save('{"plate":"10A001AA"}')$$, 'module_disabled');
RESET ROLE;
