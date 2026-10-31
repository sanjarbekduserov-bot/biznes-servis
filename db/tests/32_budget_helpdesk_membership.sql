-- 032–034: byudjet (reja va haqiqat), murojaatlar (SLA, holatlar, izohlar), a'zolik (sotish, uzaytirish, kirish, tashrif chegarasi,
-- buxgalteriya provodkasi), izolyatsiya.
SELECT v AS tb FROM t.ids WHERE k = 'tb' \gset
SELECT v AS ub FROM t.ids WHERE k = 'ub' \gset
SELECT (admin_create_tenant('{"slug":"klub-j","name":"J klub","modules":["shop","crm","accounting","membership"],"owner":{"name":"Jamshid","phone":"+998903333411","pin_hash":"x"}}')->>'tenant_id') AS tj \gset
SELECT id AS uj FROM users WHERE phone = '+998903333411' \gset

SET ROLE app_user;
SELECT t.ctx(:'tj', :'uj');
SELECT local_day(now(), 'Asia/Tashkent') AS today \gset
SELECT extract(year FROM :'today'::date)::int AS y, extract(month FROM :'today'::date)::int AS m \gset

-- ---- byudjet: ijara rejasi 3 mln, haqiqiy xarajat 3.5 mln
SELECT acc_budget_set(jsonb_build_object('year', :y, 'items', jsonb_build_array(
  jsonb_build_object('code','9420','month',:m,'amount',3000000), jsonb_build_object('code','9030','month',:m,'amount',10000000))));
SELECT add_expense('{"category":"ijara","amount":3500000,"method":"naqd"}');
SELECT t.eq((SELECT plan FROM acc_budget_report(:y) WHERE code = '9420' AND month = :m), 3000000::bigint, 'reja');
SELECT t.eq((SELECT actual FROM acc_budget_report(:y) WHERE code = '9420' AND month = :m), 3500000::bigint, 'haqiqiy xarajat');
SELECT t.raises(format($$SELECT acc_budget_set('{"year":%s,"items":[{"code":"5010","month":1,"amount":1}]}')$$, :y), 'new row');
SELECT acc_budget_set(jsonb_build_object('year', :y, 'items', jsonb_build_array(jsonb_build_object('code','9420','month',:m,'amount',0))));
SELECT t.eq((SELECT plan FROM acc_budget_report(:y) WHERE code = '9420' AND month = :m), 0::bigint, 'reja olib tashlandi');

-- ---- murojaatlar
SELECT hd_save('{"customer_name":"Sardor","customer_phone":"+998901110022","subject":"Abonement muzlatish","priority":"urgent"}') AS h \gset
SELECT (:'h'::jsonb->>'id') AS hid \gset
SELECT t.eq((SELECT round(extract(epoch FROM due_at - created_at) / 3600) FROM hd_tickets WHERE id = :'hid'), 4::numeric, 'shoshilinch — 4 soat');
SELECT hd_save(jsonb_build_object('id', :'hid', 'priority', 'low'));
SELECT t.eq((SELECT round(extract(epoch FROM due_at - created_at) / 3600) FROM hd_tickets WHERE id = :'hid'), 168::numeric, 'past — 7 kun');
SELECT hd_comment(jsonb_build_object('ticket_id', :'hid', 'body', 'Menejerga o''tkazildi', 'internal', true));
SELECT t.eq((SELECT first_response_at IS NULL FROM hd_tickets WHERE id = :'hid'), true, 'ichki izoh — javob emas');
SELECT hd_comment(jsonb_build_object('ticket_id', :'hid', 'body', 'Ertaga muzlatamiz'));
SELECT t.eq((SELECT first_response_at IS NOT NULL FROM hd_tickets WHERE id = :'hid'), true, 'mijozga javob');
SELECT hd_status(:'hid', 'resolved');
SELECT hd_status(:'hid', 'closed');
SELECT t.raises(format($$SELECT hd_comment('{"ticket_id":"%s","body":"x"}')$$, :'hid'), 'ticket_closed');
SELECT t.raises(format($$SELECT hd_status('%s', 'resolved')$$, :'hid'), 'invalid_status');
SELECT hd_status(:'hid', 'open');
SELECT t.eq((SELECT resolved_at IS NULL FROM hd_tickets WHERE id = :'hid'), true, 'qayta ochildi');

-- ---- a'zolik: 30 kun / 3 tashrif
SELECT ms_plan_save('{"name":"Oylik, 3 tashrif","days":30,"visits":3,"price":300000}')->>'id' AS pl \gset
SELECT ms_plan_save('{"name":"Oylik cheksiz","days":30,"price":450000}')->>'id' AS pl2 \gset
SELECT ms_member_save('{"name":"Bobur","phone":"+998907770011","card_code":"C-1001"}')->>'id' AS mb \gset
SELECT t.raises($$SELECT ms_member_save('{"name":"Takror","card_code":"C-1001"}')$$, 'member_exists');
SELECT t.raises($$SELECT ms_checkin('{"code":"C-1001"}')$$, 'no_active_sub');
SELECT ms_sell(jsonb_build_object('member_id', :'mb', 'plan_id', :'pl', 'payment_type', 'naqd', 'idempotency_key', 'ms-sell-0001')) AS s1 \gset
SELECT t.eq((:'s1'::jsonb->>'end_on')::date, :'today'::date + 29, '30 kun');
SELECT t.eq((ms_sell(jsonb_build_object('member_id', :'mb', 'plan_id', :'pl', 'payment_type', 'naqd', 'idempotency_key', 'ms-sell-0001'))->>'id'), :'s1'::jsonb->>'id', 'takroriy sotuv yo''q');
SELECT t.eq((ms_checkin('{"code":"C-1001"}')->>'visits_left')::int, 2, '1-tashrif');
SELECT t.eq((ms_checkin('{"code":"+998907770011"}')->>'repeat')::boolean, true, '60 soniya ichida — o''sha tashrif');
SELECT t.eq((SELECT visits_used FROM ms_subs WHERE id = (:'s1'::jsonb->>'id')::uuid), 1::smallint, 'bitta tashrif yozildi');
RESET ROLE; UPDATE ms_visits SET at = at - interval '2 minutes' WHERE member_id = :'mb'; SET ROLE app_user;
SELECT ms_checkin('{"code":"1"}');
RESET ROLE; UPDATE ms_visits SET at = at - interval '2 minutes' WHERE member_id = :'mb'; SET ROLE app_user;
SELECT t.eq((ms_checkin('{"code":"C-1001"}')->>'visits_left')::int, 0, '3-tashrif');
RESET ROLE; UPDATE ms_visits SET at = at - interval '2 minutes' WHERE member_id = :'mb'; SET ROLE app_user;
SELECT t.raises($$SELECT ms_checkin('{"code":"C-1001"}')$$, 'no_active_sub');
-- Uzaytirish: tashrif tugagan abonementdan keyin emas, bugundan; faol cheksizdan keyin — u tugagan kundan
SELECT t.eq((ms_sell(jsonb_build_object('member_id', :'mb', 'plan_id', :'pl2', 'payment_type', 'karta'))->>'start_on')::date, :'today'::date, 'tashrifi tugagan — bugundan');
SELECT t.eq((ms_sell(jsonb_build_object('member_id', :'mb', 'plan_id', :'pl2', 'payment_type', 'karta'))->>'start_on')::date, :'today'::date + 30, 'faol bo''lsa — tugaganidan keyin');
SELECT t.eq((SELECT turn_ct FROM acc_turnover(:'today', :'today') WHERE code = '9030'), 1200000::bigint, 'abonement daromadi 300 + 450 + 450');
SELECT ms_cancel((:'s1'::jsonb->>'id')::uuid);
SELECT t.eq((SELECT turn_ct FROM acc_turnover(:'today', :'today') WHERE code = '9030'), 900000::bigint, 'bekor — daromaddan chiqdi');

SELECT t.ctx(:'tb', :'ub');
SELECT t.eq((SELECT count(*) FROM hd_tickets) + (SELECT count(*) FROM ms_members) + (SELECT count(*) FROM acc_budgets), 0::bigint, 'B hech narsani ko''rmaydi');
SELECT t.raises($$SELECT ms_plan_save('{"name":"X","days":1,"price":1}')$$, 'module_disabled');
RESET ROLE;
