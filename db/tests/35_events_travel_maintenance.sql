-- 041–043: to'yxona (bron, zal bandligi, sig'im, holatlar, to'lov), turizm (tur, joylar, bron, bekor, to'lov),
-- texnik xizmat (shartnoma, tashriflar rejasi, bajarildi, qarz, tugatish), provodkalar, izolyatsiya.
SELECT v AS tb FROM t.ids WHERE k = 'tb' \gset
SELECT v AS ub FROM t.ids WHERE k = 'ub' \gset
SELECT (admin_create_tenant('{"slug":"etm-m","name":"M xizmatlar","modules":["accounting","events","travel","maintenance"],"owner":{"name":"Murod","phone":"+998903333441","pin_hash":"x"}}')->>'tenant_id') AS tm \gset
SELECT id AS um FROM users WHERE phone = '+998903333441' \gset

SET ROLE app_user;
SELECT t.ctx(:'tm', :'um');
SELECT local_day(now(), 'Asia/Tashkent') AS today \gset
SELECT (create_user('{"name":"Usta Rustam","phone":"+998903333442","role":"technician","pin_hash":"x"}')->>'id') AS tech \gset

-- ---- to'yxona
SELECT ev_hall_save('{"name":"Katta zal","capacity":400,"price":5000000}')->>'id' AS h1 \gset
SELECT ev_menu_save('{"name":"Standart","price":180000,"items":"Osh, salatlar, shirinlik"}')->>'id' AS m1 \gset
SELECT ev_book(jsonb_build_object('hall_id', :'h1', 'event_on', :'today'::date + 30, 'customer_name', 'Akmal', 'phone', '+998901112200', 'guests', 300, 'menu_id', :'m1', 'extras', 2000000)) AS b1 \gset
SELECT t.eq((:'b1'::jsonb->>'total')::bigint, 61000000::bigint, '300 × 180 000 + 5 mln + 2 mln');
SELECT t.raises(format($$SELECT ev_book('{"hall_id":"%s","event_on":"%s","customer_name":"B","phone":"+998901112201","guests":100}')$$, :'h1', :'today'::date + 30), 'hall_busy');
SELECT t.eq((ev_book(jsonb_build_object('hall_id', :'h1', 'event_on', :'today'::date + 30, 'shift', 'kunduzi', 'kind', 'nahor', 'customer_name', 'B', 'phone', '+998901112201', 'guests', 150))->>'total')::bigint,
  5000000::bigint, 'kunduzgi smena — bo''sh, menyusiz');
SELECT t.raises(format($$SELECT ev_book('{"hall_id":"%s","event_on":"%s","customer_name":"C","phone":"+998901112202","guests":500}')$$, :'h1', :'today'::date + 40), 'hall_too_small');
SELECT t.raises(format($$SELECT ev_book('{"hall_id":"%s","event_on":"%s","customer_name":"C","phone":"+998901112202","guests":5}')$$, :'h1', :'today'::date - 1), 'invalid_date');
SELECT t.eq((ev_book(jsonb_build_object('id', :'b1'::jsonb->>'id', 'guests', 350))->>'total')::bigint, 70000000::bigint, 'mehmonlar ko''paydi');
SELECT t.eq((ev_pay(jsonb_build_object('booking_id', :'b1'::jsonb->>'id', 'amount', 20000000, 'payment_type', 'naqd', 'idempotency_key', 'ev-pay-0001'))->>'debt')::bigint, 50000000::bigint, 'avans');
SELECT t.eq((ev_pay(jsonb_build_object('booking_id', :'b1'::jsonb->>'id', 'amount', 20000000, 'payment_type', 'naqd', 'idempotency_key', 'ev-pay-0001'))->>'replayed')::boolean, true, 'takror');
SELECT ev_status(jsonb_build_object('id', :'b1'::jsonb->>'id', 'status', 'confirmed'));
SELECT t.raises(format($$SELECT ev_status('{"id":"%s","status":"done"}')$$, :'b1'::jsonb->>'id'), 'too_early');
SELECT t.raises(format($$SELECT ev_status('{"id":"%s","status":"cancelled"}')$$, :'b1'::jsonb->>'id'), 'event_has_payments');

-- ---- turizm
SELECT tr_tour_save(jsonb_build_object('name', 'Istanbul 5 kun', 'destination', 'Turkiya', 'start_on', :'today'::date + 20, 'end_on', :'today'::date + 24, 'seats', 10, 'price', 9000000, 'cost', 7000000))->>'id' AS tour \gset
SELECT tr_book(jsonb_build_object('tour_id', :'tour', 'customer_name', 'Oila Karimovlar', 'phone', '+998901113300', 'passport', 'aa1234567', 'persons', 4)) AS tb1 \gset
SELECT t.eq((:'tb1'::jsonb->>'total')::bigint, 36000000::bigint, '4 × 9 mln');
SELECT t.eq((:'tb1'::jsonb->>'free')::int, 6, '6 joy qoldi');
SELECT t.raises(format($$SELECT tr_book('{"tour_id":"%s","customer_name":"X","phone":"+998901113301","persons":7}')$$, :'tour'), 'no_seats');
SELECT tr_book(jsonb_build_object('tour_id', :'tour', 'customer_name', 'Dilshod', 'phone', '+998901113302', 'persons', 2, 'price', 8500000)) AS tb2 \gset
SELECT t.raises(format($$SELECT tr_tour_save('{"id":"%s","seats":5}')$$, :'tour'), 'no_seats');
SELECT t.eq((tr_pay(jsonb_build_object('booking_id', :'tb1'::jsonb->>'id', 'amount', 30000000, 'payment_type', 'karta'))->>'debt')::bigint, 6000000::bigint, 'qarz 6 mln');
SELECT tr_cancel((:'tb2'::jsonb->>'id')::uuid);
SELECT t.eq(tr_sold(:'tour'), 4, 'bekor — joy bo''shadi');
SELECT t.raises(format($$SELECT tr_cancel('%s')$$, :'tb1'::jsonb->>'id'), 'event_has_payments');
SELECT t.raises(format($$SELECT tr_tour_save('{"id":"%s","status":"cancelled"}')$$, :'tour'), 'tour_has_bookings');

-- ---- texnik xizmat: 3 oyda bir, boshlanish 4 oy oldin → o'tgan 2 tashrif + bugungi oylardan rejadagilar
SELECT mt_client_save('{"name":"\"Navro''z\" restorani","phone":"+998901114400","address":"Chilonzor 5"}')->>'id' AS cl \gset
SELECT mt_contract_create(jsonb_build_object('client_id', :'cl', 'object', 'Konditsioner 6 dona', 'every_months', 3, 'fee', 600000,
  'start_on', (:'today'::date - interval '4 months')::date, 'technician_id', :'tech')) AS ct \gset
SELECT t.eq((SELECT count(*)::int FROM mt_visits WHERE contract_id = (:'ct'::jsonb->>'id')::uuid AND planned_on <= :'today'::date), 2, 'o''tgan 2 tashrif rejada');
SELECT t.eq((mt_generate(:'today'::date + 92)->>'visits')::int, 0, 'takrorlanmaydi');
SELECT id AS v1 FROM mt_visits WHERE contract_id = (:'ct'::jsonb->>'id')::uuid ORDER BY planned_on LIMIT 1 \gset
SELECT id AS v2 FROM mt_visits WHERE contract_id = (:'ct'::jsonb->>'id')::uuid ORDER BY planned_on OFFSET 1 LIMIT 1 \gset
SELECT mt_visit_status(jsonb_build_object('id', :'v1', 'status', 'done', 'report', 'Filtrlar tozalandi, freon tekshirildi'));
SELECT mt_visit_status(jsonb_build_object('id', :'v2', 'status', 'done', 'amount', 750000, 'report', 'Bitta kompressor almashtirildi'));
SELECT t.raises(format($$SELECT mt_visit_status('{"id":"%s","status":"missed"}')$$, :'v1'), 'visit_closed');
SELECT t.eq((mt_pay(jsonb_build_object('contract_id', :'ct'::jsonb->>'id', 'amount', 600000, 'payment_type', 'otkazma'))->'balance'->>'debt')::bigint, 750000::bigint, 'qarz 750 000');
SELECT mt_contract_update(jsonb_build_object('id', :'ct'::jsonb->>'id', 'end_on', :'today'));
SELECT t.eq((SELECT count(*)::int FROM mt_visits WHERE contract_id = (:'ct'::jsonb->>'id')::uuid AND status = 'planned'), 0, 'tugadi — rejadagilar bekor');

-- ---- buxgalteriya: 9030 = 20 mln + 30 mln + 600 000
SELECT t.eq((SELECT turn_ct FROM acc_turnover(:'today', :'today') WHERE code = '9030'), 50600000::bigint, 'uchala modul daromadi');

SELECT t.ctx(:'tb', :'ub');
SELECT t.eq((SELECT count(*) FROM ev_bookings) + (SELECT count(*) FROM tr_tours) + (SELECT count(*) FROM mt_contracts), 0::bigint, 'B hech narsani ko''rmaydi');
SELECT t.raises($$SELECT ev_hall_save('{"name":"Z","capacity":1}')$$, 'module_disabled');
RESET ROLE;
