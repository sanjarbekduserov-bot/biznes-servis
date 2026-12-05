-- Demo do'konga (kod "demo"): dollar kursi va dollar narxli tovar, variantli tovar (052).
-- Bir marta ishlaydi: "KRS" kodli tovar bo'lsa hech narsa qilmaydi.
DO $var$
DECLARE
  t uuid; owner uuid; tp uuid; r record; items jsonb := '[]';
BEGIN
  SELECT id INTO t FROM tenants WHERE slug = 'demo';
  IF t IS NULL OR EXISTS (SELECT 1 FROM products WHERE tenant_id = t AND code = 'KRS') THEN
    RAISE NOTICE 'demo variantlari allaqachon bor — o''tkazib yuborildi';
    RETURN;
  END IF;
  SELECT id INTO owner FROM users WHERE tenant_id = t AND phone = '+998900000001';
  PERFORM set_config('app.tenant_id', t::text, true), set_config('app.user_id', owner::text, true);
  PERFORM set_usd_rate('{"rate":12850,"round_to":1000}');
  -- Variantli tovar: 2 rang × 4 o'lcham, narxi dollarda
  tp := (create_product('{"code":"KRS","name":"Krossovka Sport","category":"Poyabzal","sell_price":650000,"buy_price":420000,"min_stock":1}')->>'id')::uuid;
  PERFORM product_make_variants(jsonb_build_object('template_id', tp, 'attributes', '{"Rang":["Qora","Oq"],"O''lcham":["40","41","42","43"]}'::jsonb));
  PERFORM product_set_usd(jsonb_build_object('id', tp, 'usd_price', 49));
  FOR r IN SELECT id, (row_number() OVER (ORDER BY name))::int AS n FROM products WHERE tenant_id = t AND variant_of = tp LOOP
    IF r.n % 4 <> 0 THEN items := items || jsonb_build_object('product_id', r.id, 'qty', 1 + r.n % 3, 'buy_price', 420000); END IF;
  END LOOP;
  PERFORM create_purchase(jsonb_build_object('payment_type', 'naqd', 'items', items));
  -- Oddiy tovar, narxi dollarda (import)
  tp := (create_product('{"code":"PWB","name":"Powerbank 10000 mAh","category":"Aksessuar","sell_price":250000,"buy_price":160000,"initial_stock":12,"min_stock":3}')->>'id')::uuid;
  PERFORM product_set_usd(jsonb_build_object('id', tp, 'usd_price', 19.5));
END $var$;
