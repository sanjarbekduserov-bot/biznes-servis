-- 3-bosqich: obuna — hisob yaratish, Payme (to'liq oqim, takror, muddat, bekor), Click (prepare/complete),
-- obuna uzayishi, "faqat o'qish" muddati, admin funksiyalari, izolyatsiya.
SELECT v AS ta FROM t.ids WHERE k = 'ta' \gset
SELECT v AS ua FROM t.ids WHERE k = 'ua' \gset
SELECT v AS tb FROM t.ids WHERE k = 'tb' \gset
SELECT v AS ub FROM t.ids WHERE k = 'ub' \gset

UPDATE tenants SET subscription_until = NULL, plan = 'pilot', status = 'active' WHERE id = :'ta';

SET ROLE app_user;
SELECT t.ctx(:'ta', :'ua');
SELECT t.raises($$SELECT billing_create_invoice('{"plan":"pro","months":1}')$$, 'plan_not_found');
SELECT billing_create_invoice('{"plan":"biznes","months":1}') AS inv \gset
SELECT t.eq((:'inv'::jsonb->>'amount')::bigint, 300000::bigint, 'biznes 1 oy');
SELECT t.eq((billing_create_invoice('{"plan":"start","months":12}')->>'amount')::bigint, 1500000::bigint, 'yillik — 10 oy narxi');
SELECT t.eq((SELECT count(*) FROM billing_invoices WHERE status = 'pending'), 1::bigint, 'eski ochiq hisob bekor bo''ldi');
SELECT billing_create_invoice('{"plan":"biznes","months":1}') AS inv \gset
SELECT :'inv'::jsonb->>'number' AS num \gset

-- Payme: tekshiruv
SELECT t.eq(payme_rpc('CheckPerformTransaction', jsonb_build_object('amount', 300000 * 100, 'account', jsonb_build_object('invoice', :'num'))),
  '{"result":{"allow":true}}'::jsonb, 'Payme: to''lash mumkin');
SELECT t.eq((payme_rpc('CheckPerformTransaction', jsonb_build_object('amount', 100, 'account', jsonb_build_object('invoice', :'num')))->'error'->>'code')::int, -31001, 'noto''g''ri summa');
SELECT t.eq((payme_rpc('CheckPerformTransaction', '{"amount":100,"account":{"invoice":"999"}}')->'error'->>'code')::int, -31050, 'hisob yo''q');
SELECT t.eq((payme_rpc('CheckPerformTransaction', '{"amount":100,"account":{"invoice":"1; drop"}}')->'error'->>'code')::int, -31050, 'noto''g''ri format');

-- Payme: yaratish (takror — bir xil javob), ikkinchi tranzaksiya — rad
SELECT payme_rpc('CreateTransaction', jsonb_build_object('id', 'pm-1', 'time', 1, 'amount', 30000000, 'account', jsonb_build_object('invoice', :'num'))) AS c1 \gset
SELECT t.eq((:'c1'::jsonb->'result'->>'state')::int, 1, 'yaratildi');
SELECT t.eq(payme_rpc('CreateTransaction', jsonb_build_object('id', 'pm-1', 'time', 1, 'amount', 30000000, 'account', jsonb_build_object('invoice', :'num')))->'result',
  :'c1'::jsonb->'result', 'takroriy CreateTransaction');
SELECT t.eq((payme_rpc('CreateTransaction', jsonb_build_object('id', 'pm-2', 'time', 1, 'amount', 30000000, 'account', jsonb_build_object('invoice', :'num')))->'error'->>'code')::int, -31051, 'ikkinchi ochiq tranzaksiya');

-- Payme: bajarish → obuna uzayadi, Biznes = 3 modul; takror — bir xil
SELECT payme_rpc('PerformTransaction', '{"id":"pm-1"}') AS p1 \gset
SELECT t.eq((:'p1'::jsonb->'result'->>'state')::int, 2, 'bajarildi');
SELECT t.eq(payme_rpc('PerformTransaction', '{"id":"pm-1"}'), :'p1'::jsonb, 'takroriy PerformTransaction');
SELECT t.eq((SELECT status FROM billing_invoices WHERE number = :'num'::bigint), 'paid', 'hisob to''landi');
SELECT t.eq((SELECT plan FROM tenants), 'biznes', 'tarif');
SELECT t.eq((SELECT subscription_until FROM tenants), (local_day(now(), 'Asia/Tashkent') + interval '1 month')::date, 'obuna 1 oyga');
SELECT t.eq((SELECT modules FROM tenants), ARRAY['shop','staff','crm'], 'uchala modul');
SELECT t.eq((payme_rpc('CancelTransaction', '{"id":"pm-1","reason":5}')->'error'->>'code')::int, -31007, 'bajarilganini bekor qilib bo''lmaydi');
SELECT t.eq((payme_rpc('CheckTransaction', '{"id":"pm-1"}')->'result'->>'state')::int, 2, 'CheckTransaction');
SELECT t.eq((payme_rpc('CheckPerformTransaction', jsonb_build_object('amount', 30000000, 'account', jsonb_build_object('invoice', :'num')))->'error'->>'code')::int, -31051, 'to''langan hisob qayta to''lanmaydi');
SELECT t.eq(jsonb_array_length(payme_rpc('GetStatement', '{"from":0,"to":99999999999999}')->'result'->'transactions'), 1, 'GetStatement');
SELECT t.eq((payme_rpc('Nomalum', '{}')->'error'->>'code')::int, -32601, 'noma''lum metod');

-- Payme: bekor (bajarilmagan) va 12 soatlik muddat
SELECT billing_create_invoice('{"plan":"start","months":1}')->>'number' AS n2 \gset
SELECT payme_rpc('CreateTransaction', jsonb_build_object('id', 'pm-3', 'time', 1, 'amount', 15000000, 'account', jsonb_build_object('invoice', :'n2')));
SELECT t.eq((payme_rpc('CancelTransaction', '{"id":"pm-3","reason":3}')->'result'->>'state')::int, -1, 'bekor qilindi');
SELECT t.eq((payme_rpc('PerformTransaction', '{"id":"pm-3"}')->'error'->>'code')::int, -31008, 'bekor qilinganini bajarib bo''lmaydi');
RESET ROLE;
UPDATE payme_transactions SET state = 1, cancel_time = 0, create_time = payme_now() - 43200001 WHERE payme_id = 'pm-3';
SET ROLE app_user;
SELECT t.eq((payme_rpc('PerformTransaction', '{"id":"pm-3"}')->'error'->>'code')::int, -31008, '12 soatdan keyin bajarilmaydi');
SELECT t.eq((payme_rpc('CheckTransaction', '{"id":"pm-3"}')->'result'->>'reason')::int, 4, 'sabab: muddat');

-- Click: prepare → complete; takror; noto'g'ri summa; Click xatosi
SELECT t.eq((click_prepare(jsonb_build_object('click_trans_id', 777, 'merchant_trans_id', :'n2', 'amount', '1.00'))->>'error')::int, -2, 'Click: summa');
SELECT click_prepare(jsonb_build_object('click_trans_id', 777, 'merchant_trans_id', :'n2', 'amount', '150000.00')) AS cp \gset
SELECT t.eq((:'cp'::jsonb->>'error')::int, 0, 'Click prepare');
SELECT t.eq(click_prepare(jsonb_build_object('click_trans_id', 777, 'merchant_trans_id', :'n2', 'amount', '150000.00')), :'cp'::jsonb, 'takroriy prepare');
SELECT t.eq((click_complete(jsonb_build_object('click_trans_id', 777, 'merchant_prepare_id', 999999, 'merchant_trans_id', :'n2', 'amount', '150000.00'))->>'error')::int, -6, 'prepare_id noto''g''ri');
SELECT t.eq((click_complete(jsonb_build_object('click_trans_id', 777, 'merchant_prepare_id', :'cp'::jsonb->'merchant_prepare_id',
  'merchant_trans_id', :'n2', 'amount', '150000.00', 'error', 0))->>'error')::int, 0, 'Click complete');
SELECT t.eq((click_complete(jsonb_build_object('click_trans_id', 777, 'merchant_prepare_id', :'cp'::jsonb->'merchant_prepare_id',
  'merchant_trans_id', :'n2', 'amount', '150000.00', 'error', 0))->>'error')::int, -4, 'takroriy complete');
SELECT t.eq((SELECT subscription_until FROM tenants), (local_day(now(), 'Asia/Tashkent') + interval '2 month')::date, 'obuna yana 1 oyga uzaydi');
SELECT t.eq((SELECT plan FROM tenants), 'start', 'Start tarifi');
SELECT t.eq((SELECT modules FROM tenants), ARRAY['shop','staff','crm'], 'Start modullarni olib tashlamaydi');
SELECT billing_create_invoice('{"plan":"start","months":1}')->>'number' AS n3 \gset
SELECT click_prepare(jsonb_build_object('click_trans_id', 778, 'merchant_trans_id', :'n3', 'amount', '150000')) AS cp3 \gset
SELECT t.eq((click_complete(jsonb_build_object('click_trans_id', 778, 'merchant_prepare_id', :'cp3'::jsonb->'merchant_prepare_id',
  'merchant_trans_id', :'n3', 'amount', '150000', 'error', -5017))->>'error')::int, -9, 'Click xatosi — bekor');
SELECT t.eq((SELECT status FROM billing_invoices WHERE number = :'n3'::bigint), 'pending', 'hisob to''lanmagan');

-- Tranzaksiya jadvallari app_user'ga ko'rinmaydi
SELECT t.raises($$SELECT count(*) FROM payme_transactions$$, 'permission denied');
SELECT t.raises($$SELECT count(*) FROM click_transactions$$, 'permission denied');

-- B do'kon A hisoblarini ko'rmaydi
SELECT t.ctx(:'tb', :'ub');
SELECT t.eq((SELECT count(*) FROM billing_invoices), 0::bigint, 'B A hisoblarini ko''rmaydi');
RESET ROLE;

-- Muddati o'tgan: 7 kun imtiyozdan keyin "faqat o'qish"; to'lov qilsa — yana faol
UPDATE tenants SET subscription_until = local_day(now(), timezone) - 8 WHERE id = :'tb';
UPDATE tenants SET subscription_until = local_day(now(), timezone) - 6 WHERE id = :'ta';
SET ROLE app_worker;
SELECT t.eq(billing_expire(), 1, 'bitta mijoz muddati o''tdi');
SELECT t.eq((SELECT count(*) FROM billing_due_warnings() WHERE tenant_id = :'ta') <= 1, true, 'ogohlantirish so''rovi');
RESET ROLE;
SELECT t.eq((SELECT status FROM tenants WHERE id = :'tb'), 'readonly', 'B faqat o''qish');
SELECT t.eq((SELECT status FROM tenants WHERE id = :'ta'), 'active', 'A imtiyoz davrida');
SET ROLE app_user;
SELECT t.ctx(:'tb', :'ub');
SELECT t.raises($$SELECT create_product('{"code":"Z9","name":"Z","sell_price":1}')$$, 'tenant_readonly');
SELECT billing_create_invoice('{"plan":"start","months":1}')->>'number' AS nb \gset
SELECT payme_rpc('CreateTransaction', jsonb_build_object('id', 'pm-b', 'time', 1, 'amount', 15000000, 'account', jsonb_build_object('invoice', :'nb')));
SELECT payme_rpc('PerformTransaction', '{"id":"pm-b"}');
RESET ROLE;
SELECT t.eq((SELECT status FROM tenants WHERE id = :'tb'), 'active', 'to''lovdan keyin faol');
SELECT t.eq((SELECT subscription_until FROM tenants WHERE id = :'tb'), (local_day(now(), 'Asia/Tashkent') + interval '1 month')::date, 'muddat bugundan hisoblanadi');

-- Admin
SET ROLE app_user;
SELECT t.ctx(NULL, NULL);
SELECT t.eq(jsonb_array_length(admin_list_tenants()) >= 2, true, 'admin ro''yxati');
SELECT t.eq((admin_update_tenant(:'tb', '{"modules":["shop","crm"],"status":"active"}')->'modules'), '["shop","crm"]'::jsonb, 'admin modullar');
RESET ROLE;
UPDATE tenants SET modules = '{shop,staff,crm}', status = 'active', subscription_until = NULL WHERE id IN (:'ta', :'tb');

-- Yangi funksiyalar PUBLIC uchun yopiq
SELECT t.eq((SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
             WHERE n.nspname = 'public' AND has_function_privilege('public', p.oid, 'EXECUTE')), 0::bigint, 'PUBLIC EXECUTE yo''q');
