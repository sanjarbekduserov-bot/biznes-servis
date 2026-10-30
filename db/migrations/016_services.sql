-- 016: Xizmat ko'rsatish moduli (salon, sartaroshxona, ustaxona; ERPNext: Appointment, Maintenance/Support).
-- Xizmat — oddiy tovar (track_stock = false) + davomiyligi (duration_min). Ehtiyot qism — oddiy tovar (ombordan ayiriladi).
-- Bitta jadval ikki oqim uchun:
--   booking (navbat/bron): booked → in_progress → done;   bekor (cancelled), kelmadi (no_show)
--   repair (ish buyurtmasi): booked (qabul qilindi) → in_progress → ready → done (topshirildi); bekor
-- To'lovda buyurtma oddiy sotuvga aylanadi (create_sale) — hisobot, smena, nasiya o'zgarishsiz.
-- Usta ulushi (svc_masters.pct): xizmatlar summasidan foiz — daromad hisoboti.

ALTER TABLE users DROP CONSTRAINT users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check
  CHECK (role IN ('owner','manager','cashier','crm_manager','staff','waiter','cook','master'));

ALTER TABLE products ADD COLUMN duration_min int NOT NULL DEFAULT 0 CHECK (duration_min BETWEEN 0 AND 1440);

CREATE TABLE svc_masters (
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  user_id   uuid NOT NULL,
  pct       int NOT NULL DEFAULT 0 CHECK (pct BETWEEN 0 AND 100),
  active    boolean NOT NULL DEFAULT true,
  PRIMARY KEY (tenant_id, user_id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id)
);

CREATE TABLE svc_orders (
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  id          uuid NOT NULL DEFAULT uuid_v7(),
  branch_id   uuid NOT NULL DEFAULT current_branch(),
  number      int NOT NULL,
  kind        text NOT NULL CHECK (kind IN ('booking','repair')),
  customer_id uuid NOT NULL,
  master_id   uuid,
  start_at    timestamptz,
  end_at      timestamptz,
  item        text NOT NULL DEFAULT '' CHECK (length(item) <= 200),     -- ustaxona: nima qabul qilindi
  problem     text NOT NULL DEFAULT '' CHECK (length(problem) <= 1000),
  note        text NOT NULL DEFAULT '' CHECK (length(note) <= 500),
  status      text NOT NULL DEFAULT 'booked' CHECK (status IN ('booked','in_progress','ready','done','cancelled','no_show')),
  created_by  uuid NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  closed_at   timestamptz,
  sale_id     uuid,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id),
  FOREIGN KEY (tenant_id, master_id) REFERENCES users (tenant_id, id),
  FOREIGN KEY (tenant_id, sale_id) REFERENCES sales (tenant_id, id),
  CHECK (kind <> 'booking' OR (start_at IS NOT NULL AND end_at > start_at))
);
CREATE INDEX svc_orders_time ON svc_orders (tenant_id, start_at);
CREATE INDEX svc_orders_status ON svc_orders (tenant_id, kind, status);

CREATE TABLE svc_order_items (
  tenant_id  uuid NOT NULL,
  order_id   uuid NOT NULL,
  line_no    smallint NOT NULL,
  product_id uuid NOT NULL,
  qty        numeric(14,3) NOT NULL CHECK (qty > 0),
  price      bigint NOT NULL CHECK (price >= 0),
  PRIMARY KEY (tenant_id, order_id, line_no),
  FOREIGN KEY (tenant_id, order_id) REFERENCES svc_orders (tenant_id, id),
  FOREIGN KEY (tenant_id, product_id) REFERENCES products (tenant_id, id)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['svc_masters', 'svc_orders', 'svc_order_items'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
  END LOOP;
END $$;

-- p: {user_id, pct?, active?}
CREATE FUNCTION svc_save_master(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); u uuid := (p->>'user_id')::uuid;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('services');
  IF NOT EXISTS (SELECT 1 FROM users WHERE tenant_id = t AND id = u AND status = 'active') THEN PERFORM app_error('user_not_found'); END IF;
  INSERT INTO svc_masters (tenant_id, user_id, pct, active)
  VALUES (t, u, coalesce((p->>'pct')::int, 0), coalesce((p->>'active')::boolean, true))
  ON CONFLICT (tenant_id, user_id) DO UPDATE
    SET pct = coalesce((p->>'pct')::int, svc_masters.pct), active = coalesce((p->>'active')::boolean, svc_masters.active);
  PERFORM audit('svc.master', 'user', u, p);
  RETURN jsonb_build_object('user_id', u);
END $$;

-- Yaratish yoki tahrirlash (yopilmagan buyurtma).
-- p: {id?, kind, customer?: {id}|{name, phone?}, master_id?, start_at?, item?, problem?, note?, items?: [{product_id, qty}]}
-- Navbatda: tugash vaqti = boshlanish + xizmatlar davomiyligi (kamida 15 daqiqa); usta band bo'lsa — master_busy.
CREATE FUNCTION svc_order_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  t    uuid := ctx_require();
  tz   text;
  oid  uuid := (p->>'id')::uuid;
  o_cust uuid; o_mst uuid; o_start timestamptz;   -- tahrirlashda eski qiymatlar
  o_status text;
  knd  text;
  cust uuid;
  mst  uuid;
  st   timestamptz;
  en   timestamptz;
  dur  int;
  num  int;
  bad  jsonb;
BEGIN
  tz := tenant_writable();
  PERFORM require_module('services');
  IF oid IS NOT NULL THEN
    SELECT kind, customer_id, master_id, start_at, status INTO knd, o_cust, o_mst, o_start, o_status
    FROM svc_orders WHERE tenant_id = t AND id = oid FOR UPDATE;
    IF NOT FOUND THEN PERFORM app_error('order_not_found'); END IF;
    IF o_status IN ('done', 'cancelled', 'no_show') THEN PERFORM app_error('order_closed'); END IF;
  ELSE
    knd := p->>'kind';
    IF knd IS NULL OR knd NOT IN ('booking', 'repair') THEN PERFORM app_error('validation'); END IF;
  END IF;

  cust := CASE WHEN p ? 'customer' THEN resolve_customer(p->'customer') ELSE o_cust END;
  IF cust IS NULL THEN PERFORM app_error('customer_required'); END IF;
  mst := CASE WHEN p ? 'master_id' THEN (p->>'master_id')::uuid ELSE o_mst END;
  IF mst IS NOT NULL AND NOT EXISTS (SELECT 1 FROM svc_masters WHERE tenant_id = t AND user_id = mst AND active) THEN
    PERFORM app_error('master_not_found');
  END IF;

  -- Qatorlar: mavjud tovar/xizmat, donali — butun son
  IF jsonb_typeof(p->'items') = 'array' THEN
    IF jsonb_array_length(p->'items') > 50 THEN PERFORM app_error('items_count', jsonb_build_object('max', 50)); END IF;
    SELECT jsonb_agg(e) INTO bad FROM jsonb_array_elements(p->'items') e
    LEFT JOIN products pr ON pr.tenant_id = t AND pr.id = (e->>'product_id')::uuid
    WHERE pr.id IS NULL OR pr.archived OR coalesce((e->>'qty')::numeric, 0) <= 0
       OR (unit_whole(pr.unit) AND (e->>'qty')::numeric <> trunc((e->>'qty')::numeric));
    IF bad IS NOT NULL THEN PERFORM app_error('invalid_item', jsonb_build_object('items', bad)); END IF;
  END IF;

  IF knd = 'booking' THEN
    st := coalesce((p->>'start_at')::timestamptz, o_start);
    IF st IS NULL THEN PERFORM app_error('validation', jsonb_build_object('field', 'start_at')); END IF;
    SELECT coalesce(sum(pr.duration_min * (e->>'qty')::numeric), 0)::int INTO dur
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p->'items') = 'array' THEN p->'items'
           ELSE (SELECT coalesce(jsonb_agg(jsonb_build_object('product_id', product_id, 'qty', qty)), '[]'::jsonb)
                 FROM svc_order_items WHERE tenant_id = t AND order_id = oid) END) e
    JOIN products pr ON pr.tenant_id = t AND pr.id = (e->>'product_id')::uuid;
    en := st + make_interval(mins => greatest(dur, 15));
    IF mst IS NOT NULL THEN
      PERFORM 1 FROM svc_masters WHERE tenant_id = t AND user_id = mst FOR UPDATE;     -- bir vaqtda ikki bron bo'lmasin
      IF EXISTS (SELECT 1 FROM svc_orders x WHERE x.tenant_id = t AND x.master_id = mst AND x.kind = 'booking'
                 AND x.status IN ('booked', 'in_progress') AND x.id IS DISTINCT FROM oid
                 AND tstzrange(x.start_at, x.end_at) && tstzrange(st, en)) THEN
        PERFORM app_error('master_busy');
      END IF;
    END IF;
  ELSE
    st := NULL; en := NULL;
  END IF;

  IF oid IS NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('svc_order_number:' || t::text));
    SELECT coalesce(max(number), 0) + 1 INTO num FROM svc_orders WHERE tenant_id = t;
    INSERT INTO svc_orders (tenant_id, number, kind, customer_id, master_id, start_at, end_at, item, problem, note, created_by)
    VALUES (t, num, knd, cust, mst, st, en, coalesce(btrim(p->>'item'), ''), coalesce(btrim(p->>'problem'), ''),
            coalesce(btrim(p->>'note'), ''), app_user_id())
    RETURNING id INTO oid;
  ELSE
    UPDATE svc_orders SET customer_id = cust, master_id = mst, start_at = st, end_at = en,
           item = coalesce(btrim(p->>'item'), item), problem = coalesce(btrim(p->>'problem'), problem),
           note = coalesce(btrim(p->>'note'), note)
    WHERE tenant_id = t AND id = oid;
  END IF;

  IF jsonb_typeof(p->'items') = 'array' THEN
    DELETE FROM svc_order_items WHERE tenant_id = t AND order_id = oid;
    INSERT INTO svc_order_items (tenant_id, order_id, line_no, product_id, qty, price)
    SELECT t, oid, row_number() OVER (), pr.id, (e->>'qty')::numeric, pr.sell_price
    FROM jsonb_array_elements(p->'items') e JOIN products pr ON pr.tenant_id = t AND pr.id = (e->>'product_id')::uuid;
  END IF;
  PERFORM audit('svc.order_save', 'svc_order', oid, p - 'items');
  RETURN (SELECT jsonb_build_object('id', id, 'number', number, 'start_at', start_at, 'end_at', end_at)
          FROM svc_orders WHERE tenant_id = t AND id = oid);
END $$;

-- Holat. booking: booked → in_progress, booked → no_show; repair: booked → in_progress → ready.
-- Bekor qilish — to'lanmagan istalgan buyurtma. done faqat to'lov orqali.
CREATE FUNCTION svc_order_status(p_id uuid, p_status text) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); o record;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('services');
  SELECT * INTO o FROM svc_orders WHERE tenant_id = t AND id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM app_error('order_not_found'); END IF;
  IF NOT (
       (o.status = 'booked' AND p_status = 'in_progress')
    OR (o.kind = 'booking' AND o.status = 'booked' AND p_status = 'no_show')
    OR (o.kind = 'repair' AND o.status = 'in_progress' AND p_status = 'ready')
    OR (p_status = 'cancelled' AND o.status IN ('booked', 'in_progress', 'ready'))
  ) THEN
    PERFORM app_error('invalid_status', jsonb_build_object('from', o.status, 'to', p_status));
  END IF;
  UPDATE svc_orders SET status = p_status, closed_at = CASE WHEN p_status IN ('cancelled', 'no_show') THEN now() END
  WHERE tenant_id = t AND id = p_id;
  PERFORM audit('svc.order_status', 'svc_order', p_id, jsonb_build_object('from', o.status, 'to', p_status));
  RETURN jsonb_build_object('id', p_id, 'status', p_status);
END $$;

-- To'lov: buyurtma sotuvga aylanadi (mijoz — buyurtmaniki, nasiya ham mumkin). Takror chaqirilsa — o'sha sotuv.
-- p: {id, idempotency_key, payment_type, discount?, due_date?}
CREATE FUNCTION svc_order_pay(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); o record; items jsonb; sale jsonb;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('services');
  SELECT * INTO o FROM svc_orders WHERE tenant_id = t AND id = (p->>'id')::uuid FOR UPDATE;
  IF NOT FOUND THEN PERFORM app_error('order_not_found'); END IF;
  IF o.status = 'done' THEN
    RETURN (SELECT jsonb_build_object('id', id, 'total', total, 'profit', profit, 'payment_type', payment_type, 'discount', discount,
              'customer_id', customer_id, 'due_date', due_date, 'created_at', created_at, 'replayed', true) FROM sales WHERE tenant_id = t AND id = o.sale_id);
  END IF;
  IF o.status IN ('cancelled', 'no_show') THEN PERFORM app_error('order_closed'); END IF;
  SELECT jsonb_agg(jsonb_build_object('product_id', product_id, 'qty', q)) INTO items
  FROM (SELECT product_id, sum(qty) AS q FROM svc_order_items WHERE tenant_id = t AND order_id = o.id GROUP BY product_id) x;
  IF items IS NULL THEN PERFORM app_error('items_required'); END IF;
  sale := create_sale(jsonb_strip_nulls(jsonb_build_object(
    'idempotency_key', p->>'idempotency_key', 'payment_type', p->>'payment_type', 'items', items,
    'discount', (p->>'discount')::bigint, 'customer', jsonb_build_object('id', o.customer_id), 'due_date', p->>'due_date')));
  UPDATE svc_orders SET status = 'done', closed_at = now(), sale_id = (sale->>'id')::uuid WHERE tenant_id = t AND id = o.id;
  PERFORM audit('svc.order_pay', 'svc_order', o.id, jsonb_build_object('sale_id', sale->>'id', 'total', sale->'total'));
  RETURN sale || jsonb_build_object('order_number', o.number);
END $$;

-- Ustalar daromadi: davrda yopilgan buyurtmalardagi xizmatlar (qoldig'i yuritilmaydigan qatorlar) summasi × ulush.
CREATE FUNCTION svc_master_report(p_from date, p_to date) RETURNS jsonb
LANGUAGE sql STABLE AS $$
  WITH tz AS (SELECT timezone FROM tenants WHERE id = app_tenant()),
  done AS (
    SELECT o.master_id, o.id, sum(round(i.qty * i.price)) FILTER (WHERE NOT pr.track_stock) AS services
    FROM svc_orders o
    JOIN svc_order_items i ON i.tenant_id = o.tenant_id AND i.order_id = o.id
    JOIN products pr ON pr.tenant_id = i.tenant_id AND pr.id = i.product_id
    WHERE o.tenant_id = app_tenant() AND o.status = 'done' AND o.master_id IS NOT NULL
      AND o.closed_at >= (p_from::timestamp AT TIME ZONE (SELECT timezone FROM tz))
      AND o.closed_at < ((p_to + 1)::timestamp AT TIME ZONE (SELECT timezone FROM tz))
    GROUP BY o.master_id, o.id)
  SELECT coalesce(jsonb_agg(jsonb_build_object('user_id', m.user_id, 'name', u.name, 'pct', m.pct,
           'orders', coalesce(x.n, 0), 'services', coalesce(x.s, 0), 'earning', round(coalesce(x.s, 0) * m.pct / 100.0))
           ORDER BY coalesce(x.s, 0) DESC), '[]'::jsonb)
  FROM svc_masters m JOIN users u ON u.tenant_id = m.tenant_id AND u.id = m.user_id
  LEFT JOIN (SELECT master_id, count(*) AS n, sum(coalesce(services, 0)) AS s FROM done GROUP BY master_id) x ON x.master_id = m.user_id
  WHERE m.tenant_id = app_tenant() AND (m.active OR x.n > 0);
$$;

-- Xizmat ma'lumoti: davomiyligi (daqiqa) va qoldig'i yuritilmasin (xizmat). p: {id, duration_min?, track_stock?}
CREATE FUNCTION set_service_info(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); pid uuid := (p->>'id')::uuid;
BEGIN
  PERFORM tenant_writable();
  UPDATE products SET duration_min = coalesce((p->>'duration_min')::int, duration_min),
         track_stock = coalesce((p->>'track_stock')::boolean, track_stock), updated_at = now()
  WHERE tenant_id = t AND id = pid;
  IF NOT FOUND THEN PERFORM app_error('product_not_found'); END IF;
  PERFORM audit('product.service', 'product', pid, p);
  RETURN jsonb_build_object('id', pid);
END $$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON svc_masters, svc_orders TO app_user;
GRANT SELECT, INSERT, DELETE ON svc_order_items TO app_user;
GRANT SELECT ON svc_masters, svc_orders, svc_order_items TO app_worker;
GRANT EXECUTE ON FUNCTION svc_save_master(jsonb), svc_order_save(jsonb), svc_order_status(uuid, text),
  svc_order_pay(jsonb), svc_master_report(date, date), set_service_info(jsonb) TO app_user;
