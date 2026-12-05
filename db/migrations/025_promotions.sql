-- 025: Aksiyalar va bonus ball (ERPNext: Pricing Rule, Loyalty Program).
-- Aksiya turlari: percent — tovar(lar)ga X% chegirma; bundle — N ta olsa M tasi bepul (har qator alohida);
-- threshold — chek (qator aksiyalaridan keyin) min_total dan oshsa X%. Har qatorga eng foydalisi, ustiga bitta threshold.
-- Qo'llanish: hamma tovar (product_ids bo'sh, category ''), tanlangan tovarlar yoki toifa. Narx turi (ulgurji) bilan sotuvda yo'q.
-- Bonus: mijozli, nasiya bo'lmagan sotuvdan bonus_pct% ball (1 ball = 1 so'm); keyingi xaridda chekning bonus_max_pct%
-- gacha ball bilan to'lanadi. Sotuv bekor qilinsa — hammasi, qisman qaytarilsa — ulushi bo'yicha ball qaytadi (trigger).
-- sales.discount = qo'lda + aksiya + bonus (qaytarish ulushi shundan), alohida: promo_discount, bonus_used, bonus_earned, promo.
-- Kassa (oflayn) shu hisobni @biznes/schemas promoCalc bilan takrorlaydi; server — asosiy.

CREATE TABLE promotions (
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  id          uuid NOT NULL DEFAULT uuid_v7(),
  name        text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  kind        text NOT NULL CHECK (kind IN ('percent','bundle','threshold')),
  percent     smallint CHECK (percent BETWEEN 1 AND 100),
  buy_qty     smallint CHECK (buy_qty BETWEEN 1 AND 1000),
  free_qty    smallint CHECK (free_qty BETWEEN 1 AND 1000),
  min_total   bigint CHECK (min_total > 0),
  product_ids uuid[] NOT NULL DEFAULT '{}' CHECK (cardinality(product_ids) <= 500),
  category    text NOT NULL DEFAULT '' CHECK (length(category) <= 80),
  starts_on   date,
  ends_on     date,
  active      boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CHECK (ends_on IS NULL OR starts_on IS NULL OR ends_on >= starts_on),
  CHECK (CASE kind WHEN 'percent' THEN percent IS NOT NULL
                   WHEN 'bundle' THEN buy_qty IS NOT NULL AND free_qty IS NOT NULL
                   ELSE percent IS NOT NULL AND min_total IS NOT NULL END)
);
CREATE INDEX promotions_active ON promotions (tenant_id) WHERE active;

CREATE TABLE bonus_moves (
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  id          uuid NOT NULL DEFAULT uuid_v7(),
  customer_id uuid NOT NULL,
  sale_id     uuid,
  kind        text NOT NULL CHECK (kind IN ('earn','spend','reverse','manual')),
  amount      bigint NOT NULL CHECK (amount <> 0),
  note        text NOT NULL DEFAULT '' CHECK (length(note) <= 200),
  user_id     uuid,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id),
  FOREIGN KEY (tenant_id, sale_id) REFERENCES sales (tenant_id, id)
);
CREATE INDEX bonus_moves_customer ON bonus_moves (tenant_id, customer_id, created_at DESC);

ALTER TABLE sales ADD COLUMN promo_discount bigint NOT NULL DEFAULT 0 CHECK (promo_discount >= 0);
ALTER TABLE sales ADD COLUMN bonus_used bigint NOT NULL DEFAULT 0 CHECK (bonus_used >= 0);
ALTER TABLE sales ADD COLUMN bonus_earned bigint NOT NULL DEFAULT 0 CHECK (bonus_earned >= 0);
ALTER TABLE sales ADD COLUMN promo jsonb;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['promotions', 'bonus_moves'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
  END LOOP;
END $$;

CREATE FUNCTION bonus_balance(p_customer uuid) RETURNS bigint
LANGUAGE sql STABLE AS $$
  SELECT coalesce(sum(amount), 0)::bigint FROM bonus_moves WHERE tenant_id = app_tenant() AND customer_id = p_customer
$$;

-- Aksiyalar hisobi. p_items: [{pid, q, price, category}] → {discount, lines: [{product_id, promo_id, name, discount}], threshold}
CREATE FUNCTION promo_calc(p_items jsonb, p_day date) RETURNS jsonb
LANGUAGE plpgsql STABLE AS $$
DECLARE
  it record; pr record; amt bigint; d bigint; best bigint; bid uuid; bname text;
  base bigint := 0; ltot bigint := 0; lines jsonb := '[]'::jsonb; th record;
BEGIN
  IF p_items IS NULL OR NOT EXISTS (SELECT 1 FROM promotions WHERE tenant_id = app_tenant() AND active) THEN
    RETURN jsonb_build_object('discount', 0, 'lines', lines, 'threshold', NULL);
  END IF;
  FOR it IN SELECT * FROM jsonb_to_recordset(p_items) AS x(pid uuid, q numeric, price bigint, category text) LOOP
    amt := round(it.q * it.price)::bigint;
    base := base + amt;
    best := 0;
    FOR pr IN
      SELECT * FROM promotions
      WHERE tenant_id = app_tenant() AND active AND kind IN ('percent', 'bundle')
        AND (starts_on IS NULL OR starts_on <= p_day) AND (ends_on IS NULL OR ends_on >= p_day)
        AND ((cardinality(product_ids) = 0 AND category = '') OR it.pid = ANY (product_ids) OR (category <> '' AND category = coalesce(it.category, '')))
      ORDER BY id
    LOOP
      d := CASE pr.kind WHEN 'percent' THEN round(amt * pr.percent / 100.0)
                        ELSE round(floor(it.q / (pr.buy_qty + pr.free_qty)) * pr.free_qty * it.price) END;
      IF d > best THEN best := d; bid := pr.id; bname := pr.name; END IF;
    END LOOP;
    IF best > 0 THEN
      lines := lines || jsonb_build_object('product_id', it.pid, 'promo_id', bid, 'name', bname, 'discount', best);
      ltot := ltot + best;
    END IF;
  END LOOP;
  SELECT id, name, round((base - ltot) * percent / 100.0)::bigint AS d INTO th
  FROM promotions
  WHERE tenant_id = app_tenant() AND active AND kind = 'threshold' AND min_total <= base - ltot
    AND (starts_on IS NULL OR starts_on <= p_day) AND (ends_on IS NULL OR ends_on >= p_day)
  ORDER BY 3 DESC, id LIMIT 1;
  RETURN jsonb_build_object('discount', ltot + coalesce(th.d, 0), 'lines', lines,
    'threshold', CASE WHEN th.id IS NOT NULL AND th.d > 0 THEN jsonb_build_object('promo_id', th.id, 'name', th.name, 'discount', th.d) END);
END $$;

-- Aksiya. p: {id?, name, kind, percent?, buy_qty?, free_qty?, min_total?, product_ids?, category?, starts_on?, ends_on?, active?}
CREATE FUNCTION promo_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); pid uuid := (p->>'id')::uuid; ids uuid[];
BEGIN
  PERFORM tenant_writable();
  IF p ? 'product_ids' THEN
    ids := ARRAY(SELECT jsonb_array_elements_text(p->'product_ids')::uuid);
    IF EXISTS (SELECT 1 FROM unnest(ids) x WHERE NOT EXISTS (SELECT 1 FROM products WHERE tenant_id = t AND id = x)) THEN
      PERFORM app_error('product_not_found');
    END IF;
  END IF;
  IF pid IS NULL THEN
    INSERT INTO promotions (tenant_id, name, kind, percent, buy_qty, free_qty, min_total, product_ids, category, starts_on, ends_on, active)
    VALUES (t, btrim(p->>'name'), p->>'kind', (p->>'percent')::smallint, (p->>'buy_qty')::smallint, (p->>'free_qty')::smallint,
            (p->>'min_total')::bigint, coalesce(ids, '{}'), coalesce(btrim(p->>'category'), ''), (p->>'starts_on')::date, (p->>'ends_on')::date,
            coalesce((p->>'active')::boolean, true))
    RETURNING id INTO pid;
  ELSE
    UPDATE promotions SET name = coalesce(btrim(p->>'name'), name),
      percent = CASE WHEN p ? 'percent' THEN (p->>'percent')::smallint ELSE percent END,
      buy_qty = CASE WHEN p ? 'buy_qty' THEN (p->>'buy_qty')::smallint ELSE buy_qty END,
      free_qty = CASE WHEN p ? 'free_qty' THEN (p->>'free_qty')::smallint ELSE free_qty END,
      min_total = CASE WHEN p ? 'min_total' THEN (p->>'min_total')::bigint ELSE min_total END,
      product_ids = coalesce(ids, product_ids), category = coalesce(btrim(p->>'category'), category),
      starts_on = CASE WHEN p ? 'starts_on' THEN (p->>'starts_on')::date ELSE starts_on END,
      ends_on = CASE WHEN p ? 'ends_on' THEN (p->>'ends_on')::date ELSE ends_on END,
      active = coalesce((p->>'active')::boolean, active)
    WHERE tenant_id = t AND id = pid;
    IF NOT FOUND THEN PERFORM app_error('promo_not_found'); END IF;
  END IF;
  PERFORM audit('promo.save', 'promotion', pid, p);
  RETURN jsonb_build_object('id', pid);
END $$;

-- Qo'lda bonus (sovg'a yoki tuzatish). p: {customer_id, amount (±), note}
CREATE FUNCTION bonus_adjust(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); c uuid := (p->>'customer_id')::uuid; a bigint := (p->>'amount')::bigint;
BEGIN
  PERFORM tenant_writable();
  PERFORM 1 FROM customers WHERE tenant_id = t AND id = c FOR UPDATE;
  IF NOT FOUND THEN PERFORM app_error('customer_not_found'); END IF;
  IF a IS NULL OR a = 0 OR bonus_balance(c) + a < 0 THEN PERFORM app_error('invalid_bonus'); END IF;
  INSERT INTO bonus_moves (tenant_id, customer_id, kind, amount, note, user_id) VALUES (t, c, 'manual', a, coalesce(btrim(p->>'note'), ''), app_user_id());
  PERFORM audit('bonus.adjust', 'customer', c, p);
  RETURN jsonb_build_object('customer_id', c, 'balance', bonus_balance(c));
END $$;

-- Bekor qilish va qaytarishda ball qaytadi: bekor — sotuvning barcha harakatlari teskari, qaytarish — ulushi
CREATE FUNCTION sales_bonus_reverse() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE r numeric;
BEGIN
  IF NEW.customer_id IS NULL OR (OLD.bonus_earned = 0 AND OLD.bonus_used = 0) THEN RETURN NEW; END IF;
  IF NEW.status = 'cancelled' AND OLD.status <> 'cancelled' THEN
    INSERT INTO bonus_moves (tenant_id, customer_id, sale_id, kind, amount, note)
    SELECT NEW.tenant_id, NEW.customer_id, NEW.id, 'reverse', -sum(amount), 'Sotuv bekor qilindi'
    FROM bonus_moves WHERE tenant_id = NEW.tenant_id AND sale_id = NEW.id HAVING sum(amount) <> 0;
  ELSIF NEW.returned > OLD.returned AND OLD.total > 0 THEN
    r := (NEW.returned - OLD.returned)::numeric / OLD.total;
    IF round((OLD.bonus_used - OLD.bonus_earned) * r) <> 0 THEN
      INSERT INTO bonus_moves (tenant_id, customer_id, sale_id, kind, amount, note)
      VALUES (NEW.tenant_id, NEW.customer_id, NEW.id, 'reverse', round((OLD.bonus_used - OLD.bonus_earned) * r)::bigint, 'Tovar qaytarildi');
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER sales_bonus_reverse AFTER UPDATE OF status, returned ON sales
  FOR EACH ROW EXECUTE FUNCTION sales_bonus_reverse();

-- ---------------------------------------------------------------- sotuv (017 versiyasi + aksiya, bonus)

CREATE OR REPLACE FUNCTION create_sale(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  t     uuid := ctx_require();
  tz    text;
  k     text := p->>'idempotency_key';
  prev  jsonb;
  pay   text := p->>'payment_type';
  n     int;
  cust  uuid;
  plist uuid;
  lim   bigint;
  due   date;
  off   timestamptz;
  sid   uuid := uuid_v7();
  gross bigint := 0;
  disc  bigint := coalesce((p->>'discount')::bigint, 0);
  srv   bigint := coalesce((p->>'service')::bigint, 0);
  tot   bigint := 0;
  cst   bigint := 0;
  line  int := 0;
  r     record;
  bad   jsonb;
  res   jsonb;
  req   jsonb;
  preq  jsonb;
  promo jsonb := '{"discount":0,"lines":[],"threshold":null}'::jsonb;
  pd    bigint := 0;
  bu    bigint := coalesce((p->>'bonus_use')::bigint, 0);
  be    bigint := 0;
  bbal  bigint;
BEGIN
  tz := tenant_writable();
  prev := idem_begin(k, p - 'idempotency_key');
  IF prev IS NOT NULL THEN RETURN prev; END IF;

  IF pay IS NULL OR pay NOT IN ('naqd','karta','click_payme','nasiya') THEN
    PERFORM app_error('invalid_payment_type');
  END IF;
  IF jsonb_typeof(p->'items') <> 'array' THEN PERFORM app_error('items_required'); END IF;
  n := jsonb_array_length(p->'items');
  IF n = 0 OR n > 200 THEN PERFORM app_error('items_count', jsonb_build_object('max', 200)); END IF;

  SELECT jsonb_agg(jsonb_build_object('pid', pid, 'q', q, 'ord', ord)) INTO req
  FROM (SELECT (e->>'product_id')::uuid AS pid, sum((e->>'qty')::numeric) AS q, min(o)::int AS ord
        FROM jsonb_array_elements(p->'items') WITH ORDINALITY AS x(e, o)
        GROUP BY 1) g;

  IF EXISTS (SELECT 1 FROM jsonb_to_recordset(req) AS _req(pid uuid, q numeric, ord int)
             WHERE pid IS NULL OR q IS NULL OR q <= 0 OR q > 1000000) THEN
    PERFORM app_error('invalid_qty');
  END IF;

  PERFORM lock_products(ARRAY(SELECT pid FROM jsonb_to_recordset(req) AS _req(pid uuid, q numeric, ord int)));

  SELECT jsonb_agg(_req.pid) INTO bad
  FROM jsonb_to_recordset(req) AS _req(pid uuid, q numeric, ord int) LEFT JOIN products pr ON pr.tenant_id = t AND pr.id = _req.pid
  WHERE pr.id IS NULL OR pr.archived;
  IF bad IS NOT NULL THEN PERFORM app_error('product_not_found', jsonb_build_object('product_ids', bad)); END IF;

  SELECT jsonb_agg(jsonb_build_object('product_id', pr.id, 'name', pr.name, 'unit', pr.unit)) INTO bad
  FROM jsonb_to_recordset(req) AS _req(pid uuid, q numeric, ord int) JOIN products pr ON pr.tenant_id = t AND pr.id = _req.pid
  WHERE unit_whole(pr.unit) AND _req.q <> trunc(_req.q);
  IF bad IS NOT NULL THEN PERFORM app_error('qty_whole', jsonb_build_object('items', bad)); END IF;

  SELECT jsonb_agg(jsonb_build_object('product_id', pr.id, 'name', pr.name, 'stock', pr.stock, 'requested', _req.q))
  INTO bad
  FROM jsonb_to_recordset(req) AS _req(pid uuid, q numeric, ord int) JOIN products pr ON pr.tenant_id = t AND pr.id = _req.pid
  WHERE pr.track_stock AND pr.stock < _req.q
    AND NOT EXISTS (SELECT 1 FROM recipe_items ri WHERE ri.tenant_id = t AND ri.product_id = pr.id);
  IF bad IS NOT NULL THEN PERFORM app_error('insufficient_stock', jsonb_build_object('items', bad)); END IF;

  -- Mijoz va narx turi: so'rovdagi yoki mijozniki
  cust := resolve_customer(p->'customer');
  plist := coalesce((p->>'price_list_id')::uuid, (SELECT price_list_id FROM customers WHERE tenant_id = t AND id = cust));
  IF plist IS NOT NULL AND NOT EXISTS (SELECT 1 FROM price_lists WHERE tenant_id = t AND id = plist) THEN
    PERFORM app_error('price_list_not_found');
  END IF;

  SELECT coalesce(sum(round(_req.q * list_price(pr.id, plist))), 0)::bigint,
         coalesce(sum(round(_req.q * product_unit_cost(pr.id))), 0)::bigint
  INTO gross, cst
  FROM jsonb_to_recordset(req) AS _req(pid uuid, q numeric, ord int) JOIN products pr ON pr.tenant_id = t AND pr.id = _req.pid;

  -- Aksiyalar (025): narx turi bilan sotuvda (ulgurji) qo'llanmaydi
  IF plist IS NULL THEN
    SELECT jsonb_agg(jsonb_build_object('pid', _req.pid, 'q', _req.q, 'price', pr.sell_price, 'category', pr.category)) INTO preq
    FROM jsonb_to_recordset(req) AS _req(pid uuid, q numeric, ord int) JOIN products pr ON pr.tenant_id = t AND pr.id = _req.pid;
    promo := promo_calc(preq, local_day(now(), tz));
    pd := (promo->>'discount')::bigint;
  END IF;

  IF disc < 0 OR disc > gross - pd THEN PERFORM app_error('invalid_discount', jsonb_build_object('max', gross - pd)); END IF;
  IF disc > 0 AND coalesce(caller_role(), '') NOT IN ('owner', 'manager')
     AND disc * 100 > (gross - pd) * tenant_setting_int('max_discount_pct', 10) THEN
    PERFORM app_error('discount_too_big', jsonb_build_object('max_pct', tenant_setting_int('max_discount_pct', 10),
      'max', (gross - pd) * tenant_setting_int('max_discount_pct', 10) / 100));
  END IF;
  IF srv < 0 OR srv > gross THEN PERFORM app_error('invalid_service'); END IF;

  -- Bonus bilan to'lov: mijoz kerak, balansdan va chekning bonus_max_pct foizidan oshmaydi (mijoz qatori qulflanadi)
  IF bu < 0 THEN PERFORM app_error('invalid_bonus'); END IF;
  IF bu > 0 THEN
    IF cust IS NULL THEN PERFORM app_error('customer_required'); END IF;
    PERFORM 1 FROM customers WHERE tenant_id = t AND id = cust FOR UPDATE;
    bbal := bonus_balance(cust);
    IF bu > bbal OR bu * 100 > (gross - pd - disc) * tenant_setting_int('bonus_max_pct', 50) THEN
      PERFORM app_error('bonus_too_big', jsonb_build_object('balance', bbal,
        'max', least(bbal, (gross - pd - disc) * tenant_setting_int('bonus_max_pct', 50) / 100)));
    END IF;
  END IF;
  tot := gross - pd - disc - bu + srv;

  IF pay = 'nasiya' THEN
    IF cust IS NULL THEN PERFORM app_error('customer_required'); END IF;
    due := coalesce((p->>'due_date')::date, local_day(now(), tz) + tenant_setting_int('nasiya_days', 7));
    IF due < local_day(now(), tz) THEN PERFORM app_error('due_date_past'); END IF;
    -- Qarz limiti: mijoz qatori qulflanadi (bir vaqtda ikki nasiya limitni chetlab o'tmasin)
    SELECT credit_limit INTO lim FROM customers WHERE tenant_id = t AND id = cust FOR UPDATE;
    IF lim IS NOT NULL AND customer_balance(cust) + tot > lim THEN
      PERFORM app_error('credit_limit', jsonb_build_object('limit', lim, 'balance', customer_balance(cust), 'total', tot));
    END IF;
  END IF;

  off := (p->>'offline_created_at')::timestamptz;
  IF off IS NOT NULL AND (off > now() + interval '5 minutes' OR off < now() - interval '7 days') THEN
    off := NULL;
  END IF;

  -- Bonus yig'ish: mijozli, nasiya bo'lmagan sotuvdan (xizmat haqisiz)
  IF cust IS NOT NULL AND pay <> 'nasiya' AND tenant_setting_int('bonus_pct', 0) > 0 THEN
    be := floor((tot - srv) * tenant_setting_int('bonus_pct', 0) / 100.0)::bigint;
  END IF;

  -- discount — jami chegirma (qo'lda + aksiya + bonus): qaytarishda ulushi shundan hisoblanadi
  INSERT INTO sales (tenant_id, id, offline_created_at, cashier_id, payment_type, customer_id,
                     due_date, total, cost, profit, discount, service, price_list_id, promo_discount, bonus_used, bonus_earned, promo)
  VALUES (t, sid, off, app_user_id(), pay, cust, due, tot, cst, tot - cst, disc + pd + bu, srv, plist, pd, bu, be,
          CASE WHEN pd > 0 THEN promo - 'discount' END);
  IF bu > 0 THEN INSERT INTO bonus_moves (tenant_id, customer_id, sale_id, kind, amount) VALUES (t, cust, sid, 'spend', -bu); END IF;
  IF be > 0 THEN INSERT INTO bonus_moves (tenant_id, customer_id, sale_id, kind, amount) VALUES (t, cust, sid, 'earn', be); END IF;

  FOR r IN
    SELECT _req.pid, _req.q, list_price(pr.id, plist) AS price, product_unit_cost(pr.id) AS unit_cost
    FROM jsonb_to_recordset(req) AS _req(pid uuid, q numeric, ord int) JOIN products pr ON pr.tenant_id = t AND pr.id = _req.pid
    ORDER BY _req.ord
  LOOP
    line := line + 1;
    INSERT INTO sale_items (tenant_id, sale_id, line_no, product_id, qty, price, amount, cost)
    VALUES (t, sid, line, r.pid, r.q, r.price, round(r.q * r.price)::bigint, round(r.q * r.unit_cost)::bigint);
    PERFORM stock_apply(r.pid, -r.q, 'sotuv', sid);
  END LOOP;

  res := jsonb_build_object(
    'id', sid, 'total', tot, 'profit', tot - cst, 'payment_type', pay, 'discount', disc, 'service', srv,
    'customer_id', cust, 'due_date', due, 'created_at', now(),
    'promo_discount', pd, 'promo', CASE WHEN pd > 0 THEN promo - 'discount' END, 'bonus_used', bu, 'bonus_earned', be,
    'bonus_balance', CASE WHEN cust IS NOT NULL THEN bonus_balance(cust) END);

  PERFORM audit('sale.create', 'sale', sid,
    jsonb_build_object('total', tot, 'discount', disc, 'service', srv, 'payment_type', pay, 'lines', line, 'customer_id', cust,
      'price_list_id', plist, 'promo_discount', pd, 'bonus_used', bu, 'bonus_earned', be));
  PERFORM emit('sale.created', jsonb_build_object(
    'sale_id', sid, 'day', local_day(now(), tz), 'total', tot, 'profit', tot - cst, 'payment_type', pay));
  PERFORM idem_finish(k, res);
  RETURN res;
END $$;

-- Sozlamalar: bonus_pct (yig'ish, %), bonus_max_pct (chekning necha foizi ball bilan)
CREATE OR REPLACE FUNCTION update_tenant_settings(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  t   uuid := ctx_require();
  s   jsonb;
  k   text;
  v   int;
BEGIN
  PERFORM tenant_writable();
  SELECT settings INTO s FROM tenants WHERE id = t FOR UPDATE;
  FOREACH k IN ARRAY ARRAY['nasiya_days','payable_days','report_hour','reminder_hour','work_days','max_discount_pct','service_pct','bonus_pct','bonus_max_pct'] LOOP
    IF p ? k THEN
      v := (p->>k)::int;
      IF (k IN ('nasiya_days','payable_days') AND (v < 0 OR v > 365))
         OR (k LIKE '%_hour' AND (v < 0 OR v > 23))
         OR (k = 'work_days' AND (v < 1 OR v > 31))
         OR (k = 'max_discount_pct' AND (v < 0 OR v > 100))
         OR (k = 'service_pct' AND (v < 0 OR v > 30))
         OR (k = 'bonus_pct' AND (v < 0 OR v > 50))
         OR (k = 'bonus_max_pct' AND (v < 0 OR v > 100)) THEN
        PERFORM app_error('invalid_setting', jsonb_build_object('key', k));
      END IF;
      s := jsonb_set(s, ARRAY[k], to_jsonb(v));
    END IF;
  END LOOP;
  IF p ? 'timezone' AND NOT EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = p->>'timezone') THEN
    PERFORM app_error('invalid_setting', jsonb_build_object('key', 'timezone'));
  END IF;
  UPDATE tenants SET settings = s,
         name = coalesce(nullif(btrim(p->>'name'), ''), name),
         timezone = coalesce(p->>'timezone', timezone)
  WHERE id = t;
  PERFORM audit('tenant.settings', 'tenant', t, p);
  RETURN (SELECT jsonb_build_object('name', name, 'timezone', timezone, 'settings', settings) FROM tenants WHERE id = t);
END $$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON promotions TO app_user;
GRANT SELECT, INSERT ON bonus_moves TO app_user;
GRANT SELECT ON promotions, bonus_moves TO app_worker;
GRANT EXECUTE ON FUNCTION bonus_balance(uuid), promo_calc(jsonb, date), promo_save(jsonb), bonus_adjust(jsonb), create_sale(jsonb),
  update_tenant_settings(jsonb) TO app_user;
