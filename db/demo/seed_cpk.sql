-- Demo: soatlik klub (059, kod "klub"), avtoturargoh (060, kod "parkovka"), bog'cha (061, kod "bogcha").
-- Klub: egasi +998900000251 / 1111, kassir +998900000252 / 2222. Parkovka: egasi +998900000261 / 1111, kassir +998900000262 / 2222.
-- Bog'cha: egasi +998900000271 / 1111, kassir +998900000272 / 2222, tarbiyachi +998900000273 / 2222.
DO $cpk$
DECLARE
  t uuid; owner uuid; desk uuid; tch uuid; r record; st uuid[] := '{}'; itm uuid[] := '{}'; g uuid[] := '{}'; sid uuid; i int; c uuid; k int;
  today date := (now() AT TIME ZONE 'Asia/Tashkent')::date;
BEGIN
  -- ---------------------------------------------------------------- soatlik klub
  IF NOT EXISTS (SELECT 1 FROM tenants WHERE slug = 'klub') THEN
    t := (admin_create_tenant(jsonb_build_object('slug','klub','name','Demo klub "Game Zone"','plan','pilot','modules', jsonb_build_array('timeclub','staff'), 'subscription_until', today + 90,
          'owner', jsonb_build_object('name','Suxrobbek','phone','+998900000251','pin_hash', current_setting('demo.h_owner'))))->>'tenant_id')::uuid;
    SELECT id INTO owner FROM users WHERE tenant_id = t AND phone = '+998900000251';
    PERFORM set_config('app.tenant_id', t::text, true), set_config('app.user_id', owner::text, true);
    desk := (create_user(jsonb_build_object('name','Jasur (kassir)','phone','+998900000252','role','cashier','pin_hash', current_setting('demo.h_cashier')))->>'id')::uuid;
    FOR r IN SELECT * FROM (VALUES ('PS-1','playstation',30000),('PS-2','playstation',30000),('PS-3 VIP','playstation',45000),('Bilyard 1','bilyard',60000),('Bilyard 2','bilyard',60000),('PC-1','kompyuter',12000),('Sauna','sauna',150000)) AS x(n, k, p) LOOP
      st := st || (tc_station_save(jsonb_build_object('name', r.n, 'kind', r.k, 'hour_price', r.p))->>'id')::uuid;
    END LOOP;
    FOR r IN SELECT * FROM (VALUES ('Cola 0,5',8000),('Choy',5000),('Chips',10000),('Suv',3000)) AS x(n, p) LOOP
      itm := itm || (tc_item_save(jsonb_build_object('name', r.n, 'price', r.p))->>'id')::uuid;
    END LOOP;
    PERFORM set_config('app.user_id', desk::text, true);
    -- O'tgan seanslar
    FOR i IN 1..14 LOOP
      sid := (tc_start(jsonb_build_object('station_id', st[1 + i % 6], 'customer', CASE WHEN i % 3 = 0 THEN 'Doimiy mijoz' ELSE '' END))->>'id')::uuid;
      UPDATE tc_sessions SET started_at = now() - make_interval(hours => i * 2 + 2, mins => 20 + i * 7) WHERE tenant_id = t AND id = sid;
      IF i % 2 = 0 THEN PERFORM tc_extra_add(jsonb_build_object('session_id', sid, 'item_id', itm[1 + i % 4], 'qty', 1 + i % 3)); END IF;
      PERFORM tc_pay(jsonb_build_object('id', sid, 'payment_type', CASE WHEN i % 4 = 0 THEN 'karta' ELSE 'naqd' END));
      UPDATE tc_sessions SET ended_at = started_at + make_interval(mins => 45 + i * 6), minutes = 45 + i * 6, time_amount = tc_amount(hour_price, 45 + i * 6),
        total = tc_amount(hour_price, 45 + i * 6) + extras_amount WHERE tenant_id = t AND id = sid;
    END LOOP;
    -- Hozir o'ynayotganlar
    sid := (tc_start(jsonb_build_object('station_id', st[1], 'customer', 'Bobur', 'planned_min', 60))->>'id')::uuid;
    UPDATE tc_sessions SET started_at = now() - interval '48 minutes' WHERE tenant_id = t AND id = sid;
    PERFORM tc_extra_add(jsonb_build_object('session_id', sid, 'item_id', itm[1], 'qty', 2));
    sid := (tc_start(jsonb_build_object('station_id', st[4], 'planned_min', 60))->>'id')::uuid;
    UPDATE tc_sessions SET started_at = now() - interval '75 minutes' WHERE tenant_id = t AND id = sid;
  ELSE
    RAISE NOTICE 'klub allaqachon bor — o''tkazib yuborildi';
  END IF;

  -- ---------------------------------------------------------------- avtoturargoh
  IF NOT EXISTS (SELECT 1 FROM tenants WHERE slug = 'parkovka') THEN
    t := (admin_create_tenant(jsonb_build_object('slug','parkovka','name','Demo turargoh "Markaz"','plan','pilot','modules', jsonb_build_array('parking','staff'), 'subscription_until', today + 90,
          'owner', jsonb_build_object('name','Suxrobbek','phone','+998900000261','pin_hash', current_setting('demo.h_owner'))))->>'tenant_id')::uuid;
    SELECT id INTO owner FROM users WHERE tenant_id = t AND phone = '+998900000261';
    PERFORM set_config('app.tenant_id', t::text, true), set_config('app.user_id', owner::text, true);
    desk := (create_user(jsonb_build_object('name','Olim (qorovul)','phone','+998900000262','role','cashier','pin_hash', current_setting('demo.h_cashier')))->>'id')::uuid;
    PERFORM pk_settings_save('{"capacity":60,"free_min":15,"hour_price":5000,"day_price":40000,"sub_price":450000}');
    PERFORM set_config('app.user_id', desk::text, true);
    PERFORM pk_sub_add('{"plate":"01A777AA","owner_name":"Aziz Karimov","phone":"+998901110001","months":3,"payment_type":"karta"}');
    PERFORM pk_sub_add('{"plate":"01B222BB","owner_name":"Dilnoza Ergasheva","phone":"+998901110002","months":1,"payment_type":"naqd"}');
    FOR i IN 1..16 LOOP
      c := (pk_enter(jsonb_build_object('plate', lpad((10 + i)::text, 2, '0') || 'C' || (100 + i * 3) || 'DE'))->>'id')::uuid;
      UPDATE pk_entries SET entered_at = now() - make_interval(hours => 3 + i, mins => 30 + i * 5) WHERE tenant_id = t AND id = c;
      PERFORM pk_exit(jsonb_build_object('id', c, 'payment_type', CASE WHEN i % 3 = 0 THEN 'karta' ELSE 'naqd' END));
      UPDATE pk_entries SET exited_at = entered_at + make_interval(hours => 1 + i % 4), minutes = (1 + i % 4) * 60,
        amount = pk_fee((1 + i % 4) * 60, 15, 5000, 40000) WHERE tenant_id = t AND id = c;
    END LOOP;
    FOR r IN SELECT * FROM (VALUES ('01A777AA',130),('01X456YZ',95),('10K321LM',40),('30M555NO',8),('40P789QR',260)) AS x(pl, m) LOOP
      c := (pk_enter(jsonb_build_object('plate', r.pl))->>'id')::uuid;
      UPDATE pk_entries SET entered_at = now() - make_interval(mins => r.m) WHERE tenant_id = t AND id = c;
    END LOOP;
  ELSE
    RAISE NOTICE 'parkovka allaqachon bor — o''tkazib yuborildi';
  END IF;

  -- ---------------------------------------------------------------- bog'cha
  IF NOT EXISTS (SELECT 1 FROM tenants WHERE slug = 'bogcha') THEN
    t := (admin_create_tenant(jsonb_build_object('slug','bogcha','name','Demo bog''cha "Quvnoq bolajonlar"','plan','pilot','modules', jsonb_build_array('kindergarten','staff'), 'subscription_until', today + 90,
          'owner', jsonb_build_object('name','Suxrobbek','phone','+998900000271','pin_hash', current_setting('demo.h_owner'))))->>'tenant_id')::uuid;
    SELECT id INTO owner FROM users WHERE tenant_id = t AND phone = '+998900000271';
    PERFORM set_config('app.tenant_id', t::text, true), set_config('app.user_id', owner::text, true);
    desk := (create_user(jsonb_build_object('name','Nodira (kassir)','phone','+998900000272','role','cashier','pin_hash', current_setting('demo.h_cashier')))->>'id')::uuid;
    tch := (create_user(jsonb_build_object('name','Gulnora (tarbiyachi)','phone','+998900000273','role','teacher','pin_hash', current_setting('demo.h_cashier')))->>'id')::uuid;
    g := g || (kg_group_save(jsonb_build_object('name','Quyoncha (3–4 yosh)','teacher_id', tch, 'price',1200000,'meal_refund',25000,'capacity',20))->>'id')::uuid;
    g := g || (kg_group_save(jsonb_build_object('name','Lolacha (4–5 yosh)','price',1300000,'meal_refund',25000,'capacity',20))->>'id')::uuid;
    g := g || (kg_group_save(jsonb_build_object('name','Bilimdon (5–6 yosh)','price',1500000,'meal_refund',30000,'capacity',18))->>'id')::uuid;
    k := 0;
    FOR r IN SELECT * FROM (VALUES ('Ali Karimov','Karim aka'),('Madina Tursunova','Tursunova Dilfuza'),('Sardor Aliyev','Aliyev Botir'),('Zuhra Rahimova','Rahimova Nargiza'),('Bekzod Umarov','Umarov Akmal'),
      ('Laylo Sobirova','Sobirova Malika'),('Temur Yusupov','Yusupov Jamshid'),('Sevinch Nazarova','Nazarova Gulchehra'),('Otabek Salimov','Salimov Rustam'),('Mohira Xolmatova','Xolmatova Feruza'),
      ('Javohir Qodirov','Qodirov Ulug''bek'),('Shahzoda Ismoilova','Ismoilova Zarina')) AS x(n, par) LOOP
      k := k + 1;
      c := (kg_child_save(jsonb_build_object('name', r.n, 'parent_name', r.par, 'parent_phone', '+99890222' || lpad(k::text, 4, '0'), 'group_id', g[1 + k % 3],
            'discount_pct', CASE WHEN k = 4 THEN 10 ELSE 0 END, 'birth_date', today - (1300 + k * 40), 'start_on', date_trunc('month', today - 40)::date))->>'id')::uuid;
    END LOOP;
    PERFORM kg_generate((date_trunc('month', today) - interval '1 month')::date);
    PERFORM kg_generate(today);
    PERFORM set_config('app.user_id', desk::text, true);
    k := 0;
    FOR c IN SELECT id FROM kg_children WHERE tenant_id = t ORDER BY name LOOP
      k := k + 1;
      IF k % 4 <> 0 THEN PERFORM kg_pay(jsonb_build_object('child_id', c, 'amount', kg_balance(c) - CASE WHEN k % 3 = 0 THEN 500000 ELSE 0 END, 'payment_type', CASE WHEN k % 2 = 0 THEN 'karta' ELSE 'naqd' END)); END IF;
    END LOOP;
    -- Kechagi davomat
    FOR i IN 1..3 LOOP
      PERFORM kg_attendance_mark(jsonb_build_object('group_id', g[i], 'day', today - 1, 'marks',
        (SELECT jsonb_agg(jsonb_build_object('child_id', id, 'present', row_number % 5 <> 0)) FROM (SELECT id, row_number() OVER (ORDER BY name) AS row_number FROM kg_children WHERE tenant_id = t AND group_id = g[i]) z)));
    END LOOP;
  ELSE
    RAISE NOTICE 'bog''cha allaqachon bor — o''tkazib yuborildi';
  END IF;
END $cpk$;
