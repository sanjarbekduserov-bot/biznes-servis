-- 047: Avtoyuvish (moyka) va oddiy avtoservis. Modul carwash.
-- Xizmatlar (narx, davomiyligi) → boks → mashina (davlat raqami bo'yicha karta: egasi, telefon, tashriflar tarixi) →
-- buyurtma: navbat → yuvilmoqda → tayyor → to'langan / bekor. Yuvuvchi (istalgan xodim) va uning ulushi % (buyurtmaga yoziladi,
-- standart — sozlama carwash_pct, 30). Bir boksda bir vaqtda bitta mashina yuviladi (box_busy).
-- To'lov provodkasi Dt kassa — Kt 9030.

CREATE TABLE cw_boxes (
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  id        uuid NOT NULL DEFAULT uuid_v7(),
  name      text NOT NULL CHECK (length(name) BETWEEN 1 AND 40),
  archived  boolean NOT NULL DEFAULT false,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, name)
);

CREATE TABLE cw_services (
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  id           uuid NOT NULL DEFAULT uuid_v7(),
  name         text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  price        bigint NOT NULL CHECK (price >= 0),
  duration_min smallint NOT NULL DEFAULT 20 CHECK (duration_min BETWEEN 5 AND 480),
  archived     boolean NOT NULL DEFAULT false,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, name)
);

CREATE TABLE cw_cars (
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  id         uuid NOT NULL DEFAULT uuid_v7(),
  plate      text NOT NULL CHECK (plate ~ '^[0-9A-Z]{4,12}$'),
  model      text NOT NULL DEFAULT '' CHECK (length(model) <= 80),
  owner_name text NOT NULL DEFAULT '' CHECK (length(owner_name) <= 160),
  phone      text CHECK (phone ~ '^\+998[0-9]{9}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, plate)
);

CREATE TABLE cw_orders (
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  id           uuid NOT NULL DEFAULT uuid_v7(),
  number       int NOT NULL,
  car_id       uuid NOT NULL,
  box_id       uuid,
  washer_id    uuid,
  washer_pct   smallint NOT NULL DEFAULT 30 CHECK (washer_pct BETWEEN 0 AND 100),
  status       text NOT NULL DEFAULT 'queue' CHECK (status IN ('queue','washing','done','paid','cancelled')),
  total        bigint NOT NULL DEFAULT 0 CHECK (total >= 0),
  discount     bigint NOT NULL DEFAULT 0 CHECK (discount >= 0),
  payment_type text CHECK (payment_type IN ('naqd','karta','click_payme')),
  note         text NOT NULL DEFAULT '' CHECK (length(note) <= 300),
  created_by   uuid NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  started_at   timestamptz,
  done_at      timestamptz,
  paid_at      timestamptz,
  idem_key     text,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, number),
  FOREIGN KEY (tenant_id, car_id) REFERENCES cw_cars (tenant_id, id),
  FOREIGN KEY (tenant_id, box_id) REFERENCES cw_boxes (tenant_id, id),
  FOREIGN KEY (tenant_id, washer_id) REFERENCES users (tenant_id, id),
  CHECK (discount <= total)
);
CREATE INDEX cw_orders_car ON cw_orders (tenant_id, car_id, created_at DESC);
CREATE INDEX cw_orders_day ON cw_orders (tenant_id, created_at);
CREATE UNIQUE INDEX cw_orders_idem ON cw_orders (tenant_id, idem_key) WHERE idem_key IS NOT NULL;

CREATE TABLE cw_order_items (
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  order_id   uuid NOT NULL,
  line_no    smallint NOT NULL,
  service_id uuid NOT NULL,
  name       text NOT NULL,
  price      bigint NOT NULL CHECK (price >= 0),
  PRIMARY KEY (tenant_id, order_id, line_no),
  FOREIGN KEY (tenant_id, order_id) REFERENCES cw_orders (tenant_id, id),
  FOREIGN KEY (tenant_id, service_id) REFERENCES cw_services (tenant_id, id)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['cw_boxes', 'cw_services', 'cw_cars', 'cw_orders', 'cw_order_items'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
  END LOOP;
END $$;

-- p: {id?, name, archived?}
CREATE FUNCTION cw_box_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); bid uuid := (p->>'id')::uuid;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('carwash');
  IF bid IS NULL THEN
    INSERT INTO cw_boxes (tenant_id, name) VALUES (t, btrim(p->>'name')) RETURNING id INTO bid;
  ELSE
    UPDATE cw_boxes SET name = coalesce(btrim(p->>'name'), name), archived = coalesce((p->>'archived')::boolean, archived) WHERE tenant_id = t AND id = bid;
    IF NOT FOUND THEN PERFORM app_error('box_not_found'); END IF;
  END IF;
  RETURN jsonb_build_object('id', bid);
EXCEPTION WHEN unique_violation THEN
  PERFORM app_error('box_exists');
END $$;

-- p: {id?, name, price, duration_min?, archived?}
CREATE FUNCTION cw_service_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); sid uuid := (p->>'id')::uuid;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('carwash');
  IF sid IS NULL THEN
    INSERT INTO cw_services (tenant_id, name, price, duration_min) VALUES (t, btrim(p->>'name'), (p->>'price')::bigint, coalesce((p->>'duration_min')::smallint, 20))
    RETURNING id INTO sid;
  ELSE
    UPDATE cw_services SET name = coalesce(btrim(p->>'name'), name), price = coalesce((p->>'price')::bigint, price),
      duration_min = coalesce((p->>'duration_min')::smallint, duration_min), archived = coalesce((p->>'archived')::boolean, archived)
    WHERE tenant_id = t AND id = sid;
    IF NOT FOUND THEN PERFORM app_error('service_not_found'); END IF;
  END IF;
  RETURN jsonb_build_object('id', sid);
EXCEPTION WHEN unique_violation THEN
  PERFORM app_error('service_exists');
END $$;

-- Buyurtma. p: {plate, model?, owner_name?, phone?, service_ids: [..], box_id?, washer_id?, washer_pct?, note?, idempotency_key?}
-- Mashina raqam bo'yicha topiladi yoki yaratiladi (egasi/telefon yangilanadi). Boks berilsa — darhol "yuvilmoqda".
CREATE FUNCTION cw_order_create(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); oid uuid; cid uuid; num int; pl text := upper(regexp_replace(coalesce(p->>'plate', ''), '\s', '', 'g')); tot bigint; n int;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('carwash');
  IF p->>'idempotency_key' IS NOT NULL THEN
    SELECT id INTO oid FROM cw_orders WHERE tenant_id = t AND idem_key = p->>'idempotency_key';
    IF oid IS NOT NULL THEN RETURN jsonb_build_object('id', oid, 'replayed', true); END IF;
  END IF;
  IF pl !~ '^[0-9A-Z]{4,12}$' THEN PERFORM app_error('invalid_plate'); END IF;
  IF jsonb_typeof(p->'service_ids') <> 'array' OR jsonb_array_length(p->'service_ids') = 0 THEN PERFORM app_error('service_required'); END IF;
  SELECT count(*) INTO n FROM cw_services WHERE tenant_id = t AND NOT archived AND id IN (SELECT (x)::uuid FROM jsonb_array_elements_text(p->'service_ids') x);
  IF n <> (SELECT count(DISTINCT x) FROM jsonb_array_elements_text(p->'service_ids') x) THEN PERFORM app_error('service_not_found'); END IF;
  IF p->>'washer_id' IS NOT NULL AND NOT EXISTS (SELECT 1 FROM users WHERE tenant_id = t AND id = (p->>'washer_id')::uuid AND status = 'active') THEN PERFORM app_error('user_not_found'); END IF;
  INSERT INTO cw_cars (tenant_id, plate, model, owner_name, phone) VALUES (t, pl, coalesce(btrim(p->>'model'), ''), coalesce(btrim(p->>'owner_name'), ''), nullif(p->>'phone', ''))
  ON CONFLICT (tenant_id, plate) DO UPDATE SET model = CASE WHEN EXCLUDED.model <> '' THEN EXCLUDED.model ELSE cw_cars.model END,
    owner_name = CASE WHEN EXCLUDED.owner_name <> '' THEN EXCLUDED.owner_name ELSE cw_cars.owner_name END, phone = coalesce(EXCLUDED.phone, cw_cars.phone)
  RETURNING id INTO cid;
  PERFORM pg_advisory_xact_lock(hashtext('cw_number:' || t::text));
  SELECT coalesce(max(number), 0) + 1 INTO num FROM cw_orders WHERE tenant_id = t;
  INSERT INTO cw_orders (tenant_id, number, car_id, washer_id, washer_pct, note, created_by, idem_key)
  VALUES (t, num, cid, (p->>'washer_id')::uuid, coalesce((p->>'washer_pct')::smallint, tenant_setting_int('carwash_pct', 30)), coalesce(btrim(p->>'note'), ''),
          app_user_id(), p->>'idempotency_key')
  RETURNING id INTO oid;
  INSERT INTO cw_order_items (tenant_id, order_id, line_no, service_id, name, price)
  SELECT t, oid, row_number() OVER (ORDER BY s.price DESC, s.name), s.id, s.name, s.price
  FROM cw_services s WHERE s.tenant_id = t AND s.id IN (SELECT DISTINCT (x)::uuid FROM jsonb_array_elements_text(p->'service_ids') x);
  SELECT coalesce(sum(price), 0) INTO tot FROM cw_order_items WHERE tenant_id = t AND order_id = oid;
  UPDATE cw_orders SET total = tot WHERE tenant_id = t AND id = oid;
  IF p->>'box_id' IS NOT NULL THEN PERFORM cw_status(jsonb_build_object('id', oid, 'status', 'washing', 'box_id', p->>'box_id')); END IF;
  PERFORM audit('cw.order', 'cw_order', oid, p - 'idempotency_key');
  RETURN jsonb_build_object('id', oid, 'number', num, 'total', tot,
    'visits', (SELECT count(*) FROM cw_orders WHERE tenant_id = t AND car_id = cid AND status = 'paid'));
END $$;

-- Holat. p: {id, status, box_id?, washer_id?} — queue → washing (boks kerak, bo'sh bo'lsin) → done; queue/washing → cancelled
CREATE FUNCTION cw_status(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); o record; ns text := p->>'status'; bx uuid;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('carwash');
  SELECT * INTO o FROM cw_orders WHERE tenant_id = t AND id = (p->>'id')::uuid FOR UPDATE;
  IF o.id IS NULL THEN PERFORM app_error('cw_order_not_found'); END IF;
  IF NOT ((o.status = 'queue' AND ns IN ('washing', 'cancelled')) OR (o.status = 'washing' AND ns IN ('done', 'cancelled', 'queue'))) THEN
    PERFORM app_error('invalid_status', jsonb_build_object('from', o.status, 'to', ns));
  END IF;
  bx := coalesce((p->>'box_id')::uuid, o.box_id);
  IF ns = 'washing' THEN
    IF bx IS NULL THEN PERFORM app_error('box_required'); END IF;
    PERFORM 1 FROM cw_boxes WHERE tenant_id = t AND id = bx AND NOT archived FOR UPDATE;
    IF NOT FOUND THEN PERFORM app_error('box_not_found'); END IF;
    IF EXISTS (SELECT 1 FROM cw_orders WHERE tenant_id = t AND box_id = bx AND status = 'washing' AND id <> o.id) THEN PERFORM app_error('box_busy'); END IF;
  END IF;
  UPDATE cw_orders SET status = ns, box_id = CASE WHEN ns = 'washing' THEN bx WHEN ns = 'queue' THEN NULL ELSE box_id END,
    washer_id = coalesce((p->>'washer_id')::uuid, washer_id),
    started_at = CASE WHEN ns = 'washing' THEN now() WHEN ns = 'queue' THEN NULL ELSE started_at END,
    done_at = CASE WHEN ns = 'done' THEN now() END
  WHERE tenant_id = t AND id = o.id;
  PERFORM audit('cw.status', 'cw_order', o.id, jsonb_build_object('from', o.status, 'to', ns));
  RETURN jsonb_build_object('id', o.id, 'status', ns);
END $$;

-- To'lov (tayyor yoki yuvilayotgan mashina). p: {id, payment_type, discount?}
CREATE FUNCTION cw_pay(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); o record; disc bigint := coalesce((p->>'discount')::bigint, 0);
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('carwash');
  SELECT * INTO o FROM cw_orders WHERE tenant_id = t AND id = (p->>'id')::uuid FOR UPDATE;
  IF o.id IS NULL THEN PERFORM app_error('cw_order_not_found'); END IF;
  IF o.status = 'paid' THEN RETURN jsonb_build_object('id', o.id, 'status', 'paid', 'replayed', true); END IF;
  IF o.status NOT IN ('washing', 'done') THEN PERFORM app_error('invalid_status', jsonb_build_object('from', o.status, 'to', 'paid')); END IF;
  IF coalesce(p->>'payment_type', '') NOT IN ('naqd','karta','click_payme') THEN PERFORM app_error('invalid_payment_type'); END IF;
  IF disc < 0 OR disc > o.total THEN PERFORM app_error('invalid_discount'); END IF;
  UPDATE cw_orders SET status = 'paid', payment_type = p->>'payment_type', discount = disc, paid_at = now(), done_at = coalesce(done_at, now())
  WHERE tenant_id = t AND id = o.id;
  PERFORM audit('cw.pay', 'cw_order', o.id, p);
  RETURN jsonb_build_object('id', o.id, 'status', 'paid', 'amount', o.total - disc);
END $$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON cw_boxes, cw_services, cw_cars, cw_orders, cw_order_items TO app_user;
GRANT SELECT ON cw_boxes, cw_services, cw_cars, cw_orders, cw_order_items TO app_worker;
GRANT EXECUTE ON FUNCTION cw_box_save(jsonb), cw_service_save(jsonb), cw_order_create(jsonb), cw_status(jsonb), cw_pay(jsonb) TO app_user;
