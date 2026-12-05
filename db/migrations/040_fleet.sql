-- 040: Transport va yuk tashish (ERPNext Vehicle, Vehicle Log, Delivery Trip). Modul fleet, rol driver (haydovchi).
-- Mashinalar (raqam, model, turi, sig'imi, biriktirilgan haydovchi) → reyslar (mijoz, qayerdan → qayerga, yuk, sana, narx, km):
-- reja → yo'lda → bajarildi / bekor. Bir mashina bir vaqtda faqat bitta reysda yo'lda. Mijoz qarzi = bajarilgan reys narxi − to'langan.
-- Xarajatlar (yoqilg'i litr bilan, ta'mir, ehtiyot qism, jarima, yo'l, boshqa) mashina va ixtiyoriy reys bo'yicha.
-- Mashina foydasi = reyslar tushumi − xarajatlar. Buxgalteriya: to'lov Dt kassa — Kt 9030; xarajat Dt 9130 — Kt kassa.
-- 039 kafolat ta'miri to'lovi ham shu yerda acc_auto_lines'ga qo'shiladi (Dt kassa — Kt 9030).

CREATE TABLE fl_vehicles (
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  id        uuid NOT NULL DEFAULT uuid_v7(),
  plate     text NOT NULL CHECK (plate ~ '^[0-9A-Z]{4,12}$'),
  model     text NOT NULL DEFAULT '' CHECK (length(model) <= 80),
  kind      text NOT NULL DEFAULT 'yuk' CHECK (kind IN ('yuk','yengil','avtobus','maxsus')),
  capacity  numeric(8,2) CHECK (capacity > 0),
  driver_id uuid,
  archived  boolean NOT NULL DEFAULT false,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, plate),
  FOREIGN KEY (tenant_id, driver_id) REFERENCES users (tenant_id, id)
);

CREATE TABLE fl_trips (
  tenant_id      uuid NOT NULL REFERENCES tenants(id),
  id             uuid NOT NULL DEFAULT uuid_v7(),
  number         int NOT NULL,
  vehicle_id     uuid NOT NULL,
  driver_id      uuid,
  customer_name  text NOT NULL CHECK (length(customer_name) BETWEEN 1 AND 160),
  customer_phone text CHECK (customer_phone ~ '^\+998[0-9]{9}$'),
  route_from     text NOT NULL CHECK (length(route_from) BETWEEN 1 AND 120),
  route_to       text NOT NULL CHECK (length(route_to) BETWEEN 1 AND 120),
  cargo          text NOT NULL DEFAULT '' CHECK (length(cargo) <= 200),
  trip_on        date NOT NULL,
  price          bigint NOT NULL CHECK (price >= 0),
  km             int CHECK (km >= 0 AND km <= 100000),
  status         text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned','on_way','done','cancelled')),
  note           text NOT NULL DEFAULT '' CHECK (length(note) <= 300),
  created_at     timestamptz NOT NULL DEFAULT now(),
  closed_at      timestamptz,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, number),
  FOREIGN KEY (tenant_id, vehicle_id) REFERENCES fl_vehicles (tenant_id, id),
  FOREIGN KEY (tenant_id, driver_id) REFERENCES users (tenant_id, id)
);
CREATE INDEX fl_trips_vehicle ON fl_trips (tenant_id, vehicle_id, trip_on DESC);

CREATE TABLE fl_costs (
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  id           uuid NOT NULL DEFAULT uuid_v7(),
  vehicle_id   uuid NOT NULL,
  trip_id      uuid,
  kind         text NOT NULL CHECK (kind IN ('yoqilgi','tamir','ehtiyot','jarima','yol','boshqa')),
  amount       bigint NOT NULL CHECK (amount > 0),
  liters       numeric(8,2) CHECK (liters > 0),
  odometer     int CHECK (odometer >= 0),
  method       text NOT NULL CHECK (method IN ('naqd','karta','click_payme','otkazma')),
  spent_on     date NOT NULL,
  note         text NOT NULL DEFAULT '' CHECK (length(note) <= 200),
  user_id      uuid NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  idem_key     text,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, vehicle_id) REFERENCES fl_vehicles (tenant_id, id),
  FOREIGN KEY (tenant_id, trip_id) REFERENCES fl_trips (tenant_id, id)
);
CREATE INDEX fl_costs_vehicle ON fl_costs (tenant_id, vehicle_id, spent_on DESC);
CREATE UNIQUE INDEX fl_costs_idem ON fl_costs (tenant_id, idem_key) WHERE idem_key IS NOT NULL;

CREATE TABLE fl_payments (
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  id           uuid NOT NULL DEFAULT uuid_v7(),
  trip_id      uuid NOT NULL,
  amount       bigint NOT NULL CHECK (amount > 0),
  payment_type text NOT NULL CHECK (payment_type IN ('naqd','karta','click_payme','otkazma')),
  paid_on      date NOT NULL,
  user_id      uuid NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  idem_key     text,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, trip_id) REFERENCES fl_trips (tenant_id, id)
);
CREATE UNIQUE INDEX fl_payments_idem ON fl_payments (tenant_id, idem_key) WHERE idem_key IS NOT NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['fl_vehicles', 'fl_trips', 'fl_costs', 'fl_payments'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
  END LOOP;
END $$;

CREATE FUNCTION fl_today() RETURNS date LANGUAGE sql STABLE AS $$ SELECT local_day(now(), timezone) FROM tenants WHERE id = app_tenant() $$;
CREATE FUNCTION fl_paid(p_trip uuid) RETURNS bigint
LANGUAGE sql STABLE AS $$ SELECT coalesce(sum(amount), 0)::bigint FROM fl_payments WHERE tenant_id = app_tenant() AND trip_id = p_trip AND cancelled_at IS NULL $$;

-- p: {id?, plate (bo'shliqsiz, katta harf bilan saqlanadi), model?, kind?, capacity?, driver_id?, archived?}
CREATE FUNCTION fl_vehicle_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); vid uuid := (p->>'id')::uuid;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('fleet');
  IF p->>'driver_id' IS NOT NULL AND NOT EXISTS (SELECT 1 FROM users WHERE tenant_id = t AND id = (p->>'driver_id')::uuid) THEN PERFORM app_error('user_not_found'); END IF;
  IF vid IS NULL THEN
    INSERT INTO fl_vehicles (tenant_id, plate, model, kind, capacity, driver_id)
    VALUES (t, upper(regexp_replace(p->>'plate', '\s', '', 'g')), coalesce(btrim(p->>'model'), ''), coalesce(p->>'kind', 'yuk'), (p->>'capacity')::numeric, (p->>'driver_id')::uuid)
    RETURNING id INTO vid;
  ELSE
    UPDATE fl_vehicles SET plate = coalesce(upper(regexp_replace(p->>'plate', '\s', '', 'g')), plate), model = coalesce(btrim(p->>'model'), model), kind = coalesce(p->>'kind', kind),
      capacity = CASE WHEN p ? 'capacity' THEN (p->>'capacity')::numeric ELSE capacity END,
      driver_id = CASE WHEN p ? 'driver_id' THEN (p->>'driver_id')::uuid ELSE driver_id END, archived = coalesce((p->>'archived')::boolean, archived)
    WHERE tenant_id = t AND id = vid;
    IF NOT FOUND THEN PERFORM app_error('vehicle_not_found'); END IF;
  END IF;
  RETURN jsonb_build_object('id', vid);
EXCEPTION WHEN unique_violation THEN
  PERFORM app_error('vehicle_exists');
END $$;

-- Reys. p: {id?, vehicle_id, driver_id?, customer_name, customer_phone?, route_from, route_to, cargo?, trip_on, price, km?, note?}
-- Tahrir: reja holatida hammasi, yo'lda — faqat km va izoh. Haydovchi berilmasa — mashinaga biriktirilgani.
CREATE FUNCTION fl_trip_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); tid uuid := (p->>'id')::uuid; vid uuid; vdrv uuid; tr record; num int; d date := (p->>'trip_on')::date;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('fleet');
  IF tid IS NOT NULL THEN
    SELECT * INTO tr FROM fl_trips WHERE tenant_id = t AND id = tid FOR UPDATE;
    IF tr.id IS NULL THEN PERFORM app_error('trip_not_found'); END IF;
    IF tr.status IN ('done', 'cancelled') THEN PERFORM app_error('trip_closed'); END IF;
    IF tr.status = 'on_way' AND EXISTS (SELECT 1 FROM jsonb_object_keys(p) k WHERE k NOT IN ('id', 'km', 'note')) THEN PERFORM app_error('trip_closed'); END IF;
  END IF;
  IF p ? 'vehicle_id' OR tid IS NULL THEN
    SELECT id, driver_id INTO vid, vdrv FROM fl_vehicles WHERE tenant_id = t AND id = (p->>'vehicle_id')::uuid AND NOT archived;
    IF vid IS NULL THEN PERFORM app_error('vehicle_not_found'); END IF;
  END IF;
  IF p->>'driver_id' IS NOT NULL AND NOT EXISTS (SELECT 1 FROM users WHERE tenant_id = t AND id = (p->>'driver_id')::uuid AND status = 'active') THEN PERFORM app_error('user_not_found'); END IF;
  IF d IS NOT NULL AND (d < fl_today() - 31 OR d > fl_today() + 90) THEN PERFORM app_error('invalid_date'); END IF;
  IF tid IS NULL THEN
    IF d IS NULL THEN PERFORM app_error('invalid_date'); END IF;
    PERFORM pg_advisory_xact_lock(hashtext('fl_number:' || t::text));
    SELECT coalesce(max(number), 0) + 1 INTO num FROM fl_trips WHERE tenant_id = t;
    INSERT INTO fl_trips (tenant_id, number, vehicle_id, driver_id, customer_name, customer_phone, route_from, route_to, cargo, trip_on, price, km, note)
    VALUES (t, num, vid, coalesce((p->>'driver_id')::uuid, vdrv), btrim(p->>'customer_name'), nullif(p->>'customer_phone', ''), btrim(p->>'route_from'),
            btrim(p->>'route_to'), coalesce(btrim(p->>'cargo'), ''), d, (p->>'price')::bigint, (p->>'km')::int, coalesce(btrim(p->>'note'), ''))
    RETURNING id INTO tid;
    PERFORM audit('fl.trip', 'fl_trip', tid, p);
    RETURN jsonb_build_object('id', tid, 'number', num);
  END IF;
  UPDATE fl_trips SET vehicle_id = coalesce(vid, vehicle_id), driver_id = CASE WHEN p ? 'driver_id' THEN (p->>'driver_id')::uuid ELSE driver_id END,
    customer_name = coalesce(btrim(p->>'customer_name'), customer_name),
    customer_phone = CASE WHEN p ? 'customer_phone' THEN nullif(p->>'customer_phone', '') ELSE customer_phone END,
    route_from = coalesce(btrim(p->>'route_from'), route_from), route_to = coalesce(btrim(p->>'route_to'), route_to), cargo = coalesce(btrim(p->>'cargo'), cargo),
    trip_on = coalesce(d, trip_on), price = coalesce((p->>'price')::bigint, price), km = CASE WHEN p ? 'km' THEN (p->>'km')::int ELSE km END,
    note = coalesce(btrim(p->>'note'), note)
  WHERE tenant_id = t AND id = tid;
  PERFORM audit('fl.trip_edit', 'fl_trip', tid, p);
  RETURN jsonb_build_object('id', tid);
END $$;

-- Holat. p: {id, status, km?}. planned → on_way | cancelled; on_way → done | planned (qaytarish). Mashina band bo'lsa — vehicle_busy.
CREATE FUNCTION fl_trip_status(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); tr record; ns text := p->>'status';
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('fleet');
  SELECT * INTO tr FROM fl_trips WHERE tenant_id = t AND id = (p->>'id')::uuid FOR UPDATE;
  IF tr.id IS NULL THEN PERFORM app_error('trip_not_found'); END IF;
  IF NOT ((tr.status = 'planned' AND ns IN ('on_way', 'cancelled')) OR (tr.status = 'on_way' AND ns IN ('done', 'planned'))) THEN
    PERFORM app_error('invalid_status', jsonb_build_object('from', tr.status, 'to', ns));
  END IF;
  IF ns = 'cancelled' AND fl_paid(tr.id) > 0 THEN PERFORM app_error('trip_has_payments'); END IF;
  IF ns = 'on_way' THEN
    PERFORM 1 FROM fl_vehicles WHERE tenant_id = t AND id = tr.vehicle_id FOR UPDATE;
    IF EXISTS (SELECT 1 FROM fl_trips WHERE tenant_id = t AND vehicle_id = tr.vehicle_id AND status = 'on_way' AND id <> tr.id) THEN PERFORM app_error('vehicle_busy'); END IF;
  END IF;
  UPDATE fl_trips SET status = ns, km = coalesce((p->>'km')::int, km), closed_at = CASE WHEN ns IN ('done', 'cancelled') THEN now() END
  WHERE tenant_id = t AND id = tr.id;
  PERFORM audit('fl.status', 'fl_trip', tr.id, jsonb_build_object('from', tr.status, 'to', ns));
  RETURN jsonb_build_object('id', tr.id, 'status', ns);
END $$;

-- Xarajat. p: {vehicle_id, trip_id?, kind, amount, liters?, odometer?, method, spent_on?, note?, idempotency_key?}
CREATE FUNCTION fl_cost_add(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); cid uuid; d date := coalesce((p->>'spent_on')::date, fl_today());
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('fleet');
  IF p->>'idempotency_key' IS NOT NULL THEN
    SELECT id INTO cid FROM fl_costs WHERE tenant_id = t AND idem_key = p->>'idempotency_key';
    IF cid IS NOT NULL THEN RETURN jsonb_build_object('id', cid, 'replayed', true); END IF;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM fl_vehicles WHERE tenant_id = t AND id = (p->>'vehicle_id')::uuid) THEN PERFORM app_error('vehicle_not_found'); END IF;
  IF p->>'trip_id' IS NOT NULL AND NOT EXISTS (SELECT 1 FROM fl_trips WHERE tenant_id = t AND id = (p->>'trip_id')::uuid AND vehicle_id = (p->>'vehicle_id')::uuid) THEN
    PERFORM app_error('trip_not_found');
  END IF;
  IF coalesce((p->>'amount')::bigint, 0) <= 0 THEN PERFORM app_error('invalid_amount'); END IF;
  IF coalesce(p->>'method', '') NOT IN ('naqd','karta','click_payme','otkazma') THEN PERFORM app_error('invalid_payment_type'); END IF;
  IF d > fl_today() OR d < fl_today() - 31 THEN PERFORM app_error('invalid_date'); END IF;
  INSERT INTO fl_costs (tenant_id, vehicle_id, trip_id, kind, amount, liters, odometer, method, spent_on, note, user_id, idem_key)
  VALUES (t, (p->>'vehicle_id')::uuid, (p->>'trip_id')::uuid, p->>'kind', (p->>'amount')::bigint, (p->>'liters')::numeric, (p->>'odometer')::int,
          p->>'method', d, coalesce(btrim(p->>'note'), ''), app_user_id(), p->>'idempotency_key')
  RETURNING id INTO cid;
  PERFORM audit('fl.cost', 'fl_vehicle', (p->>'vehicle_id')::uuid, p - 'idempotency_key');
  RETURN jsonb_build_object('id', cid);
END $$;

CREATE FUNCTION fl_cost_cancel(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); c timestamptz; vid uuid;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('fleet');
  SELECT cancelled_at, vehicle_id INTO c, vid FROM fl_costs WHERE tenant_id = t AND id = p_id FOR UPDATE;
  IF vid IS NULL THEN PERFORM app_error('cost_not_found'); END IF;
  IF c IS NOT NULL THEN PERFORM app_error('already_cancelled'); END IF;
  UPDATE fl_costs SET cancelled_at = now() WHERE tenant_id = t AND id = p_id;
  PERFORM audit('fl.cost_cancel', 'fl_vehicle', vid, jsonb_build_object('id', p_id));
  RETURN jsonb_build_object('id', p_id);
END $$;

-- Mijoz to'lovi. p: {trip_id, amount?, payment_type, paid_on?, idempotency_key?} — summa berilmasa qolgan qarz
CREATE FUNCTION fl_pay(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); tr record; pid uuid; amt bigint; d date := coalesce((p->>'paid_on')::date, fl_today());
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('fleet');
  IF p->>'idempotency_key' IS NOT NULL THEN
    SELECT id INTO pid FROM fl_payments WHERE tenant_id = t AND idem_key = p->>'idempotency_key';
    IF pid IS NOT NULL THEN RETURN jsonb_build_object('id', pid, 'replayed', true); END IF;
  END IF;
  SELECT * INTO tr FROM fl_trips WHERE tenant_id = t AND id = (p->>'trip_id')::uuid FOR UPDATE;
  IF tr.id IS NULL THEN PERFORM app_error('trip_not_found'); END IF;
  IF tr.status = 'cancelled' THEN PERFORM app_error('trip_closed'); END IF;
  amt := coalesce((p->>'amount')::bigint, tr.price - fl_paid(tr.id));
  IF amt <= 0 THEN PERFORM app_error('invalid_amount'); END IF;
  IF coalesce(p->>'payment_type', '') NOT IN ('naqd','karta','click_payme','otkazma') THEN PERFORM app_error('invalid_payment_type'); END IF;
  IF d > fl_today() OR d < fl_today() - 31 THEN PERFORM app_error('invalid_date'); END IF;
  INSERT INTO fl_payments (tenant_id, trip_id, amount, payment_type, paid_on, user_id, idem_key)
  VALUES (t, tr.id, amt, p->>'payment_type', d, app_user_id(), p->>'idempotency_key') RETURNING id INTO pid;
  PERFORM audit('fl.pay', 'fl_trip', tr.id, p - 'idempotency_key');
  RETURN jsonb_build_object('id', pid, 'paid', fl_paid(tr.id), 'debt', tr.price - fl_paid(tr.id));
END $$;

CREATE FUNCTION fl_pay_cancel(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); c timestamptz; tid uuid;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('fleet');
  SELECT cancelled_at, trip_id INTO c, tid FROM fl_payments WHERE tenant_id = t AND id = p_id FOR UPDATE;
  IF tid IS NULL THEN PERFORM app_error('payment_not_found'); END IF;
  IF c IS NOT NULL THEN PERFORM app_error('already_cancelled'); END IF;
  UPDATE fl_payments SET cancelled_at = now() WHERE tenant_id = t AND id = p_id;
  PERFORM audit('fl.pay_cancel', 'fl_trip', tid, jsonb_build_object('id', p_id));
  RETURN jsonb_build_object('id', p_id, 'paid', fl_paid(tid));
END $$;

CREATE OR REPLACE VIEW acc_auto_lines WITH (security_invoker = true) AS
  SELECT s.tenant_id, local_day(s.created_at, tn.timezone) AS day, 'sotuv'::text AS source, s.id AS ref_id,
         CASE WHEN s.payment_type = 'nasiya' THEN '4010' ELSE acc_cash(s.payment_type) END AS dt, '9020'::text AS ct, s.total AS amount
  FROM sales s JOIN tenants tn ON tn.id = s.tenant_id WHERE s.status = 'done' AND s.total > 0
  UNION ALL
  SELECT s.tenant_id, local_day(s.created_at, tn.timezone), 'tannarx', s.id, '9120', '2910', s.cost
  FROM sales s JOIN tenants tn ON tn.id = s.tenant_id WHERE s.status = 'done' AND s.cost > 0
  UNION ALL
  SELECT p.tenant_id, local_day(p.created_at, tn.timezone), 'mijoz_tolovi', p.id, acc_cash(p.method), '4010', p.amount
  FROM payments p JOIN tenants tn ON tn.id = p.tenant_id
  UNION ALL
  SELECT p.tenant_id, local_day(p.created_at, tn.timezone), 'kirim', p.id, '2910',
         CASE WHEN p.payment_type = 'nasiya' THEN '6010' ELSE acc_cash(p.payment_type) END, p.total
  FROM purchases p JOIN tenants tn ON tn.id = p.tenant_id WHERE p.total > 0
  UNION ALL
  SELECT p.tenant_id, local_day(p.created_at, tn.timezone), 'taminotchi_tolovi', p.id, '6010', acc_cash(p.method), p.amount
  FROM supplier_payments p JOIN tenants tn ON tn.id = p.tenant_id
  UNION ALL
  SELECT e.tenant_id, e.day, 'xarajat', e.id, acc_expense_account(e.category), acc_cash(e.method), e.amount
  FROM expenses e WHERE e.cancelled_at IS NULL
  UNION ALL
  SELECT p.tenant_id, local_day(p.created_at, tn.timezone), 'oylik', p.id, '9420', acc_cash(p.method), p.amount
  FROM salary_payments p JOIN tenants tn ON tn.id = p.tenant_id
  UNION ALL
  SELECT p.tenant_id, local_day(p.created_at, tn.timezone), 'oquv_tolovi', p.id, acc_cash(p.payment_type), '9030', p.amount
  FROM edu_payments p JOIN tenants tn ON tn.id = p.tenant_id WHERE p.cancelled_at IS NULL
  UNION ALL
  SELECT p.tenant_id, p.paid_on, 'loyiha_tolovi', p.id, acc_cash(p.payment_type), '9030', p.amount
  FROM proj_payments p WHERE p.cancelled_at IS NULL
  UNION ALL
  SELECT c.tenant_id, c.spent_on, 'loyiha_xarajati', c.id, '9130', CASE WHEN c.product_id IS NOT NULL THEN '2910' ELSE '5010' END, c.amount
  FROM proj_costs c WHERE c.cancelled_at IS NULL
  UNION ALL
  SELECT p.tenant_id, p.paid_on, 'abonent_tolovi', p.id, acc_cash(p.payment_type), '9030', p.amount
  FROM bk_payments p WHERE p.cancelled_at IS NULL
  UNION ALL
  SELECT m.tenant_id, local_day(m.created_at, tn.timezone), CASE m.kind WHEN 'boshlangich' THEN 'boshlangich' ELSE 'ombor_tuzatish' END, m.id,
         CASE WHEN m.qty > 0 THEN '2910' ELSE '9430' END,
         CASE WHEN m.qty < 0 THEN '2910' WHEN m.kind = 'boshlangich' THEN '8330' ELSE '9390' END,
         round(abs(m.qty) * pr.buy_price)::bigint
  FROM stock_moves m JOIN tenants tn ON tn.id = m.tenant_id JOIN products pr ON pr.tenant_id = m.tenant_id AND pr.id = m.product_id
  WHERE m.kind IN ('boshlangich', 'tuzatish') AND round(abs(m.qty) * pr.buy_price) > 0
  UNION ALL
  -- Ishlab chiqarish: xom ashyo sexga, qo'shimcha xarajat tannarxga (Xarajatlar bo'limida yozilgan bo'lsa — 9420 dan o'tadi),
  -- tayyor mahsulot omborga (mahsulot ham kassada sotiladi — 2910)
  SELECT o.tenant_id, local_day(o.closed_at, tn.timezone), 'ishlab_chiqarish', o.id, '2010', '2910', o.material_cost
  FROM prod_orders o JOIN tenants tn ON tn.id = o.tenant_id WHERE o.status = 'done' AND o.material_cost > 0
  UNION ALL
  SELECT o.tenant_id, local_day(o.closed_at, tn.timezone), 'ishlab_chiqarish_xarajati', o.id, '2010', '9420', o.extra_cost
  FROM prod_orders o JOIN tenants tn ON tn.id = o.tenant_id WHERE o.status = 'done' AND o.extra_cost > 0
  UNION ALL
  SELECT o.tenant_id, local_day(o.closed_at, tn.timezone), 'ishlab_chiqarish_mahsulot', o.id, '2910', '2010', coalesce(o.material_cost, 0) + o.extra_cost
  FROM prod_orders o JOIN tenants tn ON tn.id = o.tenant_id WHERE o.status = 'done' AND coalesce(o.material_cost, 0) + o.extra_cost > 0
  UNION ALL
  -- Asosiy vositalar (029): olish, oylik eskirish, chiqarish
  SELECT f.tenant_id, f.acquired_on, 'asosiy_vosita', f.id, f.category, fa_pay_account(f.pay_method), f.cost FROM fa_assets f
  UNION ALL
  SELECT f.tenant_id, s.day, 'eskirish', f.id, '9420', '02' || substr(f.category, 3), s.amount
  FROM fa_assets f JOIN tenants tn ON tn.id = f.tenant_id
  CROSS JOIN LATERAL fa_schedule(f.cost, f.salvage, f.acquired_on, f.useful_months, coalesce(f.disposed_on, local_day(now(), tn.timezone))) s
  WHERE s.amount > 0
  UNION ALL
  SELECT f.tenant_id, f.disposed_on, 'vosita_chiqarish', f.id, '02' || substr(f.category, 3), f.category, fa_accum(f.cost, f.salvage, f.acquired_on, f.useful_months, f.disposed_on)
  FROM fa_assets f WHERE f.status = 'disposed' AND fa_accum(f.cost, f.salvage, f.acquired_on, f.useful_months, f.disposed_on) > 0
  UNION ALL
  SELECT f.tenant_id, f.disposed_on, 'vosita_chiqarish', f.id, '9430', f.category, f.cost - fa_accum(f.cost, f.salvage, f.acquired_on, f.useful_months, f.disposed_on)
  FROM fa_assets f WHERE f.status = 'disposed' AND f.cost - fa_accum(f.cost, f.salvage, f.acquired_on, f.useful_months, f.disposed_on) > 0
  UNION ALL
  SELECT f.tenant_id, f.disposed_on, 'vosita_sotuvi', f.id, CASE f.sale_method WHEN 'naqd' THEN '5010' ELSE '5110' END, '9390', f.sale_price
  FROM fa_assets f WHERE f.status = 'disposed' AND f.dispose_kind = 'sold' AND f.sale_price > 0
  UNION ALL
  -- A'zolik abonementlari (034)
  SELECT s.tenant_id, local_day(s.created_at, tn.timezone), 'abonement', s.id, acc_cash(s.payment_type), '9030', s.price
  FROM ms_subs s JOIN tenants tn ON tn.id = s.tenant_id WHERE s.status = 'active' AND s.price > 0
  UNION ALL
  -- Mehmonxona (035), klinika (036), ijara (037) to'lovlari
  SELECT p.tenant_id, local_day(p.created_at, tn.timezone), 'mehmonxona', p.id, acc_cash(p.payment_type), '9030', p.amount
  FROM hb_payments p JOIN tenants tn ON tn.id = p.tenant_id WHERE p.cancelled_at IS NULL
  UNION ALL
  SELECT p.tenant_id, local_day(p.created_at, tn.timezone), 'klinika', p.id, acc_cash(p.payment_type), '9030', p.amount
  FROM cl_payments p JOIN tenants tn ON tn.id = p.tenant_id WHERE p.cancelled_at IS NULL
  UNION ALL
  SELECT p.tenant_id, p.paid_on, 'ijara', p.id, acc_cash(p.payment_type), '9030', p.amount
  FROM rt_payments p WHERE p.cancelled_at IS NULL
  UNION ALL
  -- Kafolatdan tashqari ta'mir (039), transport (040)
  SELECT c.tenant_id, local_day(c.closed_at, tn.timezone), 'kafolat_tamiri', c.id, acc_cash(c.payment_type), '9030', c.cost
  FROM wc_claims c JOIN tenants tn ON tn.id = c.tenant_id WHERE c.status = 'closed' AND c.cost > 0
  UNION ALL
  SELECT p.tenant_id, p.paid_on, 'transport', p.id, acc_cash(p.payment_type), '9030', p.amount
  FROM fl_payments p WHERE p.cancelled_at IS NULL
  UNION ALL
  SELECT c.tenant_id, c.spent_on, 'transport_xarajati', c.id, '9130', acc_cash(c.method), c.amount
  FROM fl_costs c WHERE c.cancelled_at IS NULL;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON fl_vehicles, fl_trips, fl_costs, fl_payments TO app_user;
GRANT SELECT ON fl_vehicles, fl_trips, fl_costs, fl_payments TO app_worker;
GRANT SELECT ON acc_auto_lines TO app_user;
GRANT EXECUTE ON FUNCTION fl_today(), fl_paid(uuid), fl_vehicle_save(jsonb), fl_trip_save(jsonb), fl_trip_status(jsonb), fl_cost_add(jsonb), fl_cost_cancel(uuid),
  fl_pay(jsonb), fl_pay_cancel(uuid) TO app_user;
