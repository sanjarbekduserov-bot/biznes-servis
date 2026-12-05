-- Namunaviy o'quv markazi (020): 2 o'qituvchi, 4 guruh, 14 o'quvchi (chegirmalar bilan), o'tgan oydan beri hisob,
-- to'lovlar (to'liq, qisman, to'lamaganlar — qarzdorlar), oxirgi 2 haftalik davomat.
-- Bir marta ishlaydi: "oquv" bo'lsa hech narsa qilmaydi.
-- Kirish: kod "oquv"; egasi +998900000061 / 1111, o'qituvchilar +998900000062 / 2222 va +998900000063 / 3333,
-- administrator (kassir) +998900000064 / 2222.
DO $ed$
DECLARE
  t uuid; owner uuid; t1 uuid; t2 uuid; adm uuid;
  today date := (now() AT TIME ZONE 'Asia/Tashkent')::date;
  prev date := (date_trunc('month', (now() AT TIME ZONE 'Asia/Tashkent')::date) - interval '1 month')::date;
  g jsonb := '{}'::jsonb; sid uuid; r record; d date; i int := 0;
BEGIN
  IF EXISTS (SELECT 1 FROM tenants WHERE slug = 'oquv') THEN
    RAISE NOTICE 'oquv allaqachon bor — o''tkazib yuborildi';
    RETURN;
  END IF;
  t := (admin_create_tenant(jsonb_build_object('slug','oquv','name','Demo o''quv markazi','plan','pilot',
        'modules', jsonb_build_array('shop','education','staff'), 'subscription_until', today + 90,
        'owner', jsonb_build_object('name','Suxrobbek','phone','+998900000061','pin_hash', current_setting('demo.h_owner'))))->>'tenant_id')::uuid;
  SELECT id INTO owner FROM users WHERE tenant_id = t AND phone = '+998900000061';
  PERFORM set_config('app.tenant_id', t::text, true), set_config('app.user_id', owner::text, true);
  t1 := (create_user(jsonb_build_object('name','Nilufar Karimova','phone','+998900000062','role','teacher','pin_hash', current_setting('demo.h_cashier')))->>'id')::uuid;
  t2 := (create_user(jsonb_build_object('name','Jasur Toshmatov','phone','+998900000063','role','teacher','pin_hash', current_setting('demo.h_staff')))->>'id')::uuid;
  adm := (create_user(jsonb_build_object('name','Dilnoza (administrator)','phone','+998900000064','role','cashier','pin_hash', current_setting('demo.h_cashier')))->>'id')::uuid;

  -- Guruhlar: kalit, nomi, fan, o'qituvchi, narx, kunlar, vaqt, xona
  FOR r IN SELECT * FROM (VALUES
    ('en','Ingliz tili A1','Ingliz tili',t1,400000,'[1,3,5]','14:00','1-xona'),
    ('ie','IELTS 6.5','Ingliz tili',t1,600000,'[2,4,6]','16:00','1-xona'),
    ('ma','Matematika (abituriyent)','Matematika',t2,350000,'[1,3,5]','10:00','2-xona'),
    ('ru','Rus tili','Rus tili',t2,300000,'[2,4]','15:00','2-xona')
  ) AS x(k, name, subj, tch, fee, days, tm, room) LOOP
    g := g || jsonb_build_object(r.k, edu_group_save(jsonb_build_object('name', r.name, 'subject', r.subj, 'teacher_id', r.tch,
      'fee', r.fee, 'days', r.days::jsonb, 'start_time', r.tm, 'room', r.room))->>'id');
  END LOOP;

  -- O'quvchilar: ism, telefon, ota-ona, guruh(lar), chegirma, o'tgan oydan (true) yoki shu oydan, to'lov holati
  -- pay: full — hammasi to'langan, part — yarmi, none — to'lamagan
  FOR r IN SELECT * FROM (VALUES
    ('Aziz Rahimov','+998901234501','Rahimova Gulchehra','+998901234601','en',0,true,'full'),
    ('Madina Yusupova','+998901234502','Yusupov Botir','+998901234602','en',0,true,'part'),
    ('Sardor Aliyev','+998901234503','Aliyeva Nodira','+998901234603','en',20,true,'full'),
    ('Kamola Ergasheva','+998901234504','Ergashev Anvar','+998901234604','en',0,false,'none'),
    ('Javohir Qodirov','+998901234505','Qodirova Saida','+998901234605','ie',0,true,'none'),
    ('Shahzoda Murodova','+998901234506','Murodov Ilhom','+998901234606','ie',10,true,'full'),
    ('Bekzod Nazarov','+998901234507','Nazarova Lola','+998901234607','ie',0,false,'full'),
    ('Diyora Sobirova','+998901234508','Sobirov Rustam','+998901234608','ma',0,true,'full'),
    ('Otabek Xolmatov','+998901234509','Xolmatova Feruza','+998901234609','ma',50,true,'part'),
    ('Malika Tursunova','+998901234510','Tursunov Akmal','+998901234610','ma',0,true,'none'),
    ('Ulug''bek Saidov','+998901234511','Saidova Mohira','+998901234611','ma',0,false,'full'),
    ('Zarina Hamidova','+998901234512','Hamidov Sherzod','+998901234612','ru',0,true,'full'),
    ('Islom Karimov','+998901234513','Karimova Dilbar','+998901234613','ru',0,false,'none'),
    ('Nigora Abdullayeva','+998901234514','Abdullayev Komil','+998901234614','en',0,true,'full')
  ) AS x(name, phone, parent, phone_p, grp, disc, old, pay) LOOP
    i := i + 1;
    sid := (edu_student_save(jsonb_build_object('name', r.name, 'phone', r.phone, 'parent_name', r.parent, 'parent_phone', r.phone_p))->>'id')::uuid;
    PERFORM edu_enroll(jsonb_build_object('group_id', g->>r.grp, 'student_id', sid, 'discount_pct', r.disc,
      'joined_on', CASE WHEN r.old THEN prev + (i % 10) ELSE date_trunc('month', today)::date END));
    -- Nigora ikkinchi guruhda ham (IELTS)
    IF r.name LIKE 'Nigora%' THEN PERFORM edu_enroll(jsonb_build_object('group_id', g->>'ie', 'student_id', sid, 'joined_on', prev)); END IF;
    IF r.pay <> 'none' THEN
      PERFORM set_config('app.user_id', adm::text, true);
      IF r.old THEN
        PERFORM edu_payment_create(jsonb_build_object('student_id', sid, 'group_id', g->>r.grp, 'month', prev, 'payment_type', 'naqd',
          'amount', (SELECT round(fee * (100 - r.disc) / 100.0) FROM edu_groups WHERE id = (g->>r.grp)::uuid)));
      END IF;
      PERFORM edu_payment_create(jsonb_build_object('student_id', sid, 'group_id', g->>r.grp, 'month', today, 'payment_type', CASE WHEN i % 2 = 0 THEN 'karta' ELSE 'click_payme' END,
        'amount', (SELECT round(fee * (100 - r.disc) / 100.0 / CASE WHEN r.pay = 'part' THEN 2 ELSE 1 END) FROM edu_groups WHERE id = (g->>r.grp)::uuid)));
      PERFORM set_config('app.user_id', owner::text, true);
    END IF;
  END LOOP;

  -- Davomat: oxirgi 14 kundagi dars kunlari (bugun ham). Har 7-o'quvchi kelmagan, har 11-si kechikkan.
  FOR d IN SELECT generate_series(today - 14, today, interval '1 day')::date LOOP
    FOR r IN SELECT gr.id, array_agg(e.student_id ORDER BY e.student_id) AS st FROM edu_groups gr
             JOIN edu_enrollments e ON e.tenant_id = gr.tenant_id AND e.group_id = gr.id AND e.joined_on <= d
             WHERE gr.tenant_id = t AND extract(isodow FROM d)::int = ANY (gr.days) GROUP BY gr.id LOOP
      PERFORM set_config('app.user_id', (SELECT teacher_id FROM edu_groups WHERE id = r.id)::text, true);
      PERFORM edu_attendance_mark(jsonb_build_object('group_id', r.id, 'day', d, 'items',
        (SELECT jsonb_agg(jsonb_build_object('student_id', s, 'status',
           CASE WHEN (n + extract(day FROM d)::int) % 7 = 0 THEN 'absent' WHEN (n + extract(day FROM d)::int) % 11 = 0 THEN 'late' ELSE 'present' END))
         FROM unnest(r.st) WITH ORDINALITY u(s, n))));
    END LOOP;
  END LOOP;
  PERFORM set_config('app.user_id', owner::text, true);
  RAISE NOTICE 'oquv yaratildi: kod "oquv", egasi +998900000061 / 1111';
END $ed$;
