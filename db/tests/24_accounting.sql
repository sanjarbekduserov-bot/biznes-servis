-- 023: buxgalteriya — amallardan avtomatik provodkalar, qo'lda yozuv (tekshiruvlar), storno, davrni yopish,
-- oborot-saldo (jami nol, ombor qiymati = qoldiq × tannarx), izolyatsiya.
SELECT v AS tb FROM t.ids WHERE k = 'tb' \gset
SELECT v AS ub FROM t.ids WHERE k = 'ub' \gset
SELECT (admin_create_tenant('{"slug":"hisob-c","name":"C do''kon","modules":["shop","staff","accounting"],"owner":{"name":"Comil","phone":"+998903333331","pin_hash":"x"}}')->>'tenant_id') AS tc \gset
SELECT id AS uc FROM users WHERE phone = '+998903333331' \gset

SET ROLE app_user;
SELECT t.ctx(:'tc', :'uc');
SELECT local_day(now(), 'Asia/Tashkent') AS today \gset

-- Boshlang'ich: kassaga ta'sischi puli (10 kun oldin)
SELECT acc_post(jsonb_build_object('day', :'today'::date - 10, 'memo', 'Ustav kapitali kassaga',
  'lines', jsonb_build_array(jsonb_build_object('dt','5010','ct','8330','amount',100000)), 'idempotency_key', 'acc-1')) AS e1 \gset
SELECT t.eq((acc_post(jsonb_build_object('day', :'today'::date - 10, 'memo', 'x', 'lines', '[]'::jsonb, 'idempotency_key', 'acc-1'))->>'id'),
            :'e1'::jsonb->>'id', 'idempotent');

-- Amallar: boshlang'ich qoldiq 10 × 10 000, naqd sotuv 2 ta, nasiya 1 ta, mijoz to'lovi, kirim 5 ta, xarajat
SELECT (create_product('{"code":"H1","name":"Choy","sell_price":15000,"buy_price":10000,"initial_stock":10}')->>'id') AS p \gset
SELECT create_sale(jsonb_build_object('payment_type','naqd','items', jsonb_build_array(jsonb_build_object('product_id',:'p','qty',2))));
SELECT create_sale(jsonb_build_object('payment_type','nasiya','customer','{"name":"Olim"}'::jsonb,
  'items', jsonb_build_array(jsonb_build_object('product_id',:'p','qty',1)))) AS s2 \gset
SELECT add_payment(jsonb_build_object('customer_id', :'s2'::jsonb->>'customer_id', 'amount', 5000, 'method', 'naqd'));
SELECT create_purchase(jsonb_build_object('payment_type','naqd','supplier','Ulgurji',
  'items', jsonb_build_array(jsonb_build_object('product_id',:'p','qty',5,'buy_price',10000))));
SELECT add_expense('{"category":"transport","amount":3000,"method":"naqd"}');

CREATE TEMP TABLE tv AS SELECT * FROM acc_turnover(:'today', :'today');
SELECT t.eq((SELECT opening FROM tv WHERE code = '5010'), 100000::bigint, 'kassa boshlang''ich qoldig''i');
SELECT t.eq((SELECT turn_dt FROM tv WHERE code = '5010'), 35000::bigint, 'kassa kirimi: sotuv + to''lov');
SELECT t.eq((SELECT turn_ct FROM tv WHERE code = '5010'), 53000::bigint, 'kassa chiqimi: kirim + xarajat');
SELECT t.eq((SELECT closing FROM tv WHERE code = '5010'), 82000::bigint, 'kassa qoldig''i');
SELECT t.eq((SELECT closing FROM tv WHERE code = '2910'), 120000::bigint, 'ombor = 12 × 10 000');
SELECT t.eq((SELECT closing FROM tv WHERE code = '4010'), 10000::bigint, 'mijoz qarzi');
SELECT t.eq((SELECT turn_ct FROM tv WHERE code = '9020'), 45000::bigint, 'sotuv daromadi');
SELECT t.eq((SELECT turn_dt FROM tv WHERE code = '9120'), 30000::bigint, 'sotilgan tovar tannarxi');
SELECT t.eq((SELECT turn_dt FROM tv WHERE code = '9410'), 3000::bigint, 'sotish xarajati (transport)');
SELECT t.eq((SELECT closing FROM tv WHERE code = '8330'), -200000::bigint, 'ustav kapitali (kredit)');
SELECT t.eq((SELECT sum(closing) FROM tv), 0::numeric, 'oborot-saldo muvozanatda');
SELECT t.eq((SELECT sum(turn_dt) - sum(turn_ct) FROM tv), 0::numeric, 'oborotlar teng');

-- Bekor qilingan sotuv provodkadan chiqadi
SELECT cancel_sale((:'s2'::jsonb->>'id')::uuid, 'xato');
SELECT t.eq((SELECT turn_ct FROM acc_turnover(:'today', :'today') WHERE code = '9020'), 30000::bigint, 'bekor — daromad kamaydi');

-- Qo'lda yozuv tekshiruvlari
SELECT t.raises(format($$SELECT acc_post('{"day":"%s","memo":"x","lines":[{"dt":"5010","ct":"5010","amount":1}]}')$$, :'today'), 'same_account');
SELECT t.raises(format($$SELECT acc_post('{"day":"%s","memo":"x","lines":[{"dt":"5999","ct":"8330","amount":1}]}')$$, :'today'), 'account_not_found');
SELECT t.raises(format($$SELECT acc_post('{"day":"%s","memo":"x","lines":[{"dt":"5010","ct":"8330","amount":0}]}')$$, :'today'), 'invalid_amount');
SELECT t.raises(format($$SELECT acc_post('{"day":"%s","memo":"x","lines":[]}')$$, :'today'), 'validation');

-- O'z hisobi: 5011 qo'shiladi, standart kodni egallab bo'lmaydi, arxivdagisiga yozilmaydi
SELECT acc_account_save('{"code":"5011","name":"Kassa: 2-filial","kind":"A"}');
SELECT t.raises($$SELECT acc_account_save('{"code":"5010","name":"X","kind":"A"}')$$, 'account_std');
SELECT acc_post(jsonb_build_object('day', :'today', 'memo', 'Kassadan kassaga', 'lines', jsonb_build_array(jsonb_build_object('dt','5011','ct','5010','amount',2000))));
SELECT acc_account_save('{"code":"5011","archived":true}');
SELECT t.raises(format($$SELECT acc_post('{"day":"%s","memo":"x","lines":[{"dt":"5011","ct":"5010","amount":1}]}')$$, :'today'), 'account_not_found');

-- Davrni yopish: kechagacha — eski kunga yozib bo'lmaydi; storno bugunga yoziladi
SELECT acc_lock(:'today'::date - 1);
SELECT t.raises(format($$SELECT acc_post('{"day":"%s","memo":"x","lines":[{"dt":"5010","ct":"8330","amount":1}]}')$$, :'today'::date - 5), 'period_locked');
SELECT t.raises(format($$SELECT acc_lock('%s')$$, :'today'::date + 1), 'invalid_date');
SELECT acc_reverse((:'e1'::jsonb->>'id')::uuid, :'today') AS rv \gset
SELECT t.eq((SELECT closing FROM acc_turnover(:'today', :'today') WHERE code = '5010'), -20000::bigint,
            'storno: 100 000 + 35 000 − (53 000 + 2 000 + 100 000)');
SELECT t.raises(format($$SELECT acc_reverse('%s', '%s')$$, :'e1'::jsonb->>'id', :'today'), 'already_cancelled');
SELECT t.raises(format($$SELECT acc_reverse('%s', '%s')$$, :'rv'::jsonb->>'id', :'today'), 'already_cancelled');
SELECT t.eq((SELECT reversal_of FROM acc_entries WHERE id = (:'rv'::jsonb->>'id')::uuid), (:'e1'::jsonb->>'id')::uuid, 'storno bog''langan');
SELECT acc_lock(NULL);
SELECT t.eq(acc_locked_until(), NULL::date, 'davr qayta ochildi');

-- Izolyatsiya va modul
SELECT t.ctx(:'tb', :'ub');
SELECT t.raises(format($$SELECT acc_post('{"day":"%s","memo":"x","lines":[{"dt":"5010","ct":"8330","amount":1}]}')$$, :'today'), 'module_disabled');
SELECT t.eq((SELECT count(*) FROM acc_entries), 0::bigint, 'B yozuvlarni ko''rmaydi');
SELECT t.eq((SELECT count(*) FROM acc_lines), 0::bigint, 'B qatorlarni ko''rmaydi');
SELECT t.eq((SELECT count(*) FROM acc_accounts), 0::bigint, 'B hisoblarni ko''rmaydi');
SELECT t.eq((SELECT count(*) FROM acc_auto_lines WHERE tenant_id = :'tc'), 0::bigint, 'B C ning amallarini ko''rmaydi');
RESET ROLE;
