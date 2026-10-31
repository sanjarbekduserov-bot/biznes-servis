-- 029: asosiy vositalar — eskirish jadvali (yaxlitlash qoldig'i, oydan keyin), provodkalar (olish, eskirish, sotish),
-- yopilgan davr, izolyatsiya.
SELECT v AS tb FROM t.ids WHERE k = 'tb' \gset
SELECT v AS ub FROM t.ids WHERE k = 'ub' \gset
SELECT (admin_create_tenant('{"slug":"vosita-g","name":"G firma","modules":["shop","staff","accounting"],"owner":{"name":"Gulom","phone":"+998903333381","pin_hash":"x"}}')->>'tenant_id') AS tg \gset
SELECT id AS ug FROM users WHERE phone = '+998903333381' \gset

SET ROLE app_user;
-- Jadval: 1 000 000 / 3 oy → 333 333 + 333 334 + 333 333; olingan oyda eskirish yo'q
SELECT t.eq((SELECT array_agg(amount ORDER BY k) FROM fa_schedule(1000000, 0, '2026-01-15', 3, '2030-01-01')), ARRAY[333333, 333334, 333333]::bigint[], 'yaxlitlash qoldig''i');
SELECT t.eq((SELECT min(day) FROM fa_schedule(1000000, 0, '2026-01-15', 3, '2030-01-01')), '2026-02-28'::date, 'keyingi oy oxiridan');
SELECT t.eq(fa_accum(1200000, 200000, '2026-01-15', 10, '2026-04-30'), 300000::bigint, '(1 200 000 − 200 000) / 10 × 3 oy');

SELECT t.ctx(:'tg', :'ug');
SELECT local_day(now(), 'Asia/Tashkent') AS today \gset
SELECT (date_trunc('month', :'today'::date) - interval '4 months' + interval '4 days')::date AS acq \gset
-- Tugagan oylar: 3 ta (bugun oy oxiri bo'lsa — 4 ta)
SELECT 1000000 * (3 + CASE WHEN :'today'::date = (date_trunc('month', :'today'::date) + interval '1 month' - interval '1 day')::date THEN 1 ELSE 0 END) AS dep \gset
SELECT fa_save(jsonb_build_object('name','Noutbuk Lenovo','category','0170','cost',12000000,'acquired_on',:'acq','useful_months',12,'pay_method','otkazma'))->>'id' AS a1 \gset
SELECT t.raises($$SELECT fa_save('{"name":"X","category":"0999","cost":1,"acquired_on":"2026-01-01","useful_months":1,"pay_method":"naqd"}')$$, 'new row');
SELECT t.raises(format($$SELECT fa_save('{"name":"X","category":"0160","cost":1,"acquired_on":"%s","useful_months":1,"pay_method":"naqd"}')$$, :'today'::date + 1), 'invalid_date');

CREATE TEMP TABLE fv AS SELECT * FROM acc_turnover(:'acq', :'today');
SELECT t.eq((SELECT turn_dt FROM fv WHERE code = '0170'), 12000000::bigint, 'olish: Dt 0170');
SELECT t.eq((SELECT turn_ct FROM fv WHERE code = '5110'), 12000000::bigint, 'Kt 5110 (o''tkazma)');
SELECT t.eq((SELECT turn_dt FROM fv WHERE code = '9420'), :'dep'::bigint, 'tugagan oylar eskirishi');
SELECT t.eq((SELECT closing FROM fv WHERE code = '0270'), -:'dep'::bigint, 'to''plangan eskirish 0270');

-- Sotish: 9 500 000 naqd → 0170 va 0270 yopiladi, qoldiq qiymat xarajatga, tushum 9390 ga
SELECT fa_dispose(jsonb_build_object('id', :'a1', 'disposed_on', :'today', 'kind', 'sold', 'sale_price', 9500000, 'sale_method', 'naqd')) AS d \gset
SELECT t.eq((:'d'::jsonb->>'residual')::bigint, 12000000 - :'dep'::bigint, 'qoldiq qiymat');
SELECT t.raises(format($$SELECT fa_dispose('{"id":"%s","disposed_on":"%s","kind":"written_off"}')$$, :'a1', :'today'), 'asset_disposed');
CREATE TEMP TABLE fv2 AS SELECT * FROM acc_turnover(:'acq', :'today');
SELECT t.eq((SELECT closing FROM fv2 WHERE code = '0170'), 0::bigint, 'vosita hisobdan chiqdi');
SELECT t.eq((SELECT closing FROM fv2 WHERE code = '0270'), 0::bigint, 'eskirish yopildi');
SELECT t.eq((SELECT turn_dt FROM fv2 WHERE code = '9430'), 12000000 - :'dep'::bigint, 'qoldiq — boshqa xarajat');
SELECT t.eq((SELECT turn_ct FROM fv2 WHERE code = '9390'), 9500000::bigint, 'sotuv tushumi');
SELECT t.eq((SELECT sum(closing) FROM fv2), 0::numeric, 'muvozanat');

-- Yopilgan davr: eski vositaning narxi o'zgarmaydi, yopiq kunga yangi vosita yozilmaydi
SELECT fa_save(jsonb_build_object('name','Stol','category','0160','cost',2000000,'acquired_on',:'today'::date - 20,'useful_months',60,'pay_method','boshlangich'))->>'id' AS a2 \gset
SELECT acc_lock(:'today'::date - 1);
SELECT t.raises(format($$SELECT fa_save('{"id":"%s","cost":5}')$$, :'a2'), 'asset_locked');
SELECT fa_save(jsonb_build_object('id', :'a2', 'location', 'Ofis, 2-xona'));
SELECT t.raises(format($$SELECT fa_save('{"name":"X","category":"0160","cost":1,"acquired_on":"%s","useful_months":1,"pay_method":"naqd"}')$$, :'today'::date - 2), 'period_locked');
SELECT acc_lock(NULL);
SELECT t.eq((SELECT turn_ct FROM acc_turnover(:'today'::date - 30, :'today') WHERE code = '8330'), 2000000::bigint, 'boshlang''ich — ta''sischi hissasi');

SELECT t.ctx(:'tb', :'ub');
SELECT t.eq((SELECT count(*) FROM fa_assets), 0::bigint, 'B vositalarni ko''rmaydi');
SELECT t.raises($$SELECT fa_save('{"name":"X","category":"0160","cost":1,"acquired_on":"2026-01-01","useful_months":1,"pay_method":"naqd"}')$$, 'module_disabled');
RESET ROLE;
