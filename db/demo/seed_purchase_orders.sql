-- Demo do'konga (kod "demo") ta'minotchiga buyurtmalar (026): ta'minotchilar tovarlarga biriktiriladi,
-- ichimliklar buyurtmasi yuborilgan (qisman kelgan), sut mahsulotlari — qoralama. Tavsiya kam qolganlardan o'zi chiqadi.
-- Bir marta ishlaydi: demo'da buyurtma bo'lsa hech narsa qilmaydi.
DO $po$
DECLARE
  t uuid; owner uuid; s_drink uuid; s_food uuid; s_milk uuid; o uuid;
  today date := (now() AT TIME ZONE 'Asia/Tashkent')::date;
  pid uuid;
BEGIN
  SELECT id INTO t FROM tenants WHERE slug = 'demo';
  IF t IS NULL OR EXISTS (SELECT 1 FROM po_orders WHERE tenant_id = t) THEN
    RAISE NOTICE 'demo buyurtmalari allaqachon bor — o''tkazib yuborildi';
    RETURN;
  END IF;
  SELECT id INTO owner FROM users WHERE tenant_id = t AND phone = '+998900000001';
  PERFORM set_config('app.tenant_id', t::text, true), set_config('app.user_id', owner::text, true);
  s_drink := (supplier_create('{"name":"Coca-Cola Ichimliklar (diler)","phone":"+998712223344"}')->>'id')::uuid;
  s_food := (supplier_create('{"name":"Oltin Don ulgurji","phone":"+998901112244"}')->>'id')::uuid;
  s_milk := (supplier_create('{"name":"Nestle sut mahsulotlari","phone":"+998935556600"}')->>'id')::uuid;
  UPDATE products SET supplier_id = s_drink WHERE tenant_id = t AND category = 'Ichimliklar';
  UPDATE products SET supplier_id = s_food WHERE tenant_id = t AND category IN ('Oziq-ovqat', 'Choy va qahva', 'Shirinliklar');
  UPDATE products SET supplier_id = s_milk WHERE tenant_id = t AND category = 'Sut mahsulotlari';
  UPDATE products SET pack_unit = 'blok', pack_size = 6 WHERE tenant_id = t AND code IN ('T013', 'T014') AND pack_size = 0;

  -- Ichimliklar: yuborilgan, Coca-Cola keldi, suv hali kutilmoqda
  o := (po_save(jsonb_build_object('supplier_id', s_drink, 'expected_on', today + 1, 'note', 'Ertalab 10 gacha olib keling',
    'items', jsonb_build_array(
      jsonb_build_object('product_id', (SELECT id FROM products WHERE tenant_id = t AND code = 'T013'), 'qty', 24, 'price', 10800),
      jsonb_build_object('product_id', (SELECT id FROM products WHERE tenant_id = t AND code = 'T014'), 'qty', 36, 'price', 2400))))->>'id')::uuid;
  PERFORM po_status(o, 'sent');
  SELECT id INTO pid FROM products WHERE tenant_id = t AND code = 'T013';
  PERFORM po_receive(jsonb_build_object('order_id', o, 'payment_type', 'nasiya', 'items', jsonb_build_array(jsonb_build_object('product_id', pid, 'qty', 24))));

  -- Sut mahsulotlari: qoralama (pishloq kam qolgan)
  PERFORM po_save(jsonb_build_object('supplier_id', s_milk, 'items', jsonb_build_array(
    jsonb_build_object('product_id', (SELECT id FROM products WHERE tenant_id = t AND code = 'T021'), 'qty', 10, 'price', 69000),
    jsonb_build_object('product_id', (SELECT id FROM products WHERE tenant_id = t AND code = 'T022'), 'qty', 24, 'price', 16800))));
  RAISE NOTICE 'demo do''koniga ta''minotchilar va buyurtmalar qo''shildi';
END $po$;
