-- 052: Tovar variantlari (ERPNext Item Variants) va dollarda narx (Multi-currency pricing).
-- Variantlar: shablon tovar (masalan "Krossovka Nike") — o'zi sotilmaydi va qoldig'i yo'q (has_variants, track_stock = false);
-- belgilar (Rang: Qora, Oq; O'lcham: 40, 41, 42) dan har bir birikma alohida tovar bo'ladi — o'z kodi, shtrix-kodi, qoldig'i,
-- narxi bor (variant_of, attrs). Shuning uchun kassa, kirim, inventarizatsiya, hisobotlar o'zgarishsiz ishlaydi.
-- Shablonni sotish yoki kirim qilish mumkin emas (trigger) — faqat variantini.
-- Dollarda narx: tovarga usd_price yoziladi; kurs (currency_rates, kunlik tarix) o'zgarganda so'mdagi sotuv narxi
-- = usd_price × kurs, yaxlitlab (standart 1000 so'mga) — kassa doim so'mda ishlaydi.

ALTER TABLE products ADD COLUMN has_variants boolean NOT NULL DEFAULT false;
ALTER TABLE products ADD COLUMN variant_of uuid;
ALTER TABLE products ADD COLUMN attrs jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(attrs) = 'object');
ALTER TABLE products ADD COLUMN usd_price numeric(14,2) CHECK (usd_price >= 0);
ALTER TABLE products ADD FOREIGN KEY (tenant_id, variant_of) REFERENCES products (tenant_id, id);
ALTER TABLE products ADD CONSTRAINT products_variant_not_template CHECK (NOT (has_variants AND variant_of IS NOT NULL));
CREATE INDEX products_variant_of ON products (tenant_id, variant_of) WHERE variant_of IS NOT NULL;
-- Bitta shablonda bir xil belgilar birikmasi ikki marta bo'lmaydi
CREATE UNIQUE INDEX products_variant_attrs ON products (tenant_id, variant_of, attrs) WHERE variant_of IS NOT NULL;

CREATE TABLE currency_rates (
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  day        date NOT NULL,
  currency   text NOT NULL DEFAULT 'USD' CHECK (currency IN ('USD')),
  rate       numeric(14,2) NOT NULL CHECK (rate > 0 AND rate < 1000000),
  round_to   int NOT NULL DEFAULT 1000 CHECK (round_to IN (1, 10, 100, 500, 1000)),
  user_id    uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, currency, day)
);
ALTER TABLE currency_rates ENABLE ROW LEVEL SECURITY;
ALTER TABLE currency_rates FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON currency_rates USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant());

-- Shablon tovarni sotish va kirim qilish mumkin emas
CREATE FUNCTION products_no_template() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM products WHERE tenant_id = NEW.tenant_id AND id = NEW.product_id AND has_variants) THEN
    PERFORM app_error('variant_required', jsonb_build_object('product_id', NEW.product_id));
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER sale_items_no_template BEFORE INSERT ON sale_items FOR EACH ROW EXECUTE FUNCTION products_no_template();
CREATE TRIGGER purchase_items_no_template BEFORE INSERT ON purchase_items FOR EACH ROW EXECUTE FUNCTION products_no_template();

-- Joriy kurs (oxirgi kiritilgan)
CREATE FUNCTION usd_rate() RETURNS numeric
LANGUAGE sql STABLE AS $$ SELECT rate FROM currency_rates WHERE tenant_id = app_tenant() AND currency = 'USD' ORDER BY day DESC LIMIT 1 $$;

CREATE FUNCTION usd_to_uzs(p_usd numeric, p_rate numeric, p_round int) RETURNS bigint
LANGUAGE sql IMMUTABLE AS $$ SELECT (round(p_usd * p_rate / p_round) * p_round)::bigint $$;

-- Variantlarni yaratish. p: {template_id, attributes: {"Rang": ["Qora","Oq"], "O'lcham": ["40","41"]}}
-- Mavjud tovar shablonga aylanadi (agar qoldig'i va sotuvi bo'lmasa); har birikma — yangi tovar (nomi "Shablon — Qora / 40",
-- kodi shablon-1, -2...), narxlari va dollar narxi shablondan. Bor birikmalar qayta yaratilmaydi.
CREATE FUNCTION product_make_variants(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); tp record; combo jsonb; n int := 0; k int; spec jsonb := p->'attributes'; nm text; cd text; vid uuid;
BEGIN
  PERFORM tenant_writable();
  SELECT * INTO tp FROM products WHERE tenant_id = t AND id = (p->>'template_id')::uuid FOR UPDATE;
  IF tp.id IS NULL THEN PERFORM app_error('product_not_found'); END IF;
  IF tp.variant_of IS NOT NULL THEN PERFORM app_error('variant_of_variant'); END IF;
  IF jsonb_typeof(spec) <> 'object' OR (SELECT count(*) FROM jsonb_object_keys(spec)) NOT BETWEEN 1 AND 3 THEN PERFORM app_error('invalid_attributes'); END IF;
  IF EXISTS (SELECT 1 FROM jsonb_each(spec) e WHERE jsonb_typeof(e.value) <> 'array' OR jsonb_array_length(e.value) NOT BETWEEN 1 AND 30
             OR length(btrim(e.key)) NOT BETWEEN 1 AND 30) THEN PERFORM app_error('invalid_attributes'); END IF;
  IF NOT tp.has_variants THEN
    -- Shablonga aylantirish: qoldig'i va sotuvi bo'lmasin (aks holda qoldiq yo'qolardi)
    IF tp.stock <> 0 OR EXISTS (SELECT 1 FROM stock_moves WHERE tenant_id = t AND product_id = tp.id) THEN PERFORM app_error('template_has_stock'); END IF;
    UPDATE products SET has_variants = true, track_stock = false, updated_at = now() WHERE tenant_id = t AND id = tp.id;
  END IF;
  -- Barcha birikmalar (dekart ko'paytma), kalitlar alifbo tartibida
  FOR combo IN
    WITH RECURSIVE keys AS (SELECT key, value, row_number() OVER (ORDER BY key) AS i FROM jsonb_each(spec)),
    c(i, obj) AS (
      SELECT 0::bigint, '{}'::jsonb
      UNION ALL
      SELECT k2.i, c.obj || jsonb_build_object(k2.key, btrim(v.val)) FROM c JOIN keys k2 ON k2.i = c.i + 1 CROSS JOIN LATERAL jsonb_array_elements_text(k2.value) AS v(val)
    )
    SELECT obj FROM c WHERE i = (SELECT count(*) FROM keys)
  LOOP
    CONTINUE WHEN EXISTS (SELECT 1 FROM products WHERE tenant_id = t AND variant_of = tp.id AND attrs = combo);
    nm := left(tp.name || ' — ' || (SELECT string_agg(value, ' / ' ORDER BY key) FROM jsonb_each_text(combo)), 200);
    k := (SELECT count(*) FROM products WHERE tenant_id = t AND variant_of = tp.id) + 1;
    LOOP
      cd := left(tp.code, 34) || '-' || k;
      EXIT WHEN NOT EXISTS (SELECT 1 FROM products WHERE tenant_id = t AND code = cd);
      k := k + 1;
    END LOOP;
    INSERT INTO products (tenant_id, code, name, category, unit, buy_price, sell_price, min_stock, variant_of, attrs, usd_price, supplier_id)
    VALUES (t, cd, nm, tp.category, tp.unit, tp.buy_price, tp.sell_price, tp.min_stock, tp.id, combo, tp.usd_price, tp.supplier_id)
    RETURNING id INTO vid;
    n := n + 1;
  END LOOP;
  PERFORM audit('product.variants', 'product', tp.id, jsonb_build_object('created', n, 'attributes', spec));
  RETURN jsonb_build_object('template_id', tp.id, 'created', n, 'variants', (SELECT count(*) FROM products WHERE tenant_id = t AND variant_of = tp.id));
END $$;

-- Kursni kiritish. p: {rate, round_to?} — bugungi kurs saqlanadi va dollarda narxi bor tovarlarning so'mdagi narxi yangilanadi
CREATE FUNCTION set_usd_rate(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); r numeric := (p->>'rate')::numeric; rt int := coalesce((p->>'round_to')::int, 1000); n int;
        d date := (SELECT local_day(now(), timezone) FROM tenants WHERE id = t);
BEGIN
  PERFORM tenant_writable();
  IF r IS NULL OR r <= 0 OR r >= 1000000 THEN PERFORM app_error('invalid_rate'); END IF;
  IF rt NOT IN (1, 10, 100, 500, 1000) THEN PERFORM app_error('invalid_rate'); END IF;
  INSERT INTO currency_rates (tenant_id, day, rate, round_to, user_id) VALUES (t, d, r, rt, app_user_id())
  ON CONFLICT (tenant_id, currency, day) DO UPDATE SET rate = EXCLUDED.rate, round_to = EXCLUDED.round_to, user_id = EXCLUDED.user_id, created_at = now();
  WITH u AS (
    UPDATE products SET sell_price = usd_to_uzs(usd_price, r, rt), updated_at = now()
    WHERE tenant_id = t AND usd_price IS NOT NULL AND sell_price <> usd_to_uzs(usd_price, r, rt) RETURNING id
  ) SELECT count(*) INTO n FROM u;
  PERFORM audit('currency.rate', 'tenant', t, jsonb_build_object('rate', r, 'round_to', rt, 'repriced', n));
  IF n > 0 THEN PERFORM emit('product.changed', jsonb_build_object('repriced', n)); END IF;
  RETURN jsonb_build_object('rate', r, 'day', d, 'repriced', n);
END $$;

-- Tovarning dollar narxi. p: {id, usd_price (null — o'chirish)} — kurs bo'lsa so'mdagi narx darhol hisoblanadi
CREATE FUNCTION product_set_usd(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); pid uuid := (p->>'id')::uuid; u numeric := (p->>'usd_price')::numeric; cr record; sp bigint; oldu numeric;
BEGIN
  PERFORM tenant_writable();
  SELECT usd_price INTO oldu FROM products WHERE tenant_id = t AND id = pid FOR UPDATE;
  IF NOT FOUND THEN PERFORM app_error('product_not_found'); END IF;
  IF u IS NOT NULL THEN
    SELECT rate, round_to INTO cr FROM currency_rates WHERE tenant_id = t AND currency = 'USD' ORDER BY day DESC LIMIT 1;
    IF cr.rate IS NULL THEN PERFORM app_error('rate_missing'); END IF;
    IF u < 0 THEN PERFORM app_error('invalid_amount'); END IF;
    sp := usd_to_uzs(u, cr.rate, cr.round_to);
  END IF;
  UPDATE products SET usd_price = u, sell_price = coalesce(sp, sell_price), updated_at = now() WHERE tenant_id = t AND id = pid;
  -- Shablonning dollar narxi variantlarga ham (o'zinikini qo'lda o'zgartirmaganlariga)
  UPDATE products SET usd_price = u, sell_price = coalesce(sp, sell_price), updated_at = now()
  WHERE tenant_id = t AND variant_of = pid AND (usd_price IS NOT DISTINCT FROM oldu OR usd_price IS NULL);
  PERFORM audit('product.usd', 'product', pid, jsonb_build_object('usd_price', u, 'sell_price', sp));
  PERFORM emit('product.changed', jsonb_build_object('product_id', pid));
  RETURN jsonb_build_object('id', pid, 'usd_price', u, 'sell_price', (SELECT sell_price FROM products WHERE tenant_id = t AND id = pid));
END $$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON currency_rates TO app_user;
GRANT SELECT ON currency_rates TO app_worker;
GRANT EXECUTE ON FUNCTION products_no_template(), usd_rate(), usd_to_uzs(numeric, numeric, int), product_make_variants(jsonb), set_usd_rate(jsonb),
  product_set_usd(jsonb) TO app_user;
