-- Demo: to'yxona (041, kod "toyxona"), turizm agentligi (042, kod "turizm"), texnik xizmat (043, kod "servis").
-- To'yxona: egasi +998900000161 / 1111. Turizm: egasi +998900000171 / 1111.
-- Servis: egasi +998900000181 / 1111, ustalar +998900000182 / 3333, +998900000183 / 3333.
DO $etm$
DECLARE
  t uuid; owner uuid; u1 uuid; u2 uuid; r record; h uuid[] := '{}'; m uuid[] := '{}'; b jsonb; tour uuid; cl uuid; ct jsonb; v record;
  today date := (now() AT TIME ZONE 'Asia/Tashkent')::date;
BEGIN
  -- ---------------------------------------------------------------- to'yxona
  IF NOT EXISTS (SELECT 1 FROM tenants WHERE slug = 'toyxona') THEN
    t := (admin_create_tenant(jsonb_build_object('slug','toyxona','name','Demo to''yxona "Oq Saroy"','plan','pilot',
          'modules', jsonb_build_array('events','staff','crm','accounting'), 'subscription_until', today + 90,
          'owner', jsonb_build_object('name','Suxrobbek','phone','+998900000161','pin_hash', current_setting('demo.h_owner'))))->>'tenant_id')::uuid;
    SELECT id INTO owner FROM users WHERE tenant_id = t AND phone = '+998900000161';
    PERFORM set_config('app.tenant_id', t::text, true), set_config('app.user_id', owner::text, true);
    FOR r IN SELECT * FROM (VALUES ('Katta zal',500,8000000),('Kichik zal',150,3000000),('VIP zal',60,2000000)) AS x(n, cap, pr) LOOP
      h := h || (ev_hall_save(jsonb_build_object('name', r.n, 'capacity', r.cap, 'price', r.pr))->>'id')::uuid;
    END LOOP;
    FOR r IN SELECT * FROM (VALUES ('Ekonom',150000,'Osh, 4 xil salat, non, choy'),('Standart',220000,'Osh, 6 xil salat, 2 issiq taom, meva, ichimliklar'),
                                   ('Lyuks',320000,'Osh, 8 xil salat, 3 issiq taom, shirinliklar, meva, ichimliklar, tort')) AS x(n, pr, it) LOOP
      m := m || (ev_menu_save(jsonb_build_object('name', r.n, 'price', r.pr, 'items', r.it))->>'id')::uuid;
    END LOOP;
    -- zal, kun (bugundan), smena, tur, buyurtmachi, telefon, mehmonlar, menyu, qo'shimcha, holat, to'langan ulush
    FOR r IN SELECT * FROM (VALUES
      (1, 3,'kechqurun','toy','Rahimovlar oilasi','+998901230101',420,2,5000000,'confirmed',0.3),
      (2, 3,'kunduzi','nahor','Karimov Anvar','+998901230102',140,1,0,'confirmed',0.5),
      (1, 6,'kechqurun','toy','Yusupovlar oilasi','+998901230103',480,3,8000000,'confirmed',0.2),
      (3, 8,'kechqurun','tugilgan_kun','Malika Tosheva','+998901230104',45,3,1500000,'reserved',0.0),
      (1,10,'kunduzi','nahor','Nazarovlar oilasi','+998901230105',350,1,0,'reserved',0.0),
      (1,13,'kechqurun','toy','Ergashevlar oilasi','+998901230106',450,2,6000000,'confirmed',0.4),
      (2,14,'kechqurun','korporativ','"Artel" MChJ','+998901230107',120,2,3000000,'confirmed',1.0),
      (1,20,'kechqurun','toy','Sobirovlar oilasi','+998901230108',400,2,5000000,'reserved',0.1),
      (2,24,'kechqurun','toy','Hasanovlar oilasi','+998901230109',150,1,2000000,'reserved',0.0),
      (1,27,'kechqurun','toy','Qodirovlar oilasi','+998901230110',500,3,10000000,'confirmed',0.3)
    ) AS x(hi, d, sh, k, n, ph, g, mi, ex, st, paid) LOOP
      b := ev_book(jsonb_build_object('hall_id', h[r.hi], 'event_on', today + r.d, 'shift', r.sh, 'kind', r.k, 'customer_name', r.n, 'phone', r.ph,
            'guests', r.g, 'menu_id', m[r.mi], 'extras', r.ex, 'extras_note', CASE WHEN r.ex > 0 THEN 'Karnay-surnay, bezak, foto-video' ELSE '' END));
      IF r.paid > 0 THEN PERFORM ev_pay(jsonb_build_object('booking_id', b->>'id', 'amount', round((b->>'total')::bigint * r.paid / 100000) * 100000, 'payment_type', 'naqd')); END IF;
      IF r.st = 'confirmed' THEN PERFORM ev_status(jsonb_build_object('id', b->>'id', 'status', 'confirmed')); END IF;
    END LOOP;
    -- O'tgan tadbirlar (o'tkazilgan): sanani orqaga suramiz
    FOR r IN SELECT * FROM (VALUES (1,-5,'Aliyevlar oilasi','+998901230111',380,2),(2,-12,'Tursunovlar oilasi','+998901230112',130,1)) AS x(hi, d, n, ph, g, mi) LOOP
      b := ev_book(jsonb_build_object('hall_id', h[r.hi], 'event_on', today, 'shift', 'kunduzi', 'customer_name', r.n, 'phone', r.ph, 'guests', r.g, 'menu_id', m[r.mi]));
      PERFORM ev_pay(jsonb_build_object('booking_id', b->>'id', 'payment_type', 'naqd'));
      PERFORM ev_status(jsonb_build_object('id', b->>'id', 'status', 'confirmed'));
      PERFORM ev_status(jsonb_build_object('id', b->>'id', 'status', 'done'));
      UPDATE ev_bookings SET event_on = today + r.d WHERE tenant_id = t AND id = (b->>'id')::uuid;
      UPDATE ev_payments SET paid_on = today + r.d WHERE tenant_id = t AND booking_id = (b->>'id')::uuid;
    END LOOP;
    RAISE NOTICE 'toyxona yaratildi: kod "toyxona", egasi +998900000161 / 1111';
  END IF;

  -- ---------------------------------------------------------------- turizm
  IF NOT EXISTS (SELECT 1 FROM tenants WHERE slug = 'turizm') THEN
    t := (admin_create_tenant(jsonb_build_object('slug','turizm','name','Demo turizm agentligi "Silk Road Travel"','plan','pilot',
          'modules', jsonb_build_array('travel','staff','crm','accounting'), 'subscription_until', today + 90,
          'owner', jsonb_build_object('name','Suxrobbek','phone','+998900000171','pin_hash', current_setting('demo.h_owner'))))->>'tenant_id')::uuid;
    SELECT id INTO owner FROM users WHERE tenant_id = t AND phone = '+998900000171';
    PERFORM set_config('app.tenant_id', t::text, true), set_config('app.user_id', owner::text, true);
    FOR r IN SELECT * FROM (VALUES
      ('Istanbul 5 kun','Turkiya',12,16,20,9500000,7600000,'Aviachipta, 4* mehmonxona, nonushta, transfer, Bosfor sayohati',14),
      ('Dubay 6 kun','BAA',20,25,15,13500000,11000000,'Aviachipta, 5* mehmonxona, nonushta, safari, transfer',9),
      ('Sharm al-Shayx 7 kun','Misr',30,36,25,11800000,9400000,'Aviachipta, 5* "hammasi kiritilgan", transfer',6),
      ('Umra 14 kun','Saudiya Arabistoni',45,58,40,24000000,19500000,'Aviachipta, Makka va Madinada mehmonxona, viza, ziyorat',22),
      ('Chimyon dam olish 2 kun','O''zbekiston',5,6,30,1200000,800000,'Transport, kottej, ovqat, ot sayri',18)
    ) AS x(n, dst, s, e, seats, pr, cost, inc, sold) LOOP
      tour := (tr_tour_save(jsonb_build_object('name', r.n, 'destination', r.dst, 'start_on', today + r.s, 'end_on', today + r.e, 'seats', r.seats, 'price', r.pr,
               'cost', r.cost, 'includes', r.inc))->>'id')::uuid;
      -- Turistlar: oilalar 1–4 kishi, sotilganigacha
      FOR v IN SELECT g, (ARRAY['Karimov','Aliyeva','Rahimov','Yusupova','Nazarov','Ergasheva','Sobirov','Hasanova','Qodirov','Tursunova'])[1 + g % 10] AS fam,
                      1 + (g * 7) % 4 AS persons FROM generate_series(1, 12) g LOOP
        EXIT WHEN tr_sold(tour) + v.persons > r.sold;
        b := tr_book(jsonb_build_object('tour_id', tour, 'customer_name', v.fam || ' (' || v.persons || ' kishi)', 'phone', '+9989012' || lpad((r.seats * 100 + v.g)::text, 5, '0'),
              'passport', 'A' || chr(65 + v.g % 26) || lpad((1234560 + v.g * 37 + r.seats)::text, 7, '0'), 'persons', v.persons));
        IF v.g % 3 <> 0 THEN PERFORM tr_pay(jsonb_build_object('booking_id', b->>'id', 'amount', CASE WHEN v.g % 3 = 1 THEN (b->>'total')::bigint ELSE (b->>'total')::bigint / 2 END,
          'payment_type', CASE WHEN v.g % 2 = 0 THEN 'karta' ELSE 'naqd' END)); END IF;
      END LOOP;
    END LOOP;
    RAISE NOTICE 'turizm yaratildi: kod "turizm", egasi +998900000171 / 1111';
  END IF;

  -- ---------------------------------------------------------------- texnik xizmat
  IF NOT EXISTS (SELECT 1 FROM tenants WHERE slug = 'servis') THEN
    t := (admin_create_tenant(jsonb_build_object('slug','servis','name','Demo servis "Sovuq Havo"','plan','pilot',
          'modules', jsonb_build_array('maintenance','shop','staff','crm'), 'subscription_until', today + 90,
          'owner', jsonb_build_object('name','Suxrobbek','phone','+998900000181','pin_hash', current_setting('demo.h_owner'))))->>'tenant_id')::uuid;
    SELECT id INTO owner FROM users WHERE tenant_id = t AND phone = '+998900000181';
    PERFORM set_config('app.tenant_id', t::text, true), set_config('app.user_id', owner::text, true);
    u1 := (create_user(jsonb_build_object('name','Rustam (usta)','phone','+998900000182','role','technician','pin_hash', current_setting('demo.h_staff')))->>'id')::uuid;
    u2 := (create_user(jsonb_build_object('name','Jamshid (usta)','phone','+998900000183','role','technician','pin_hash', current_setting('demo.h_staff')))->>'id')::uuid;
    -- mijoz, telefon, manzil, obyekt, har necha oy, narx, necha oy oldin boshlangan, usta
    FOR r IN SELECT * FROM (VALUES
      ('"Navro''z" restorani','+998901240001','Chilonzor 5, Bunyodkor ko''chasi','Konditsioner 8 dona',3,800000,7,1),
      ('"Bahor" biznes markazi','+998901240002','Yunusobod, Amir Temur 107','Lift 2 dona',1,1500000,5,2),
      ('"Shifo" klinikasi','+998901240003','Mirzo Ulug''bek, Mustaqillik 59','Konditsioner 12 dona, ventilyatsiya',2,1200000,4,1),
      ('"Grand" mehmonxonasi','+998901240004','Shayxontohur, Navoiy 30','Qozonxona va issiq suv tizimi',6,2500000,6,2),
      ('Karimov Anvar (uy)','+998901240005','Sergeli 7, 23-uy','Konditsioner 3 dona',6,350000,8,1),
      ('"Mega Planet" savdo markazi','+998901240006','Yunusobod, Ahmad Donish 5','Generator va UPS',1,900000,3,2)
    ) AS x(n, ph, addr, obj, every, fee, ago, ti) LOOP
      cl := (mt_client_save(jsonb_build_object('name', r.n, 'phone', r.ph, 'address', r.addr))->>'id')::uuid;
      ct := mt_contract_create(jsonb_build_object('client_id', cl, 'object', r.obj, 'every_months', r.every, 'fee', r.fee,
            'start_on', (today - make_interval(months => r.ago))::date + 3, 'technician_id', CASE r.ti WHEN 1 THEN u1 ELSE u2 END));
      -- O'tgan tashriflar bajarilgan (eng oxirgisidan bittasi o'tib ketgan holda qoladi)
      FOR v IN SELECT id, planned_on, row_number() OVER (ORDER BY planned_on DESC) AS rn FROM mt_visits
               WHERE tenant_id = t AND contract_id = (ct->>'id')::uuid AND planned_on < today ORDER BY planned_on LOOP
        CONTINUE WHEN v.rn = 1 AND r.every = 1 AND r.ti = 2;
        PERFORM set_config('app.user_id', (CASE r.ti WHEN 1 THEN u1 ELSE u2 END)::text, true);
        PERFORM mt_visit_status(jsonb_build_object('id', v.id, 'status', 'done',
          'report', CASE WHEN r.obj LIKE 'Konditsioner%' THEN 'Filtrlar tozalandi, freon bosimi tekshirildi' WHEN r.obj LIKE 'Lift%' THEN 'Arqonlar va tormoz tekshirildi, moylandi'
                         WHEN r.obj LIKE 'Qozon%' THEN 'Gorelka sozlandi, bosim tekshirildi' ELSE 'Akkumulyatorlar va yoqilg''i tekshirildi' END));
        UPDATE mt_visits SET done_on = v.planned_on WHERE tenant_id = t AND id = v.id;
        PERFORM set_config('app.user_id', owner::text, true);
      END LOOP;
      -- To'lovlar: bittasidan tashqari qarzi yopilgan, qolganlarda bitta tashrif qarz
      IF (mt_balance((ct->>'id')::uuid)->>'charged')::bigint > r.fee THEN
        PERFORM mt_pay(jsonb_build_object('contract_id', ct->>'id', 'amount', (mt_balance((ct->>'id')::uuid)->>'charged')::bigint - CASE WHEN r.every <= 2 THEN r.fee ELSE 0 END,
          'payment_type', 'otkazma', 'paid_on', today - 5));
      END IF;
    END LOOP;
    RAISE NOTICE 'servis yaratildi: kod "servis", egasi +998900000181 / 1111';
  END IF;
END $etm$;
