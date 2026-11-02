-- 064: Suv yetkazib berish (19 litrli idish). Modul water.
-- Mijoz (manzil, necha kunda buyurtma qiladi, narxi) → buyurtma: yangi → yo'lda → yetkazildi / bekor. Yetkazishda: nechta berildi, nechta bo'sh idish qaytdi, naqd olindi.
-- Mijozdagi idish = berilgan − qaytgan; qarz = yetkazilgan summa − to'langan. Vaqti kelgan mijozlar ro'yxati (oxirgi yetkazishdan interval_days o'tgan).
-- Kuryer (rol courier, water.courier) — o'z buyurtmalari. Kuryer puli = u olgan naqd − topshirgani (handover_too_big).
-- Provodka: to'lov Dt kassa / Kt 9030.

CREATE TABLE wd_settings (
  tenant_id     uuid PRIMARY KEY REFERENCES tenants(id),
  price         bigint NOT NULL DEFAULT 15000 CHECK (price >= 0),
  interval_days smallint NOT NULL DEFAULT 7 CHECK (interval_days BETWEEN 1 AND 90)
);

CREATE TABLE wd_clients (
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  id            uuid NOT NULL DEFAULT uuid_v7(),
  name          text NOT NULL CHECK (length(name) BETWEEN 1 AND 160),
  phone         text NOT NULL CHECK (phone ~ '^\+998[0-9]{9}$'),
  address       text NOT NULL DEFAULT '' CHECK (length(address) <= 300),
  price         bigint CHECK (price >= 0),
  interval_days smallint CHECK (interval_days BETWEEN 1 AND 90),
  archived      boolean NOT NULL DEFAULT false,
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, phone)
);

CREATE TABLE wd_orders (
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  id           uuid NOT NULL DEFAULT uuid_v7(),
  number       int NOT NULL,
  client_id    uuid NOT NULL,
  qty          int NOT NULL CHECK (qty BETWEEN 1 AND 10000),
  price        bigint NOT NULL CHECK (price >= 0),
  delivered    int,
  bottles_back int NOT NULL DEFAULT 0 CHECK (bottles_back >= 0),
  amount       bigint,
  courier_id   uuid,
  status       text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'way', 'done', 'cancelled')),
  note         text NOT NULL DEFAULT '' CHECK (length(note) <= 300),
  created_by   uuid NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  done_at      timestamptz,
  idem_key     text,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, number),
  FOREIGN KEY (tenant_id, client_id) REFERENCES wd_clients (tenant_id, id),
  FOREIGN KEY (tenant_id, courier_id) REFERENCES users (tenant_id, id)
);
CREATE INDEX wd_orders_client ON wd_orders (tenant_id, client_id, created_at DESC);
CREATE INDEX wd_orders_status ON wd_orders (tenant_id, status);
CREATE UNIQUE INDEX wd_orders_idem ON wd_orders (tenant_id, idem_key) WHERE idem_key IS NOT NULL;

CREATE TABLE wd_payments (
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  id           uuid NOT NULL DEFAULT uuid_v7(),
  client_id    uuid NOT NULL,
  order_id     uuid,
  amount       bigint NOT NULL CHECK (amount > 0),
  payment_type text NOT NULL CHECK (payment_type IN ('naqd', 'karta', 'click_payme')),
  courier_id   uuid,
  user_id      uuid NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  idem_key     text,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, client_id) REFERENCES wd_clients (tenant_id, id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id)
);
CREATE INDEX wd_payments_client ON wd_payments (tenant_id, client_id);
CREATE UNIQUE INDEX wd_payments_idem ON wd_payments (tenant_id, idem_key) WHERE idem_key IS NOT NULL;

CREATE TABLE wd_handovers (
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  id         uuid NOT NULL DEFAULT uuid_v7(),
  courier_id uuid NOT NULL,
  amount     bigint NOT NULL CHECK (amount > 0),
  user_id    uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, courier_id) REFERENCES users (tenant_id, id)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['wd_settings', 'wd_clients', 'wd_orders', 'wd_payments', 'wd_handovers'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
  END LOOP;
END $$;

CREATE FUNCTION wd_conf() RETURNS wd_settings
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); c wd_settings;
BEGIN
  SELECT * INTO c FROM wd_settings WHERE tenant_id = t;
  IF NOT FOUND THEN
    INSERT INTO wd_settings (tenant_id) VALUES (t) ON CONFLICT (tenant_id) DO NOTHING;
    SELECT * INTO c FROM wd_settings WHERE tenant_id = t;
  END IF;
  RETURN c;
END $$;

CREATE FUNCTION wd_settings_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); c wd_settings;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('water');
  PERFORM wd_conf();
  UPDATE wd_settings SET price = coalesce((p->>'price')::bigint, price), interval_days = coalesce((p->>'interval_days')::smallint, interval_days) WHERE tenant_id = t RETURNING * INTO c;
  PERFORM audit('wd.settings', 'tenant', t, p);
  RETURN to_jsonb(c) - 'tenant_id';
EXCEPTION WHEN check_violation THEN
  PERFORM app_error('invalid_setting');
END $$;

-- Mijoz hisobi: qarz, idish
CREATE FUNCTION wd_debt(p_client uuid) RETURNS bigint
LANGUAGE sql STABLE AS $$
  SELECT coalesce((SELECT sum(amount) FROM wd_orders WHERE tenant_id = app_tenant() AND client_id = p_client AND status = 'done'), 0)::bigint
       - coalesce((SELECT sum(amount) FROM wd_payments WHERE tenant_id = app_tenant() AND client_id = p_client AND cancelled_at IS NULL), 0)::bigint
$$;
CREATE FUNCTION wd_bottles(p_client uuid) RETURNS bigint
LANGUAGE sql STABLE AS $$
  SELECT coalesce(sum(delivered - bottles_back), 0)::bigint FROM wd_orders WHERE tenant_id = app_tenant() AND client_id = p_client AND status = 'done'
$$;

-- p: {id?, name, phone, address?, price?, interval_days?, archived?}
CREATE FUNCTION wd_client_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); cid uuid := (p->>'id')::uuid;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('water');
  IF cid IS NULL THEN
    INSERT INTO wd_clients (tenant_id, name, phone, address, price, interval_days)
    VALUES (t, btrim(p->>'name'), p->>'phone', coalesce(btrim(p->>'address'), ''), (p->>'price')::bigint, (p->>'interval_days')::smallint) RETURNING id INTO cid;
  ELSE
    UPDATE wd_clients SET name = coalesce(btrim(p->>'name'), name), phone = coalesce(p->>'phone', phone), address = coalesce(btrim(p->>'address'), address),
      price = CASE WHEN p ? 'price' THEN (p->>'price')::bigint ELSE price END, interval_days = CASE WHEN p ? 'interval_days' THEN (p->>'interval_days')::smallint ELSE interval_days END,
      archived = coalesce((p->>'archived')::boolean, archived) WHERE tenant_id = t AND id = cid;
    IF NOT FOUND THEN PERFORM app_error('wd_client_not_found'); END IF;
  END IF;
  RETURN jsonb_build_object('id', cid);
EXCEPTION WHEN unique_violation THEN
  PERFORM app_error('wd_client_exists');
END $$;

-- p: {client_id, qty, courier_id?, note?, idempotency_key?}. Narx — mijozniki yoki umumiy.
CREATE FUNCTION wd_order_create(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); oid uuid; num int; cid uuid := (p->>'client_id')::uuid; pr bigint; c wd_settings; q int := coalesce((p->>'qty')::int, 1);
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('water');
  IF p->>'idempotency_key' IS NOT NULL THEN
    SELECT id INTO oid FROM wd_orders WHERE tenant_id = t AND idem_key = p->>'idempotency_key';
    IF oid IS NOT NULL THEN RETURN jsonb_build_object('id', oid, 'replayed', true); END IF;
  END IF;
  c := wd_conf();
  SELECT coalesce(w.price, c.price) INTO pr FROM wd_clients w WHERE w.tenant_id = t AND w.id = cid AND NOT w.archived;
  IF pr IS NULL THEN PERFORM app_error('wd_client_not_found'); END IF;
  IF q NOT BETWEEN 1 AND 10000 THEN PERFORM app_error('invalid_qty'); END IF;
  IF p->>'courier_id' IS NOT NULL AND NOT EXISTS (SELECT 1 FROM users WHERE tenant_id = t AND id = (p->>'courier_id')::uuid AND status = 'active') THEN PERFORM app_error('user_not_found'); END IF;
  PERFORM pg_advisory_xact_lock(hashtext('wd_number:' || t::text));
  SELECT coalesce(max(number), 0) + 1 INTO num FROM wd_orders WHERE tenant_id = t;
  INSERT INTO wd_orders (tenant_id, number, client_id, qty, price, courier_id, status, note, created_by, idem_key)
  VALUES (t, num, cid, q, pr, (p->>'courier_id')::uuid, CASE WHEN p->>'courier_id' IS NOT NULL THEN 'way' ELSE 'new' END, coalesce(btrim(p->>'note'), ''), app_user_id(), p->>'idempotency_key')
  RETURNING id INTO oid;
  RETURN jsonb_build_object('id', oid, 'number', num, 'price', pr, 'amount', q * pr);
END $$;

-- Kuryerga berish / yo'lda: p: {id, courier_id}
CREATE FUNCTION wd_assign(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); oid uuid := (p->>'id')::uuid; st text;
BEGIN
  PERFORM tenant_writable();
  SELECT status INTO st FROM wd_orders WHERE tenant_id = t AND id = oid FOR UPDATE;
  IF st IS NULL THEN PERFORM app_error('wd_order_not_found'); END IF;
  IF st NOT IN ('new', 'way') THEN PERFORM app_error('invalid_status'); END IF;
  IF NOT EXISTS (SELECT 1 FROM users WHERE tenant_id = t AND id = (p->>'courier_id')::uuid AND status = 'active') THEN PERFORM app_error('user_not_found'); END IF;
  UPDATE wd_orders SET courier_id = (p->>'courier_id')::uuid, status = 'way' WHERE tenant_id = t AND id = oid;
  RETURN jsonb_build_object('id', oid, 'status', 'way');
END $$;

-- Yetkazildi: p: {id, delivered?, bottles_back?, cash?, payment_type?}. Olingan pul to'lov sifatida yoziladi.
CREATE FUNCTION wd_deliver(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); oid uuid := (p->>'id')::uuid; st text; cid uuid; q int; pr bigint; cur uuid; d int; back int := coalesce((p->>'bottles_back')::int, 0); cash bigint := coalesce((p->>'cash')::bigint, 0); amt bigint; pay text := coalesce(p->>'payment_type', 'naqd');
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('water');
  SELECT status, client_id, qty, price, courier_id INTO st, cid, q, pr, cur FROM wd_orders WHERE tenant_id = t AND id = oid FOR UPDATE;
  IF st IS NULL THEN PERFORM app_error('wd_order_not_found'); END IF;
  IF st = 'done' THEN RETURN jsonb_build_object('id', oid, 'status', 'done', 'replayed', true); END IF;
  IF st NOT IN ('new', 'way') THEN PERFORM app_error('invalid_status'); END IF;
  d := coalesce((p->>'delivered')::int, q);
  IF d < 1 OR d > 10000 OR back < 0 OR back > 10000 OR cash < 0 THEN PERFORM app_error('invalid_qty'); END IF;
  IF pay NOT IN ('naqd', 'karta', 'click_payme') THEN PERFORM app_error('invalid_payment_type'); END IF;
  amt := d * pr;
  UPDATE wd_orders SET status = 'done', delivered = d, bottles_back = back, amount = amt, done_at = now(), courier_id = coalesce(courier_id, app_user_id()) WHERE tenant_id = t AND id = oid;
  IF cash > 0 THEN
    INSERT INTO wd_payments (tenant_id, client_id, order_id, amount, payment_type, courier_id, user_id)
    VALUES (t, cid, oid, cash, pay, CASE WHEN pay = 'naqd' THEN coalesce(cur, app_user_id()) END, app_user_id());
  END IF;
  PERFORM audit('wd.deliver', 'wd_order', oid, jsonb_build_object('delivered', d, 'back', back, 'cash', cash));
  RETURN jsonb_build_object('id', oid, 'status', 'done', 'amount', amt, 'debt', wd_debt(cid), 'bottles', wd_bottles(cid));
END $$;

CREATE FUNCTION wd_cancel(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); st text;
BEGIN
  PERFORM tenant_writable();
  SELECT status INTO st FROM wd_orders WHERE tenant_id = t AND id = p_id FOR UPDATE;
  IF st IS NULL THEN PERFORM app_error('wd_order_not_found'); END IF;
  IF st NOT IN ('new', 'way') THEN PERFORM app_error('invalid_status'); END IF;
  UPDATE wd_orders SET status = 'cancelled' WHERE tenant_id = t AND id = p_id;
  PERFORM audit('wd.cancel', 'wd_order', p_id, '{}');
  RETURN jsonb_build_object('ok', true);
END $$;

-- Ofisda to'lov: p: {client_id, amount, payment_type, idempotency_key?}
CREATE FUNCTION wd_pay(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); cid uuid := (p->>'client_id')::uuid; amt bigint := (p->>'amount')::bigint; pid uuid;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('water');
  IF p->>'idempotency_key' IS NOT NULL THEN
    SELECT id INTO pid FROM wd_payments WHERE tenant_id = t AND idem_key = p->>'idempotency_key';
    IF pid IS NOT NULL THEN RETURN jsonb_build_object('id', pid, 'debt', wd_debt(cid), 'replayed', true); END IF;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM wd_clients WHERE tenant_id = t AND id = cid) THEN PERFORM app_error('wd_client_not_found'); END IF;
  IF amt IS NULL OR amt <= 0 THEN PERFORM app_error('invalid_amount'); END IF;
  IF coalesce(p->>'payment_type', '') NOT IN ('naqd', 'karta', 'click_payme') THEN PERFORM app_error('invalid_payment_type'); END IF;
  INSERT INTO wd_payments (tenant_id, client_id, amount, payment_type, user_id, idem_key) VALUES (t, cid, amt, p->>'payment_type', app_user_id(), p->>'idempotency_key') RETURNING id INTO pid;
  PERFORM audit('wd.pay', 'wd_client', cid, p - 'idempotency_key');
  RETURN jsonb_build_object('id', pid, 'debt', wd_debt(cid));
END $$;

-- Kuryer puli
CREATE FUNCTION wd_courier_cash(p_courier uuid) RETURNS bigint
LANGUAGE sql STABLE AS $$
  SELECT coalesce((SELECT sum(amount) FROM wd_payments WHERE tenant_id = app_tenant() AND courier_id = p_courier AND payment_type = 'naqd' AND cancelled_at IS NULL), 0)::bigint
       - coalesce((SELECT sum(amount) FROM wd_handovers WHERE tenant_id = app_tenant() AND courier_id = p_courier), 0)::bigint
$$;

-- p: {courier_id, amount}
CREATE FUNCTION wd_handover(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); c uuid := (p->>'courier_id')::uuid; amt bigint := (p->>'amount')::bigint; bal bigint;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('water');
  PERFORM pg_advisory_xact_lock(hashtext('wd_handover:' || c::text));
  IF amt IS NULL OR amt <= 0 THEN PERFORM app_error('invalid_amount'); END IF;
  bal := wd_courier_cash(c);
  IF amt > bal THEN PERFORM app_error('handover_too_big', jsonb_build_object('cash', bal)); END IF;
  INSERT INTO wd_handovers (tenant_id, courier_id, amount, user_id) VALUES (t, c, amt, app_user_id());
  PERFORM audit('wd.handover', 'user', c, jsonb_build_object('amount', amt));
  RETURN jsonb_build_object('cash', bal - amt);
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
  FROM fl_costs c WHERE c.cancelled_at IS NULL
  UNION ALL
  -- To'yxona (041), turizm (042), texnik xizmat (043) to'lovlari
  SELECT p.tenant_id, p.paid_on, 'tadbir', p.id, acc_cash(p.payment_type), '9030', p.amount
  FROM ev_payments p WHERE p.cancelled_at IS NULL
  UNION ALL
  SELECT p.tenant_id, p.paid_on, 'turizm', p.id, acc_cash(p.payment_type), '9030', p.amount
  FROM tr_payments p WHERE p.cancelled_at IS NULL
  UNION ALL
  SELECT p.tenant_id, p.paid_on, 'texnik_xizmat', p.id, acc_cash(p.payment_type), '9030', p.amount
  FROM mt_payments p WHERE p.cancelled_at IS NULL
  UNION ALL
  -- Muddatli to'lov (044): shartnoma, tannarx, to'lovlar
  SELECT c.tenant_id, c.start_on, 'muddatli_savdo', c.id, '4010', '9020', c.total FROM in_contracts c WHERE c.status <> 'cancelled'
  UNION ALL
  SELECT c.tenant_id, c.start_on, 'muddatli_tannarx', c.id, '9120', '2910', c.cost FROM in_contracts c WHERE c.status <> 'cancelled' AND c.cost > 0
  UNION ALL
  SELECT p.tenant_id, p.paid_on, 'muddatli_tolov', p.id, acc_cash(p.payment_type), '4010', p.amount FROM in_payments p WHERE p.cancelled_at IS NULL
  UNION ALL
  -- Lombard (045): qarz berish, qaytarish, foiz, sotuv
  SELECT l.tenant_id, l.issued_on, 'lombard_qarz', l.id, '4790', acc_cash(l.issue_method), l.amount FROM pw_loans l
  UNION ALL
  SELECT p.tenant_id, p.paid_on, 'lombard_qaytarish', p.id, acc_cash(p.payment_type), '4790', p.principal FROM pw_payments p WHERE p.cancelled_at IS NULL AND p.principal > 0
  UNION ALL
  SELECT p.tenant_id, p.paid_on, 'lombard_foiz', p.id, acc_cash(p.payment_type), '9390', p.interest FROM pw_payments p WHERE p.cancelled_at IS NULL AND p.interest > 0
  UNION ALL
  SELECT l.tenant_id, l.closed_on, 'lombard_sotuv', l.id, acc_cash(l.sold_method), '4790', least(l.sold_price, l.amount) FROM pw_loans l WHERE l.status = 'sold' AND l.sold_price > 0
  UNION ALL
  SELECT l.tenant_id, l.closed_on, 'lombard_sotuv_foyda', l.id, acc_cash(l.sold_method), '9390', l.sold_price - l.amount FROM pw_loans l WHERE l.status = 'sold' AND l.sold_price > l.amount
  UNION ALL
  SELECT l.tenant_id, l.closed_on, 'lombard_sotuv_zarar', l.id, '9430', '4790', l.amount - l.sold_price FROM pw_loans l WHERE l.status = 'sold' AND l.sold_price < l.amount
  UNION ALL
  -- Fermer xo'jaligi (046)
  SELECT c.tenant_id, c.spent_on, 'fermer_xarajati', c.id, '9110', acc_cash(c.method), c.amount FROM fm_costs c WHERE c.cancelled_at IS NULL
  UNION ALL
  SELECT s.tenant_id, s.sold_on, 'fermer_sotuv', s.id, acc_cash(s.payment_type), '9010', s.total FROM fm_sales s WHERE s.cancelled_at IS NULL
  UNION ALL
  -- Avtoyuvish (047), TSJ (048), kir yuvish (049)
  SELECT o.tenant_id, local_day(o.paid_at, tn.timezone), 'avtoyuvish', o.id, acc_cash(o.payment_type), '9030', o.total - o.discount
  FROM cw_orders o JOIN tenants tn ON tn.id = o.tenant_id WHERE o.status = 'paid' AND o.total - o.discount > 0
  UNION ALL
  SELECT p.tenant_id, p.paid_on, 'tsj_badal', p.id, acc_cash(p.payment_type), '9030', p.amount FROM hoa_payments p WHERE p.cancelled_at IS NULL
  UNION ALL
  SELECT e.tenant_id, e.spent_on, 'tsj_xarajat', e.id, '9420', acc_cash(e.method), e.amount FROM hoa_expenses e WHERE e.cancelled_at IS NULL
  UNION ALL
  SELECT p.tenant_id, local_day(p.created_at, tn.timezone), 'kir_yuvish', p.id, acc_cash(p.payment_type), '9030', p.amount
  FROM ld_payments p JOIN tenants tn ON tn.id = p.tenant_id WHERE p.cancelled_at IS NULL
  UNION ALL
  -- Ta'minotchiga qaytarish (051): qarzdan ayiriladi (6010) yoki pul qaytadi (kassa); tovar ombordan (2910)
  SELECT r.tenant_id, local_day(r.created_at, tn.timezone), 'taminotchiga_qaytarish', r.id,
         CASE WHEN r.refund_method = 'nasiya' THEN '6010' ELSE acc_cash(r.refund_method) END, '2910', r.total
  FROM purchase_returns r JOIN tenants tn ON tn.id = r.tenant_id WHERE r.total > 0
  UNION ALL
  -- Dollar kassa (053): naqd sotuvning dollar qismi so'm kassadan valyuta kassasiga
  SELECT s.tenant_id, local_day(s.created_at, tn.timezone), 'valyuta_kassa', s.id, '5020', '5010', round(s.usd_cash * s.usd_rate)::bigint
  FROM sales s JOIN tenants tn ON tn.id = s.tenant_id WHERE s.status = 'done' AND s.usd_cash IS NOT NULL
  UNION ALL
  -- Kirim xarajatlari (058): qoldiqdagi qism — ombor tannarxiga, sotilgani — sotilgan tovar tannarxiga
  SELECT c.tenant_id, c.day, 'kirim_xarajati', c.id, '2910', acc_cash(c.method), c.to_stock
  FROM landed_costs c WHERE c.cancelled_at IS NULL AND c.to_stock > 0
  UNION ALL
  SELECT c.tenant_id, c.day, 'kirim_xarajati', c.id, '9120', acc_cash(c.method), c.to_cogs
  FROM landed_costs c WHERE c.cancelled_at IS NULL AND c.to_cogs > 0
  UNION ALL
  -- Soatlik klub (059), avtoturargoh (060), bog'cha (061): tushum 9030
  SELECT s.tenant_id, local_day(s.ended_at, tn.timezone), 'soatlik_klub', s.id, acc_cash(s.payment_type), '9030', s.total
  FROM tc_sessions s JOIN tenants tn ON tn.id = s.tenant_id WHERE s.status = 'paid' AND s.total > 0
  UNION ALL
  SELECT e.tenant_id, local_day(e.exited_at, tn.timezone), 'turargoh', e.id, acc_cash(e.payment_type), '9030', e.amount - e.discount
  FROM pk_entries e JOIN tenants tn ON tn.id = e.tenant_id WHERE e.status = 'out' AND e.amount - e.discount > 0
  UNION ALL
  SELECT s.tenant_id, local_day(s.created_at, tn.timezone), 'turargoh_abonent', s.id, acc_cash(s.payment_type), '9030', s.amount
  FROM pk_subs s JOIN tenants tn ON tn.id = s.tenant_id WHERE s.cancelled_at IS NULL AND s.amount > 0
  UNION ALL
  SELECT p.tenant_id, p.paid_on, 'bogcha_tolovi', p.id, acc_cash(p.payment_type), '9030', p.amount
  FROM kg_payments p WHERE p.cancelled_at IS NULL
  UNION ALL
  -- Avtoservis (062): to'lov va qism tannarxi
  SELECT p.tenant_id, local_day(p.created_at, tn.timezone), 'avtoservis_tolovi', p.id, acc_cash(p.payment_type), '9030', p.amount
  FROM as_payments p JOIN tenants tn ON tn.id = p.tenant_id WHERE p.cancelled_at IS NULL
  UNION ALL
  SELECT l.tenant_id, local_day(l.created_at, tn.timezone), 'avtoservis_qism', l.id, '9120', '2910', round(l.qty * l.cost)::bigint
  FROM as_lines l JOIN as_orders o ON o.tenant_id = l.tenant_id AND o.id = l.order_id JOIN tenants tn ON tn.id = l.tenant_id
  WHERE l.kind = 'part' AND o.status <> 'cancelled' AND l.cost > 0
  UNION ALL
  -- Buyurtma sexi (063): to'lov va material
  SELECT p.tenant_id, local_day(p.created_at, tn.timezone), 'atelye_tolovi', p.id, acc_cash(p.payment_type), '9030', p.amount
  FROM at_payments p JOIN tenants tn ON tn.id = p.tenant_id WHERE p.cancelled_at IS NULL
  UNION ALL
  SELECT c.tenant_id, local_day(c.created_at, tn.timezone), 'atelye_xarajat', c.id, '9130', acc_cash(c.method), c.amount
  FROM at_costs c JOIN tenants tn ON tn.id = c.tenant_id WHERE c.cancelled_at IS NULL
  UNION ALL
  -- Suv yetkazish (064)
  SELECT p.tenant_id, local_day(p.created_at, tn.timezone), 'suv_tolovi', p.id, acc_cash(p.payment_type), '9030', p.amount
  FROM wd_payments p JOIN tenants tn ON tn.id = p.tenant_id WHERE p.cancelled_at IS NULL;

-- Yo'riqnoma: yangi modullar kalitlari
CREATE OR REPLACE FUNCTION onboarding_status() RETURNS jsonb
LANGUAGE plpgsql STABLE AS $$
DECLARE
  t   uuid := ctx_require();
  r   jsonb := '{}'::jsonb;
  tbl text;
  ok  boolean;
  s   jsonb;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'products', 'purchases', 'sales', 'telegram_chats', 'currency_rates', 'employees', 'crm_contacts',
    'rest_tables', 'recipe_items', 'svc_masters', 'svc_orders', 'price_lists', 'ws_orders', 'prod_bom_items', 'prod_orders',
    'edu_groups', 'edu_students', 'proj_projects', 'bk_clients', 'acc_entries', 'fa_assets', 'ms_plans', 'ms_members',
    'hb_rooms', 'hb_bookings', 'cl_services', 'cl_patients', 'cl_appointments', 'rt_units', 'rt_leases', 'dl_zones', 'dl_orders',
    'sn_units', 'fl_vehicles', 'fl_trips', 'ev_halls', 'ev_menus', 'ev_bookings', 'tr_tours', 'tr_bookings', 'mt_clients', 'mt_contracts',
    'in_contracts', 'pw_loans', 'fm_fields', 'fm_seasons', 'cw_boxes', 'cw_services', 'cw_orders', 'hoa_units', 'hoa_tariffs',
    'ld_prices', 'ld_orders', 'tc_stations', 'tc_sessions', 'pk_settings', 'pk_entries', 'kg_groups', 'kg_children', 'as_cars', 'as_orders', 'at_orders', 'wd_clients', 'wd_orders'] LOOP
    EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I WHERE tenant_id = $1)', tbl) INTO ok USING t;
    r := r || jsonb_build_object(tbl, ok);
  END LOOP;
  SELECT settings INTO s FROM tenants WHERE id = t;
  RETURN jsonb_build_object(
    'hidden', coalesce((s->>'onboarding_hidden')::boolean, false),
    'done', r || jsonb_build_object(
      'users_more', (SELECT count(*) > 1 FROM users WHERE tenant_id = t),
      'pay_card', s ? 'pay_card'));
END $$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT SELECT ON acc_auto_lines TO app_user;
GRANT SELECT, INSERT, UPDATE ON wd_settings, wd_clients, wd_orders, wd_payments, wd_handovers TO app_user;
GRANT SELECT ON wd_settings, wd_clients, wd_orders, wd_payments, wd_handovers TO app_worker;
GRANT EXECUTE ON FUNCTION wd_conf(), wd_settings_save(jsonb), wd_debt(uuid), wd_bottles(uuid), wd_client_save(jsonb), wd_order_create(jsonb), wd_assign(jsonb), wd_deliver(jsonb),
  wd_cancel(uuid), wd_pay(jsonb), wd_courier_cash(uuid), wd_handover(jsonb), onboarding_status() TO app_user;
