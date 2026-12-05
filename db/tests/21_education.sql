-- 020: guruh, o'quvchi, guruhga yozish (chegirma), oylik hisob va qarz, to'lov va bekor qilish, davomat, izolyatsiya.
SELECT v AS ta FROM t.ids WHERE k = 'ta' \gset
SELECT v AS ua FROM t.ids WHERE k = 'ua' \gset
SELECT v AS tb FROM t.ids WHERE k = 'tb' \gset
SELECT v AS ub FROM t.ids WHERE k = 'ub' \gset

UPDATE tenants SET modules = ARRAY['shop','education'] WHERE id = :'ta';

SET ROLE app_user;
SELECT t.ctx(:'ta', :'ua');
SELECT edu_today() AS today, (date_trunc('month', edu_today()) - interval '1 month')::date AS prev \gset

SELECT edu_group_save(format('{"name":"Ingliz tili A1","subject":"Ingliz tili","teacher_id":"%s","fee":500000,"days":[1,3,5],"start_time":"14:00"}', :'ua')::jsonb)->>'id' AS g \gset
SELECT t.eq((SELECT days FROM edu_groups WHERE id = :'g'), '{1,3,5}'::smallint[], 'dars kunlari');
SELECT t.raises($$SELECT edu_group_save('{"name":"X","days":[8]}')$$, '');

-- Ali: o'tgan oydan beri (2 oy), Vali: shu oydan, 20% chegirma — yangi o'quvchi guruh bilan birga
SELECT edu_student_save('{"name":"Ali Valiyev","phone":"+998901112233","parent_name":"Vali aka"}')->>'id' AS ali \gset
SELECT edu_enroll(format('{"group_id":"%s","student_id":"%s","joined_on":"%s"}', :'g', :'ali', :'prev')::jsonb);
SELECT edu_student_save(format('{"name":"Vali Aliyev","group_id":"%s","discount_pct":20}', :'g')::jsonb)->>'id' AS vali \gset
SELECT t.eq(edu_balance(:'ali'), 1000000::bigint, 'Ali: 2 oy qarz');
SELECT t.eq(edu_balance(:'vali'), 400000::bigint, 'Vali: chegirmali 1 oy');
SELECT t.raises(format($$SELECT edu_enroll('{"group_id":"%s","student_id":"%s","discount_pct":120}')$$, :'g', :'vali'), 'invalid_discount');

-- To'lov: 600 000 → qarz 400 000; bekor qilinsa — yana 1 000 000
SELECT edu_payment_create(format('{"student_id":"%s","group_id":"%s","amount":600000,"payment_type":"naqd"}', :'ali', :'g')::jsonb) AS pay \gset
SELECT t.eq((:'pay'::jsonb->>'balance')::bigint, 400000::bigint, 'to''lovdan keyin qarz');
SELECT t.eq((SELECT extract(day FROM month)::int FROM edu_payments WHERE id = (:'pay'::jsonb->>'id')::uuid), 1, 'oy 1-sanaga');
SELECT t.raises(format($$SELECT edu_payment_create('{"student_id":"%s","amount":0,"payment_type":"naqd"}')$$, :'ali'), 'invalid_amount');
SELECT t.raises(format($$SELECT edu_payment_create('{"student_id":"%s","amount":1000,"payment_type":"nasiya"}')$$, :'ali'), 'validation');
SELECT t.eq((edu_payment_cancel((:'pay'::jsonb->>'id')::uuid)->>'balance')::bigint, 1000000::bigint, 'bekor — qarz qaytdi');
SELECT t.raises(format($$SELECT edu_payment_cancel('%s')$$, :'pay'::jsonb->>'id'), 'already_cancelled');
SELECT edu_payment_create(format('{"student_id":"%s","amount":600000,"payment_type":"karta","idempotency_key":"k-edu-1"}', :'ali')::jsonb);
SELECT edu_payment_create(format('{"student_id":"%s","amount":600000,"payment_type":"karta","idempotency_key":"k-edu-1"}', :'ali')::jsonb);
SELECT t.eq((SELECT count(*) FROM edu_payments WHERE idem_key = 'k-edu-1'), 1::bigint, 'ikki marta bosish — bitta to''lov');

-- Davomat: kelajak kun — yo'q; guruhda yo'q o'quvchi — yo'q; qayta belgilash yangilaydi
SELECT edu_attendance_mark(format('{"group_id":"%s","day":"%s","items":[{"student_id":"%s","status":"present"},{"student_id":"%s","status":"absent"}]}',
  :'g', :'today', :'ali', :'vali')::jsonb);
SELECT edu_attendance_mark(format('{"group_id":"%s","day":"%s","items":[{"student_id":"%s","status":"late"}]}', :'g', :'today', :'vali')::jsonb);
SELECT t.eq((SELECT status FROM edu_attendance WHERE student_id = :'vali' AND day = :'today'), 'late', 'qayta belgilandi');
SELECT t.raises(format($$SELECT edu_attendance_mark('{"group_id":"%s","day":"%s","items":[{"student_id":"%s","status":"present"}]}')$$,
  :'g', (:'today'::date + 1), :'ali'), 'invalid_date');
SELECT t.raises(format($$SELECT edu_attendance_mark('{"group_id":"%s","day":"%s","items":[{"student_id":"%s","status":"present"}]}')$$,
  :'g', (:'prev'::date - 1), :'ali'), 'invalid_date');

-- Ali o'tgan oy oxirida chiqdi → faqat 1 oy hisoblanadi: 500 000 − 600 000 = −100 000 (oldindan to'lov)
SELECT edu_unenroll(format('{"group_id":"%s","student_id":"%s","left_on":"%s"}', :'g', :'ali', (:'prev'::date + interval '1 month' - interval '1 day')::date)::jsonb);
SELECT t.eq(edu_balance(:'ali'), (-100000)::bigint, 'chiqdi — ortiqcha to''lov');
SELECT t.raises(format($$SELECT edu_attendance_mark('{"group_id":"%s","day":"%s","items":[{"student_id":"%s","status":"present"}]}')$$,
  :'g', :'today', :'ali'), 'student_not_found');
-- Qayta yozilsa — qaytadan hisoblanadi (o'tgan oydan)
SELECT edu_enroll(format('{"group_id":"%s","student_id":"%s"}', :'g', :'ali')::jsonb);
SELECT t.eq(edu_balance(:'ali'), 400000::bigint, 'qayta yozildi');
-- Arxiv — guruhdan chiqadi
SELECT edu_student_save(format('{"id":"%s","archived":true}', :'vali')::jsonb);
SELECT t.eq((SELECT left_on IS NOT NULL FROM edu_enrollments WHERE student_id = :'vali'), true, 'arxiv — guruhdan chiqdi');

-- Modul o'chiq do'kon va izolyatsiya
SELECT t.ctx(:'tb', :'ub');
SELECT t.raises($$SELECT edu_group_save('{"name":"B"}')$$, 'module_disabled');
SELECT t.eq((SELECT count(*) FROM edu_groups), 0::bigint, 'B guruhlarni ko''rmaydi');
SELECT t.eq((SELECT count(*) FROM edu_students), 0::bigint, 'B o''quvchilarni ko''rmaydi');
SELECT t.eq((SELECT count(*) FROM edu_payments), 0::bigint, 'B to''lovlarni ko''rmaydi');
SELECT t.eq((SELECT count(*) FROM edu_attendance), 0::bigint, 'B davomatni ko''rmaydi');
RESET ROLE;
UPDATE tenants SET modules = ARRAY['shop'] WHERE id = :'ta';
