-- Demo: avtoyuvish (047, kod "moyka"), uy-joy shirkati (048, kod "tsj"), kir yuvish (049, kod "kiryuvish").
-- Moyka: egasi +998900000221 / 1111, kassir +998900000222 / 2222, yuvuvchilar (xodim) +998900000223, +998900000224.
-- TSJ: egasi +998900000231 / 1111. Kir yuvish: egasi +998900000241 / 1111, qabulchi (kassir) +998900000242 / 2222.
DO $chl$
DECLARE
  t uuid; owner uuid; desk uuid; w1 uuid; w2 uuid; r record; b uuid[] := '{}'; sv uuid[] := '{}'; o jsonb; i int; u uuid; pr uuid[] := '{}'; k int;
  today date := (now() AT TIME ZONE 'Asia/Tashkent')::date;
BEGIN
  -- ---------------------------------------------------------------- avtoyuvish
  IF NOT EXISTS (SELECT 1 FROM tenants WHERE slug = 'moyka') THEN
    t := (admin_create_tenant(jsonb_build_object('slug','moyka','name','Demo avtoyuvish "Toza Mashina"','plan','pilot',
          'modules', jsonb_build_array('carwash','shop','staff'), 'subscription_until', today + 90,
          'owner', jsonb_build_object('name','Suxrobbek','phone','+998900000221','pin_hash', current_setting('demo.h_owner'))))->>'tenant_id')::uuid;
    SELECT id INTO owner FROM users WHERE tenant_id = t AND phone = '+998900000221';
    PERFORM set_config('app.tenant_id', t::text, true), set_config('app.user_id', owner::text, true);
    desk := (create_user(jsonb_build_object('name','Sardor (kassir)','phone','+998900000222','role','cashier','pin_hash', current_setting('demo.h_cashier')))->>'id')::uuid;
    w1 := (create_user(jsonb_build_object('name','Ilhom (yuvuvchi)','phone','+998900000223','role','staff','pin_hash', current_setting('demo.h_staff')))->>'id')::uuid;
    w2 := (create_user(jsonb_build_object('name','Doniyor (yuvuvchi)','phone','+998900000224','role','staff','pin_hash', current_setting('demo.h_staff')))->>'id')::uuid;
    FOR i IN 1..3 LOOP b := b || (cw_box_save(jsonb_build_object('name', i || '-boks'))->>'id')::uuid; END LOOP;
    FOR r IN SELECT * FROM (VALUES ('Kuzov yuvish',35000,15),('Kompleks (kuzov + salon)',70000,40),('Salon kimyoviy tozalash',250000,120),
                                   ('Dvigatel yuvish',60000,30),('Polirovka',300000,180),('Gilamcha yuvish',15000,10)) AS x(n, p, d) LOOP
      sv := sv || (cw_service_save(jsonb_build_object('name', r.n, 'price', r.p, 'duration_min', r.d))->>'id')::uuid;
    END LOOP;
    PERFORM set_config('app.user_id', desk::text, true);
    -- Bugungi va o'tgan kunlar: 18 ta to'langan, 1 ta yuvilmoqda, 2 ta navbatda
    FOR r IN SELECT * FROM (VALUES
      ('01A123BC','Cobalt','Aziz','+998901270001',ARRAY[2],0),('01B456CD','Nexia 3','',NULL,ARRAY[1,6],0),('10C789DE','Malibu','Rustam','+998901270003',ARRAY[2,4],0),
      ('01D111EF','Spark','',NULL,ARRAY[1],0),('01E222FG','Tracker','Dilnoza','+998901270005',ARRAY[3],0),('01A123BC','Cobalt','Aziz','+998901270001',ARRAY[1],1),
      ('30F333GH','Gentra','',NULL,ARRAY[2],1),('01G444HI','Damas','',NULL,ARRAY[1,6],1),('01H555IJ','Captiva','Bekzod','+998901270009',ARRAY[5],2),
      ('01B456CD','Nexia 3','',NULL,ARRAY[2],2),('01I666JK','Onix','',NULL,ARRAY[1],3),('10C789DE','Malibu','Rustam','+998901270003',ARRAY[2],4),
      ('01J777KL','Lacetti','',NULL,ARRAY[2],5),('01A123BC','Cobalt','Aziz','+998901270001',ARRAY[2],6),('01K888LM','Matiz','',NULL,ARRAY[1],7),
      ('01L999MN','Equinox','Sanjar','+998901270016',ARRAY[2,3],8),('01M100NO','Kia K5','',NULL,ARRAY[2],9),('01B456CD','Nexia 3','',NULL,ARRAY[1],10)
    ) AS x(pl, m, own, ph, svc, ago) LOOP
      o := cw_order_create(jsonb_build_object('plate', r.pl, 'model', r.m, 'owner_name', r.own, 'phone', r.ph,
            'service_ids', (SELECT jsonb_agg(sv[x]) FROM unnest(r.svc) x), 'washer_id', CASE WHEN (r.ago + ascii(substr(r.pl, 3, 1))) % 2 = 0 THEN w1 ELSE w2 END, 'box_id', b[1 + length(r.m) % 3]));
      PERFORM cw_status(jsonb_build_object('id', o->>'id', 'status', 'done'));
      PERFORM cw_pay(jsonb_build_object('id', o->>'id', 'payment_type', CASE WHEN r.ago % 3 = 0 THEN 'karta' WHEN r.ago % 3 = 1 THEN 'naqd' ELSE 'click_payme' END));
      IF r.ago > 0 THEN
        UPDATE cw_orders SET created_at = created_at - make_interval(days => r.ago), started_at = started_at - make_interval(days => r.ago),
          done_at = done_at - make_interval(days => r.ago), paid_at = paid_at - make_interval(days => r.ago) WHERE tenant_id = t AND id = (o->>'id')::uuid;
      END IF;
    END LOOP;
    PERFORM cw_order_create(jsonb_build_object('plate', '01N200OP', 'model', 'Tahoe', 'service_ids', jsonb_build_array(sv[2], sv[4]), 'washer_id', w1, 'box_id', b[1]));
    PERFORM cw_order_create(jsonb_build_object('plate', '01O300PQ', 'model', 'Spark', 'service_ids', jsonb_build_array(sv[1])));
    PERFORM cw_order_create(jsonb_build_object('plate', '01A123BC', 'model', 'Cobalt', 'service_ids', jsonb_build_array(sv[2])));
    RAISE NOTICE 'moyka yaratildi: kod "moyka", egasi +998900000221 / 1111';
  END IF;

  -- ---------------------------------------------------------------- TSJ
  IF NOT EXISTS (SELECT 1 FROM tenants WHERE slug = 'tsj') THEN
    t := (admin_create_tenant(jsonb_build_object('slug','tsj','name','Demo uy-joy shirkati "Yunusobod-14"','plan','pilot',
          'modules', jsonb_build_array('hoa','staff','accounting'), 'subscription_until', today + 90,
          'owner', jsonb_build_object('name','Suxrobbek','phone','+998900000231','pin_hash', current_setting('demo.h_owner'))))->>'tenant_id')::uuid;
    SELECT id INTO owner FROM users WHERE tenant_id = t AND phone = '+998900000231';
    PERFORM set_config('app.tenant_id', t::text, true), set_config('app.user_id', owner::text, true);
    -- 3 podyezd × 5 qavat × 2 xonadon = 30 xonadon
    k := 0;
    FOR i IN 1..30 LOOP
      PERFORM hoa_unit_save(jsonb_build_object('number', i::text, 'entrance', 1 + (i - 1) / 10, 'floor', 1 + ((i - 1) % 10) / 2,
        'area_m2', (ARRAY[52.4, 68.0, 74.5, 86.2, 96.8])[1 + i % 5], 'residents', 1 + i % 5,
        'owner_name', (ARRAY['Aliyev','Karimova','Rahimov','Yusupova','Nazarov','Ergasheva','Sobirov','Hasanova','Qodirov','Tursunova'])[1 + i % 10] || ' ' ||
                      (ARRAY['A.','B.','D.','G.','M.','N.','O.','R.','S.','Z.'])[1 + (i * 3) % 10],
        'phone', '+9989012' || lpad((80000 + i)::text, 5, '0')));
    END LOOP;
    PERFORM hoa_tariff_save('{"name":"Ta''mirlash fondi","basis":"m2","rate":1500}');
    PERFORM hoa_tariff_save('{"name":"Podyezd tozalash","basis":"unit","rate":20000}');
    PERFORM hoa_tariff_save('{"name":"Chiqindi olib ketish","basis":"person","rate":6000}');
    PERFORM hoa_tariff_save('{"name":"Qorovul va lift","basis":"unit","rate":25000}');
    -- O'tgan 3 oy va shu oy hisoblangan; ko'pchilik to'lagan, 7 tasi qarzdor
    FOR i IN REVERSE 3..0 LOOP PERFORM hoa_generate((date_trunc('month', today) - make_interval(months => i))::date); END LOOP;
    FOR r IN SELECT id, number::int AS n, (hoa_balance(id)->>'charged')::bigint AS ch FROM hoa_units WHERE tenant_id = t LOOP
      PERFORM hoa_pay(jsonb_build_object('unit_id', r.id, 'payment_type', CASE WHEN r.n % 3 = 0 THEN 'click_payme' WHEN r.n % 3 = 1 THEN 'naqd' ELSE 'otkazma' END,
        'amount', CASE WHEN r.n % 4 = 0 THEN r.ch / 2 WHEN r.n IN (7, 19, 26) THEN r.ch / 4 ELSE r.ch END, 'paid_on', today - (r.n % 20)));
    END LOOP;
    FOR r IN SELECT * FROM (VALUES ('tozalash',1800000,'Farrosh oyligi'),('lift',1200000,'Lift texnik xizmati'),('elektr',650000,'Podyezd yoritish'),
                                   ('qorovul',2500000,'Qorovul oyligi'),('tamir',3200000,'2-podyezd tom ta''miri'),('suv',300000,'Hovli sug''orish')) AS x(k, a, n) LOOP
      PERFORM hoa_expense_add(jsonb_build_object('kind', r.k, 'amount', r.a, 'method', CASE WHEN r.k IN ('lift', 'elektr') THEN 'otkazma' ELSE 'naqd' END, 'note', r.n,
        'spent_on', today - length(r.n) % 25));
    END LOOP;
    RAISE NOTICE 'tsj yaratildi: kod "tsj", egasi +998900000231 / 1111';
  END IF;

  -- ---------------------------------------------------------------- kir yuvish
  IF NOT EXISTS (SELECT 1 FROM tenants WHERE slug = 'kiryuvish') THEN
    t := (admin_create_tenant(jsonb_build_object('slug','kiryuvish','name','Demo ximchistka "Oppoq"','plan','pilot',
          'modules', jsonb_build_array('laundry','staff','crm'), 'subscription_until', today + 90,
          'owner', jsonb_build_object('name','Suxrobbek','phone','+998900000241','pin_hash', current_setting('demo.h_owner'))))->>'tenant_id')::uuid;
    SELECT id INTO owner FROM users WHERE tenant_id = t AND phone = '+998900000241';
    PERFORM set_config('app.tenant_id', t::text, true), set_config('app.user_id', owner::text, true);
    desk := (create_user(jsonb_build_object('name','Nigora (qabul)','phone','+998900000242','role','cashier','pin_hash', current_setting('demo.h_cashier')))->>'id')::uuid;
    FOR r IN SELECT * FROM (VALUES ('Ko''ylak','dona',15000,1),('Shim','dona',18000,1),('Kostyum','dona',55000,2),('Palto','dona',70000,3),('Kurtka','dona',60000,2),
                                   ('Ko''rpa','dona',80000,3),('Parda','m2',12000,3),('Gilam','m2',15000,4),('Kir (yuvish + dazmol)','kg',12000,1)) AS x(n, un, p, d) LOOP
      pr := pr || (ld_price_save(jsonb_build_object('name', r.n, 'unit', r.un, 'price', r.p, 'days', r.d))->>'id')::uuid;
    END LOOP;
    PERFORM set_config('app.user_id', desk::text, true);
    -- mijoz, telefon, buyumlar [indeks, miqdor], oldindan to'lov ulushi, holat, necha kun oldin
    FOR r IN SELECT * FROM (VALUES
      ('Malika Tosheva','+998901280001','[[1,4],[2,2]]',1.0,'issued',6),('Anvar Rahimov','+998901280002','[[3,1]]',0.0,'issued',5),
      ('Gulnora Karimova','+998901280003','[[8,12.5]]',0.5,'ready',12),('Bekzod Nazarov','+998901280004','[[4,1],[5,1]]',0.0,'ready',4),
      ('Zarina Yusupova','+998901280005','[[6,2]]',0.5,'ready',2),('Otabek Sobirov','+998901280006','[[9,6.4]]',1.0,'washing',1),
      ('Dilnoza Ergasheva','+998901280007','[[7,9],[1,3]]',0.3,'washing',1),('Sardor Qodirov','+998901280008','[[8,18]]',0.0,'received',0),
      ('Kamola Hasanova','+998901280009','[[3,2],[2,2]]',0.5,'received',0),('Javohir Aliyev','+998901280010','[[5,1]]',0.0,'received',0)
    ) AS x(n, ph, items, pre, st, ago) LOOP
      o := ld_order_create(jsonb_build_object('customer_name', r.n, 'phone', r.ph,
            'lines', (SELECT jsonb_agg(jsonb_build_object('price_id', pr[(e->>0)::int], 'qty', (e->>1)::numeric)) FROM jsonb_array_elements(r.items::jsonb) e)));
      IF r.pre > 0 THEN PERFORM ld_pay(jsonb_build_object('order_id', o->>'id', 'amount', CASE WHEN r.pre >= 1 THEN (o->>'total')::bigint ELSE floor((o->>'total')::bigint * r.pre / 1000) * 1000 END, 'payment_type', 'naqd')); END IF;
      IF r.st IN ('washing', 'ready', 'issued') THEN PERFORM ld_status(jsonb_build_object('id', o->>'id', 'status', 'washing')); END IF;
      IF r.st IN ('ready', 'issued') THEN PERFORM ld_status(jsonb_build_object('id', o->>'id', 'status', 'ready')); END IF;
      IF r.st = 'issued' THEN
        IF ld_paid((o->>'id')::uuid) < (o->>'total')::bigint THEN PERFORM ld_pay(jsonb_build_object('order_id', o->>'id', 'payment_type', 'karta')); END IF;
        PERFORM ld_status(jsonb_build_object('id', o->>'id', 'status', 'issued'));
      END IF;
      IF r.ago > 0 THEN
        UPDATE ld_orders SET created_at = created_at - make_interval(days => r.ago), ready_on = ready_on - r.ago,
          ready_at = ready_at - make_interval(days => greatest(r.ago - 2, 0)), issued_at = issued_at - make_interval(days => greatest(r.ago - 3, 0))
        WHERE tenant_id = t AND id = (o->>'id')::uuid;
      END IF;
    END LOOP;
    RAISE NOTICE 'kiryuvish yaratildi: kod "kiryuvish", egasi +998900000241 / 1111';
  END IF;
END $chl$;
