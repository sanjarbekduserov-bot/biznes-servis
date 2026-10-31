-- 031: ta'tillar — ariza, ustma-ust tushmaslik, tasdiqlash, yillik qoldiq (yil chegarasida bo'linadi), sozlama, izolyatsiya.
SELECT v AS tb FROM t.ids WHERE k = 'tb' \gset
SELECT v AS ub FROM t.ids WHERE k = 'ub' \gset
SELECT (admin_create_tenant('{"slug":"tatil-i","name":"I firma","modules":["shop","staff"],"owner":{"name":"Ilhom","phone":"+998903333401","pin_hash":"x"}}')->>'tenant_id') AS ti \gset
SELECT id AS ui FROM users WHERE phone = '+998903333401' \gset

SET ROLE app_user;
SELECT t.ctx(:'ti', :'ui');
SELECT (create_employee('{"name":"Nodira","position":"Kassir","salary_amount":4000000}')->>'id') AS e \gset

SELECT hr_leave_request(jsonb_build_object('employee_id', :'e', 'kind', 'tatil', 'from_on', '2026-07-01', 'to_on', '2026-07-14')) AS l1 \gset
SELECT t.eq((:'l1'::jsonb->'balance'->>'pending')::int, 14, 'kutilmoqda 14 kun');
SELECT t.raises(format($$SELECT hr_leave_request('{"employee_id":"%s","kind":"kasal","from_on":"2026-07-10","to_on":"2026-07-12"}')$$, :'e'), 'leave_overlap');
SELECT t.raises(format($$SELECT hr_leave_request('{"employee_id":"%s","kind":"tatil","from_on":"2026-07-10","to_on":"2026-07-01"}')$$, :'e'), 'invalid_date');
SELECT t.eq((hr_leave_decide((:'l1'::jsonb->>'id')::uuid, 'approved')->'balance'->>'left')::int, 7, '21 − 14 = 7');
SELECT t.raises(format($$SELECT hr_leave_decide('%s', 'rejected')$$, :'l1'::jsonb->>'id'), 'invalid_status');

-- Yil chegarasidagi ta'til: 28.12–05.01 → 2026 da 4 kun, 2027 da 5 kun
SELECT hr_leave_request(jsonb_build_object('employee_id', :'e', 'kind', 'tatil', 'from_on', '2026-12-28', 'to_on', '2027-01-05', 'approve', true));
SELECT t.eq((hr_leave_balance(:'e', 2026)->>'used')::int, 18, '2026: 14 + 4');
SELECT t.eq((hr_leave_balance(:'e', 2027)->>'used')::int, 5, '2027: 5');
-- Kasallik yillik ta'tilga kirmaydi
SELECT hr_leave_request(jsonb_build_object('employee_id', :'e', 'kind', 'kasal', 'from_on', '2026-03-02', 'to_on', '2026-03-06', 'approve', true));
SELECT t.eq((hr_leave_balance(:'e', 2026)->>'used')::int, 18, 'kasallik hisoblanmaydi');
-- Bekor qilinsa — kunlar qaytadi; sozlama
SELECT hr_leave_decide((:'l1'::jsonb->>'id')::uuid, 'cancelled');
SELECT t.eq((hr_leave_balance(:'e', 2026)->>'left')::int, 17, 'bekor — 21 − 4');
SELECT update_tenant_settings('{"leave_days":24}');
SELECT t.eq((hr_leave_balance(:'e', 2026)->>'entitled')::int, 24, 'me''yor sozlamadan');
SELECT t.raises($$SELECT update_tenant_settings('{"leave_days":90}')$$, 'invalid_setting');

SELECT t.ctx(:'tb', :'ub');
SELECT t.eq((SELECT count(*) FROM hr_leaves), 0::bigint, 'B ta''tillarni ko''rmaydi');
RESET ROLE;
