-- 022: buxgalteriya firmasi — muddat hisobi, hisobot kalendari (rejim va xodimga qarab, takrorlanmaydi), abonent qarzi,
-- vazifa holati, buxgalter almashsa vazifalar o'tadi, STIR takrori, izolyatsiya.
SELECT v AS ta FROM t.ids WHERE k = 'ta' \gset
SELECT v AS ua FROM t.ids WHERE k = 'ua' \gset
SELECT v AS tb FROM t.ids WHERE k = 'tb' \gset
SELECT v AS ub FROM t.ids WHERE k = 'ub' \gset

UPDATE tenants SET modules = ARRAY['shop','bookkeeping'] WHERE id = :'ta';

SET ROLE app_user;
SELECT t.ctx(:'ta', :'ua');

-- Topshirish kuni: davr oxiri oyidan N oy keyin; qisqa oyda — oxirgi kun
SELECT t.eq(bk_due('2026-09-01', 1, 20), '2026-10-20'::date, 'oylik: keyingi oy 20-si');
SELECT t.eq(bk_due('2026-01-01', 1, 31), '2026-02-28'::date, 'fevral — oxirgi kun');
SELECT t.eq(bk_due('2026-12-01', 2, 15), '2027-02-15'::date, 'yillik: yil oshadi');

SELECT (date_trunc('quarter', bk_today()) - interval '1 month')::date AS m \gset
SELECT (bk_today() - 400) AS since \gset

SELECT bk_client_save(format('{"name":"Orient Trade MChJ","inn":"301234567","regime":"umumiy","has_staff":true,"fee":1500000,"accountant_id":"%s","start_on":"%s"}', :'ua', :'since')::jsonb)->>'id' AS c1 \gset
SELECT bk_client_save(format('{"name":"Baraka savdo","inn":"302222222","regime":"aylanma","has_staff":false,"fee":800000,"start_on":"%s"}', :'since')::jsonb)->>'id' AS c2 \gset
SELECT bk_client_save(format('{"name":"YaTT Karimov","inn":"31234567890123","regime":"yatt","has_staff":false,"start_on":"%s"}', :'since')::jsonb)->>'id' AS c3 \gset
SELECT bk_client_save(format('{"name":"To''xtatilgan","regime":"umumiy","fee":500000,"status":"paused","start_on":"%s"}', :'since')::jsonb)->>'id' AS c4 \gset
SELECT t.raises($$SELECT bk_client_save('{"name":"Takror","inn":"301234567"}')$$, 'inn_exists');
SELECT t.raises($$SELECT bk_client_save('{"name":"Xato STIR","inn":"12345"}')$$, 'new row');

-- Chorak oxiri oyi: umumiy + xodim — QQS, foyda, JShDS, moliyaviy (+ dekabr bo'lsa yillik)
SELECT bk_generate(:'m') AS g \gset
SELECT t.eq((SELECT array_agg(rule_code ORDER BY rule_code) FROM bk_tasks WHERE client_id = :'c1' AND rule_code <> 'yillik'),
            ARRAY['foyda','jshds','moliya','qqs'], 'umumiy rejim vazifalari');
SELECT t.eq((SELECT array_agg(rule_code ORDER BY rule_code) FROM bk_tasks WHERE client_id = :'c2' AND rule_code <> 'yillik'),
            ARRAY['aylanma','moliya'], 'aylanma, xodimsiz — JShDS yo''q');
SELECT t.eq((SELECT count(*) FROM bk_tasks WHERE client_id = :'c3' AND rule_code <> 'yatt'), 0::bigint, 'YaTT xodimsiz — chorakda vazifa yo''q');
SELECT t.eq((SELECT count(*) FROM bk_tasks WHERE client_id = :'c4'), 0::bigint, 'to''xtatilgan mijozga vazifa yo''q');
SELECT t.eq((SELECT due_on FROM bk_tasks WHERE client_id = :'c1' AND rule_code = 'qqs'), bk_due(:'m', 1, 20), 'QQS muddati');
SELECT t.eq((SELECT period FROM bk_tasks WHERE client_id = :'c1' AND rule_code = 'foyda'), date_trunc('quarter', :'m'::date)::date, 'chorak davri');
SELECT t.eq((SELECT assignee_id FROM bk_tasks WHERE client_id = :'c1' AND rule_code = 'qqs'), :'ua'::uuid, 'mas''ul buxgalterga');
SELECT t.eq((:'g'::jsonb->>'charges')::int, 2, 'abonent: 2 ta (to''lovsiz va to''xtatilgan — yo''q)');
SELECT t.eq((bk_generate(:'m')->>'tasks')::int, 0, 'qayta — vazifa takrorlanmaydi');
SELECT t.eq((SELECT count(*) FROM bk_charges WHERE client_id = :'c1'), 1::bigint, 'qayta — hisoblash takrorlanmaydi');
SELECT t.raises(format($$SELECT bk_generate('%s')$$, (date_trunc('month', bk_today()) + interval '1 month')::date), 'invalid_date');

-- Chorak o'rtasidagi oy: faqat oylik hisobotlar
SELECT bk_generate((:'m'::date - interval '1 month')::date);
SELECT t.eq((SELECT array_agg(rule_code ORDER BY rule_code) FROM bk_tasks WHERE client_id = :'c1' AND period = (:'m'::date - interval '1 month')::date),
            ARRAY['jshds','qqs'], 'oraliq oy — faqat oylik');

-- Qarz: 2 oy × 1.5 mln − to'lov
SELECT bk_payment_add(format('{"client_id":"%s","amount":2000000,"payment_type":"otkazma","idempotency_key":"bk-1"}', :'c1')::jsonb) AS pay \gset
SELECT bk_payment_add(format('{"client_id":"%s","amount":2000000,"payment_type":"otkazma","idempotency_key":"bk-1"}', :'c1')::jsonb);
SELECT t.eq((bk_balance(:'c1')->>'debt')::bigint, 1000000::bigint, 'qarz = 3 mln − 2 mln (to''lov bir marta)');
SELECT t.raises(format($$SELECT bk_payment_add('{"client_id":"%s","amount":0,"payment_type":"naqd"}')$$, :'c1'), 'invalid_amount');
SELECT t.eq((bk_payment_cancel((:'pay'::jsonb->>'id')::uuid)->'balance'->>'debt')::bigint, 3000000::bigint, 'bekor — qarz qaytdi');
SELECT t.raises(format($$SELECT bk_payment_cancel('%s')$$, :'pay'::jsonb->>'id'), 'already_cancelled');

-- Vazifa: bajarildi — kim va qachon; qo'lda vazifa
SELECT id AS tq FROM bk_tasks WHERE client_id = :'c1' AND rule_code = 'qqs' AND period = :'m' \gset
SELECT bk_task_save(format('{"id":"%s","status":"done"}', :'tq')::jsonb);
SELECT t.eq((SELECT done_by FROM bk_tasks WHERE id = :'tq'), :'ua'::uuid, 'kim bajardi');
SELECT bk_task_save(format('{"id":"%s","status":"todo"}', :'tq')::jsonb);
SELECT t.eq((SELECT done_at IS NULL AND done_by IS NULL FROM bk_tasks WHERE id = :'tq'), true, 'qayta ochildi');
SELECT bk_task_save(format('{"client_id":"%s","title":"Bank ko''chirmasini olish","due_on":"%s"}', :'c2', bk_today())::jsonb)->>'id' AS tc \gset
SELECT t.raises(format($$SELECT bk_task_save('{"client_id":"%s","title":"X"}')$$, :'c2'), 'validation');
SELECT bk_task_delete(:'tc');
SELECT t.raises(format($$SELECT bk_task_delete('%s')$$, :'tc'), 'task_not_found');

-- Buxgalter almashsa — bajarilmagan kalendar vazifalari yangisiga o'tadi
SELECT bk_task_save(format('{"id":"%s","status":"done"}', :'tq')::jsonb);
SELECT bk_client_save(format('{"id":"%s","accountant_id":null}', :'c1')::jsonb);
SELECT t.eq((SELECT count(*) FROM bk_tasks WHERE client_id = :'c1' AND status <> 'done' AND assignee_id IS NOT NULL), 0::bigint, 'ochiq vazifalar o''tdi');
SELECT t.eq((SELECT assignee_id FROM bk_tasks WHERE id = :'tq'), :'ua'::uuid, 'bajarilgani o''zgarmadi');

-- Hisobot turini o'chirish — keyingi oylarda yaratilmaydi
SELECT bk_rule_save(jsonb_build_object('id', (SELECT id FROM bk_rules WHERE code = 'qqs'), 'active', false));
SELECT bk_generate((:'m'::date - interval '2 months')::date);
SELECT t.eq((SELECT count(*) FROM bk_tasks WHERE rule_code = 'qqs' AND period = (:'m'::date - interval '2 months')::date), 0::bigint, 'o''chirilgan tur yaratilmaydi');
SELECT t.raises($$SELECT bk_rule_save('{"code":"qqs","title":"X","regimes":["umumiy"],"period":"month","due_day":5}')$$, 'rule_exists');
SELECT bk_rule_save('{"code":"stat","title":"Statistika hisoboti","regimes":["umumiy"],"period":"quarter","due_day":10}');

-- Modul o'chiq do'kon va izolyatsiya
SELECT t.ctx(:'tb', :'ub');
SELECT t.raises($$SELECT bk_client_save('{"name":"B"}')$$, 'module_disabled');
SELECT t.eq((SELECT count(*) FROM bk_clients), 0::bigint, 'B mijozlarni ko''rmaydi');
SELECT t.eq((SELECT count(*) FROM bk_tasks), 0::bigint, 'B vazifalarni ko''rmaydi');
SELECT t.eq((SELECT count(*) FROM bk_rules), 0::bigint, 'B hisobot turlarini ko''rmaydi');
SELECT t.eq((SELECT count(*) FROM bk_charges), 0::bigint, 'B hisoblashlarni ko''rmaydi');
SELECT t.eq((SELECT count(*) FROM bk_payments), 0::bigint, 'B to''lovlarni ko''rmaydi');
RESET ROLE;
UPDATE tenants SET modules = ARRAY['shop'] WHERE id = :'ta';
