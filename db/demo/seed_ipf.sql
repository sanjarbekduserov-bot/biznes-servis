-- Demo: muddatli to'lov (044, kod "muddatli"), lombard (045, kod "lombard"), fermer xo'jaligi (046, kod "fermer").
-- Muddatli: egasi +998900000191 / 1111, kassir +998900000192 / 2222. Lombard: egasi +998900000201 / 1111. Fermer: egasi +998900000211 / 1111.
DO $ipf$
DECLARE
  t uuid; owner uuid; r record; p uuid; c jsonb; l jsonb; f uuid; s uuid; i int; paidm int;
  today date := (now() AT TIME ZONE 'Asia/Tashkent')::date;
BEGIN
  -- ---------------------------------------------------------------- muddatli to'lov (maishiy texnika do'koni)
  IF NOT EXISTS (SELECT 1 FROM tenants WHERE slug = 'muddatli') THEN
    t := (admin_create_tenant(jsonb_build_object('slug','muddatli','name','Demo maishiy texnika "Texno Nasiya"','plan','pilot',
          'modules', jsonb_build_array('shop','installment','staff','crm','accounting'), 'subscription_until', today + 90,
          'owner', jsonb_build_object('name','Suxrobbek','phone','+998900000191','pin_hash', current_setting('demo.h_owner'))))->>'tenant_id')::uuid;
    SELECT id INTO owner FROM users WHERE tenant_id = t AND phone = '+998900000191';
    PERFORM set_config('app.tenant_id', t::text, true), set_config('app.user_id', owner::text, true);
    PERFORM create_user(jsonb_build_object('name','Shahzod (kassir)','phone','+998900000192','role','cashier','pin_hash', current_setting('demo.h_cashier')));
    FOR r IN SELECT * FROM (VALUES ('MZ-01','Muzlatkich Artel HD 455',6200000,5000000,8),('KM-01','Kir yuvish mashinasi Samsung 7 kg',4900000,3900000,6),
                                   ('TV-01','Televizor Samsung 55" Smart',7800000,6400000,5),('KD-01','Konditsioner Midea 12',5600000,4500000,6),
                                   ('TL-01','iPhone 15 128GB',12500000,11000000,4),('PS-01','Gaz plita Artel',3200000,2500000,6)) AS x(code, n, sp, bp, st) LOOP
      PERFORM create_product(jsonb_build_object('code', r.code, 'name', r.n, 'category', 'Maishiy texnika', 'sell_price', r.sp, 'buy_price', r.bp, 'initial_stock', r.st));
    END LOOP;
    -- mijoz, telefon, tovar kodi, ustama %, boshlang'ich, oylar, necha kun oldin, to'langan oyliklar
    FOR r IN SELECT * FROM (VALUES
      ('Rahimov Anvar','+998901250001','MZ-01',25,1500000,6,1,0,'Akasi Rahimov Bahodir','+998901250101'),
      ('Karimova Dilnoza','+998901250002','KM-01',20,1000000,6,1,0,'',NULL),
      ('Yusupov Sardor','+998901250003','TV-01',30,2000000,12,1,0,'Otasi Yusupov Akmal','+998901250103'),
      ('Nazarova Malika','+998901250004','KD-01',20,0,4,1,0,'',NULL),
      ('Ergashev Javohir','+998901250005','TL-01',35,3000000,12,1,0,'Do''sti Aliyev Bekzod','+998901250105'),
      ('Sobirova Kamola','+998901250006','PS-01',15,500000,3,1,0,'',NULL),
      ('Hasanov Otabek','+998901250007','MZ-01',25,1000000,6,1,0,'',NULL),
      ('Qodirov Bobur','+998901250008','KM-01',20,800000,6,1,0,'',NULL)
    ) AS x(n, ph, code, mk, dp, m, ago, paidm, g, gph) LOOP
      SELECT id INTO p FROM products WHERE tenant_id = t AND code = r.code;
      c := in_create(jsonb_build_object('customer_name', r.n, 'phone', r.ph, 'passport', 'A' || chr(65 + length(r.n) % 26) || lpad((3000000 + length(r.ph) * 1000 + ascii(r.n))::text, 7, '0'),
            'product_id', p, 'markup_pct', r.mk, 'down_payment', r.dp, 'months', r.m, 'payment_type', 'naqd', 'guarantor', r.g, 'guarantor_phone', r.gph,
            'address', 'Toshkent sh.'));
    END LOOP;
    -- Tarix: shartnomalarni orqaga suramiz (har xil oylar oldin) va oyliklarning bir qismi to'langan
    i := 0;
    FOR r IN SELECT id, months, monthly, down_payment FROM in_contracts WHERE tenant_id = t ORDER BY number LOOP
      i := i + 1;
      UPDATE in_contracts SET start_on = (today - make_interval(months => least(i, r.months)))::date - 3 WHERE tenant_id = t AND id = r.id;
      UPDATE in_schedule SET due_on = (SELECT start_on FROM in_contracts WHERE tenant_id = t AND id = r.id) + make_interval(months => n::int) WHERE tenant_id = t AND contract_id = r.id;
      UPDATE in_payments SET paid_on = (SELECT start_on FROM in_contracts WHERE tenant_id = t AND id = r.id) WHERE tenant_id = t AND contract_id = r.id;
      -- har 3-dan biri kechikadi (bitta oylik to'lanmagan), qolganlari vaqtida
      paidm := least(i, r.months) - (i % 3 = 0)::int;
      IF paidm > 0 THEN
        PERFORM in_pay(jsonb_build_object('contract_id', r.id, 'amount', least(CASE WHEN paidm >= r.months THEN 1000000000000 ELSE r.monthly * paidm END,
          (in_balance(r.id)->>'debt')::bigint), 'payment_type', CASE WHEN i % 2 = 0 THEN 'karta' ELSE 'naqd' END, 'paid_on', today - 2));
      END IF;
    END LOOP;
    RAISE NOTICE 'muddatli yaratildi: kod "muddatli", egasi +998900000191 / 1111';
  END IF;

  -- ---------------------------------------------------------------- lombard
  IF NOT EXISTS (SELECT 1 FROM tenants WHERE slug = 'lombard') THEN
    t := (admin_create_tenant(jsonb_build_object('slug','lombard','name','Demo lombard "Oltin Kafolat"','plan','pilot',
          'modules', jsonb_build_array('pawn','staff','accounting'), 'subscription_until', today + 90,
          'owner', jsonb_build_object('name','Suxrobbek','phone','+998900000201','pin_hash', current_setting('demo.h_owner'))))->>'tenant_id')::uuid;
    SELECT id INTO owner FROM users WHERE tenant_id = t AND phone = '+998900000201';
    PERFORM set_config('app.tenant_id', t::text, true), set_config('app.user_id', owner::text, true);
    -- mijoz, telefon, buyum, turi, g, baho, qarz, foiz, necha kun oldin, holat
    FOR r IN SELECT * FROM (VALUES
      ('Aliyeva Gulnora','+998901260001','Oltin zirak 585, juft','oltin',6.8,9500000,7500000,5.0,12,'active'),
      ('Karimov Sherzod','+998901260002','Oltin zanjir 585','oltin',15.2,21000000,17000000,4.5,25,'active'),
      ('Tursunova Zarina','+998901260003','Oltin uzuk 750, olmosli','oltin',4.1,8000000,6000000,5.0,38,'active'),
      ('Rahimov Olim','+998901260004','iPhone 14 Pro 256GB','telefon',NULL,7000000,5000000,8.0,20,'active'),
      ('Nazarov Bekzod','+998901260005','Noutbuk MacBook Air M2','texnika',NULL,9000000,6500000,7.0,45,'active'),
      ('Yo''ldosheva Nodira','+998901260006','Oltin bilaguzuk 585','oltin',12.5,17000000,13000000,4.5,8,'active'),
      ('Sobirov Jasur','+998901260007','Samsung Galaxy S23','telefon',NULL,5000000,3500000,8.0,50,'forfeited'),
      ('Hasanova Laylo','+998901260008','Oltin uzuk 585','oltin',3.2,4500000,3500000,5.0,30,'redeemed')
    ) AS x(n, ph, item, cat, w, appr, amt, rate, ago, st) LOOP
      l := pw_issue(jsonb_build_object('customer_name', r.n, 'phone', r.ph, 'passport', 'A' || chr(66 + length(r.n) % 24) || lpad((4100000 + ascii(r.n) * 37 + length(r.ph))::text, 7, '0'),
            'item', r.item, 'category', r.cat, 'weight_g', r.w, 'appraised', r.appr, 'amount', r.amt, 'rate_pct', r.rate, 'term_days', 30));
      UPDATE pw_loans SET issued_on = today - r.ago, interest_from = today - r.ago WHERE tenant_id = t AND id = (l->>'id')::uuid;
      IF r.st = 'redeemed' THEN PERFORM pw_pay(jsonb_build_object('loan_id', l->>'id', 'kind', 'qaytarish', 'payment_type', 'naqd')); END IF;
      IF r.st = 'forfeited' THEN PERFORM pw_forfeit((l->>'id')::uuid); END IF;
    END LOOP;
    -- Bittasi foizini to'lab muddatini uzaytirgan
    PERFORM pw_pay(jsonb_build_object('loan_id', (SELECT id FROM pw_loans WHERE tenant_id = t AND customer_name = 'Karimov Sherzod'), 'kind', 'foiz', 'payment_type', 'karta'));
    RAISE NOTICE 'lombard yaratildi: kod "lombard", egasi +998900000201 / 1111';
  END IF;

  -- ---------------------------------------------------------------- fermer
  IF NOT EXISTS (SELECT 1 FROM tenants WHERE slug = 'fermer') THEN
    t := (admin_create_tenant(jsonb_build_object('slug','fermer','name','Demo fermer xo''jaligi "Zarafshon Agro"','plan','pilot',
          'modules', jsonb_build_array('farm','staff','accounting'), 'subscription_until', today + 90,
          'owner', jsonb_build_object('name','Suxrobbek','phone','+998900000211','pin_hash', current_setting('demo.h_owner'))))->>'tenant_id')::uuid;
    SELECT id INTO owner FROM users WHERE tenant_id = t AND phone = '+998900000211';
    PERFORM set_config('app.tenant_id', t::text, true), set_config('app.user_id', owner::text, true);
    -- dala, ga, ekin, hosil kg, sotilgan ulush, 1 kg narxi, xaridor
    FOR r IN SELECT * FROM (VALUES
      ('1-dala',25,'Paxta',87500,0.9,9200,'"Zarafshon Tekstil" klasteri'),
      ('2-dala',18,'Bug''doy',108000,0.7,3100,'"Don Mahsulotlari" AJ'),
      ('Bog''',4.5,'Olma',54000,0.6,6500,'"Fresh Export" MChJ'),
      ('Issiqxona',0.8,'Pomidor',36000,0.8,8000,'Bozor ulgurji'),
      ('3-dala',12,'Kartoshka',0,0,0,'')
    ) AS x(fn, ha, crop, hk, sold, price, buyer) LOOP
      f := (fm_field_save(jsonb_build_object('name', r.fn, 'area_ha', r.ha, 'location', 'Samarqand viloyati, Pastdarg''om tumani'))->>'id')::uuid;
      s := (fm_season_create(jsonb_build_object('field_id', f, 'crop', r.crop, 'year', extract(year FROM today)::int, 'sown_on', today - 150))->>'id')::uuid;
      -- xarajatlar gektariga
      PERFORM fm_cost_add(jsonb_build_object('season_id', s, 'kind', 'urug', 'amount', round(r.ha * 2500000), 'method', 'naqd', 'spent_on', today - 25));
      PERFORM fm_cost_add(jsonb_build_object('season_id', s, 'kind', 'ogit', 'amount', round(r.ha * 6000000), 'qty', round(r.ha * 300), 'unit', 'kg', 'method', 'otkazma', 'spent_on', today - 20));
      PERFORM fm_cost_add(jsonb_build_object('season_id', s, 'kind', 'yoqilgi', 'amount', round(r.ha * 4000000), 'qty', round(r.ha * 60), 'unit', 'l', 'method', 'naqd', 'spent_on', today - 15));
      PERFORM fm_cost_add(jsonb_build_object('season_id', s, 'kind', 'ish_haqi', 'amount', round(r.ha * 7000000), 'method', 'naqd', 'spent_on', today - 10, 'note', 'Mavsumiy ishchilar'));
      PERFORM fm_cost_add(jsonb_build_object('season_id', s, 'kind', 'suv', 'amount', round(r.ha * 1500000), 'method', 'otkazma', 'spent_on', today - 8));
      IF r.hk > 0 THEN
        PERFORM fm_harvest_add(jsonb_build_object('season_id', s, 'qty_kg', round(r.hk * 0.6), 'harvested_on', today - 12));
        PERFORM fm_harvest_add(jsonb_build_object('season_id', s, 'qty_kg', r.hk - round(r.hk * 0.6), 'harvested_on', today - 5));
        PERFORM fm_sell(jsonb_build_object('season_id', s, 'buyer', r.buyer, 'qty_kg', round(r.hk * r.sold), 'price', r.price, 'payment_type', 'otkazma', 'sold_on', today - 3));
      END IF;
    END LOOP;
    RAISE NOTICE 'fermer yaratildi: kod "fermer", egasi +998900000211 / 1111';
  END IF;
END $ipf$;
