-- 062: Avtoservis (ustaxona, STO). Modul autoservice.
-- Mashina kartasi (davlat raqami, probeg, egasi, ta'mirlar tarixi) → ish buyurtmasi: qabul → ta'mirda → tayyor → topshirildi / bekor.
-- Qatorlar: ish (narx) va ehtiyot qism (ombordan — qoldiq darhol kamayadi, o'chirilsa yoki bekor bo'lsa qaytadi). Avans va to'lovlar.
-- Mexanik ulushi % — faqat ishlardan (buyurtmaga yoziladi, standart — sozlama autoservice_pct, 40). Keyingi xizmat sanasi — eslatma ro'yxati.
-- Provodka (064): to'lov Dt kassa / Kt 9030, qism tannarxi Dt 9120 / Kt 2910.

ALTER TABLE stock_moves DROP CONSTRAINT stock_moves_kind_check;
ALTER TABLE stock_moves ADD CONSTRAINT stock_moves_kind_check
  CHECK (kind IN ('boshlangich','kirim','sotuv','qaytarish','tuzatish','kochirish','ishlab_chiqarish','loyiha','muddatli','taminotchiga','avtoservis'));

CREATE TABLE as_cars (
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  id          uuid NOT NULL DEFAULT uuid_v7(),
  plate       text NOT NULL CHECK (plate ~ '^[0-9A-Z]{4,12}$'),
  model       text NOT NULL DEFAULT '' CHECK (length(model) <= 80),
  year        smallint CHECK (year BETWEEN 1950 AND 2100),
  vin         text NOT NULL DEFAULT '' CHECK (length(vin) <= 20),
  owner_name  text NOT NULL DEFAULT '' CHECK (length(owner_name) <= 160),
  phone       text CHECK (phone ~ '^\+998[0-9]{9}$'),
  mileage     int CHECK (mileage >= 0),
  next_service_on date,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, plate)
);

CREATE TABLE as_orders (
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  id           uuid NOT NULL DEFAULT uuid_v7(),
  number       int NOT NULL,
  car_id       uuid NOT NULL,
  mileage      int CHECK (mileage >= 0),
  complaint    text NOT NULL DEFAULT '' CHECK (length(complaint) <= 1000),
  mechanic_id  uuid,
  mechanic_pct smallint NOT NULL DEFAULT 40 CHECK (mechanic_pct BETWEEN 0 AND 100),
  status       text NOT NULL DEFAULT 'received' CHECK (status IN ('received', 'repair', 'ready', 'issued', 'cancelled')),
  works_total  bigint NOT NULL DEFAULT 0,
  parts_total  bigint NOT NULL DEFAULT 0,
  discount     bigint NOT NULL DEFAULT 0 CHECK (discount >= 0),
  branch_id    uuid NOT NULL DEFAULT current_branch(),
  created_by   uuid NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  ready_at     timestamptz,
  issued_at    timestamptz,
  idem_key     text,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, number),
  FOREIGN KEY (tenant_id, car_id) REFERENCES as_cars (tenant_id, id),
  FOREIGN KEY (tenant_id, mechanic_id) REFERENCES users (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id)
);
CREATE INDEX as_orders_car ON as_orders (tenant_id, car_id, created_at DESC);
CREATE INDEX as_orders_status ON as_orders (tenant_id, status);
CREATE UNIQUE INDEX as_orders_idem ON as_orders (tenant_id, idem_key) WHERE idem_key IS NOT NULL;

CREATE TABLE as_lines (
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  id         uuid NOT NULL DEFAULT uuid_v7(),
  order_id   uuid NOT NULL,
  kind       text NOT NULL CHECK (kind IN ('work', 'part')),
  name       text NOT NULL CHECK (length(name) BETWEEN 1 AND 160),
  product_id uuid,
  qty        numeric(14,3) NOT NULL CHECK (qty > 0),
  price      bigint NOT NULL CHECK (price >= 0),
  cost       bigint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, order_id) REFERENCES as_orders (tenant_id, id),
  FOREIGN KEY (tenant_id, product_id) REFERENCES products (tenant_id, id),
  CHECK ((kind = 'part') = (product_id IS NOT NULL))
);
CREATE INDEX as_lines_order ON as_lines (tenant_id, order_id);

CREATE TABLE as_payments (
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  id           uuid NOT NULL DEFAULT uuid_v7(),
  order_id     uuid NOT NULL,
  amount       bigint NOT NULL CHECK (amount > 0),
  payment_type text NOT NULL CHECK (payment_type IN ('naqd', 'karta', 'click_payme')),
  user_id      uuid NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  idem_key     text,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, order_id) REFERENCES as_orders (tenant_id, id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id)
);
CREATE INDEX as_payments_order ON as_payments (tenant_id, order_id);
CREATE UNIQUE INDEX as_payments_idem ON as_payments (tenant_id, idem_key) WHERE idem_key IS NOT NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['as_cars', 'as_orders', 'as_lines', 'as_payments'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
  END LOOP;
END $$;

CREATE FUNCTION as_paid(p_order uuid) RETURNS bigint
LANGUAGE sql STABLE AS $$
  SELECT coalesce(sum(amount), 0)::bigint FROM as_payments WHERE tenant_id = app_tenant() AND order_id = p_order AND cancelled_at IS NULL
$$;

-- Buyurtma. p: {plate, model?, year?, vin?, owner_name?, phone?, mileage?, complaint?, mechanic_id?, mechanic_pct?, idempotency_key?}
-- Mashina raqam bo'yicha topiladi yoki yaratiladi.
CREATE FUNCTION as_order_create(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); oid uuid; cid uuid; num int; pl text := upper(regexp_replace(coalesce(p->>'plate', ''), '\s', '', 'g')); km int := (p->>'mileage')::int;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('autoservice');
  IF p->>'idempotency_key' IS NOT NULL THEN
    SELECT id INTO oid FROM as_orders WHERE tenant_id = t AND idem_key = p->>'idempotency_key';
    IF oid IS NOT NULL THEN RETURN jsonb_build_object('id', oid, 'replayed', true); END IF;
  END IF;
  IF pl !~ '^[0-9A-Z]{4,12}$' THEN PERFORM app_error('invalid_plate'); END IF;
  IF p->>'mechanic_id' IS NOT NULL AND NOT EXISTS (SELECT 1 FROM users WHERE tenant_id = t AND id = (p->>'mechanic_id')::uuid AND status = 'active') THEN PERFORM app_error('user_not_found'); END IF;
  INSERT INTO as_cars (tenant_id, plate, model, year, vin, owner_name, phone, mileage)
  VALUES (t, pl, coalesce(btrim(p->>'model'), ''), (p->>'year')::smallint, coalesce(btrim(p->>'vin'), ''), coalesce(btrim(p->>'owner_name'), ''), nullif(p->>'phone', ''), km)
  ON CONFLICT (tenant_id, plate) DO UPDATE SET
    model = CASE WHEN EXCLUDED.model <> '' THEN EXCLUDED.model ELSE as_cars.model END,
    year = coalesce(EXCLUDED.year, as_cars.year), vin = CASE WHEN EXCLUDED.vin <> '' THEN EXCLUDED.vin ELSE as_cars.vin END,
    owner_name = CASE WHEN EXCLUDED.owner_name <> '' THEN EXCLUDED.owner_name ELSE as_cars.owner_name END,
    phone = coalesce(EXCLUDED.phone, as_cars.phone), mileage = coalesce(EXCLUDED.mileage, as_cars.mileage)
  RETURNING id INTO cid;
  PERFORM pg_advisory_xact_lock(hashtext('as_number:' || t::text));
  SELECT coalesce(max(number), 0) + 1 INTO num FROM as_orders WHERE tenant_id = t;
  INSERT INTO as_orders (tenant_id, number, car_id, mileage, complaint, mechanic_id, mechanic_pct, created_by, idem_key)
  VALUES (t, num, cid, km, coalesce(btrim(p->>'complaint'), ''), (p->>'mechanic_id')::uuid,
          coalesce((p->>'mechanic_pct')::smallint, tenant_setting_int('autoservice_pct', 40)), app_user_id(), p->>'idempotency_key')
  RETURNING id INTO oid;
  PERFORM audit('as.order', 'as_order', oid, p - 'idempotency_key');
  RETURN jsonb_build_object('id', oid, 'number', num, 'car_id', cid);
END $$;

-- Ish: p: {order_id, name, price, qty?}; ehtiyot qism: p: {order_id, product_id, qty, price?}. Qism ombordan darhol chiqadi.
CREATE FUNCTION as_line_add(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); oid uuid := (p->>'order_id')::uuid; st text; lid uuid; q numeric := coalesce((p->>'qty')::numeric, 1); pid uuid := (p->>'product_id')::uuid;
  nm text; pr bigint := (p->>'price')::bigint; sp bigint; bp bigint; tr boolean; br uuid;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('autoservice');
  SELECT status, branch_id INTO st, br FROM as_orders WHERE tenant_id = t AND id = oid FOR UPDATE;
  IF st IS NULL THEN PERFORM app_error('as_order_not_found'); END IF;
  IF st NOT IN ('received', 'repair', 'ready') THEN PERFORM app_error('invalid_status'); END IF;
  IF q <= 0 OR q > 100000 THEN PERFORM app_error('invalid_qty'); END IF;
  IF pid IS NULL THEN
    nm := btrim(coalesce(p->>'name', ''));
    IF length(nm) NOT BETWEEN 1 AND 160 THEN PERFORM app_error('invalid_item'); END IF;
    IF pr IS NULL OR pr < 0 THEN PERFORM app_error('invalid_amount'); END IF;
    INSERT INTO as_lines (tenant_id, order_id, kind, name, qty, price) VALUES (t, oid, 'work', nm, q, pr) RETURNING id INTO lid;
    UPDATE as_orders SET works_total = works_total + round(q * pr) WHERE tenant_id = t AND id = oid;
  ELSE
    SELECT name, sell_price, buy_price, track_stock INTO nm, sp, bp, tr FROM products WHERE tenant_id = t AND id = pid AND NOT archived AND NOT has_variants FOR UPDATE;
    IF nm IS NULL THEN PERFORM app_error('product_not_found'); END IF;
    pr := coalesce(pr, sp);
    IF pr < 0 THEN PERFORM app_error('invalid_amount'); END IF;
    INSERT INTO as_lines (tenant_id, order_id, kind, name, product_id, qty, price, cost) VALUES (t, oid, 'part', nm, pid, q, pr, bp) RETURNING id INTO lid;
    UPDATE as_orders SET parts_total = parts_total + round(q * pr) WHERE tenant_id = t AND id = oid;
    IF tr THEN
      -- Filial qoldig'idan ko'p berib bo'lmaydi (stock_moves triggeri tekshiradi)
      INSERT INTO stock_moves (tenant_id, product_id, kind, qty, ref_id, user_id, branch_id) VALUES (t, pid, 'avtoservis', -q, oid, app_user_id(), br);
      UPDATE products SET stock = stock - q, updated_at = now() WHERE tenant_id = t AND id = pid;
      PERFORM emit('product.changed', jsonb_build_object('product_id', pid));
    END IF;
  END IF;
  RETURN jsonb_build_object('id', lid, 'name', nm, 'price', pr);
END $$;

-- Ichki: qism omborga qaytadi
CREATE FUNCTION as_part_back(p_tenant uuid, p_order uuid, p_branch uuid, p_product uuid, p_qty numeric) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT track_stock FROM products WHERE tenant_id = p_tenant AND id = p_product FOR UPDATE) THEN
    INSERT INTO stock_moves (tenant_id, product_id, kind, qty, ref_id, user_id, branch_id) VALUES (p_tenant, p_product, 'avtoservis', p_qty, p_order, app_user_id(), p_branch);
    UPDATE products SET stock = stock + p_qty, updated_at = now() WHERE tenant_id = p_tenant AND id = p_product;
    PERFORM emit('product.changed', jsonb_build_object('product_id', p_product));
  END IF;
END $$;

CREATE FUNCTION as_line_remove(p_line uuid) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); oid uuid; k text; pid uuid; q numeric; pr bigint; st text; br uuid;
BEGIN
  PERFORM tenant_writable();
  SELECT order_id, kind, product_id, qty, price INTO oid, k, pid, q, pr FROM as_lines WHERE tenant_id = t AND id = p_line;
  IF oid IS NULL THEN PERFORM app_error('not_found'); END IF;
  SELECT status, branch_id INTO st, br FROM as_orders WHERE tenant_id = t AND id = oid FOR UPDATE;
  IF st NOT IN ('received', 'repair', 'ready') THEN PERFORM app_error('invalid_status'); END IF;
  DELETE FROM as_lines WHERE tenant_id = t AND id = p_line;
  IF k = 'part' THEN
    UPDATE as_orders SET parts_total = parts_total - round(q * pr) WHERE tenant_id = t AND id = oid;
    PERFORM as_part_back(t, oid, br, pid, q);
  ELSE
    UPDATE as_orders SET works_total = works_total - round(q * pr) WHERE tenant_id = t AND id = oid;
  END IF;
  RETURN jsonb_build_object('ok', true);
END $$;

-- Holat. p: {id, status, mechanic_id?, force?, next_service_on?, discount?}
-- received ↔ repair → ready → issued (to'liq to'lovsiz faqat force); bekor — to'lovsiz, qismlar qaytadi.
CREATE FUNCTION as_status(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); oid uuid := (p->>'id')::uuid; ns text := p->>'status'; st text; cid uuid; br uuid; wt bigint; pt bigint; dc bigint; paid bigint; r record;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('autoservice');
  SELECT status, car_id, branch_id, works_total, parts_total, discount INTO st, cid, br, wt, pt, dc FROM as_orders WHERE tenant_id = t AND id = oid FOR UPDATE;
  IF st IS NULL THEN PERFORM app_error('as_order_not_found'); END IF;
  IF NOT ((st = 'received' AND ns IN ('repair', 'cancelled')) OR (st = 'repair' AND ns IN ('received', 'ready', 'cancelled'))
          OR (st = 'ready' AND ns IN ('repair', 'issued', 'cancelled'))) THEN
    PERFORM app_error('invalid_status', jsonb_build_object('from', st, 'to', ns));
  END IF;
  paid := as_paid(oid);
  IF ns = 'cancelled' THEN
    IF paid > 0 THEN PERFORM app_error('as_has_payments'); END IF;
    FOR r IN SELECT product_id, qty FROM as_lines WHERE tenant_id = t AND order_id = oid AND kind = 'part' LOOP
      PERFORM as_part_back(t, oid, br, r.product_id, r.qty);
    END LOOP;
  END IF;
  IF ns = 'issued' THEN
    dc := coalesce((p->>'discount')::bigint, dc);
    IF dc < 0 OR dc > wt + pt THEN PERFORM app_error('invalid_discount'); END IF;
    IF paid < wt + pt - dc AND NOT coalesce((p->>'force')::boolean, false) THEN
      PERFORM app_error('as_not_paid', jsonb_build_object('left', wt + pt - dc - paid));
    END IF;
    UPDATE as_cars SET next_service_on = (p->>'next_service_on')::date WHERE tenant_id = t AND id = cid AND p ? 'next_service_on';
  END IF;
  UPDATE as_orders SET status = ns, discount = dc, mechanic_id = coalesce((p->>'mechanic_id')::uuid, mechanic_id),
    ready_at = CASE WHEN ns = 'ready' THEN now() WHEN ns IN ('repair', 'received') THEN NULL ELSE ready_at END,
    issued_at = CASE WHEN ns = 'issued' THEN now() ELSE issued_at END
  WHERE tenant_id = t AND id = oid;
  PERFORM audit('as.status', 'as_order', oid, jsonb_build_object('from', st, 'to', ns, 'force', p->'force'));
  RETURN jsonb_build_object('id', oid, 'status', ns);
END $$;

-- Mexanikni biriktirish (holat o'zgarmaydi)
CREATE FUNCTION as_set_mechanic(p_order uuid, p_user uuid) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require();
BEGIN
  PERFORM tenant_writable();
  IF NOT EXISTS (SELECT 1 FROM users WHERE tenant_id = t AND id = p_user AND status = 'active') THEN PERFORM app_error('user_not_found'); END IF;
  UPDATE as_orders SET mechanic_id = p_user WHERE tenant_id = t AND id = p_order AND status IN ('received', 'repair', 'ready');
  IF NOT FOUND THEN PERFORM app_error('as_order_not_found'); END IF;
  PERFORM audit('as.mechanic', 'as_order', p_order, jsonb_build_object('mechanic_id', p_user));
  RETURN jsonb_build_object('ok', true);
END $$;

-- p: {order_id, amount, payment_type, idempotency_key?}
CREATE FUNCTION as_pay(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); oid uuid := (p->>'order_id')::uuid; amt bigint := (p->>'amount')::bigint; st text; wt bigint; pt bigint; dc bigint; pid uuid;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('autoservice');
  IF p->>'idempotency_key' IS NOT NULL THEN
    SELECT id INTO pid FROM as_payments WHERE tenant_id = t AND idem_key = p->>'idempotency_key';
    IF pid IS NOT NULL THEN RETURN jsonb_build_object('id', pid, 'replayed', true); END IF;
  END IF;
  SELECT status, works_total, parts_total, discount INTO st, wt, pt, dc FROM as_orders WHERE tenant_id = t AND id = oid FOR UPDATE;
  IF st IS NULL THEN PERFORM app_error('as_order_not_found'); END IF;
  IF st = 'cancelled' THEN PERFORM app_error('invalid_status'); END IF;
  IF amt IS NULL OR amt <= 0 THEN PERFORM app_error('invalid_amount'); END IF;
  IF coalesce(p->>'payment_type', '') NOT IN ('naqd', 'karta', 'click_payme') THEN PERFORM app_error('invalid_payment_type'); END IF;
  INSERT INTO as_payments (tenant_id, order_id, amount, payment_type, user_id, idem_key) VALUES (t, oid, amt, p->>'payment_type', app_user_id(), p->>'idempotency_key') RETURNING id INTO pid;
  PERFORM audit('as.pay', 'as_order', oid, p - 'idempotency_key');
  RETURN jsonb_build_object('id', pid, 'left', wt + pt - dc - as_paid(oid));
END $$;

CREATE FUNCTION as_pay_cancel(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); oid uuid;
BEGIN
  PERFORM tenant_writable();
  UPDATE as_payments SET cancelled_at = now() WHERE tenant_id = t AND id = p_id AND cancelled_at IS NULL RETURNING order_id INTO oid;
  IF oid IS NULL THEN PERFORM app_error('not_found'); END IF;
  PERFORM audit('as.pay_cancel', 'as_order', oid, jsonb_build_object('payment_id', p_id));
  RETURN jsonb_build_object('ok', true);
END $$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON as_cars, as_orders, as_payments TO app_user;
GRANT SELECT, INSERT, DELETE ON as_lines TO app_user;
GRANT SELECT ON as_cars, as_orders, as_lines, as_payments TO app_worker;
GRANT EXECUTE ON FUNCTION as_paid(uuid), as_order_create(jsonb), as_line_add(jsonb), as_part_back(uuid, uuid, uuid, uuid, numeric), as_line_remove(uuid), as_status(jsonb), as_set_mechanic(uuid, uuid), as_pay(jsonb), as_pay_cancel(uuid) TO app_user;
