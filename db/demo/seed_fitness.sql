-- Demo sport zali (034, kod "fitnes"): tariflar, 12 a'zo, abonementlar (faol, tugayotgan, tugagan), tashriflar, murojaatlar.
-- Demo do'konga (kod "demo"): byudjet rejasi (032) va 3 ta murojaat (033).
-- Kirish: kod "fitnes"; egasi +998900000091 / 1111, qabul administratori +998900000092 / 2222.
DO $fit$
DECLARE
  t uuid; owner uuid; desk uuid; p1 uuid; p2 uuid; p3 uuid; m uuid; s uuid; i int; r record;
  today date := (now() AT TIME ZONE 'Asia/Tashkent')::date;
BEGIN
  IF EXISTS (SELECT 1 FROM tenants WHERE slug = 'fitnes') THEN
    RAISE NOTICE 'fitnes allaqachon bor — o''tkazib yuborildi';
  ELSE
    t := (admin_create_tenant(jsonb_build_object('slug','fitnes','name','Demo sport zali "Olimp"','plan','pilot',
          'modules', jsonb_build_array('membership','shop','staff','crm','accounting'), 'subscription_until', today + 90,
          'owner', jsonb_build_object('name','Suxrobbek','phone','+998900000091','pin_hash', current_setting('demo.h_owner'))))->>'tenant_id')::uuid;
    SELECT id INTO owner FROM users WHERE tenant_id = t AND phone = '+998900000091';
    PERFORM set_config('app.tenant_id', t::text, true), set_config('app.user_id', owner::text, true);
    desk := (create_user(jsonb_build_object('name','Madina (qabul)','phone','+998900000092','role','receptionist','pin_hash', current_setting('demo.h_cashier')))->>'id')::uuid;
    p1 := (ms_plan_save('{"name":"Oylik cheksiz","days":30,"price":450000}')->>'id')::uuid;
    p2 := (ms_plan_save('{"name":"12 tashrif (1 oy)","days":30,"visits":12,"price":320000}')->>'id')::uuid;
    p3 := (ms_plan_save('{"name":"3 oylik cheksiz","days":90,"price":1150000}')->>'id')::uuid;
    PERFORM ms_plan_save('{"name":"Bir martalik","days":1,"visits":1,"price":40000}');
    PERFORM set_config('app.user_id', desk::text, true);
    -- ism, telefon, karta, tarif, boshlanish (bugundan necha kun oldin), tashriflar
    FOR r IN SELECT * FROM (VALUES
      ('Bobur Aliyev','+998901110001','K-1001',1,5,4), ('Dilshod Karimov','+998901110002','K-1002',2,20,9), ('Malika Tosheva','+998901110003','K-1003',3,40,25),
      ('Jasur Rahimov','+998901110004','K-1004',1,27,15), ('Nilufar Yusupova','+998901110005','K-1005',2,10,11), ('Sardor Nazarov','+998901110006','K-1006',1,45,12),
      ('Aziz Qodirov','+998901110007','K-1007',3,85,40), ('Kamola Ergasheva','+998901110008','K-1008',1,2,1), ('Otabek Sobirov','+998901110009','K-1009',2,28,6),
      ('Zarina Mirzayeva','+998901110010','K-1010',1,60,14), ('Shohruh Islomov','+998901110011','K-1011',1,15,10), ('Gulnora Hasanova','+998901110012','K-1012',2,3,2)
    ) AS x(name, phone, card, plan, ago, visits) LOOP
      m := (ms_member_save(jsonb_build_object('name', r.name, 'phone', r.phone, 'card_code', r.card))->>'id')::uuid;
      s := (ms_sell(jsonb_build_object('member_id', m, 'plan_id', CASE r.plan WHEN 1 THEN p1 WHEN 2 THEN p2 ELSE p3 END,
            'start_on', today - r.ago, 'payment_type', CASE WHEN r.visits % 3 = 0 THEN 'naqd' ELSE 'karta' END))->>'id')::uuid;
      UPDATE ms_subs SET created_at = (today - r.ago)::timestamp + interval '10 hours' WHERE tenant_id = t AND id = s;
      FOR i IN 1..r.visits LOOP
        INSERT INTO ms_visits (tenant_id, member_id, sub_id, at, user_id)
        VALUES (t, m, s, (today - (r.ago * i / greatest(r.visits, 1)))::timestamp + interval '7 hours' + (i % 5) * interval '2 hours', desk);
      END LOOP;
      UPDATE ms_subs SET visits_used = least(r.visits, coalesce(visits_total, 1000)) WHERE tenant_id = t AND id = s;
    END LOOP;
    PERFORM hd_save('{"customer_name":"Dilshod Karimov","customer_phone":"+998901110002","subject":"Dushda issiq suv yo''q","priority":"high","channel":"dokon"}');
    PERFORM hd_save('{"customer_name":"Malika Tosheva","customer_phone":"+998901110003","subject":"Abonementni 1 haftaga muzlatish","priority":"normal","channel":"telegram"}');
    RAISE NOTICE 'fitnes yaratildi: kod "fitnes", egasi +998900000091 / 1111';
  END IF;

  -- Demo do'kon: byudjet va murojaatlar
  SELECT id INTO t FROM tenants WHERE slug = 'demo';
  IF t IS NOT NULL AND NOT EXISTS (SELECT 1 FROM hd_tickets WHERE tenant_id = t) THEN
    SELECT id INTO owner FROM users WHERE tenant_id = t AND phone = '+998900000001';
    PERFORM set_config('app.tenant_id', t::text, true), set_config('app.user_id', owner::text, true);
    PERFORM acc_budget_set(jsonb_build_object('year', extract(year FROM today)::int, 'items', (
      SELECT jsonb_agg(jsonb_build_object('code', c, 'month', mo, 'amount', a))
      FROM (VALUES ('9020', 45000000), ('9420', 3000000), ('9430', 500000)) AS v(c, a), generate_series(extract(month FROM today)::int, 12) mo)));
    PERFORM hd_save('{"customer_name":"Vali","customer_phone":"+998903333333","subject":"Sut muddati o''tgan ekan — almashtirish","priority":"urgent","channel":"dokon"}');
    PERFORM hd_save('{"customer_name":"Nodira","subject":"Nasiya muddatini uzaytirish so''rovi","priority":"normal","channel":"telefon"}');
    PERFORM hd_save('{"customer_name":"\"Bahor\" kafesi","customer_phone":"+998935557788","subject":"Har hafta yetkazib berish narxi","priority":"low","channel":"telegram"}');
    RAISE NOTICE 'demo do''koniga byudjet va murojaatlar qo''shildi';
  END IF;
END $fit$;
