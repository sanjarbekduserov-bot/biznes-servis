-- 3-bosqich: CRM moduli — kontakt, buyurtma Kanban'da (versiya ziddiyati), to'lov, vazifa, bugungi ishlar, izolyatsiya.
SELECT v AS ta FROM t.ids WHERE k = 'ta' \gset
SELECT v AS ua FROM t.ids WHERE k = 'ua' \gset
SELECT v AS tb FROM t.ids WHERE k = 'tb' \gset
SELECT v AS ub FROM t.ids WHERE k = 'ub' \gset

SET ROLE app_user;
SELECT t.ctx(:'ta', :'ua');

SELECT (crm_save_contact('{"name":"Dilshod","phone":"+998907770001","source":"OLX"}')->>'id') AS c1 \gset
SELECT t.raises($$SELECT crm_save_contact('{"name":"Boshqa","phone":"+998907770001"}')$$, 'phone_taken');
SELECT crm_save_contact(jsonb_build_object('id', :'c1', 'company', 'Dilshod MChJ'));
SELECT t.eq((SELECT company FROM crm_contacts WHERE id = :'c1'), 'Dilshod MChJ', 'kontakt tahriri');

-- Buyurtma: mavjud telefon bilan — o'sha kontakt; yangi telefon — yangi kontakt
SELECT crm_create_order(jsonb_build_object('title','Sayt','amount', 3000000,
  'contact', '{"name":"Dilshod","phone":"+998907770001"}'::jsonb, 'idempotency_key', 'crm-order-0001')) AS o1j \gset
SELECT t.eq((:'o1j'::jsonb->>'contact_id')::uuid, :'c1'::uuid, 'telefon bo''yicha mavjud kontakt');
SELECT t.eq((crm_create_order(jsonb_build_object('title','Sayt','amount', 3000000,
  'contact', '{"name":"Dilshod","phone":"+998907770001"}'::jsonb, 'idempotency_key', 'crm-order-0001'))->>'replayed')::boolean, true, 'buyurtma idempotent');
SELECT :'o1j'::jsonb->>'id' AS o1 \gset
SELECT (crm_create_order(jsonb_build_object('title','Logo','amount', 500000, 'due_date', local_day(now(), 'Asia/Tashkent') - 1,
  'contact', '{"name":"Nodira","phone":"+998907770002"}'::jsonb))->>'id') AS o2 \gset
SELECT t.eq((SELECT count(*) FROM crm_contacts), 2::bigint, 'ikki kontakt');

-- Kanban: surish, eski versiya bilan — ziddiyat
SELECT t.eq((crm_update_order(jsonb_build_object('id', :'o1', 'version', 1, 'stage', 'proposal'))->>'version')::int, 2, 'surildi');
SELECT t.raises(format($$SELECT crm_update_order('{"id":"%s","version":1,"stage":"won"}')$$, :'o1'), 'version_conflict');
SELECT t.raises(format($$SELECT crm_update_order('{"id":"%s","version":2,"stage":"lost"}')$$, :'o1'), 'reason_required');
SELECT crm_update_order(jsonb_build_object('id', :'o1', 'version', 2, 'stage', 'won'));
SELECT t.eq((SELECT closed_at IS NOT NULL FROM crm_orders WHERE id = :'o1'), true, 'yopilish vaqti');

-- To'lov: buyurtma summasidan oshmaydi
SELECT t.eq((crm_add_payment(jsonb_build_object('order_id', :'o1', 'amount', 1000000))->>'balance')::bigint, 2000000::bigint, 'qisman to''lov');
SELECT t.raises(format($$SELECT crm_add_payment('{"order_id":"%s","amount":2000001}')$$, :'o1'), 'overpayment');

-- Vazifa va bugungi ishlar
SELECT t.raises(format($$SELECT crm_add_activity('{"contact_id":"%s","kind":"task","text":"Qo''ng''iroq"}')$$, :'c1'), 'due_required');
SELECT (crm_add_activity(jsonb_build_object('order_id', :'o2', 'kind', 'task', 'text', 'Eskiz yuborish', 'due_at', now() - interval '1 day'))->>'id') AS a1 \gset
SELECT crm_add_activity(jsonb_build_object('contact_id', :'c1', 'kind', 'call', 'text', 'Gaplashildi'));
SELECT crm_today(NULL) AS today \gset
SELECT t.eq(jsonb_array_length(:'today'::jsonb->'tasks'), 1, 'bitta vazifa');
SELECT t.eq((:'today'::jsonb->'tasks'->0->>'overdue')::boolean, true, 'muddati o''tgan');
SELECT t.eq(jsonb_array_length(:'today'::jsonb->'orders'), 1, 'muddati o''tgan buyurtma');
SELECT t.eq((:'today'::jsonb->>'won_today')::int, 1, 'bugun yutilgan');
SELECT crm_complete_activity(:'a1');
SELECT t.eq(jsonb_array_length(crm_today(NULL)->'tasks'), 0, 'bajarilgan vazifa ketdi');
SELECT t.raises(format($$SELECT crm_complete_activity('%s')$$, :'a1'), 'not_found');

-- B do'kon A CRM'ini ko'rmaydi
SELECT t.ctx(:'tb', :'ub');
SELECT t.eq((SELECT count(*) FROM crm_contacts), 0::bigint, 'B A kontaktlarini ko''rmaydi');
SELECT t.eq((SELECT count(*) FROM crm_orders), 0::bigint, 'B A buyurtmalarini ko''rmaydi');
SELECT t.raises(format($$SELECT crm_update_order('{"id":"%s","version":3,"stage":"new"}')$$, :'o1'), 'order_not_found');
SELECT t.raises(format($$SELECT crm_add_payment('{"order_id":"%s","amount":1}')$$, :'o1'), 'order_not_found');
SELECT t.eq(jsonb_array_length(crm_today(NULL)->'orders'), 0, 'B bugungi ishlari bo''sh');
RESET ROLE;
