-- Demo: mehmonxona (035, kod "mehmonxona"), klinika (036, kod "klinika"), ijara (037, kod "ijara").
-- Mehmonxona: egasi +998900000101 / 1111, qabul +998900000102 / 2222.
-- Klinika: egasi +998900000111 / 1111, qabulxona +998900000112 / 2222, shifokorlar +998900000113 / 3333, +998900000114 / 2222.
-- Ijara: egasi +998900000121 / 1111.
DO $hcr$
DECLARE
  t uuid; owner uuid; desk uuid; d1 uuid; d2 uuid; r record; i int; rid uuid; b uuid; p uuid; s1 uuid; s2 uuid; s3 uuid; a uuid; u uuid; rn uuid; l uuid;
  today date := (now() AT TIME ZONE 'Asia/Tashkent')::date;
  ids uuid[] := '{}';
BEGIN
  -- ---------------------------------------------------------------- mehmonxona
  IF NOT EXISTS (SELECT 1 FROM tenants WHERE slug = 'mehmonxona') THEN
    t := (admin_create_tenant(jsonb_build_object('slug','mehmonxona','name','Demo mehmonxona "Samarqand Darvoza"','plan','pilot',
          'modules', jsonb_build_array('hotel','shop','staff','accounting'), 'subscription_until', today + 90,
          'owner', jsonb_build_object('name','Suxrobbek','phone','+998900000101','pin_hash', current_setting('demo.h_owner'))))->>'tenant_id')::uuid;
    SELECT id INTO owner FROM users WHERE tenant_id = t AND phone = '+998900000101';
    PERFORM set_config('app.tenant_id', t::text, true), set_config('app.user_id', owner::text, true);
    desk := (create_user(jsonb_build_object('name','Dildora (qabul)','phone','+998900000102','role','receptionist','pin_hash', current_setting('demo.h_cashier')))->>'id')::uuid;
    FOR r IN SELECT * FROM (VALUES ('101','Standart',2,450000),('102','Standart',2,450000),('103','Standart',1,350000),('201','Lyuks',2,750000),
                                   ('202','Lyuks',2,750000),('203','Oilaviy',4,950000),('301','Prezident',2,1500000)) AS x(n, k, beds, price) LOOP
      ids := ids || (hb_room_save(jsonb_build_object('number', r.n, 'kind', r.k, 'beds', r.beds, 'price', r.price))->>'id')::uuid;
    END LOOP;
    PERFORM set_config('app.user_id', desk::text, true);
    -- mehmon, xona, kelish (bugundan), kechalar, holat, to'lov ulushi
    FOR r IN SELECT * FROM (VALUES ('John Miller',1,-2,4,'checked_in',1.0),('Aziza Karimova',2,0,2,'booked',0.5),('Li Wei',4,-1,3,'checked_in',0.0),
                                   ('Familiya Rahimovlar',6,2,5,'booked',0.3),('Anna Schmidt',5,-5,3,'checked_out',1.0),('Bekzod Tursunov',3,1,1,'booked',0.0),
                                   ('Mehmet Yilmaz',7,4,2,'booked',1.0),('Olga Petrova',1,3,3,'booked',0.0)) AS x(g, room, ci, n, st, paid) LOOP
      b := (hb_book(jsonb_build_object('room_id', ids[r.room], 'guest_name', r.g, 'check_in', today + r.ci, 'check_out', today + r.ci + r.n,
            'source', CASE WHEN r.room % 2 = 0 THEN 'booking' ELSE 'qongiroq' END))->>'id')::uuid;
      IF r.paid > 0 THEN PERFORM hb_pay(jsonb_build_object('booking_id', b, 'amount', round((SELECT total FROM hb_bookings WHERE id = b) * r.paid), 'payment_type', 'karta')); END IF;
      IF r.st IN ('checked_in', 'checked_out') THEN UPDATE hb_bookings SET status = r.st WHERE tenant_id = t AND id = b; END IF;
    END LOOP;
    UPDATE hb_rooms SET state = 'dirty' WHERE tenant_id = t AND id = ids[5];
    RAISE NOTICE 'mehmonxona yaratildi: kod "mehmonxona", egasi +998900000101 / 1111';
  END IF;

  -- ---------------------------------------------------------------- klinika
  IF NOT EXISTS (SELECT 1 FROM tenants WHERE slug = 'klinika') THEN
    t := (admin_create_tenant(jsonb_build_object('slug','klinika','name','Demo klinika "Shifo Med"','plan','pilot',
          'modules', jsonb_build_array('clinic','staff','crm','accounting'), 'subscription_until', today + 90,
          'owner', jsonb_build_object('name','Suxrobbek','phone','+998900000111','pin_hash', current_setting('demo.h_owner'))))->>'tenant_id')::uuid;
    SELECT id INTO owner FROM users WHERE tenant_id = t AND phone = '+998900000111';
    PERFORM set_config('app.tenant_id', t::text, true), set_config('app.user_id', owner::text, true);
    desk := (create_user(jsonb_build_object('name','Malika (qabulxona)','phone','+998900000112','role','receptionist','pin_hash', current_setting('demo.h_cashier')))->>'id')::uuid;
    d1 := (create_user(jsonb_build_object('name','Dr. Karimov Anvar (terapevt)','phone','+998900000113','role','doctor','pin_hash', current_setting('demo.h_staff')))->>'id')::uuid;
    d2 := (create_user(jsonb_build_object('name','Dr. Aliyeva Nodira (stomatolog)','phone','+998900000114','role','doctor','pin_hash', current_setting('demo.h_cashier')))->>'id')::uuid;
    s1 := (cl_service_save('{"name":"Terapevt ko''rigi","price":150000,"duration_min":30}')->>'id')::uuid;
    s2 := (cl_service_save('{"name":"Stomatolog ko''rigi","price":120000,"duration_min":30}')->>'id')::uuid;
    s3 := (cl_service_save('{"name":"Plomba qo''yish","price":350000,"duration_min":60}')->>'id')::uuid;
    PERFORM cl_service_save('{"name":"EKG","price":80000,"duration_min":15}');
    PERFORM set_config('app.user_id', desk::text, true);
    i := 0;
    FOR r IN SELECT * FROM (VALUES ('Gulnora Rahimova','+998901234501','1985-03-12','f','Penitsillinga allergiya'),('Sardor Aliyev','+998901234502','1990-07-01','m',''),
                                   ('Dilnoza Yusupova','+998901234503','2001-11-23','f',''),('Bahodir Nazarov','+998901234504','1962-02-14','m','Qandli diabet II'),
                                   ('Kamola Ergasheva','+998901234505','1995-05-30','f',''),('Otabek Sobirov','+998901234506','1978-09-09','m','')) AS x(n, ph, bd, g, note) LOOP
      i := i + 1;
      p := (cl_patient_save(jsonb_build_object('name', r.n, 'phone', r.ph, 'birth_date', r.bd, 'gender', r.g, 'note', r.note))->>'id')::uuid;
      -- O'tgan qabul (yozuv bilan) va bugungi navbat
      a := (cl_book(jsonb_build_object('patient_id', p, 'doctor_id', CASE WHEN i % 2 = 0 THEN d2 ELSE d1 END, 'service_id', CASE WHEN i % 2 = 0 THEN s2 ELSE s1 END,
            'start_at', ((today - 1)::timestamp + make_interval(hours => 9 + i)) AT TIME ZONE 'Asia/Tashkent'))->>'id')::uuid;
      UPDATE cl_appointments SET status = 'done', done_at = now() - interval '1 day',
        complaint = CASE WHEN i % 2 = 0 THEN 'Tish og''rig''i' ELSE 'Bosh og''rig''i, holsizlik' END,
        diagnosis = CASE WHEN i % 2 = 0 THEN 'Karies 36' ELSE 'Arterial gipertenziya I daraja' END,
        prescription = CASE WHEN i % 2 = 0 THEN 'Plomba qo''yish tavsiya etiladi' ELSE 'Bosim kundaligi, tuz kamaytirish, 2 haftadan keyin qayta ko''rik' END
      WHERE tenant_id = t AND id = a;
      PERFORM cl_pay(jsonb_build_object('appointment_id', a, 'payment_type', CASE WHEN i % 3 = 0 THEN 'naqd' ELSE 'karta' END));
      PERFORM cl_book(jsonb_build_object('patient_id', p, 'doctor_id', CASE WHEN i % 2 = 0 THEN d2 ELSE d1 END, 'service_id', CASE WHEN i % 2 = 0 THEN s3 ELSE s1 END,
            'start_at', (today::timestamp + make_interval(hours => 9 + i)) AT TIME ZONE 'Asia/Tashkent'));
    END LOOP;
    UPDATE cl_appointments SET status = 'arrived' WHERE tenant_id = t AND status = 'scheduled'
      AND id = (SELECT id FROM cl_appointments WHERE tenant_id = t AND status = 'scheduled' ORDER BY start_at LIMIT 1);
    RAISE NOTICE 'klinika yaratildi: kod "klinika", egasi +998900000111 / 1111';
  END IF;

  -- ---------------------------------------------------------------- ijara
  IF NOT EXISTS (SELECT 1 FROM tenants WHERE slug = 'ijara') THEN
    t := (admin_create_tenant(jsonb_build_object('slug','ijara','name','Demo savdo markazi "Bahor Plaza"','plan','pilot',
          'modules', jsonb_build_array('rental','staff','accounting'), 'subscription_until', today + 90,
          'owner', jsonb_build_object('name','Suxrobbek','phone','+998900000121','pin_hash', current_setting('demo.h_owner'))))->>'tenant_id')::uuid;
    SELECT id INTO owner FROM users WHERE tenant_id = t AND phone = '+998900000121';
    PERFORM set_config('app.tenant_id', t::text, true), set_config('app.user_id', owner::text, true);
    i := 0;
    FOR r IN SELECT * FROM (VALUES ('A-01','dokon',18,4500000,'"Mobile Shop" MChJ','+998901110101','305550001',6,0),
                                   ('A-02','dokon',22,5200000,'YaTT Karimov B.','+998901110102','',4,1),
                                   ('A-03','dokon',30,6800000,'"Zara Kids" do''koni','+998901110103','305550003',8,2),
                                   ('B-11','ofis',45,7500000,'"IT Park Soft" MChJ','+998901110104','305550004',3,0),
                                   ('B-12','ofis',38,6300000,'"Audit Plus" MChJ','+998901110105','305550005',5,1),
                                   ('C-01','ombor',120,9000000,'"Baraka Savdo" MChJ','+998901110106','305550006',10,0),
                                   ('A-04','dokon',20,4800000,NULL,NULL,NULL,0,0),('B-13','ofis',40,6600000,NULL,NULL,NULL,0,0)
    ) AS x(n, k, area, rent, renter, ph, inn, months, unpaid) LOOP
      u := (rt_unit_save(jsonb_build_object('name', r.n, 'kind', r.k, 'area', r.area, 'rent', r.rent))->>'id')::uuid;
      IF r.renter IS NOT NULL THEN
        rn := (rt_renter_save(jsonb_build_object('name', r.renter, 'phone', r.ph, 'inn', r.inn))->>'id')::uuid;
        l := (rt_lease_create(jsonb_build_object('unit_id', u, 'renter_id', rn, 'start_on', (date_trunc('month', today) - make_interval(months => r.months - 1))::date,
              'rent', r.rent, 'deposit', r.rent, 'due_day', 5))->>'id')::uuid;
        FOR i IN 0..r.months - 1 LOOP
          PERFORM rt_generate((date_trunc('month', today) - make_interval(months => i))::date);
        END LOOP;
        -- Har oy uchun alohida to'lov (shu oyning 3-sanasida, bugundan keyin emas)
        FOR i IN r.unpaid..r.months - 1 LOOP
          PERFORM rt_pay(jsonb_build_object('lease_id', l, 'amount', r.rent, 'payment_type', 'otkazma',
            'paid_on', least(today, (date_trunc('month', today) - make_interval(months => i))::date + 2), 'note', 'Bank o''tkazmasi'));
        END LOOP;
      END IF;
    END LOOP;
    RAISE NOTICE 'ijara yaratildi: kod "ijara", egasi +998900000121 / 1111';
  END IF;
END $hcr$;
