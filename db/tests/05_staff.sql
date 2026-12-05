-- 3-bosqich: Xodimlar moduli — modul o'chiq bo'lsa rad, xodim, davomat, kechikish, avans/jarima/bonus,
-- oylik hisob va to'lov, rollar va mijozlar izolyatsiyasi.
SELECT v AS ta FROM t.ids WHERE k = 'ta' \gset
SELECT v AS ua FROM t.ids WHERE k = 'ua' \gset
SELECT v AS tb FROM t.ids WHERE k = 'tb' \gset
SELECT v AS ub FROM t.ids WHERE k = 'ub' \gset

SET ROLE app_user;
SELECT t.ctx(:'ta', :'ua');
SELECT t.raises($$SELECT create_employee('{"name":"Olim"}')$$, 'module_disabled');
RESET ROLE;
UPDATE tenants SET modules = '{shop,staff,crm}' WHERE id IN (:'ta', :'tb');

SET ROLE app_user;
SELECT t.ctx(:'ta', :'ua');

-- Xodim, ilovaga kiradigan foydalanuvchi bilan bog'langan
SELECT (create_user('{"name":"Olim","phone":"+998901000001","role":"staff","pin_hash":"x"}')->>'id') AS uo \gset
SELECT (create_employee(jsonb_build_object('name','Olim','phone','+998901000001','user_id', :'uo',
  'salary_type','monthly','salary_amount', 2600000, 'work_start', '09:00'))->>'id') AS eo \gset
SELECT (create_employee('{"name":"Kamol","salary_type":"daily","salary_amount":150000}')->>'id') AS ek \gset
SELECT t.raises(format($$SELECT create_employee('{"name":"X","user_id":"%s"}')$$, :'uo'), 'employee_exists');

-- Davomat: kecha 09:20 keldi (20 daqiqa kechikdi), 18:00 ketdi
SELECT attendance_mark(jsonb_build_object('action','in','employee_id', :'eo',
  'at', ((local_day(now(), 'Asia/Tashkent') - 1) + time '09:20') AT TIME ZONE 'Asia/Tashkent'));
SELECT t.eq((SELECT late_min FROM attendance WHERE employee_id = :'eo'), 20, 'kechikish daqiqasi');
SELECT attendance_mark(jsonb_build_object('action','out','employee_id', :'eo',
  'at', ((local_day(now(), 'Asia/Tashkent') - 1) + time '18:00') AT TIME ZONE 'Asia/Tashkent'));
SELECT t.raises(format($$SELECT attendance_mark(jsonb_build_object('action','in','employee_id','%s',
  'at', ((local_day(now(), 'Asia/Tashkent') - 1) + time '10:00') AT TIME ZONE 'Asia/Tashkent'))$$, :'eo'), 'already_checked_in');
SELECT t.raises(format($$SELECT attendance_mark('{"action":"out","employee_id":"%s"}')$$, :'ek'), 'not_checked_in');
SELECT t.raises(format($$SELECT attendance_mark(jsonb_build_object('action','in','employee_id','%s','at', now() - interval '5 days'))$$, :'ek'), 'invalid_time');
-- Kamol: kecha keldi (idempotent: ikki marta bir xil kalit — bitta yozuv)
SELECT attendance_mark(jsonb_build_object('action','in','employee_id', :'ek', 'idempotency_key', 'att-000000000001',
  'at', ((local_day(now(), 'Asia/Tashkent') - 1) + time '08:55') AT TIME ZONE 'Asia/Tashkent'));
SELECT t.eq((attendance_mark(jsonb_build_object('action','in','employee_id', :'ek', 'idempotency_key', 'att-000000000001',
  'at', ((local_day(now(), 'Asia/Tashkent') - 1) + time '08:55') AT TIME ZONE 'Asia/Tashkent'))->>'replayed')::boolean, true, 'davomat idempotent');
SELECT t.eq((SELECT late_min FROM attendance WHERE employee_id = :'ek'), 0, 'vaqtida kelgan');

-- Xodim o'zi: faqat o'z davomati
SELECT t.ctx(:'ta', :'uo');
SELECT t.eq((attendance_mark('{"action":"in"}')->>'employee_id')::uuid, :'eo'::uuid, 'o''zi Keldim bosadi');
SELECT t.raises(format($$SELECT attendance_mark('{"action":"out","employee_id":"%s"}')$$, :'ek'), 'forbidden');
SELECT t.raises($$SELECT add_salary_adjustment('{"employee_id":"00000000-0000-0000-0000-000000000000","kind":"bonus","amount":1}')$$, 'forbidden');
SELECT t.ctx(:'ta', :'ua');
SELECT t.raises($$SELECT attendance_mark('{"action":"in"}')$$, 'employee_not_linked');

-- Avans, jarima, bonus (kechagi sana — oyning 1-kunida ham hisob bilan bir oyda)
SELECT add_salary_adjustment(jsonb_build_object('day', local_day(now(), 'Asia/Tashkent') - 1, 'employee_id', :'eo', 'kind','advance', 'amount', 300000));
SELECT add_salary_adjustment(jsonb_build_object('day', local_day(now(), 'Asia/Tashkent') - 1, 'employee_id', :'eo', 'kind','fine', 'amount', 20000, 'note', 'Kechikish'));
SELECT (add_salary_adjustment(jsonb_build_object('day', local_day(now(), 'Asia/Tashkent') - 1, 'employee_id', :'eo', 'kind','bonus', 'amount', 50000))->>'id') AS bonus \gset
SELECT add_salary_adjustment(jsonb_build_object('day', local_day(now(), 'Asia/Tashkent') - 1, 'employee_id', :'eo', 'kind','bonus', 'amount', 100000));
SELECT cancel_salary_adjustment(:'bonus');
SELECT t.raises(format($$SELECT cancel_salary_adjustment('%s')$$, :'bonus'), 'not_found');

-- Oylik hisob (joriy oy; kecha o'tgan oyga tushishi mumkin — shuning uchun kechaning oyi)
SELECT date_trunc('month', local_day(now(), 'Asia/Tashkent') - 1)::date AS m \gset
SELECT x AS po FROM jsonb_array_elements(payroll_month(:'m')) x WHERE x->>'employee_id' = :'eo' \gset
SELECT t.eq((:'po'::jsonb->>'days')::int >= 1, true, 'Olim kunlari');
SELECT t.eq((:'po'::jsonb->>'advance')::bigint, 300000::bigint, 'avans');
SELECT t.eq((:'po'::jsonb->>'fine')::bigint, 20000::bigint, 'jarima');
SELECT t.eq((:'po'::jsonb->>'bonus')::bigint, 100000::bigint, 'bekor qilingan bonus hisobga kirmaydi');
SELECT t.eq((:'po'::jsonb->>'earned')::bigint, (2600000 * (:'po'::jsonb->>'days')::int / 26)::bigint, 'oylik ishlagan kunga');
SELECT x AS pk FROM jsonb_array_elements(payroll_month(:'m')) x WHERE x->>'employee_id' = :'ek' \gset
SELECT t.eq((:'pk'::jsonb->>'earned')::bigint, 150000::bigint, 'kunlik maosh × 1 kun');

-- To'lov: qoldiqdan ortiq — rad; qoldiq — o'tadi; keyin qoldiq 0
SELECT t.raises(format($$SELECT pay_salary('{"employee_id":"%s","month":"%s","amount":150001}')$$, :'ek', :'m'), 'overpayment');
SELECT t.eq((pay_salary(jsonb_build_object('employee_id', :'ek', 'month', :'m', 'amount', 150000))->>'balance')::bigint, 0::bigint, 'to''landi');
SELECT t.eq((SELECT (x->>'to_pay')::bigint FROM jsonb_array_elements(payroll_month(:'m')) x WHERE x->>'employee_id' = :'ek'), 0::bigint, 'qoldiq 0');
SELECT t.eq((SELECT count(*) FROM audit_log WHERE action = 'salary.pay'), 1::bigint, 'to''lov auditda');

-- Ishdan bo'shatilgan xodim davomat qila olmaydi
SELECT update_employee(jsonb_build_object('id', :'ek', 'status', 'fired'));
SELECT t.raises(format($$SELECT attendance_mark('{"action":"in","employee_id":"%s"}')$$, :'ek'), 'employee_not_found');

-- B do'kon A xodimlarini ko'rmaydi va o'zgartira olmaydi
SELECT t.ctx(:'tb', :'ub');
SELECT t.eq((SELECT count(*) FROM employees), 0::bigint, 'B A xodimlarini ko''rmaydi');
SELECT t.eq((SELECT count(*) FROM attendance), 0::bigint, 'B A davomatini ko''rmaydi');
SELECT t.eq(jsonb_array_length(payroll_month(:'m')), 0, 'B uchun oylik bo''sh');
SELECT t.raises(format($$SELECT update_employee('{"id":"%s","salary_amount":1}')$$, :'eo'), 'employee_not_found');
SELECT t.raises(format($$SELECT attendance_mark('{"action":"in","employee_id":"%s"}')$$, :'eo'), 'employee_not_found');
RESET ROLE;
