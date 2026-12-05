-- 017: Ulgurji savdo moduli (ERPNext: Price List, Sales Order → Delivery, Credit Limit).
-- 1) Narx turlari (price_lists): har tovar uchun narx; ro'yxatda yo'q tovar — oddiy sotuv narxi.
--    Mijozga narx turi biriktiriladi; create_sale narxni shu ro'yxatdan oladi (yoki so'rovdagi price_list_id dan).
-- 2) Qarz limiti (customers.credit_limit): nasiyadan keyin qarz limitdan oshsa — rad (credit_limit).
-- 3) Buyurtma: new → packing (yig'ilmoqda) → delivered (yetkazildi = sotuv, tovar ombordan chiqadi); bekor.
-- 4) Rol: savdo agenti (agent).

ALTER TABLE users DROP CONSTRAINT users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check
  CHECK (role IN ('owner','manager','cashier','crm_manager','staff','waiter','cook','master','agent'));

CREATE TABLE price_lists (
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  id        uuid NOT NULL DEFAULT uuid_v7(),
  name      text NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  archived  boolean NOT NULL DEFAULT false,
  PRIMARY KEY (tenant_id, id)
);
CREATE UNIQUE INDEX price_lists_name ON price_lists (tenant_id, lower(name)) WHERE NOT archived;

CREATE TABLE price_list_items (
  tenant_id  uuid NOT NULL,
  list_id    uuid NOT NULL,
  product_id uuid NOT NULL,
  price      bigint NOT NULL CHECK (price >= 0),
  PRIMARY KEY (tenant_id, list_id, product_id),
  FOREIGN KEY (tenant_id, list_id) REFERENCES price_lists (tenant_id, id),
  FOREIGN KEY (tenant_id, product_id) REFERENCES products (tenant_id, id)
);

ALTER TABLE customers ADD COLUMN price_list_id uuid;
ALTER TABLE customers ADD COLUMN credit_limit bigint CHECK (credit_limit >= 0);
ALTER TABLE customers ADD CONSTRAINT customers_price_list_fk FOREIGN KEY (tenant_id, price_list_id) REFERENCES price_lists (tenant_id, id);
ALTER TABLE sales ADD COLUMN price_list_id uuid;

CREATE TABLE ws_orders (
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  id           uuid NOT NULL DEFAULT uuid_v7(),
  branch_id    uuid NOT NULL DEFAULT current_branch(),
  number       int NOT NULL,
  customer_id  uuid NOT NULL,
  agent_id     uuid NOT NULL,
  status       text NOT NULL DEFAULT 'new' CHECK (status IN ('new','packing','delivered','cancelled')),
  deliver_on   date,
  address      text NOT NULL DEFAULT '' CHECK (length(address) <= 300),
  note         text NOT NULL DEFAULT '' CHECK (length(note) <= 500),
  created_at   timestamptz NOT NULL DEFAULT now(),
  closed_at    timestamptz,
  sale_id      uuid,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id),
  FOREIGN KEY (tenant_id, agent_id) REFERENCES users (tenant_id, id),
  FOREIGN KEY (tenant_id, sale_id) REFERENCES sales (tenant_id, id)
);
CREATE INDEX ws_orders_status ON ws_orders (tenant_id, status, created_at DESC);

CREATE TABLE ws_order_items (
  tenant_id  uuid NOT NULL,
  order_id   uuid NOT NULL,
  line_no    smallint NOT NULL,
  product_id uuid NOT NULL,
  qty        numeric(14,3) NOT NULL CHECK (qty > 0),
  price      bigint NOT NULL CHECK (price >= 0),
  PRIMARY KEY (tenant_id, order_id, line_no),
  FOREIGN KEY (tenant_id, order_id) REFERENCES ws_orders (tenant_id, id),
  FOREIGN KEY (tenant_id, product_id) REFERENCES products (tenant_id, id)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['price_lists', 'price_list_items', 'ws_orders', 'ws_order_items'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
  END LOOP;
END $$;

-- Tovar narxi narx turi bo'yicha (ro'yxatda bo'lmasa — sotuv narxi)
CREATE FUNCTION list_price(p_product uuid, p_list uuid) RETURNS bigint
LANGUAGE sql STABLE AS $$
  SELECT coalesce((SELECT price FROM price_list_items WHERE tenant_id = app_tenant() AND list_id = p_list AND product_id = p_product),
                  (SELECT sell_price FROM products WHERE tenant_id = app_tenant() AND id = p_product));
$$;

-- ---------------------------------------------------------------- sotuv (015 versiyasi + narx turi, qarz limiti)

-- p: {..., price_list_id?} — berilmasa mijozning narx turi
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

  IF disc < 0 OR disc > gross THEN PERFORM app_error('invalid_discount', jsonb_build_object('max', gross)); END IF;
  IF disc > 0 AND coalesce(caller_role(), '') NOT IN ('owner', 'manager')
     AND disc * 100 > gross * tenant_setting_int('max_discount_pct', 10) THEN
    PERFORM app_error('discount_too_big', jsonb_build_object('max_pct', tenant_setting_int('max_discount_pct', 10),
      'max', gross * tenant_setting_int('max_discount_pct', 10) / 100));
  END IF;
  IF srv < 0 OR srv > gross THEN PERFORM app_error('invalid_service'); END IF;
  tot := gross - disc + srv;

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

  INSERT INTO sales (tenant_id, id, offline_created_at, cashier_id, payment_type, customer_id,
                     due_date, total, cost, profit, discount, service, price_list_id)
  VALUES (t, sid, off, app_user_id(), pay, cust, due, tot, cst, tot - cst, disc, srv, plist);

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
    'customer_id', cust, 'due_date', due, 'created_at', now());

  PERFORM audit('sale.create', 'sale', sid,
    jsonb_build_object('total', tot, 'discount', disc, 'service', srv, 'payment_type', pay, 'lines', line, 'customer_id', cust,
      'price_list_id', plist));
  PERFORM emit('sale.created', jsonb_build_object(
    'sale_id', sid, 'day', local_day(now(), tz), 'total', tot, 'profit', tot - cst, 'payment_type', pay));
  PERFORM idem_finish(k, res);
  RETURN res;
END $$;

-- ---------------------------------------------------------------- narx turlari, mijoz shartlari

-- p: {id?, name, archived?}
CREATE FUNCTION ws_save_price_list(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); lid uuid := (p->>'id')::uuid;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('wholesale');
  IF lid IS NULL THEN
    INSERT INTO price_lists (tenant_id, name) VALUES (t, btrim(p->>'name')) RETURNING id INTO lid;
  ELSE
    UPDATE price_lists SET name = coalesce(btrim(p->>'name'), name), archived = coalesce((p->>'archived')::boolean, archived)
    WHERE tenant_id = t AND id = lid;
    IF NOT FOUND THEN PERFORM app_error('price_list_not_found'); END IF;
  END IF;
  PERFORM audit('ws.price_list', 'price_list', lid, p);
  RETURN jsonb_build_object('id', lid);
EXCEPTION WHEN unique_violation THEN
  PERFORM app_error('price_list_exists');
END $$;

-- Narxlarni yozish: p: {list_id, items: [{product_id, price}]}; price null — ro'yxatdan olib tashlash
CREATE FUNCTION ws_set_prices(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); lid uuid := (p->>'list_id')::uuid; n int;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('wholesale');
  IF NOT EXISTS (SELECT 1 FROM price_lists WHERE tenant_id = t AND id = lid) THEN PERFORM app_error('price_list_not_found'); END IF;
  IF jsonb_typeof(p->'items') <> 'array' OR jsonb_array_length(p->'items') > 500 THEN PERFORM app_error('items_count', jsonb_build_object('max', 500)); END IF;
  DELETE FROM price_list_items i USING jsonb_array_elements(p->'items') e
  WHERE i.tenant_id = t AND i.list_id = lid AND i.product_id = (e->>'product_id')::uuid AND e->'price' = 'null'::jsonb;
  INSERT INTO price_list_items (tenant_id, list_id, product_id, price)
  SELECT t, lid, (e->>'product_id')::uuid, (e->>'price')::bigint FROM jsonb_array_elements(p->'items') e
  WHERE e->'price' <> 'null'::jsonb
  ON CONFLICT (tenant_id, list_id, product_id) DO UPDATE SET price = EXCLUDED.price;
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM audit('ws.prices', 'price_list', lid, jsonb_build_object('count', jsonb_array_length(p->'items')));
  RETURN jsonb_build_object('list_id', lid, 'saved', n);
END $$;

-- Mijoz shartlari: p: {customer_id, price_list_id?: uuid|null, credit_limit?: bigint|null}
CREATE FUNCTION ws_set_customer_terms(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); cid uuid := (p->>'customer_id')::uuid;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('wholesale');
  UPDATE customers SET
    price_list_id = CASE WHEN p ? 'price_list_id' THEN (p->>'price_list_id')::uuid ELSE price_list_id END,
    credit_limit = CASE WHEN p ? 'credit_limit' THEN (p->>'credit_limit')::bigint ELSE credit_limit END
  WHERE tenant_id = t AND id = cid;
  IF NOT FOUND THEN PERFORM app_error('customer_not_found'); END IF;
  PERFORM audit('ws.customer_terms', 'customer', cid, p);
  RETURN jsonb_build_object('customer_id', cid);
END $$;

-- ---------------------------------------------------------------- buyurtmalar

-- p: {id?, customer: {id}|{name, phone?}, deliver_on?, address?, note?, items?: [{product_id, qty}]}
-- Narx — mijozning narx turidan (saqlash paytida, ko'rsatish uchun); yetkazishda sotuv joriy narx bilan yoziladi.
CREATE FUNCTION ws_order_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  t     uuid := ctx_require();
  oid   uuid := (p->>'id')::uuid;
  st    text;
  cust  uuid;
  plist uuid;
  num   int;
  bad   jsonb;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('wholesale');
  IF oid IS NOT NULL THEN
    SELECT status, customer_id INTO st, cust FROM ws_orders WHERE tenant_id = t AND id = oid FOR UPDATE;
    IF st IS NULL THEN PERFORM app_error('order_not_found'); END IF;
    IF st IN ('delivered', 'cancelled') THEN PERFORM app_error('order_closed'); END IF;
  END IF;
  IF p ? 'customer' THEN cust := resolve_customer(p->'customer'); END IF;
  IF cust IS NULL THEN PERFORM app_error('customer_required'); END IF;
  plist := (SELECT price_list_id FROM customers WHERE tenant_id = t AND id = cust);

  IF jsonb_typeof(p->'items') = 'array' THEN
    IF jsonb_array_length(p->'items') > 200 THEN PERFORM app_error('items_count', jsonb_build_object('max', 200)); END IF;
    SELECT jsonb_agg(e) INTO bad FROM jsonb_array_elements(p->'items') e
    LEFT JOIN products pr ON pr.tenant_id = t AND pr.id = (e->>'product_id')::uuid
    WHERE pr.id IS NULL OR pr.archived OR coalesce((e->>'qty')::numeric, 0) <= 0
       OR (unit_whole(pr.unit) AND (e->>'qty')::numeric <> trunc((e->>'qty')::numeric));
    IF bad IS NOT NULL THEN PERFORM app_error('invalid_item', jsonb_build_object('items', bad)); END IF;
  END IF;

  IF oid IS NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('ws_order_number:' || t::text));
    SELECT coalesce(max(number), 0) + 1 INTO num FROM ws_orders WHERE tenant_id = t;
    INSERT INTO ws_orders (tenant_id, number, customer_id, agent_id, deliver_on, address, note)
    VALUES (t, num, cust, app_user_id(), (p->>'deliver_on')::date, coalesce(btrim(p->>'address'), ''), coalesce(btrim(p->>'note'), ''))
    RETURNING id INTO oid;
  ELSE
    UPDATE ws_orders SET customer_id = cust,
           deliver_on = CASE WHEN p ? 'deliver_on' THEN (p->>'deliver_on')::date ELSE deliver_on END,
           address = coalesce(btrim(p->>'address'), address), note = coalesce(btrim(p->>'note'), note)
    WHERE tenant_id = t AND id = oid;
  END IF;

  IF jsonb_typeof(p->'items') = 'array' THEN
    DELETE FROM ws_order_items WHERE tenant_id = t AND order_id = oid;
    INSERT INTO ws_order_items (tenant_id, order_id, line_no, product_id, qty, price)
    SELECT t, oid, row_number() OVER (), pr.id, (e->>'qty')::numeric, list_price(pr.id, plist)
    FROM jsonb_array_elements(p->'items') e JOIN products pr ON pr.tenant_id = t AND pr.id = (e->>'product_id')::uuid;
  END IF;
  PERFORM audit('ws.order_save', 'ws_order', oid, p - 'items');
  RETURN (SELECT jsonb_build_object('id', id, 'number', number) FROM ws_orders WHERE tenant_id = t AND id = oid);
END $$;

-- Holat: new → packing; bekor — yetkazilmaganini
CREATE FUNCTION ws_order_status(p_id uuid, p_status text) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); st text;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('wholesale');
  SELECT status INTO st FROM ws_orders WHERE tenant_id = t AND id = p_id FOR UPDATE;
  IF st IS NULL THEN PERFORM app_error('order_not_found'); END IF;
  IF NOT ((st = 'new' AND p_status = 'packing') OR (p_status = 'cancelled' AND st IN ('new', 'packing'))) THEN
    PERFORM app_error('invalid_status', jsonb_build_object('from', st, 'to', p_status));
  END IF;
  UPDATE ws_orders SET status = p_status, closed_at = CASE WHEN p_status = 'cancelled' THEN now() END WHERE tenant_id = t AND id = p_id;
  PERFORM audit('ws.order_status', 'ws_order', p_id, jsonb_build_object('from', st, 'to', p_status));
  RETURN jsonb_build_object('id', p_id, 'status', p_status);
END $$;

-- Yetkazildi: sotuv yoziladi (mijozning narx turi, qarz limiti tekshiriladi). Takror — o'sha sotuv.
-- p: {id, idempotency_key, payment_type, discount?, due_date?}
CREATE FUNCTION ws_order_deliver(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); o record; items jsonb; sale jsonb;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('wholesale');
  SELECT * INTO o FROM ws_orders WHERE tenant_id = t AND id = (p->>'id')::uuid FOR UPDATE;
  IF NOT FOUND THEN PERFORM app_error('order_not_found'); END IF;
  IF o.status = 'delivered' THEN
    RETURN (SELECT jsonb_build_object('id', id, 'total', total, 'profit', profit, 'payment_type', payment_type, 'discount', discount,
              'customer_id', customer_id, 'due_date', due_date, 'created_at', created_at, 'replayed', true) FROM sales WHERE tenant_id = t AND id = o.sale_id);
  END IF;
  IF o.status = 'cancelled' THEN PERFORM app_error('order_closed'); END IF;
  SELECT jsonb_agg(jsonb_build_object('product_id', product_id, 'qty', q)) INTO items
  FROM (SELECT product_id, sum(qty) AS q FROM ws_order_items WHERE tenant_id = t AND order_id = o.id GROUP BY product_id) x;
  IF items IS NULL THEN PERFORM app_error('items_required'); END IF;
  sale := create_sale(jsonb_strip_nulls(jsonb_build_object(
    'idempotency_key', p->>'idempotency_key', 'payment_type', p->>'payment_type', 'items', items,
    'discount', (p->>'discount')::bigint, 'customer', jsonb_build_object('id', o.customer_id), 'due_date', p->>'due_date')));
  UPDATE ws_orders SET status = 'delivered', closed_at = now(), sale_id = (sale->>'id')::uuid WHERE tenant_id = t AND id = o.id;
  PERFORM audit('ws.order_deliver', 'ws_order', o.id, jsonb_build_object('sale_id', sale->>'id', 'total', sale->'total'));
  RETURN sale || jsonb_build_object('order_number', o.number);
END $$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON price_lists, ws_orders TO app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON price_list_items TO app_user;
GRANT SELECT, INSERT, DELETE ON ws_order_items TO app_user;
GRANT SELECT ON price_lists, price_list_items, ws_orders, ws_order_items TO app_worker;
GRANT EXECUTE ON FUNCTION list_price(uuid, uuid), create_sale(jsonb), ws_save_price_list(jsonb), ws_set_prices(jsonb),
  ws_set_customer_terms(jsonb), ws_order_save(jsonb), ws_order_status(uuid, text), ws_order_deliver(jsonb) TO app_user;
