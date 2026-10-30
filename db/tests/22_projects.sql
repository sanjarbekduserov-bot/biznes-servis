-- 021: loyiha, vazifalar (bajarilish foizi), xarajat (ombordan material — qoldiq; bekor — qaytadi), mijoz to'lovi, foyda, yopish, izolyatsiya.
SELECT v AS ta FROM t.ids WHERE k = 'ta' \gset
SELECT v AS ua FROM t.ids WHERE k = 'ua' \gset
SELECT v AS tb FROM t.ids WHERE k = 'tb' \gset
SELECT v AS ub FROM t.ids WHERE k = 'ub' \gset

UPDATE tenants SET modules = ARRAY['shop','projects'] WHERE id = :'ta';

SET ROLE app_user;
SELECT t.ctx(:'ta', :'ua');
SELECT (create_product('{"code":"PJ1","name":"Sement M400 P","unit":"dona","sell_price":60000,"buy_price":50000,"initial_stock":100}')->>'id') AS cement \gset

SELECT proj_save(format('{"name":"Hovli uy, Chilonzor","client_name":"Karimov A.","contract":100000000,"budget":70000000,"manager_id":"%s"}', :'ua')::jsonb) AS pr \gset
SELECT (:'pr'::jsonb->>'id') AS p \gset
SELECT t.eq((:'pr'::jsonb->>'number')::int, 1, 'loyiha raqami');

-- Vazifalar: og'irligi 1 + 3 → bittasi (3) bajarilsa 75%
SELECT proj_task_save(format('{"project_id":"%s","title":"Poydevor","weight":3}', :'p')::jsonb)->>'id' AS t1 \gset
SELECT proj_task_save(format('{"project_id":"%s","title":"Devor"}', :'p')::jsonb)->>'id' AS t2 \gset
SELECT t.eq((proj_task_save(format('{"id":"%s","status":"done"}', :'t1')::jsonb)->'summary'->>'progress')::int, 75, 'bajarilish 75%');
SELECT t.eq((SELECT done_at IS NOT NULL FROM proj_tasks WHERE id = :'t1'), true, 'bajarildi vaqti');
SELECT t.eq((proj_task_delete(:'t2')->'summary'->>'progress')::int, 100, 'vazifa o''chdi — 100%');

-- Material ombordan: 40 qop × 50 000 = 2 000 000, qoldiq 60
SELECT proj_cost_add(format('{"project_id":"%s","kind":"material","product_id":"%s","qty":40,"idempotency_key":"pj-1"}', :'p', :'cement')::jsonb) AS c1 \gset
SELECT proj_cost_add(format('{"project_id":"%s","kind":"material","product_id":"%s","qty":40,"idempotency_key":"pj-1"}', :'p', :'cement')::jsonb);
SELECT t.eq((:'c1'::jsonb->>'amount')::bigint, 2000000::bigint, 'material summasi tannarxdan');
SELECT t.eq((SELECT stock FROM products WHERE id = :'cement'), 60::numeric, 'ombor kamaydi (bir marta)');
SELECT t.raises(format($$SELECT proj_cost_add('{"project_id":"%s","kind":"material","product_id":"%s","qty":61}')$$, :'p', :'cement'), 'insufficient_stock');
SELECT t.raises(format($$SELECT proj_cost_add('{"project_id":"%s","kind":"material","product_id":"%s","qty":1.5}')$$, :'p', :'cement'), 'qty_whole');
SELECT proj_cost_add(format('{"project_id":"%s","kind":"labor","amount":8000000,"note":"Usta brigadasi"}', :'p')::jsonb);
SELECT t.raises(format($$SELECT proj_cost_add('{"project_id":"%s","kind":"labor","amount":0}')$$, :'p'), 'invalid_amount');
SELECT t.raises(format($$SELECT proj_cost_add('{"project_id":"%s","kind":"x","amount":5}')$$, :'p'), 'validation');

-- Mijoz avansi 30 mln
SELECT proj_payment_add(format('{"project_id":"%s","amount":30000000,"payment_type":"otkazma","idempotency_key":"pj-pay-1"}', :'p')::jsonb) AS pay \gset
SELECT proj_summary(:'p') AS s \gset
SELECT t.eq((:'s'::jsonb->>'cost')::bigint, 10000000::bigint, 'xarajat');
SELECT t.eq((:'s'::jsonb->'cost_by_kind'->>'material')::bigint, 2000000::bigint, 'material turi');
SELECT t.eq((:'s'::jsonb->>'profit')::bigint, 90000000::bigint, 'foyda = shartnoma − xarajat');
SELECT t.eq((:'s'::jsonb->>'cash')::bigint, 20000000::bigint, 'kassa = tushgan − xarajat');
SELECT t.eq((:'s'::jsonb->>'client_debt')::bigint, 70000000::bigint, 'mijoz qarzi');

-- Material xarajatini bekor qilish — ombor qaytadi
SELECT t.eq((proj_cost_cancel((:'c1'::jsonb->>'id')::uuid)->'summary'->>'cost')::bigint, 8000000::bigint, 'bekor — xarajat kamaydi');
SELECT t.eq((SELECT stock FROM products WHERE id = :'cement'), 100::numeric, 'ombor qaytdi');
SELECT t.raises(format($$SELECT proj_cost_cancel('%s')$$, :'c1'::jsonb->>'id'), 'already_cancelled');
SELECT t.eq((SELECT sum(qty) FROM stock_moves WHERE product_id = :'cement' AND kind = 'loyiha'), 0::numeric, 'harakatlar muvozanatda');

-- Yopilgan loyiha: xarajat/vazifa yozilmaydi; qayta ochsa bo'ladi
SELECT proj_save(format('{"id":"%s","status":"done"}', :'p')::jsonb);
SELECT t.raises(format($$SELECT proj_cost_add('{"project_id":"%s","kind":"other","amount":1000}')$$, :'p'), 'project_closed');
SELECT t.raises(format($$SELECT proj_task_save('{"project_id":"%s","title":"X"}')$$, :'p'), 'project_closed');
SELECT t.raises(format($$SELECT proj_save('{"id":"%s","contract":5}')$$, :'p'), 'project_closed');
SELECT proj_save(format('{"id":"%s","status":"active"}', :'p')::jsonb);
SELECT t.eq((SELECT closed_at IS NULL FROM proj_projects WHERE id = :'p'), true, 'qayta ochildi');

-- Modul o'chiq do'kon va izolyatsiya
SELECT t.ctx(:'tb', :'ub');
SELECT t.raises($$SELECT proj_save('{"name":"B"}')$$, 'module_disabled');
SELECT t.eq((SELECT count(*) FROM proj_projects), 0::bigint, 'B loyihalarni ko''rmaydi');
SELECT t.eq((SELECT count(*) FROM proj_tasks), 0::bigint, 'B vazifalarni ko''rmaydi');
SELECT t.eq((SELECT count(*) FROM proj_costs), 0::bigint, 'B xarajatlarni ko''rmaydi');
SELECT t.eq((SELECT count(*) FROM proj_payments), 0::bigint, 'B to''lovlarni ko''rmaydi');
RESET ROLE;
UPDATE tenants SET modules = ARRAY['shop'] WHERE id = :'ta';
