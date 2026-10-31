-- Demo: yetkazib berish (038, kod "yetkazish"), telefon do'koni — IMEI va kafolat (039, kod "telefon"), transport (040, kod "transport").
-- Yetkazish: egasi +998900000131 / 1111, dispetcher (kassir) +998900000132 / 2222, kuryerlar +998900000133 / 3333, +998900000134 / 3333.
-- Telefon: egasi +998900000141 / 1111, kassir +998900000142 / 2222.
-- Transport: egasi +998900000151 / 1111, haydovchilar +998900000152 / 3333, +998900000153 / 3333.
DO $dwf$
DECLARE
  t uuid; owner uuid; desk uuid; c1 uuid; c2 uuid; d1 uuid; d2 uuid; r record; i int; o jsonb; z uuid[] := '{}'; p uuid; v uuid[] := '{}'; tr jsonb; cl jsonb;
  today date := (now() AT TIME ZONE 'Asia/Tashkent')::date;
BEGIN
  -- ---------------------------------------------------------------- yetkazib berish
  IF NOT EXISTS (SELECT 1 FROM tenants WHERE slug = 'yetkazish') THEN
    t := (admin_create_tenant(jsonb_build_object('slug','yetkazish','name','Demo yetkazib berish "Tez Yetkaz"','plan','pilot',
          'modules', jsonb_build_array('delivery','shop','staff','crm'), 'subscription_until', today + 90,
          'owner', jsonb_build_object('name','Suxrobbek','phone','+998900000131','pin_hash', current_setting('demo.h_owner'))))->>'tenant_id')::uuid;
    SELECT id INTO owner FROM users WHERE tenant_id = t AND phone = '+998900000131';
    PERFORM set_config('app.tenant_id', t::text, true), set_config('app.user_id', owner::text, true);
    desk := (create_user(jsonb_build_object('name','Nilufar (dispetcher)','phone','+998900000132','role','cashier','pin_hash', current_setting('demo.h_cashier')))->>'id')::uuid;
    c1 := (create_user(jsonb_build_object('name','Bobur (kuryer)','phone','+998900000133','role','courier','pin_hash', current_setting('demo.h_staff')))->>'id')::uuid;
    c2 := (create_user(jsonb_build_object('name','Jasur (kuryer)','phone','+998900000134','role','courier','pin_hash', current_setting('demo.h_staff')))->>'id')::uuid;
    FOR r IN SELECT * FROM (VALUES ('Chilonzor',20000,12000),('Yunusobod',25000,15000),('Mirzo Ulug''bek',25000,15000),('Sergeli',30000,18000)) AS x(n, fee, cf) LOOP
      z := z || (dl_zone_save(jsonb_build_object('name', r.n, 'fee', r.fee, 'courier_fee', r.cf))->>'id')::uuid;
    END LOOP;
    PERFORM set_config('app.user_id', desk::text, true);
    -- mijoz, telefon, manzil, hudud, tovar, to'lov, kuryer (0 — yo'q), holat, kun (bugundan)
    FOR r IN SELECT * FROM (VALUES
      ('Aziz Rahimov','+998901230001','Chilonzor 9-kvartal, 12-uy, 45-xonadon',1,350000,'naqd',1,'delivered',-1),
      ('Malika Tosheva','+998901230002','Yunusobod 4-mavze, 7-uy',2,180000,'oldindan',2,'delivered',-1),
      ('Sardor Qodirov','+998901230003','Sergeli 6, Yangi hayot ko''chasi 15',4,420000,'naqd',1,'returned',-1),
      ('Dilnoza Karimova','+998901230004','Chilonzor 19-kvartal, 3-uy',1,260000,'naqd',1,'delivered',0),
      ('Javohir Aliyev','+998901230005','Mirzo Ulug''bek, Buyuk Ipak yo''li 120',3,95000,'naqd',2,'delivered',0),
      ('Shahnoza Ergasheva','+998901230006','Yunusobod 11-mavze, 22-uy',2,540000,'naqd',2,'on_way',0),
      ('Otabek Sobirov','+998901230007','Chilonzor 1-kvartal, 8-uy',1,130000,'oldindan',1,'on_way',0),
      ('Kamola Yusupova','+998901230008','Mirzo Ulug''bek, Qorasuv 3',3,310000,'naqd',1,'assigned',0),
      ('Bekzod Nazarov','+998901230009','Sergeli 8, 41-uy',4,205000,'naqd',0,'new',0),
      ('Gulnora Hasanova','+998901230010','Yunusobod 7-mavze, 5-uy',2,720000,'naqd',0,'new',1)
    ) AS x(n, ph, addr, zi, amt, pm, ci, st, d) LOOP
      o := dl_order_create(jsonb_build_object('customer_name', r.n, 'phone', r.ph, 'address', r.addr, 'zone_id', z[r.zi], 'amount', r.amt, 'pay_mode', r.pm,
            'deliver_on', today + greatest(r.d, 0), 'courier_id', CASE r.ci WHEN 1 THEN c1 WHEN 2 THEN c2 END));
      IF r.st IN ('on_way', 'delivered', 'returned') THEN PERFORM dl_status(jsonb_build_object('id', o->>'id', 'status', 'on_way')); END IF;
      IF r.st = 'delivered' THEN PERFORM dl_status(jsonb_build_object('id', o->>'id', 'status', 'delivered')); END IF;
      IF r.st = 'returned' THEN PERFORM dl_status(jsonb_build_object('id', o->>'id', 'status', 'returned', 'reason', 'Mijoz telefonni olmadi')); END IF;
      IF r.d < 0 THEN
        UPDATE dl_orders SET deliver_on = today + r.d, created_at = created_at + make_interval(days => r.d), closed_at = closed_at + make_interval(days => r.d)
        WHERE tenant_id = t AND id = (o->>'id')::uuid;
      END IF;
    END LOOP;
    -- Kecha Bobur pulini topshirgan
    PERFORM dl_handover(jsonb_build_object('courier_id', c1, 'amount', 370000));
    UPDATE dl_handovers SET created_at = now() - interval '1 day' WHERE tenant_id = t;
    RAISE NOTICE 'yetkazish yaratildi: kod "yetkazish", egasi +998900000131 / 1111';
  END IF;

  -- ---------------------------------------------------------------- telefon do'koni (IMEI va kafolat)
  IF NOT EXISTS (SELECT 1 FROM tenants WHERE slug = 'telefon') THEN
    t := (admin_create_tenant(jsonb_build_object('slug','telefon','name','Demo telefon do''koni "Mobile Center"','plan','pilot',
          'modules', jsonb_build_array('shop','warranty','staff','crm','accounting'), 'subscription_until', today + 90,
          'owner', jsonb_build_object('name','Suxrobbek','phone','+998900000141','pin_hash', current_setting('demo.h_owner'))))->>'tenant_id')::uuid;
    SELECT id INTO owner FROM users WHERE tenant_id = t AND phone = '+998900000141';
    PERFORM set_config('app.tenant_id', t::text, true), set_config('app.user_id', owner::text, true);
    desk := (create_user(jsonb_build_object('name','Sherzod (kassir)','phone','+998900000142','role','cashier','pin_hash', current_setting('demo.h_cashier')))->>'id')::uuid;
    i := 0;
    -- kod, nomi, narx, tannarx, kafolat oy, IMEI soni
    FOR r IN SELECT * FROM (VALUES ('SM-A55','Samsung Galaxy A55 8/256',4890000,4200000,12,6),('SM-S24','Samsung Galaxy S24 8/256',9900000,8700000,12,4),
                                   ('IP-15','iPhone 15 128GB',11500000,10300000,12,4),('RN-13','Redmi Note 13 8/256',2990000,2500000,12,6),
                                   ('TV-55','Televizor Artel 55" UA55H3502',5400000,4600000,24,3)) AS x(code, n, sp, bp, wm, cnt) LOOP
      i := i + 1;
      p := (create_product(jsonb_build_object('code', r.code, 'name', r.n, 'category', CASE WHEN r.code = 'TV-55' THEN 'Maishiy texnika' ELSE 'Telefonlar' END,
            'sell_price', r.sp, 'buy_price', r.bp, 'initial_stock', r.cnt))->>'id')::uuid;
      PERFORM sn_receive(jsonb_build_object('product_id', p, 'warranty_months', r.wm, 'received_on', today - 40,
        'serials', (SELECT jsonb_agg(CASE WHEN r.code = 'TV-55' THEN 'ART55H' || lpad((1000 + i * 10 + g)::text, 6, '0') ELSE '35' || lpad((i * 1000000 + g * 7919)::text, 13, '0') END)
                    FROM generate_series(1, r.cnt) g)));
    END LOOP;
    PERFORM set_config('app.user_id', desk::text, true);
    -- Sotilganlar: har tovardan 1–2 tasi (biri ancha oldin, kafolati tugagan)
    FOR r IN SELECT * FROM (VALUES ('35' || lpad((1000000 + 7919)::text, 13, '0'), 'Rustam Aliyev', '+998901119901', 'karta', 3),
                                   ('35' || lpad((1000000 + 2 * 7919)::text, 13, '0'), 'Zarina Qosimova', '+998901119902', 'naqd', 20),
                                   ('35' || lpad((2000000 + 7919)::text, 13, '0'), 'Anvar Toshmatov', '+998901119903', 'click_payme', 10),
                                   ('35' || lpad((3000000 + 7919)::text, 13, '0'), 'Laylo Hamidova', '+998901119904', 'karta', 1),
                                   ('35' || lpad((4000000 + 7919)::text, 13, '0'), 'Bobur Yo''ldoshev', '+998901119905', 'naqd', 400),
                                   ('ART55H' || lpad((1000 + 50 + 1)::text, 6, '0'), 'Nodira Sattorova', '+998901119906', 'naqd', 30)) AS x(sn, n, ph, pay, ago) LOOP
      PERFORM sn_sell(jsonb_build_object('serials', jsonb_build_array(r.sn), 'payment_type', r.pay, 'customer', jsonb_build_object('name', r.n, 'phone', r.ph)));
      UPDATE sn_units SET sold_on = today - r.ago WHERE tenant_id = t AND serial = r.sn;
    END LOOP;
    -- Murojaatlar: kafolatda ta'mirda; kafolati tugagan — pullik ta'mir topshirilgan; televizor — qabul qilindi
    cl := wc_claim_create(jsonb_build_object('serial', '35' || lpad((1000000 + 2 * 7919)::text, 13, '0'), 'complaint', 'Zaryad olmaydi, port bo''shab qolgan'));
    PERFORM wc_status(jsonb_build_object('id', cl->>'id', 'status', 'in_repair', 'resolution', 'Servis markaziga yuborildi'));
    cl := wc_claim_create(jsonb_build_object('serial', '35' || lpad((4000000 + 7919)::text, 13, '0'), 'complaint', 'Ekran singan (tushib ketgan)'));
    PERFORM wc_status(jsonb_build_object('id', cl->>'id', 'status', 'closed', 'outcome', 'repaired', 'resolution', 'Ekran almashtirildi', 'cost', 650000, 'payment_type', 'naqd'));
    PERFORM wc_claim_create(jsonb_build_object('serial', 'ART55H' || lpad((1000 + 50 + 1)::text, 6, '0'), 'complaint', 'Tasvir yo''qoladi, ovoz bor'));
    RAISE NOTICE 'telefon yaratildi: kod "telefon", egasi +998900000141 / 1111';
  END IF;

  -- ---------------------------------------------------------------- transport
  IF NOT EXISTS (SELECT 1 FROM tenants WHERE slug = 'transport') THEN
    t := (admin_create_tenant(jsonb_build_object('slug','transport','name','Demo yuk tashish "Yo''l Trans"','plan','pilot',
          'modules', jsonb_build_array('fleet','staff','accounting'), 'subscription_until', today + 90,
          'owner', jsonb_build_object('name','Suxrobbek','phone','+998900000151','pin_hash', current_setting('demo.h_owner'))))->>'tenant_id')::uuid;
    SELECT id INTO owner FROM users WHERE tenant_id = t AND phone = '+998900000151';
    PERFORM set_config('app.tenant_id', t::text, true), set_config('app.user_id', owner::text, true);
    d1 := (create_user(jsonb_build_object('name','Akmal (haydovchi)','phone','+998900000152','role','driver','pin_hash', current_setting('demo.h_staff')))->>'id')::uuid;
    d2 := (create_user(jsonb_build_object('name','Farrux (haydovchi)','phone','+998900000153','role','driver','pin_hash', current_setting('demo.h_staff')))->>'id')::uuid;
    FOR r IN SELECT * FROM (VALUES ('01A777AA','Isuzu NPR','yuk',5,1),('01B345BA','MAN TGS','yuk',20,2),('10C120CA','Damas','yengil',0.5,0),('01D900DA','Hyundai County','avtobus',NULL,0)) AS x(pl, m, k, cap, di) LOOP
      v := v || (fl_vehicle_save(jsonb_build_object('plate', r.pl, 'model', r.m, 'kind', r.k, 'capacity', r.cap, 'driver_id', CASE r.di WHEN 1 THEN d1 WHEN 2 THEN d2 END))->>'id')::uuid;
    END LOOP;
    -- mashina, mijoz, qayerdan, qayerga, yuk, kun (bugundan), narx, km, holat, to'langan ulush
    FOR r IN SELECT * FROM (VALUES
      (1,'"Baraka Savdo" MChJ','Toshkent','Samarqand','Oziq-ovqat, 4 t',-25,3800000,310,'done',1.0),
      (2,'"Qurilish Invest" MChJ','Toshkent','Buxoro','Sement, 20 t',-22,9500000,580,'done',1.0),
      (1,'Olim Karimov','Toshkent','Chirchiq','Mebel',-18,900000,45,'done',1.0),
      (2,'"Agro Export" MChJ','Andijon','Toshkent','Meva, 18 t',-15,7200000,330,'done',0.5),
      (3,'"Tez Yetkaz"','Toshkent','Yangiyo''l','Posilkalar',-12,450000,35,'done',1.0),
      (1,'"Baraka Savdo" MChJ','Toshkent','Jizzax','Ichimliklar, 5 t',-8,3000000,200,'done',0.0),
      (4,'"Ziyo" o''quv markazi','Toshkent','Chimgan','Ekskursiya, 25 kishi',-5,2500000,95,'done',1.0),
      (2,'"Qurilish Invest" MChJ','Toshkent','Navoiy','Armatura, 20 t',-2,11000000,480,'done',0.3),
      (1,'"Agro Export" MChJ','Toshkent','Farg''ona','Qadoqlash materiali',0,4200000,NULL,'on_way',0.0),
      (2,'"Baraka Savdo" MChJ','Toshkent','Qarshi','Oziq-ovqat, 15 t',1,8500000,NULL,'planned',0.0),
      (3,'Dilshod Ergashev','Toshkent','Olmaliq','Uy jihozlari',2,600000,NULL,'planned',0.0)
    ) AS x(vi, cust, rf, rt, cargo, d, price, km, st, paid) LOOP
      tr := fl_trip_save(jsonb_build_object('vehicle_id', v[r.vi], 'customer_name', r.cust, 'route_from', r.rf, 'route_to', r.rt, 'cargo', r.cargo, 'trip_on', today + r.d, 'price', r.price));
      IF r.st IN ('on_way', 'done') THEN PERFORM fl_trip_status(jsonb_build_object('id', tr->>'id', 'status', 'on_way')); END IF;
      IF r.st = 'done' THEN PERFORM fl_trip_status(jsonb_build_object('id', tr->>'id', 'status', 'done', 'km', r.km)); END IF;
      IF r.st IN ('on_way', 'done') AND r.vi <> 3 THEN
        PERFORM fl_cost_add(jsonb_build_object('vehicle_id', v[r.vi], 'trip_id', tr->>'id', 'kind', 'yoqilgi', 'amount', round(coalesce(r.km, 150) * CASE r.vi WHEN 2 THEN 6500 ELSE 3200 END),
          'liters', round(coalesce(r.km, 150) * CASE r.vi WHEN 2 THEN 0.32 ELSE 0.16 END, 1), 'method', 'naqd', 'spent_on', today + r.d));
      END IF;
      IF r.paid > 0 THEN
        PERFORM fl_pay(jsonb_build_object('trip_id', tr->>'id', 'amount', round(r.price * r.paid), 'payment_type', CASE WHEN r.cust LIKE '"%' THEN 'otkazma' ELSE 'naqd' END,
          'paid_on', least(today, today + r.d + 2)));
      END IF;
    END LOOP;
    PERFORM fl_cost_add(jsonb_build_object('vehicle_id', v[2], 'kind', 'tamir', 'amount', 2400000, 'method', 'naqd', 'spent_on', today - 10, 'note', 'Tormoz kolodkalari, moy almashtirish'));
    PERFORM fl_cost_add(jsonb_build_object('vehicle_id', v[1], 'kind', 'jarima', 'amount', 375000, 'method', 'click_payme', 'spent_on', today - 6, 'note', 'Tezlik oshirilgan'));
    PERFORM fl_cost_add(jsonb_build_object('vehicle_id', v[4], 'kind', 'ehtiyot', 'amount', 1100000, 'method', 'karta', 'spent_on', today - 4, 'note', 'Akkumulyator'));
    RAISE NOTICE 'transport yaratildi: kod "transport", egasi +998900000151 / 1111';
  END IF;
END $dwf$;
