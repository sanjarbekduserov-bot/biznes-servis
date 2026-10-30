-- 015: Restoran/kafe moduli (docs/ERPNEXT_TAHLIL.md, 3-bo'lim; ERPNext: Hospitality, BOM).
-- 1) Retsept: taom (product) masalliqlardan iborat. Taom sotilganda ombordan masalliqlar ayiriladi,
--    tannarx = masalliqlar tannarxi. track_stock = false — qoldig'i yuritilmaydigan tovar (retseptsiz taom, xizmat).
-- 2) Xizmat haqi (sales.service): sotuv summasiga qo'shiladi, sozlamada foiz (service_pct).
-- 3) Zal: stollar, buyurtmalar, qatorlar (oshxona holati: new → cooking → ready → served).
--    To'lovda buyurtma oddiy sotuvga aylanadi (create_sale) — hisobot, smena, qarzlar o'zgarishsiz ishlaydi.
-- 4) Rollar: ofitsiant (waiter), oshpaz (cook).

ALTER TABLE users DROP CONSTRAINT users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check
  CHECK (role IN ('owner','manager','cashier','crm_manager','staff','waiter','cook'));

ALTER TABLE sales ADD COLUMN service bigint NOT NULL DEFAULT 0 CHECK (service >= 0);
ALTER TABLE products ADD COLUMN track_stock boolean NOT NULL DEFAULT true;

CREATE TABLE recipe_items (
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  product_id    uuid NOT NULL,
  ingredient_id uuid NOT NULL,
  qty           numeric(14,3) NOT NULL CHECK (qty > 0),
  PRIMARY KEY (tenant_id, product_id, ingredient_id),
  FOREIGN KEY (tenant_id, product_id) REFERENCES products (tenant_id, id),
  FOREIGN KEY (tenant_id, ingredient_id) REFERENCES products (tenant_id, id),
  CHECK (product_id <> ingredient_id)
);

CREATE TABLE rest_tables (
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  id         uuid NOT NULL DEFAULT uuid_v7(),
  branch_id  uuid NOT NULL DEFAULT current_branch(),
  name       text NOT NULL CHECK (length(name) BETWEEN 1 AND 40),
  zone       text NOT NULL DEFAULT '' CHECK (length(zone) <= 40),
  seats      int NOT NULL DEFAULT 4 CHECK (seats BETWEEN 1 AND 100),
  sort       int NOT NULL DEFAULT 0,
  archived   boolean NOT NULL DEFAULT false,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id)
);
CREATE UNIQUE INDEX rest_tables_name ON rest_tables (tenant_id, branch_id, lower(name)) WHERE NOT archived;

CREATE TABLE rest_orders (
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  id         uuid NOT NULL DEFAULT uuid_v7(),
  branch_id  uuid NOT NULL DEFAULT current_branch(),
  number     int NOT NULL,                       -- kunlik raqam (chek va oshxona uchun)
  table_id   uuid,                               -- NULL — olib ketish
  waiter_id  uuid NOT NULL,
  guests     int NOT NULL DEFAULT 1 CHECK (guests BETWEEN 1 AND 200),
  note       text NOT NULL DEFAULT '' CHECK (length(note) <= 300),
  status     text NOT NULL DEFAULT 'open' CHECK (status IN ('open','paid','cancelled')),
  opened_at  timestamptz NOT NULL DEFAULT now(),
  closed_at  timestamptz,
  sale_id    uuid,
  cancel_reason text,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, table_id) REFERENCES rest_tables (tenant_id, id),
  FOREIGN KEY (tenant_id, waiter_id) REFERENCES users (tenant_id, id),
  FOREIGN KEY (tenant_id, sale_id) REFERENCES sales (tenant_id, id)
);
-- Bir stolda bitta ochiq buyurtma
CREATE UNIQUE INDEX rest_orders_open_table ON rest_orders (tenant_id, table_id) WHERE status = 'open' AND table_id IS NOT NULL;
CREATE INDEX rest_orders_status ON rest_orders (tenant_id, status, opened_at DESC);

CREATE TABLE rest_order_items (
  tenant_id  uuid NOT NULL,
  id         uuid NOT NULL DEFAULT uuid_v7(),
  order_id   uuid NOT NULL,
  product_id uuid NOT NULL,
  qty        numeric(14,3) NOT NULL CHECK (qty > 0),
  price      bigint NOT NULL CHECK (price >= 0),
  note       text NOT NULL DEFAULT '' CHECK (length(note) <= 200),
  status     text NOT NULL DEFAULT 'new' CHECK (status IN ('new','cooking','ready','served','cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  ready_at   timestamptz,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, order_id) REFERENCES rest_orders (tenant_id, id),
  FOREIGN KEY (tenant_id, product_id) REFERENCES products (tenant_id, id)
);
CREATE INDEX rest_order_items_order ON rest_order_items (tenant_id, order_id);
CREATE INDEX rest_order_items_kitchen ON rest_order_items (tenant_id, status) WHERE status IN ('new','cooking','ready');

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['recipe_items', 'rest_tables', 'rest_orders', 'rest_order_items'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
  END LOOP;
END $$;

UPDATE tenants SET settings = settings || '{"service_pct": 0}'::jsonb WHERE NOT settings ? 'service_pct';

-- ---------------------------------------------------------------- ombor: retsept va qoldiqsiz tovar

-- Tovar birligining tannarxi: retsept bo'lsa — masalliqlar yig'indisi
CREATE FUNCTION product_unit_cost(p_product uuid) RETURNS numeric
LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN EXISTS (SELECT 1 FROM recipe_items r WHERE r.tenant_id = app_tenant() AND r.product_id = p_product)
    THEN (SELECT coalesce(sum(i.buy_price * r.qty), 0) FROM recipe_items r
          JOIN products i ON i.tenant_id = r.tenant_id AND i.id = r.ingredient_id
          WHERE r.tenant_id = app_tenant() AND r.product_id = p_product)
    ELSE (SELECT buy_price FROM products WHERE tenant_id = app_tenant() AND id = p_product) END;
$$;

-- Qoldiq harakati: p_qty manfiy — chiqim (sotuv), musbat — qaytish.
-- Retseptli taom — masalliqlar harakatlanadi; track_stock = false — harakat yo'q.
CREATE FUNCTION stock_apply(p_product uuid, p_qty numeric, p_kind text, p_ref uuid) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  t uuid := app_tenant();
  r record;
BEGIN
  IF p_qty = 0 THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM recipe_items WHERE tenant_id = t AND product_id = p_product) THEN
    FOR r IN SELECT ingredient_id, qty FROM recipe_items WHERE tenant_id = t AND product_id = p_product ORDER BY ingredient_id LOOP
      INSERT INTO stock_moves (tenant_id, product_id, kind, qty, ref_id, user_id)
      VALUES (t, r.ingredient_id, p_kind, round(p_qty * r.qty, 3), p_ref, app_user_id());
      UPDATE products SET stock = stock + round(p_qty * r.qty, 3), updated_at = now() WHERE tenant_id = t AND id = r.ingredient_id;
    END LOOP;
  ELSIF (SELECT track_stock FROM products WHERE tenant_id = t AND id = p_product) THEN
    INSERT INTO stock_moves (tenant_id, product_id, kind, qty, ref_id, user_id)
    VALUES (t, p_product, p_kind, p_qty, p_ref, app_user_id());
    UPDATE products SET stock = stock + p_qty, updated_at = now() WHERE tenant_id = t AND id = p_product;
  END IF;
END $$;

-- Qulflanadigan tovarlar: o'zi + retsept masalliqlari (ID tartibida — deadlock bo'lmasin)
-- (PL/pgSQL: PERFORM barcha qatorlarni o'qiydi; SQL funksiya birinchi qatorda to'xtab qolardi)
CREATE FUNCTION lock_products(p_ids uuid[]) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM products
  WHERE tenant_id = app_tenant() AND id IN (
    SELECT unnest(p_ids)
    UNION SELECT ingredient_id FROM recipe_items WHERE tenant_id = app_tenant() AND product_id = ANY (p_ids))
  ORDER BY id FOR UPDATE;
END $$;

-- p: {id, track_stock?, items?: [{ingredient_id, qty}]} — items berilsa retsept almashtiriladi ([] — o'chiriladi)
CREATE FUNCTION set_recipe(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  t   uuid := ctx_require();
  pid uuid := (p->>'id')::uuid;
  bad jsonb;
BEGIN
  PERFORM tenant_writable();
  PERFORM 1 FROM products WHERE tenant_id = t AND id = pid FOR UPDATE;
  IF NOT FOUND THEN PERFORM app_error('product_not_found'); END IF;
  IF p ? 'track_stock' THEN
    UPDATE products SET track_stock = (p->>'track_stock')::boolean, updated_at = now() WHERE tenant_id = t AND id = pid;
  END IF;
  IF jsonb_typeof(p->'items') = 'array' THEN
    IF jsonb_array_length(p->'items') > 50 THEN PERFORM app_error('items_count', jsonb_build_object('max', 50)); END IF;
    -- Masalliq: mavjud, o'zi emas, o'zi retseptli emas (ichma-ich retsept yo'q), miqdori musbat
    SELECT jsonb_agg(e) INTO bad FROM jsonb_array_elements(p->'items') e
    LEFT JOIN products i ON i.tenant_id = t AND i.id = (e->>'ingredient_id')::uuid
    WHERE i.id IS NULL OR i.archived OR i.id = pid OR coalesce((e->>'qty')::numeric, 0) <= 0
       OR EXISTS (SELECT 1 FROM recipe_items x WHERE x.tenant_id = t AND x.product_id = i.id);
    IF bad IS NOT NULL THEN PERFORM app_error('invalid_recipe', jsonb_build_object('items', bad)); END IF;
    IF EXISTS (SELECT 1 FROM recipe_items WHERE tenant_id = t AND ingredient_id = pid) AND jsonb_array_length(p->'items') > 0 THEN
      PERFORM app_error('invalid_recipe', jsonb_build_object('reason', 'masalliq retseptli bo''lolmaydi'));
    END IF;
    DELETE FROM recipe_items WHERE tenant_id = t AND product_id = pid;
    INSERT INTO recipe_items (tenant_id, product_id, ingredient_id, qty)
    SELECT t, pid, (e->>'ingredient_id')::uuid, sum((e->>'qty')::numeric)
    FROM jsonb_array_elements(p->'items') e GROUP BY 1, 2, 3;
  END IF;
  PERFORM audit('product.recipe', 'product', pid, p);
  RETURN jsonb_build_object('id', pid, 'track_stock', (SELECT track_stock FROM products WHERE tenant_id = t AND id = pid),
    'cost', round(product_unit_cost(pid)));
END $$;

-- ---------------------------------------------------------------- sotuv funksiyalari (012 versiyalari + retsept, xizmat haqi)

-- p: {idempotency_key, payment_type, items: [{product_id, qty}], customer?, due_date?, offline_created_at?, discount?, service?}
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

  -- Oddiy tovar qoldig'i oldindan; retsept masalliqlari — qoldiq triggeri (stock_moves_apply) tekshiradi
  SELECT jsonb_agg(jsonb_build_object('product_id', pr.id, 'name', pr.name, 'stock', pr.stock, 'requested', _req.q))
  INTO bad
  FROM jsonb_to_recordset(req) AS _req(pid uuid, q numeric, ord int) JOIN products pr ON pr.tenant_id = t AND pr.id = _req.pid
  WHERE pr.track_stock AND pr.stock < _req.q
    AND NOT EXISTS (SELECT 1 FROM recipe_items ri WHERE ri.tenant_id = t AND ri.product_id = pr.id);
  IF bad IS NOT NULL THEN PERFORM app_error('insufficient_stock', jsonb_build_object('items', bad)); END IF;

  SELECT coalesce(sum(round(_req.q * pr.sell_price)), 0)::bigint,
         coalesce(sum(round(_req.q * product_unit_cost(pr.id))), 0)::bigint
  INTO gross, cst
  FROM jsonb_to_recordset(req) AS _req(pid uuid, q numeric, ord int) JOIN products pr ON pr.tenant_id = t AND pr.id = _req.pid;

  IF disc < 0 OR disc > gross THEN PERFORM app_error('invalid_discount', jsonb_build_object('max', gross)); END IF;
  IF disc > 0 AND coalesce(caller_role(), '') NOT IN ('owner', 'manager')
     AND disc * 100 > gross * tenant_setting_int('max_discount_pct', 10) THEN
    PERFORM app_error('discount_too_big', jsonb_build_object('max_pct', tenant_setting_int('max_discount_pct', 10),
      'max', gross * tenant_setting_int('max_discount_pct', 10) / 100));
  END IF;
  IF srv < 0 OR srv > gross THEN PERFORM app_error('invalid_service'); END IF;
  tot := gross - disc + srv;

  cust := resolve_customer(p->'customer');
  IF pay = 'nasiya' THEN
    IF cust IS NULL THEN PERFORM app_error('customer_required'); END IF;
    due := coalesce((p->>'due_date')::date, local_day(now(), tz) + tenant_setting_int('nasiya_days', 7));
    IF due < local_day(now(), tz) THEN PERFORM app_error('due_date_past'); END IF;
  END IF;

  off := (p->>'offline_created_at')::timestamptz;
  IF off IS NOT NULL AND (off > now() + interval '5 minutes' OR off < now() - interval '7 days') THEN
    off := NULL;
  END IF;

  INSERT INTO sales (tenant_id, id, offline_created_at, cashier_id, payment_type, customer_id,
                     due_date, total, cost, profit, discount, service)
  VALUES (t, sid, off, app_user_id(), pay, cust, due, tot, cst, tot - cst, disc, srv);

  FOR r IN
    SELECT _req.pid, _req.q, pr.sell_price, product_unit_cost(pr.id) AS unit_cost
    FROM jsonb_to_recordset(req) AS _req(pid uuid, q numeric, ord int) JOIN products pr ON pr.tenant_id = t AND pr.id = _req.pid
    ORDER BY _req.ord
  LOOP
    line := line + 1;
    INSERT INTO sale_items (tenant_id, sale_id, line_no, product_id, qty, price, amount, cost)
    VALUES (t, sid, line, r.pid, r.q, r.sell_price,
            round(r.q * r.sell_price)::bigint, round(r.q * r.unit_cost)::bigint);
    PERFORM stock_apply(r.pid, -r.q, 'sotuv', sid);
  END LOOP;

  res := jsonb_build_object(
    'id', sid, 'total', tot, 'profit', tot - cst, 'payment_type', pay, 'discount', disc, 'service', srv,
    'customer_id', cust, 'due_date', due, 'created_at', now());

  PERFORM audit('sale.create', 'sale', sid,
    jsonb_build_object('total', tot, 'discount', disc, 'service', srv, 'payment_type', pay, 'lines', line, 'customer_id', cust));
  PERFORM emit('sale.created', jsonb_build_object(
    'sale_id', sid, 'day', local_day(now(), tz), 'total', tot, 'profit', tot - cst, 'payment_type', pay));
  PERFORM idem_finish(k, res);
  RETURN res;
END $$;

CREATE OR REPLACE FUNCTION cancel_sale(p_sale uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  t  uuid := ctx_require();
  tz text;
  s  record;
  r  record;
BEGIN
  tz := tenant_writable();
  IF coalesce(btrim(p_reason), '') = '' THEN PERFORM app_error('reason_required'); END IF;
  SELECT * INTO s FROM sales WHERE tenant_id = t AND id = p_sale FOR UPDATE;
  IF NOT FOUND THEN PERFORM app_error('sale_not_found'); END IF;
  IF s.status = 'cancelled' THEN PERFORM app_error('sale_already_cancelled'); END IF;

  PERFORM lock_products(ARRAY(SELECT product_id FROM sale_items WHERE tenant_id = t AND sale_id = p_sale));
  FOR r IN SELECT product_id, sum(qty) AS q FROM sale_items
           WHERE tenant_id = t AND sale_id = p_sale GROUP BY product_id HAVING sum(qty) > 0 ORDER BY product_id
  LOOP
    PERFORM stock_apply(r.product_id, r.q, 'qaytarish', p_sale);
  END LOOP;

  UPDATE sales SET status = 'cancelled', cancelled_at = now(), cancelled_by = app_user_id(),
                   cancel_reason = btrim(p_reason)
  WHERE tenant_id = t AND id = p_sale;

  PERFORM audit('sale.cancel', 'sale', p_sale, jsonb_build_object('reason', p_reason, 'total', s.total));
  PERFORM emit('sale.cancelled', jsonb_build_object('sale_id', p_sale, 'day', local_day(s.created_at, tz)));
  RETURN jsonb_build_object('id', p_sale, 'status', 'cancelled');
END $$;

-- Qisman qaytarish: chegirma va xizmat haqi qaytarilgan ulushga mutanosib kamayadi.
CREATE OR REPLACE FUNCTION return_sale(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  t     uuid := ctx_require();
  tz    text;
  k     text := p->>'idempotency_key';
  prev  jsonb;
  sid   uuid := (p->>'sale_id')::uuid;
  rsn   text := btrim(coalesce(p->>'reason', ''));
  s     record;
  r     record;
  l     record;
  req   jsonb;
  bad   jsonb;
  gross bigint;
  ramt  bigint := 0;
  rcst  bigint := 0;
  left_q numeric;
  take  numeric;
  a     bigint;
  c     bigint;
  d_part bigint;
  s_part bigint;
  refund bigint;
  res   jsonb;
BEGIN
  tz := tenant_writable();
  prev := idem_begin(k, p - 'idempotency_key');
  IF prev IS NOT NULL THEN RETURN prev; END IF;
  IF rsn = '' THEN PERFORM app_error('reason_required'); END IF;
  IF jsonb_typeof(p->'items') <> 'array' OR jsonb_array_length(p->'items') = 0 THEN PERFORM app_error('items_required'); END IF;

  SELECT * INTO s FROM sales WHERE tenant_id = t AND id = sid FOR UPDATE;
  IF NOT FOUND THEN PERFORM app_error('sale_not_found'); END IF;
  IF s.status = 'cancelled' THEN PERFORM app_error('sale_already_cancelled'); END IF;

  SELECT jsonb_agg(jsonb_build_object('pid', pid, 'q', q)) INTO req
  FROM (SELECT (e->>'product_id')::uuid AS pid, sum((e->>'qty')::numeric) AS q
        FROM jsonb_array_elements(p->'items') AS x(e) GROUP BY 1) g;
  IF EXISTS (SELECT 1 FROM jsonb_to_recordset(req) AS _r(pid uuid, q numeric) WHERE pid IS NULL OR q IS NULL OR q <= 0) THEN
    PERFORM app_error('invalid_qty');
  END IF;

  PERFORM lock_products(ARRAY(SELECT pid FROM jsonb_to_recordset(req) AS _r(pid uuid, q numeric)));

  SELECT jsonb_agg(jsonb_build_object('product_id', _r.pid, 'requested', _r.q, 'sold', coalesce(i.q, 0))) INTO bad
  FROM jsonb_to_recordset(req) AS _r(pid uuid, q numeric)
  LEFT JOIN (SELECT product_id, sum(qty) AS q FROM sale_items WHERE tenant_id = t AND sale_id = sid GROUP BY 1) i
    ON i.product_id = _r.pid
  WHERE coalesce(i.q, 0) < _r.q;
  IF bad IS NOT NULL THEN PERFORM app_error('return_too_much', jsonb_build_object('items', bad)); END IF;

  SELECT jsonb_agg(jsonb_build_object('product_id', pr.id, 'name', pr.name, 'unit', pr.unit)) INTO bad
  FROM jsonb_to_recordset(req) AS _r(pid uuid, q numeric) JOIN products pr ON pr.tenant_id = t AND pr.id = _r.pid
  WHERE unit_whole(pr.unit) AND _r.q <> trunc(_r.q);
  IF bad IS NOT NULL THEN PERFORM app_error('qty_whole', jsonb_build_object('items', bad)); END IF;

  IF NOT EXISTS (
    SELECT 1 FROM (SELECT product_id, sum(qty) AS q FROM sale_items WHERE tenant_id = t AND sale_id = sid GROUP BY 1) i
    LEFT JOIN jsonb_to_recordset(req) AS _r(pid uuid, q numeric) ON _r.pid = i.product_id
    WHERE i.q > coalesce(_r.q, 0)) THEN
    PERFORM app_error('return_all');
  END IF;

  SELECT coalesce(sum(amount), 0) INTO gross FROM sale_items WHERE tenant_id = t AND sale_id = sid;

  FOR r IN SELECT pid, q FROM jsonb_to_recordset(req) AS _r(pid uuid, q numeric) ORDER BY pid LOOP
    left_q := r.q;
    FOR l IN SELECT line_no, qty, price, amount, cost FROM sale_items
             WHERE tenant_id = t AND sale_id = sid AND product_id = r.pid AND qty > 0 ORDER BY line_no
    LOOP
      EXIT WHEN left_q <= 0;
      take := least(l.qty, left_q);
      a := CASE WHEN take = l.qty THEN l.amount ELSE round(take * l.price)::bigint END;
      c := CASE WHEN take = l.qty THEN l.cost ELSE round(l.cost * take / l.qty)::bigint END;
      UPDATE sale_items SET qty = qty - take, returned_qty = returned_qty + take,
                            amount = amount - a, cost = cost - c
      WHERE tenant_id = t AND sale_id = sid AND line_no = l.line_no;
      ramt := ramt + a; rcst := rcst + c; left_q := left_q - take;
    END LOOP;
    PERFORM stock_apply(r.pid, r.q, 'qaytarish', sid);
  END LOOP;

  -- Mijozga qaytariladigan pul: tovar summasi − chegirma ulushi + xizmat haqi ulushi
  d_part := CASE WHEN gross = 0 THEN 0 ELSE round(s.discount::numeric * ramt / gross)::bigint END;
  s_part := CASE WHEN gross = 0 THEN 0 ELSE round(s.service::numeric * ramt / gross)::bigint END;
  refund := ramt - d_part + s_part;
  UPDATE sales SET total = total - refund, discount = discount - d_part, service = service - s_part,
                   cost = cost - rcst, profit = (total - refund) - (cost - rcst), returned = returned + refund
  WHERE tenant_id = t AND id = sid;

  res := (SELECT jsonb_build_object('id', id, 'total', total, 'profit', profit, 'refund', refund, 'returned', returned)
          FROM sales WHERE tenant_id = t AND id = sid);
  PERFORM audit('sale.return', 'sale', sid, jsonb_build_object('reason', rsn, 'refund', refund, 'items', p->'items'));
  PERFORM emit('sale.returned', jsonb_build_object('sale_id', sid, 'day', local_day(s.created_at, tz)));
  PERFORM idem_finish(k, res);
  RETURN res;
END $$;

-- 012 versiyasi + service_pct (xizmat haqi, 0–30%).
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
  FOREACH k IN ARRAY ARRAY['nasiya_days','payable_days','report_hour','reminder_hour','work_days','max_discount_pct','service_pct'] LOOP
    IF p ? k THEN
      v := (p->>k)::int;
      IF (k IN ('nasiya_days','payable_days') AND (v < 0 OR v > 365))
         OR (k LIKE '%_hour' AND (v < 0 OR v > 23))
         OR (k = 'work_days' AND (v < 1 OR v > 31))
         OR (k = 'max_discount_pct' AND (v < 0 OR v > 100))
         OR (k = 'service_pct' AND (v < 0 OR v > 30)) THEN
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

-- To'lov: "biznes" tarifi asosiy modullarni qo'shadi, boshqa yoqilganlarini (restoran va h.k.) o'chirmaydi.
CREATE OR REPLACE FUNCTION billing_apply_paid(p_invoice uuid, p_provider text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE inv record; tz text; today date;
BEGIN
  SELECT * INTO inv FROM billing_invoices WHERE id = p_invoice FOR UPDATE;
  IF inv.status = 'paid' THEN RETURN; END IF;
  UPDATE billing_invoices SET status = 'paid', provider = p_provider, paid_at = now() WHERE id = p_invoice;
  SELECT timezone INTO tz FROM tenants WHERE id = inv.tenant_id;
  today := local_day(now(), tz);
  UPDATE tenants SET
    plan = inv.plan,
    subscription_until = greatest(coalesce(subscription_until, today), today) + make_interval(months => inv.months),
    status = CASE WHEN status = 'readonly' THEN 'active' ELSE status END,
    modules = CASE WHEN inv.plan = 'biznes'
                THEN ARRAY(SELECT DISTINCT m FROM unnest(modules || ARRAY['shop','staff','crm']) m ORDER BY m)
                ELSE modules END
  WHERE id = inv.tenant_id;
  INSERT INTO audit_log (tenant_id, user_id, action, entity, entity_id, data)
  VALUES (inv.tenant_id, NULL, 'billing.paid', 'tenant', inv.tenant_id,
          jsonb_build_object('invoice', inv.number, 'provider', p_provider, 'amount', inv.amount, 'months', inv.months));
  INSERT INTO outbox (tenant_id, topic, payload)
  VALUES (inv.tenant_id, 'billing.paid', jsonb_build_object('invoice', inv.number, 'plan', inv.plan, 'months', inv.months));
END $$;

-- ---------------------------------------------------------------- zal: stollar va buyurtmalar

-- p: {id?, name, zone?, seats?, sort?, archived?}
CREATE FUNCTION rest_save_table(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  t   uuid := ctx_require();
  tid uuid := (p->>'id')::uuid;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('restaurant');
  IF tid IS NULL THEN
    INSERT INTO rest_tables (tenant_id, name, zone, seats, sort)
    VALUES (t, btrim(p->>'name'), coalesce(btrim(p->>'zone'), ''), coalesce((p->>'seats')::int, 4), coalesce((p->>'sort')::int, 0))
    RETURNING id INTO tid;
  ELSE
    IF coalesce((p->>'archived')::boolean, false)
       AND EXISTS (SELECT 1 FROM rest_orders WHERE tenant_id = t AND table_id = tid AND status = 'open') THEN
      PERFORM app_error('table_busy');
    END IF;
    UPDATE rest_tables SET name = coalesce(btrim(p->>'name'), name), zone = coalesce(btrim(p->>'zone'), zone),
           seats = coalesce((p->>'seats')::int, seats), sort = coalesce((p->>'sort')::int, sort),
           archived = coalesce((p->>'archived')::boolean, archived)
    WHERE tenant_id = t AND id = tid;
    IF NOT FOUND THEN PERFORM app_error('table_not_found'); END IF;
  END IF;
  PERFORM audit('rest.table', 'rest_table', tid, p);
  RETURN jsonb_build_object('id', tid);
EXCEPTION WHEN unique_violation THEN
  PERFORM app_error('table_exists');
END $$;

-- Stolga buyurtma ochish (stol band bo'lsa — mavjud buyurtma qaytadi). p: {table_id?, guests?, note?}
CREATE FUNCTION rest_order_open(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  t   uuid := ctx_require();
  tz  text;
  tid uuid := (p->>'table_id')::uuid;
  oid uuid;
  num int;
BEGIN
  tz := tenant_writable();
  PERFORM require_module('restaurant');
  IF tid IS NOT NULL THEN
    PERFORM 1 FROM rest_tables WHERE tenant_id = t AND id = tid AND NOT archived FOR UPDATE;
    IF NOT FOUND THEN PERFORM app_error('table_not_found'); END IF;
    SELECT id INTO oid FROM rest_orders WHERE tenant_id = t AND table_id = tid AND status = 'open';
    IF oid IS NOT NULL THEN RETURN jsonb_build_object('id', oid, 'existing', true); END IF;
  END IF;
  -- Kunlik raqam (bir vaqtda ikki buyurtma bir xil raqam olmasin)
  PERFORM pg_advisory_xact_lock(hashtext('rest_order_number:' || t::text));
  SELECT coalesce(max(number), 0) + 1 INTO num FROM rest_orders
  WHERE tenant_id = t AND opened_at >= (local_day(now(), tz)::timestamp AT TIME ZONE tz);
  INSERT INTO rest_orders (tenant_id, number, table_id, waiter_id, guests, note)
  VALUES (t, num, tid, app_user_id(), coalesce((p->>'guests')::int, 1), coalesce(btrim(p->>'note'), ''))
  RETURNING id INTO oid;
  PERFORM audit('rest.order_open', 'rest_order', oid, p);
  RETURN jsonb_build_object('id', oid, 'number', num, 'existing', false);
END $$;

-- Buyurtmaga taom qo'shish (darhol oshxonaga). p: {order_id, items: [{product_id, qty, note?}]}
CREATE FUNCTION rest_order_add(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  t   uuid := ctx_require();
  oid uuid := (p->>'order_id')::uuid;
  st  text;
  bad jsonb;
  n   int;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('restaurant');
  SELECT status INTO st FROM rest_orders WHERE tenant_id = t AND id = oid FOR UPDATE;
  IF st IS NULL THEN PERFORM app_error('order_not_found'); END IF;
  IF st <> 'open' THEN PERFORM app_error('order_closed'); END IF;
  IF jsonb_typeof(p->'items') <> 'array' OR jsonb_array_length(p->'items') NOT BETWEEN 1 AND 100 THEN
    PERFORM app_error('items_required');
  END IF;
  SELECT jsonb_agg(e) INTO bad FROM jsonb_array_elements(p->'items') e
  LEFT JOIN products pr ON pr.tenant_id = t AND pr.id = (e->>'product_id')::uuid
  WHERE pr.id IS NULL OR pr.archived OR coalesce((e->>'qty')::numeric, 0) <= 0 OR (e->>'qty')::numeric > 1000
     OR (unit_whole(pr.unit) AND (e->>'qty')::numeric <> trunc((e->>'qty')::numeric));
  IF bad IS NOT NULL THEN PERFORM app_error('invalid_item', jsonb_build_object('items', bad)); END IF;
  INSERT INTO rest_order_items (tenant_id, order_id, product_id, qty, price, note, created_by)
  SELECT t, oid, pr.id, (e->>'qty')::numeric, pr.sell_price, left(coalesce(btrim(e->>'note'), ''), 200), app_user_id()
  FROM jsonb_array_elements(p->'items') e JOIN products pr ON pr.tenant_id = t AND pr.id = (e->>'product_id')::uuid;
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM emit('rest.items_added', jsonb_build_object('order_id', oid, 'count', n));
  RETURN jsonb_build_object('order_id', oid, 'added', n);
END $$;

-- Qator holati. Oshxona: new → cooking → ready; ofitsiant: ready → served.
-- Bekor qilish: yangi qatorni — istalgan, tayyorlanganini — faqat egasi/boshqaruvchi.
CREATE FUNCTION rest_item_set(p_item uuid, p_status text) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  t  uuid := ctx_require();
  it record;
  os text;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('restaurant');
  SELECT * INTO it FROM rest_order_items WHERE tenant_id = t AND id = p_item FOR UPDATE;
  IF NOT FOUND THEN PERFORM app_error('order_not_found'); END IF;
  SELECT status INTO os FROM rest_orders WHERE tenant_id = t AND id = it.order_id;
  IF os <> 'open' THEN PERFORM app_error('order_closed'); END IF;
  IF NOT (
       (it.status = 'new' AND p_status IN ('cooking', 'ready'))
    OR (it.status = 'cooking' AND p_status = 'ready')
    OR (it.status = 'ready' AND p_status = 'served')
    OR (p_status = 'cancelled' AND it.status <> 'cancelled'
        AND (it.status = 'new' OR coalesce(caller_role(), '') IN ('owner', 'manager')))
  ) THEN
    PERFORM app_error('invalid_status', jsonb_build_object('from', it.status, 'to', p_status));
  END IF;
  UPDATE rest_order_items SET status = p_status, ready_at = CASE WHEN p_status = 'ready' THEN now() ELSE ready_at END
  WHERE tenant_id = t AND id = p_item;
  IF p_status = 'cancelled' THEN
    PERFORM audit('rest.item_cancel', 'rest_order', it.order_id, jsonb_build_object('item', p_item, 'was', it.status));
  END IF;
  RETURN jsonb_build_object('id', p_item, 'status', p_status);
END $$;

-- To'lov: buyurtma sotuvga aylanadi. p: {order_id, idempotency_key, payment_type, discount?, service?, customer?, due_date?}
-- service berilmasa — sozlamadagi foiz (service_pct). Takror chaqirilsa — o'sha sotuv qaytadi.
CREATE FUNCTION rest_order_pay(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  t     uuid := ctx_require();
  oid   uuid := (p->>'order_id')::uuid;
  o     record;
  items jsonb;
  gross bigint;
  srv   bigint;
  sale  jsonb;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('restaurant');
  SELECT * INTO o FROM rest_orders WHERE tenant_id = t AND id = oid FOR UPDATE;
  IF NOT FOUND THEN PERFORM app_error('order_not_found'); END IF;
  IF o.status = 'paid' THEN
    RETURN (SELECT jsonb_build_object('id', id, 'total', total, 'profit', profit, 'payment_type', payment_type,
              'discount', discount, 'service', service, 'customer_id', customer_id, 'due_date', due_date,
              'created_at', created_at, 'replayed', true, 'order_number', o.number)
            FROM sales WHERE tenant_id = t AND id = o.sale_id);
  END IF;
  IF o.status <> 'open' THEN PERFORM app_error('order_closed'); END IF;

  SELECT jsonb_agg(jsonb_build_object('product_id', product_id, 'qty', q)), sum(round(q * sp))::bigint INTO items, gross
  FROM (SELECT i.product_id, sum(i.qty) AS q, max(pr.sell_price) AS sp FROM rest_order_items i
        JOIN products pr ON pr.tenant_id = i.tenant_id AND pr.id = i.product_id
        WHERE i.tenant_id = t AND i.order_id = oid AND i.status <> 'cancelled' GROUP BY i.product_id) x;
  IF items IS NULL THEN PERFORM app_error('items_required'); END IF;
  srv := coalesce((p->>'service')::bigint, round(gross * tenant_setting_int('service_pct', 0) / 100.0)::bigint);

  sale := create_sale(jsonb_strip_nulls(jsonb_build_object(
    'idempotency_key', p->>'idempotency_key', 'payment_type', p->>'payment_type', 'items', items,
    'discount', (p->>'discount')::bigint, 'service', srv, 'customer', p->'customer', 'due_date', p->>'due_date')));

  UPDATE rest_orders SET status = 'paid', closed_at = now(), sale_id = (sale->>'id')::uuid WHERE tenant_id = t AND id = oid;
  UPDATE rest_order_items SET status = 'served' WHERE tenant_id = t AND order_id = oid AND status IN ('new','cooking','ready');
  PERFORM audit('rest.order_pay', 'rest_order', oid, jsonb_build_object('sale_id', sale->>'id', 'total', sale->'total'));
  RETURN sale || jsonb_build_object('order_number', o.number);
END $$;

-- Buyurtmani bekor qilish (to'lovsiz yopish): egasi yoki boshqaruvchi, yoki hali hech narsa tayyorlanmagan bo'lsa — ofitsiant.
CREATE FUNCTION rest_order_cancel(p_order uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  t uuid := ctx_require();
  o record;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('restaurant');
  IF coalesce(btrim(p_reason), '') = '' THEN PERFORM app_error('reason_required'); END IF;
  SELECT * INTO o FROM rest_orders WHERE tenant_id = t AND id = p_order FOR UPDATE;
  IF NOT FOUND THEN PERFORM app_error('order_not_found'); END IF;
  IF o.status <> 'open' THEN PERFORM app_error('order_closed'); END IF;
  IF coalesce(caller_role(), '') NOT IN ('owner', 'manager')
     AND EXISTS (SELECT 1 FROM rest_order_items WHERE tenant_id = t AND order_id = p_order AND status NOT IN ('new', 'cancelled')) THEN
    PERFORM app_error('forbidden');
  END IF;
  UPDATE rest_orders SET status = 'cancelled', closed_at = now(), cancel_reason = btrim(p_reason) WHERE tenant_id = t AND id = p_order;
  UPDATE rest_order_items SET status = 'cancelled' WHERE tenant_id = t AND order_id = p_order AND status <> 'cancelled';
  PERFORM audit('rest.order_cancel', 'rest_order', p_order, jsonb_build_object('reason', p_reason));
  RETURN jsonb_build_object('id', p_order, 'status', 'cancelled');
END $$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT SELECT, INSERT, DELETE ON recipe_items TO app_user;
GRANT SELECT, INSERT, UPDATE ON rest_tables, rest_orders, rest_order_items TO app_user;
GRANT SELECT ON recipe_items, rest_tables, rest_orders, rest_order_items TO app_worker;
GRANT EXECUTE ON FUNCTION product_unit_cost(uuid), stock_apply(uuid, numeric, text, uuid), lock_products(uuid[]),
  set_recipe(jsonb), create_sale(jsonb), cancel_sale(uuid, text), return_sale(jsonb), update_tenant_settings(jsonb),
  rest_save_table(jsonb), rest_order_open(jsonb), rest_order_add(jsonb), rest_item_set(uuid, text),
  rest_order_pay(jsonb), rest_order_cancel(uuid, text) TO app_user;
