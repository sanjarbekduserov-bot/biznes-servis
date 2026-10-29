-- Namunaviy do'kon (sinab ko'rish uchun): tovarlar, 30 kunlik sotuvlar, nasiya va to'lovlar, kirimlar,
-- xodimlar va davomat, CRM. Bir marta ishlaydi: "demo" do'koni bo'lsa hech narsa qilmaydi.
-- PIN xeshlari tashqaridan beriladi (apps/api/scripts/demo-seed.ts): demo.h_owner, demo.h_cashier, demo.h_staff, demo.h_manager.
-- app_owner sifatida ishlaydi.
DO $demo$
DECLARE
  t uuid; owner uuid; cashier uuid; staff_u uuid; manager uuid;
  tz text := 'Asia/Tashkent';
  today date := (now() AT TIME ZONE 'Asia/Tashkent')::date;
  pids uuid[] := '{}'; prices bigint[] := '{}';
  p record; d int; n int; i int; k int; s jsonb; sid uuid; items jsonb; pay text; ts timestamptz;
  cust text[] := ARRAY['Karim aka','Dilnoza opa','Rustam','Malika','Sherzod','Gulnora opa','Bobur','Nodira'];
  phones text[] := ARRAY['+998901112233','+998935554411','+998977001122','+998909998877','+998946663322','+998911234567','+998998887766','+998933332211'];
  e1 uuid; e2 uuid; e3 uuid; e4 uuid; emp uuid; late int;
  c record; oid uuid; ver int;
BEGIN
  IF EXISTS (SELECT 1 FROM tenants WHERE slug = 'demo') THEN
    RAISE NOTICE 'demo do''koni allaqachon bor — o''tkazib yuborildi';
    RETURN;
  END IF;
  PERFORM setseed(0.42);

  -- 1. Do'kon va egasi
  t := (admin_create_tenant(jsonb_build_object('slug','demo','name','Demo do''kon','plan','pilot',
        'modules', jsonb_build_array('shop','staff','crm'), 'subscription_until', today + 90,
        'owner', jsonb_build_object('name','Suxrobbek','phone','+998900000001','pin_hash', current_setting('demo.h_owner'))))->>'tenant_id')::uuid;
  SELECT id INTO owner FROM users WHERE tenant_id = t AND phone = '+998900000001';
  PERFORM set_config('app.tenant_id', t::text, true), set_config('app.user_id', owner::text, true);
  UPDATE tenants SET settings = settings || '{"work_days": 26}' WHERE id = t;

  cashier := (create_user(jsonb_build_object('name','Aziza (kassir)','phone','+998900000002','role','cashier','pin_hash', current_setting('demo.h_cashier')))->>'id')::uuid;
  staff_u := (create_user(jsonb_build_object('name','Jasur (xodim)','phone','+998900000003','role','staff','pin_hash', current_setting('demo.h_staff')))->>'id')::uuid;
  manager := (create_user(jsonb_build_object('name','Laziz (menejer)','phone','+998900000004','role','crm_manager','pin_hash', current_setting('demo.h_manager')))->>'id')::uuid;

  -- 2. Tovarlar
  FOR p IN SELECT * FROM (VALUES
    ('T001','Non (patir)','Non','dona',3000,4000,120,20,'4780000010011'),
    ('T002','Sut 1 l','Sut mahsulotlari','dona',10500,13000,60,10,'4780000010028'),
    ('T003','Qatiq 0,5 l','Sut mahsulotlari','dona',6500,8500,40,8,'4780000010035'),
    ('T004','Tuxum (10 dona)','Oziq-ovqat','quti',14000,17000,50,10,'4780000010042'),
    ('T005','Shakar','Oziq-ovqat','kg',12000,14000,200,30,'4780000010059'),
    ('T006','Un (oliy nav)','Oziq-ovqat','kg',7500,9000,300,50,'4780000010066'),
    ('T007','Guruch (lazer)','Oziq-ovqat','kg',18000,22000,150,20,'4780000010073'),
    ('T008','Paxta yog''i 1 l','Oziq-ovqat','dona',19000,23000,80,10,'4780000010080'),
    ('T009','Makaron 400 g','Oziq-ovqat','dona',6000,8000,90,15,'4780000010097'),
    ('T010','Choy (ko''k) 100 g','Choy va qahva','dona',9000,12000,70,10,'4780000010103'),
    ('T011','Choy (qora) 100 g','Choy va qahva','dona',9500,12500,60,10,'4780000010110'),
    ('T012','Qahva 3 in 1','Choy va qahva','dona',1800,2500,300,40,'4780000010127'),
    ('T013','Coca-Cola 1,5 l','Ichimliklar','dona',11000,14000,100,20,'5449000000439'),
    ('T014','Suv 1,5 l','Ichimliklar','dona',2500,4000,150,30,'4780000010141'),
    ('T015','Sharbat 1 l','Ichimliklar','dona',12000,15000,50,10,'4780000010158'),
    ('T016','Pechenye','Shirinliklar','dona',7000,9500,80,15,'4780000010165'),
    ('T017','Shokolad','Shirinliklar','dona',8000,11000,70,10,'4780000010172'),
    ('T018','Konfet (kg)','Shirinliklar','kg',45000,55000,30,5,'4780000010189'),
    ('T019','Kolbasa','Go''sht mahsulotlari','kg',65000,78000,25,5,'4780000010196'),
    ('T020','Sosiska','Go''sht mahsulotlari','kg',48000,58000,30,5,'4780000010202'),
    ('T021','Pishloq','Sut mahsulotlari','kg',70000,85000,15,4,'4780000010219'),
    ('T022','Sariyog'' 200 g','Sut mahsulotlari','dona',17000,21000,40,8,'4780000010226'),
    ('T023','Kartoshka','Sabzavot','kg',4000,6000,250,40,'4780000010233'),
    ('T024','Piyoz','Sabzavot','kg',3000,5000,200,30,'4780000010240'),
    ('T025','Sabzi','Sabzavot','kg',3500,5500,180,30,'4780000010257'),
    ('T026','Pomidor','Sabzavot','kg',9000,13000,8,10,'4780000010264'),
    ('T027','Sovun','Xo''jalik mollari','dona',4000,6000,60,10,'4780000010271'),
    ('T028','Kir yuvish kukuni 1 kg','Xo''jalik mollari','dona',22000,28000,30,6,'4780000010288'),
    ('T029','Tish pastasi','Xo''jalik mollari','dona',12000,16000,3,5,'4780000010295'),
    ('T030','Salfetka','Xo''jalik mollari','dona',3000,5000,90,15,'4780000010301')
  ) AS v(code, name, cat, unit, buy, sell, stock, minq, bc) LOOP
    sid := (create_product(jsonb_build_object('code', p.code, 'name', p.name, 'category', p.cat, 'unit', p.unit,
            'buy_price', p.buy, 'sell_price', p.sell, 'initial_stock', p.stock + 300, 'min_stock', p.minq,
            'barcodes', jsonb_build_array(p.bc)))->>'id')::uuid;
    pids := pids || sid; prices := prices || p.sell::bigint;
  END LOOP;

  -- 3. 30 kunlik sotuvlar (8–20 ta kuniga), kassir va egasi navbat bilan
  FOR d IN REVERSE 29..0 LOOP
    n := 8 + floor(random() * 13)::int;
    FOR i IN 1..n LOOP
      items := '[]'::jsonb;
      FOR k IN 1..(1 + floor(random() * 4)::int) LOOP
        items := items || jsonb_build_array(jsonb_build_object(
          'product_id', pids[1 + floor(random() * array_length(pids, 1))::int], 'qty', 1 + floor(random() * 3)::int));
      END LOOP;
      -- bir tovar ikki marta tushsa birlashtiramiz
      SELECT jsonb_agg(jsonb_build_object('product_id', pid, 'qty', q)) INTO items
      FROM (SELECT x->>'product_id' AS pid, sum((x->>'qty')::int) AS q FROM jsonb_array_elements(items) x GROUP BY 1) z;
      pay := (ARRAY['naqd','naqd','naqd','karta','karta','click_payme','nasiya'])[1 + floor(random() * 7)::int];
      PERFORM set_config('app.user_id', (CASE WHEN random() < 0.7 THEN cashier ELSE owner END)::text, true);
      k := 1 + floor(random() * array_length(cust, 1))::int;
      BEGIN
        s := create_sale(jsonb_build_object('payment_type', pay, 'items', items) ||
             CASE WHEN pay = 'nasiya' THEN jsonb_build_object('customer', jsonb_build_object('name', cust[k], 'phone', phones[k])) ELSE '{}'::jsonb END);
      EXCEPTION WHEN OTHERS THEN CONTINUE;
      END;
      sid := (s->>'id')::uuid;
      ts := ((today - d) + time '09:00' + (random() * interval '12 hours')) AT TIME ZONE tz;
      IF d = 0 AND ts > now() THEN ts := now() - random() * interval '2 hours'; END IF;
      UPDATE sales SET created_at = ts, due_date = CASE WHEN pay = 'nasiya' THEN (today - d) + 7 END WHERE tenant_id = t AND id = sid;
    END LOOP;
  END LOOP;
  PERFORM set_config('app.user_id', owner::text, true);
  FOR d IN 0..29 LOOP PERFORM refresh_daily_stats(t, today - d); END LOOP;

  -- Bitta bekor qilingan sotuv (bugungi)
  SELECT id INTO sid FROM sales WHERE tenant_id = t AND payment_type = 'naqd' ORDER BY created_at DESC LIMIT 1;
  PERFORM cancel_sale(sid, 'Mijoz qaytardi');

  -- Inventarizatsiya: qoldiqlar namunadagi qiymatga (ba'zilari minimaldan kam — "Kam qolgan" ko'rinsin)
  FOR p IN SELECT * FROM (VALUES ('T026', 8), ('T029', 3), ('T021', 12), ('T001', 95)) AS v(code, q) LOOP
    PERFORM adjust_stock(jsonb_build_object('product_id', (SELECT id FROM products WHERE tenant_id = t AND code = p.code),
      'actual_stock', p.q, 'reason', 'Inventarizatsiya'));
  END LOOP;

  -- 4. Qarz to'lovlari (bir qismi)
  FOR c IN SELECT id FROM customers WHERE tenant_id = t LOOP
    IF random() < 0.6 AND customer_balance(c.id) > 20000 THEN
      PERFORM add_payment(jsonb_build_object('customer_id', c.id, 'amount', (customer_balance(c.id) / 2 / 1000) * 1000, 'method', 'naqd'));
    END IF;
  END LOOP;

  -- 5. Kirimlar va yetkazib beruvchi qarzi
  PERFORM create_purchase(jsonb_build_object('payment_type','naqd','supplier','Non zavodi','items',
    jsonb_build_array(jsonb_build_object('product_id', pids[1], 'qty', 100, 'buy_price', 3000))));
  PERFORM create_purchase(jsonb_build_object('payment_type','nasiya','supplier','Ulgurji baza','supplier_phone','+998712000000','items',
    jsonb_build_array(jsonb_build_object('product_id', pids[5], 'qty', 100, 'buy_price', 11800),
                      jsonb_build_object('product_id', pids[6], 'qty', 200, 'buy_price', 7300),
                      jsonb_build_object('product_id', pids[8], 'qty', 50, 'buy_price', 18700))));

  -- 6. Xodimlar, 20 kunlik davomat, avans va jarima
  e1 := (create_employee(jsonb_build_object('name','Jasur','phone','+998900000003','position','Sotuvchi','user_id', staff_u,
         'salary_type','monthly','salary_amount', 3500000, 'work_start','09:00'))->>'id')::uuid;
  e2 := (create_employee(jsonb_build_object('name','Aziza','phone','+998900000002','position','Kassir','user_id', cashier,
         'salary_type','monthly','salary_amount', 4000000, 'work_start','08:30'))->>'id')::uuid;
  e3 := (create_employee('{"name":"Otabek","position":"Yuk tashuvchi","salary_type":"daily","salary_amount":150000,"work_start":"08:00"}')->>'id')::uuid;
  e4 := (create_employee('{"name":"Feruza","position":"Farrosh","salary_type":"hourly","salary_amount":20000,"work_start":"10:00"}')->>'id')::uuid;
  FOR d IN REVERSE 20..1 LOOP
    CONTINUE WHEN extract(isodow FROM today - d) = 7;     -- yakshanba dam olish
    FOREACH emp IN ARRAY ARRAY[e1, e2, e3, e4] LOOP
      CONTINUE WHEN random() < 0.08;                       -- ba'zan kelmaydi
      late := CASE WHEN random() < 0.2 THEN 5 + floor(random() * 40)::int ELSE 0 END;
      INSERT INTO attendance (tenant_id, employee_id, day, check_in, check_out, late_min, marked_by)
      SELECT t, e.id, today - d,
             ((today - d) + e.work_start + make_interval(mins => late - CASE WHEN late = 0 THEN floor(random() * 10)::int ELSE 0 END)) AT TIME ZONE tz,
             ((today - d) + e.work_start + interval '9 hours' + random() * interval '1 hour') AT TIME ZONE tz,
             late, owner
      FROM employees e WHERE e.tenant_id = t AND e.id = emp;
    END LOOP;
  END LOOP;
  -- Bugun: ikkitasi keldi
  INSERT INTO attendance (tenant_id, employee_id, day, check_in, late_min, marked_by)
  VALUES (t, e2, today, least(now(), (today + time '08:27') AT TIME ZONE tz), 0, cashier),
         (t, e3, today, least(now(), (today + time '08:15') AT TIME ZONE tz), 15, owner);
  PERFORM add_salary_adjustment(jsonb_build_object('employee_id', e1, 'kind','advance', 'amount', 1000000, 'note', 'Oy o''rtasida'));
  PERFORM add_salary_adjustment(jsonb_build_object('employee_id', e3, 'kind','fine', 'amount', 50000, 'note', 'Kechikish'));
  PERFORM add_salary_adjustment(jsonb_build_object('employee_id', e2, 'kind','bonus', 'amount', 300000, 'note', 'Yaxshi savdo'));

  -- 7. CRM: buyurtmalar turli bosqichlarda, vazifalar
  PERFORM set_config('app.user_id', manager::text, true);
  FOR c IN SELECT * FROM (VALUES
    ('Restoran "Osh markazi"','+998901010101','Guruch 50 kg, yog'' 20 l', 1950000, 'proposal', 2, 'Instagram'),
    ('Maktab oshxonasi','+998902020202','Oylik non va sut', 4800000, 'contacted', 5, 'Tanish'),
    ('To''yxona "Navro''z"','+998903030303','Ichimliklar 300 dona', 4200000, 'new', 3, 'Instagram'),
    ('Ofis (IT kompaniya)','+998904040404','Choy, qahva, pechenye', 850000, 'won', NULL, 'Telegram'),
    ('Kafe "Lazzat"','+998905050505','Haftalik sabzavot', 1200000, 'new', -1, 'OLX'),
    ('Bog''cha №12','+998906060606','Sut mahsulotlari', 2300000, 'lost', NULL, 'OLX'),
    ('Do''kon "Baraka"','+998907070707','Ulgurji shakar 200 kg', 2800000, 'proposal', 0, 'Tanish'),
    ('Fitnes klub "Atlet"','+998908080808','Suv va sharbatlar', 1650000, 'contacted', 4, 'Instagram'),
    ('Mehmonxona "Sharq"','+998909090909','Nonushta mahsulotlari', 3900000, 'new', 6, 'Telegram'),
    ('Oshxona "Milliy taomlar"','+998901112233','Go''sht mahsulotlari', 5200000, 'proposal', 1, 'OLX')
  ) AS v(name, phone, title, amount, stage, due, src) LOOP
    s := crm_create_order(jsonb_build_object('title', c.title, 'amount', c.amount,
          'contact', jsonb_build_object('name', c.name, 'phone', c.phone, 'source', c.src)) ||
          CASE WHEN c.due IS NOT NULL THEN jsonb_build_object('due_date', today + c.due) ELSE '{}'::jsonb END);
    oid := (s->>'id')::uuid; ver := 1;
    IF c.stage <> 'new' THEN
      ver := (crm_update_order(jsonb_build_object('id', oid, 'version', ver, 'stage', c.stage) ||
             CASE WHEN c.stage = 'lost' THEN '{"lost_reason":"Narx qimmat"}'::jsonb ELSE '{}'::jsonb END)->>'version')::int;
    END IF;
    IF c.stage = 'won' THEN PERFORM crm_add_payment(jsonb_build_object('order_id', oid, 'amount', c.amount)); END IF;
    PERFORM crm_add_activity(jsonb_build_object('order_id', oid, 'kind', 'call', 'text', 'Narxlar bo''yicha gaplashildi'));
    IF c.stage IN ('new','contacted','proposal') THEN
      PERFORM crm_add_activity(jsonb_build_object('order_id', oid, 'kind', 'task',
        'text', CASE c.stage WHEN 'proposal' THEN 'Taklif bo''yicha javobni so''rash' ELSE 'Qayta qo''ng''iroq qilish' END,
        'due_at', now() + (c.due - 1) * interval '1 day'));
    END IF;
  END LOOP;

  -- O'tgan oylarda yutilgan buyurtmalar (CRM grafigi uchun)
  FOR c IN SELECT * FROM (VALUES
    ('Restoran "Osh markazi"','+998901010101','Guruch va yog''', 2400000, 5), ('Maktab oshxonasi','+998902020202','Non va sut', 3100000, 5),
    ('Ofis (IT kompaniya)','+998904040404','Choy va qahva', 900000, 4), ('Kafe "Lazzat"','+998905050505','Sabzavot', 1500000, 4),
    ('Do''kon "Baraka"','+998907070707','Shakar 100 kg', 1400000, 3), ('Mehmonxona "Sharq"','+998909090909','Nonushta', 3600000, 3),
    ('To''yxona "Navro''z"','+998903030303','Ichimliklar', 5200000, 2), ('Fitnes klub "Atlet"','+998908080808','Suv', 1200000, 2),
    ('Oshxona "Milliy taomlar"','+998901112233','Go''sht', 4300000, 1), ('Ofis (IT kompaniya)','+998904040404','Pechenye', 750000, 1),
    ('Restoran "Osh markazi"','+998901010101','Ziravorlar', 980000, 1), ('Maktab oshxonasi','+998902020202','Sut', 2700000, 0)
  ) AS v(name, phone, title, amount, back) LOOP
    s := crm_create_order(jsonb_build_object('title', c.title, 'amount', c.amount, 'contact', jsonb_build_object('name', c.name, 'phone', c.phone)));
    oid := (s->>'id')::uuid;
    PERFORM crm_update_order(jsonb_build_object('id', oid, 'version', 1, 'stage', 'won'));
    PERFORM crm_add_payment(jsonb_build_object('order_id', oid, 'amount', CASE WHEN c.back = 0 THEN c.amount / 2 ELSE c.amount END));
    UPDATE crm_orders SET closed_at = now() - c.back * interval '1 month' - interval '2 days',
                          created_at = now() - c.back * interval '1 month' - interval '9 days'
     WHERE tenant_id = t AND id = oid;
  END LOOP;

  -- 8. Ikkinchi filial: tovar ko'chirildi, 7 kunlik sotuvlar
  PERFORM set_config('app.user_id', owner::text, true);
  oid := (save_branch('{"name":"Chilonzor filiali","address":"Chilonzor, 9-kvartal"}')->>'id')::uuid;
  PERFORM transfer_stock(jsonb_build_object('to_branch', oid, 'items',
    (SELECT jsonb_agg(jsonb_build_object('product_id', x, 'qty', 15)) FROM unnest(pids[1:20]) x)));
  PERFORM set_config('app.branch_id', oid::text, true);
  FOR d IN REVERSE 6..0 LOOP
    FOR i IN 1..(4 + floor(random() * 5)::int) LOOP
      BEGIN
        s := create_sale(jsonb_build_object('payment_type', (ARRAY['naqd','karta','click_payme'])[1 + floor(random() * 3)::int],
          'items', jsonb_build_array(jsonb_build_object('product_id', pids[1 + floor(random() * 20)::int], 'qty', 1 + floor(random() * 2)::int))));
      EXCEPTION WHEN OTHERS THEN CONTINUE;
      END;
      ts := ((today - d) + time '10:00' + (random() * interval '10 hours')) AT TIME ZONE tz;
      IF d = 0 AND ts > now() THEN ts := now() - random() * interval '1 hour'; END IF;
      UPDATE sales SET created_at = ts WHERE tenant_id = t AND id = (s->>'id')::uuid;
    END LOOP;
    PERFORM refresh_daily_stats(t, today - d);
  END LOOP;
  PERFORM set_config('app.branch_id', '', true);

  RAISE NOTICE 'demo do''koni tayyor: kod "demo", egasi +998900000001 / PIN 1111';
END $demo$;
