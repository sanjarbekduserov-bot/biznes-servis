-- 035–037: mehmonxona (bron, bandlik, joylashish/chiqish, qarz), klinika (navbat, shifokor bandligi, qabul, to'lov),
-- ijara (shartnoma, bandlik, oylik hisob, qarz), buxgalteriya provodkalari, izolyatsiya.
SELECT v AS tb FROM t.ids WHERE k = 'tb' \gset
SELECT v AS ub FROM t.ids WHERE k = 'ub' \gset
SELECT (admin_create_tenant('{"slug":"hck-k","name":"K kompleks","modules":["shop","accounting","hotel","clinic","rental"],"owner":{"name":"Komil","phone":"+998903333421","pin_hash":"x"}}')->>'tenant_id') AS tk \gset
SELECT id AS uk FROM users WHERE phone = '+998903333421' \gset

SET ROLE app_user;
SELECT t.ctx(:'tk', :'uk');
SELECT local_day(now(), 'Asia/Tashkent') AS today \gset

-- ---- mehmonxona
SELECT hb_room_save('{"number":"101","kind":"Standart","price":400000}')->>'id' AS r1 \gset
SELECT t.raises($$SELECT hb_room_save('{"number":"101","price":1}')$$, 'room_exists');
SELECT hb_book(jsonb_build_object('room_id', :'r1', 'guest_name', 'Ali Valiyev', 'check_in', :'today', 'check_out', :'today'::date + 3)) AS b1 \gset
SELECT t.eq((:'b1'::jsonb->>'total')::bigint, 1200000::bigint, '3 kecha × 400 000');
SELECT t.raises(format($$SELECT hb_book('{"room_id":"%s","guest_name":"X","check_in":"%s","check_out":"%s"}')$$, :'r1', :'today'::date + 2, :'today'::date + 4), 'room_busy');
SELECT hb_book(jsonb_build_object('room_id', :'r1', 'guest_name', 'Keyingi', 'check_in', :'today'::date + 3, 'check_out', :'today'::date + 5));
SELECT hb_status(jsonb_build_object('id', :'b1'::jsonb->>'id', 'status', 'checked_in'));
SELECT hb_pay(jsonb_build_object('booking_id', :'b1'::jsonb->>'id', 'amount', 500000, 'payment_type', 'naqd', 'idempotency_key', 'hb-pay-0001'));
SELECT hb_pay(jsonb_build_object('booking_id', :'b1'::jsonb->>'id', 'amount', 500000, 'payment_type', 'naqd', 'idempotency_key', 'hb-pay-0001'));
SELECT t.raises(format($$SELECT hb_status('{"id":"%s","status":"checked_out"}')$$, :'b1'::jsonb->>'id'), 'booking_unpaid');
SELECT hb_pay(jsonb_build_object('booking_id', :'b1'::jsonb->>'id', 'amount', 700000, 'payment_type', 'karta'));
SELECT hb_status(jsonb_build_object('id', :'b1'::jsonb->>'id', 'status', 'checked_out'));
SELECT t.eq((SELECT state FROM hb_rooms WHERE id = :'r1'), 'dirty', 'chiqishdan keyin tozalash kerak');

-- ---- klinika
SELECT cl_patient_save('{"name":"Gulnora Rahimova","phone":"+998901234500","birth_date":"1985-03-12","gender":"f"}')->>'id' AS pt \gset
SELECT cl_service_save('{"name":"Terapevt ko''rigi","price":150000,"duration_min":30}')->>'id' AS sv \gset
SELECT cl_book(jsonb_build_object('patient_id', :'pt', 'doctor_id', :'uk', 'service_id', :'sv', 'start_at', (:'today'::date + 1)::timestamp + interval '10 hours')) AS ap \gset
SELECT t.raises(format($$SELECT cl_book('{"patient_id":"%s","doctor_id":"%s","service_id":"%s","start_at":"%s"}')$$, :'pt', :'uk', :'sv', (:'today'::date + 1)::timestamp + interval '10 hours 15 minutes'), 'doctor_busy');
SELECT cl_book(jsonb_build_object('patient_id', :'pt', 'doctor_id', :'uk', 'service_id', :'sv', 'start_at', (:'today'::date + 1)::timestamp + interval '10 hours 30 minutes'));
SELECT cl_status(jsonb_build_object('id', :'ap'::jsonb->>'id', 'status', 'arrived'));
SELECT cl_status(jsonb_build_object('id', :'ap'::jsonb->>'id', 'status', 'done', 'complaint', 'Bosh og''rig''i', 'diagnosis', 'Gipertoniya I', 'prescription', 'Bosim kundaligi'));
SELECT t.eq((SELECT diagnosis FROM cl_appointments WHERE id = (:'ap'::jsonb->>'id')::uuid), 'Gipertoniya I', 'tashxis yozildi');
SELECT t.eq((cl_pay(jsonb_build_object('appointment_id', :'ap'::jsonb->>'id', 'payment_type', 'karta'))->>'debt')::bigint, 0::bigint, 'to''liq to''landi');
SELECT t.raises(format($$SELECT cl_pay('{"appointment_id":"%s","payment_type":"naqd"}')$$, :'ap'::jsonb->>'id'), 'invalid_amount');

-- ---- ijara
SELECT rt_unit_save('{"name":"A-12","kind":"dokon","area":24.5,"rent":6000000}')->>'id' AS u1 \gset
SELECT rt_renter_save('{"name":"Bekzod Tursunov","phone":"+998935550001","inn":"301112223"}')->>'id' AS rn \gset
SELECT rt_lease_create(jsonb_build_object('unit_id', :'u1', 'renter_id', :'rn', 'start_on', date_trunc('month', :'today'::date) - interval '1 month', 'rent', 6000000, 'deposit', 6000000)) AS ls \gset
SELECT t.raises(format($$SELECT rt_lease_create('{"unit_id":"%s","renter_id":"%s","start_on":"%s","rent":1}')$$, :'u1', :'rn', :'today'), 'unit_busy');
SELECT rt_generate((date_trunc('month', :'today'::date) - interval '1 month')::date);
SELECT t.eq((rt_generate(date_trunc('month', :'today'::date)::date)->>'charges')::int, 1, 'shu oy hisoblandi');
SELECT t.eq((rt_generate(date_trunc('month', :'today'::date)::date)->>'charges')::int, 0, 'takrorlanmaydi');
SELECT t.raises(format($$SELECT rt_generate('%s')$$, (date_trunc('month', :'today'::date) + interval '1 month')::date), 'invalid_date');
SELECT t.eq((rt_pay(jsonb_build_object('lease_id', :'ls'::jsonb->>'id', 'amount', 8000000, 'payment_type', 'otkazma'))->'balance'->>'debt')::bigint, 4000000::bigint, '12 mln − 8 mln');
SELECT t.raises(format($$SELECT rt_pay('{"lease_id":"%s","amount":1,"payment_type":"naqd","paid_on":"%s"}')$$, :'ls'::jsonb->>'id', rt_today() + 1), 'invalid_date');
SELECT rt_lease_end(jsonb_build_object('id', :'ls'::jsonb->>'id', 'end_on', :'today'));
SELECT t.raises(format($$SELECT rt_lease_end('{"id":"%s","end_on":"%s"}')$$, :'ls'::jsonb->>'id', :'today'), 'lease_ended');

-- ---- buxgalteriya: 1 200 000 + 150 000 + 8 000 000 daromad
SELECT t.eq((SELECT turn_ct FROM acc_turnover(:'today', :'today') WHERE code = '9030'), 9350000::bigint, 'uchala modul daromadi 9030 da');

SELECT t.ctx(:'tb', :'ub');
SELECT t.eq((SELECT count(*) FROM hb_bookings) + (SELECT count(*) FROM cl_patients) + (SELECT count(*) FROM rt_leases), 0::bigint, 'B hech narsani ko''rmaydi');
SELECT t.raises($$SELECT hb_room_save('{"number":"1","price":1}')$$, 'module_disabled');
RESET ROLE;
