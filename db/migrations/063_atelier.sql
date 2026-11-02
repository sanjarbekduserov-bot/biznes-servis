-- 063: Buyurtma sexi (tikuvchilik atelyesi, mebel, oyna-rom va h.k.). Modul atelier.
-- Mijoz (o'lchovlari saqlanadi: ko'krak, bel, bo'y yoki eni-bo'yi) → buyurtma: qabul → ishda → primerka → tayyor → topshirildi / bekor.
-- Narx, avans va to'lovlar, topshirish kuni (kechikkanlar), material xarajati, foyda. Usta (atelier.work) — o'z buyurtmalari, pulsiz (API).
-- Provodka (064): to'lov Dt kassa / Kt 9030, material Dt 9130 / Kt kassa.

CREATE TABLE at_customers (
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  id           uuid NOT NULL DEFAULT uuid_v7(),
  name         text NOT NULL CHECK (length(name) BETWEEN 2 AND 160),
  phone        text NOT NULL CHECK (phone ~ '^\+998[0-9]{9}$'),
  measurements jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(measurements) = 'object'),
  note         text NOT NULL DEFAULT '' CHECK (length(note) <= 500),
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, phone)
);

CREATE TABLE at_orders (
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  id           uuid NOT NULL DEFAULT uuid_v7(),
  number       int NOT NULL,
  customer_id  uuid NOT NULL,
  title        text NOT NULL CHECK (length(title) BETWEEN 1 AND 160),
  details      text NOT NULL DEFAULT '' CHECK (length(details) <= 2000),
  measurements jsonb NOT NULL DEFAULT '{}',
  price        bigint NOT NULL CHECK (price >= 0),
  due_on       date NOT NULL,
  master_id    uuid,
  status       text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'work', 'fitting', 'ready', 'issued', 'cancelled')),
  created_by   uuid NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  issued_at    timestamptz,
  idem_key     text,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, number),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES at_customers (tenant_id, id),
  FOREIGN KEY (tenant_id, master_id) REFERENCES users (tenant_id, id)
);
CREATE INDEX at_orders_status ON at_orders (tenant_id, status, due_on);
CREATE INDEX at_orders_customer ON at_orders (tenant_id, customer_id, created_at DESC);
CREATE UNIQUE INDEX at_orders_idem ON at_orders (tenant_id, idem_key) WHERE idem_key IS NOT NULL;

CREATE TABLE at_payments (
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
  FOREIGN KEY (tenant_id, order_id) REFERENCES at_orders (tenant_id, id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id)
);
CREATE INDEX at_payments_order ON at_payments (tenant_id, order_id);
CREATE UNIQUE INDEX at_payments_idem ON at_payments (tenant_id, idem_key) WHERE idem_key IS NOT NULL;

-- Material va boshqa xarajatlar
CREATE TABLE at_costs (
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  id           uuid NOT NULL DEFAULT uuid_v7(),
  order_id     uuid NOT NULL,
  name         text NOT NULL CHECK (length(name) BETWEEN 1 AND 160),
  amount       bigint NOT NULL CHECK (amount > 0),
  method       text NOT NULL CHECK (method IN ('naqd', 'karta', 'click_payme')),
  user_id      uuid NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, order_id) REFERENCES at_orders (tenant_id, id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id)
);
CREATE INDEX at_costs_order ON at_costs (tenant_id, order_id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['at_customers', 'at_orders', 'at_payments', 'at_costs'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
  END LOOP;
END $$;

CREATE FUNCTION at_paid(p_order uuid) RETURNS bigint
LANGUAGE sql STABLE AS $$
  SELECT coalesce(sum(amount), 0)::bigint FROM at_payments WHERE tenant_id = app_tenant() AND order_id = p_order AND cancelled_at IS NULL
$$;

-- Mijoz: telefon bo'yicha topiladi yoki yaratiladi. p: {name, phone, measurements?, note?}. O'lchovlar qo'shib boriladi.
CREATE FUNCTION at_customer_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); cid uuid; m jsonb := coalesce(p->'measurements', '{}'::jsonb);
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('atelier');
  IF jsonb_typeof(m) <> 'object' OR (SELECT count(*) FROM jsonb_object_keys(m)) > 40 THEN PERFORM app_error('invalid_item'); END IF;
  INSERT INTO at_customers (tenant_id, name, phone, measurements, note)
  VALUES (t, btrim(p->>'name'), p->>'phone', m, coalesce(btrim(p->>'note'), ''))
  ON CONFLICT (tenant_id, phone) DO UPDATE SET name = EXCLUDED.name, measurements = at_customers.measurements || EXCLUDED.measurements,
    note = CASE WHEN EXCLUDED.note <> '' THEN EXCLUDED.note ELSE at_customers.note END
  RETURNING id INTO cid;
  RETURN jsonb_build_object('id', cid);
END $$;

-- p: {customer: {name, phone, measurements?}, title, details?, price, due_on, master_id?, prepay?, payment_type?, idempotency_key?}
CREATE FUNCTION at_order_create(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); oid uuid; cid uuid; num int; pre bigint := coalesce((p->>'prepay')::bigint, 0); pr bigint := (p->>'price')::bigint;
  today date := local_day(now(), (SELECT timezone FROM tenants WHERE id = t)); due date := (p->>'due_on')::date;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('atelier');
  IF p->>'idempotency_key' IS NOT NULL THEN
    SELECT id INTO oid FROM at_orders WHERE tenant_id = t AND idem_key = p->>'idempotency_key';
    IF oid IS NOT NULL THEN RETURN jsonb_build_object('id', oid, 'replayed', true); END IF;
  END IF;
  IF pr IS NULL OR pr < 0 THEN PERFORM app_error('invalid_amount'); END IF;
  IF due IS NULL OR due < today THEN PERFORM app_error('invalid_day'); END IF;
  IF pre < 0 OR pre > pr THEN PERFORM app_error('invalid_amount'); END IF;
  IF p->>'master_id' IS NOT NULL AND NOT EXISTS (SELECT 1 FROM users WHERE tenant_id = t AND id = (p->>'master_id')::uuid AND status = 'active') THEN PERFORM app_error('user_not_found'); END IF;
  cid := (at_customer_save(p->'customer')->>'id')::uuid;
  PERFORM pg_advisory_xact_lock(hashtext('at_number:' || t::text));
  SELECT coalesce(max(number), 0) + 1 INTO num FROM at_orders WHERE tenant_id = t;
  INSERT INTO at_orders (tenant_id, number, customer_id, title, details, measurements, price, due_on, master_id, created_by, idem_key)
  VALUES (t, num, cid, btrim(p->>'title'), coalesce(btrim(p->>'details'), ''), (SELECT measurements FROM at_customers WHERE tenant_id = t AND id = cid), pr, due, (p->>'master_id')::uuid, app_user_id(), p->>'idempotency_key')
  RETURNING id INTO oid;
  IF pre > 0 THEN
    IF coalesce(p->>'payment_type', '') NOT IN ('naqd', 'karta', 'click_payme') THEN PERFORM app_error('invalid_payment_type'); END IF;
    INSERT INTO at_payments (tenant_id, order_id, amount, payment_type, user_id) VALUES (t, oid, pre, p->>'payment_type', app_user_id());
  END IF;
  PERFORM audit('at.order', 'at_order', oid, p - 'idempotency_key');
  RETURN jsonb_build_object('id', oid, 'number', num, 'left', pr - pre);
END $$;

-- p: {id, title?, details?, price?, due_on?, master_id?}
CREATE FUNCTION at_order_update(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); oid uuid := (p->>'id')::uuid; st text;
BEGIN
  PERFORM tenant_writable();
  SELECT status INTO st FROM at_orders WHERE tenant_id = t AND id = oid FOR UPDATE;
  IF st IS NULL THEN PERFORM app_error('at_order_not_found'); END IF;
  IF st IN ('issued', 'cancelled') THEN PERFORM app_error('invalid_status'); END IF;
  UPDATE at_orders SET title = coalesce(btrim(p->>'title'), title), details = coalesce(btrim(p->>'details'), details), price = coalesce((p->>'price')::bigint, price),
    due_on = coalesce((p->>'due_on')::date, due_on), master_id = CASE WHEN p ? 'master_id' THEN nullif(p->>'master_id', '')::uuid ELSE master_id END
  WHERE tenant_id = t AND id = oid;
  PERFORM audit('at.update', 'at_order', oid, p);
  RETURN jsonb_build_object('id', oid);
END $$;

-- p: {id, status, force?}: new → work → fitting ↔ work → ready → issued (to'liq to'lovsiz faqat force); bekor — to'lovsiz
CREATE FUNCTION at_status(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); oid uuid := (p->>'id')::uuid; ns text := p->>'status'; st text; pr bigint; paid bigint;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('atelier');
  SELECT status, price INTO st, pr FROM at_orders WHERE tenant_id = t AND id = oid FOR UPDATE;
  IF st IS NULL THEN PERFORM app_error('at_order_not_found'); END IF;
  IF NOT ((st = 'new' AND ns IN ('work', 'cancelled')) OR (st = 'work' AND ns IN ('fitting', 'ready', 'cancelled', 'new'))
          OR (st = 'fitting' AND ns IN ('work', 'ready', 'cancelled')) OR (st = 'ready' AND ns IN ('work', 'issued', 'cancelled'))) THEN
    PERFORM app_error('invalid_status', jsonb_build_object('from', st, 'to', ns));
  END IF;
  paid := at_paid(oid);
  IF ns = 'cancelled' AND paid > 0 THEN PERFORM app_error('at_has_payments'); END IF;
  IF ns = 'issued' AND paid < pr AND NOT coalesce((p->>'force')::boolean, false) THEN PERFORM app_error('at_not_paid', jsonb_build_object('left', pr - paid)); END IF;
  UPDATE at_orders SET status = ns, issued_at = CASE WHEN ns = 'issued' THEN now() ELSE issued_at END WHERE tenant_id = t AND id = oid;
  PERFORM audit('at.status', 'at_order', oid, jsonb_build_object('from', st, 'to', ns));
  RETURN jsonb_build_object('id', oid, 'status', ns);
END $$;

-- p: {order_id, amount, payment_type, idempotency_key?}
CREATE FUNCTION at_pay(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); oid uuid := (p->>'order_id')::uuid; amt bigint := (p->>'amount')::bigint; st text; pr bigint; pid uuid;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('atelier');
  IF p->>'idempotency_key' IS NOT NULL THEN
    SELECT id INTO pid FROM at_payments WHERE tenant_id = t AND idem_key = p->>'idempotency_key';
    IF pid IS NOT NULL THEN RETURN jsonb_build_object('id', pid, 'replayed', true); END IF;
  END IF;
  SELECT status, price INTO st, pr FROM at_orders WHERE tenant_id = t AND id = oid FOR UPDATE;
  IF st IS NULL THEN PERFORM app_error('at_order_not_found'); END IF;
  IF st = 'cancelled' THEN PERFORM app_error('invalid_status'); END IF;
  IF amt IS NULL OR amt <= 0 OR at_paid(oid) + amt > pr THEN PERFORM app_error('invalid_amount'); END IF;
  IF coalesce(p->>'payment_type', '') NOT IN ('naqd', 'karta', 'click_payme') THEN PERFORM app_error('invalid_payment_type'); END IF;
  INSERT INTO at_payments (tenant_id, order_id, amount, payment_type, user_id, idem_key) VALUES (t, oid, amt, p->>'payment_type', app_user_id(), p->>'idempotency_key') RETURNING id INTO pid;
  PERFORM audit('at.pay', 'at_order', oid, p - 'idempotency_key');
  RETURN jsonb_build_object('id', pid, 'left', pr - at_paid(oid));
END $$;

CREATE FUNCTION at_pay_cancel(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); oid uuid;
BEGIN
  PERFORM tenant_writable();
  UPDATE at_payments SET cancelled_at = now() WHERE tenant_id = t AND id = p_id AND cancelled_at IS NULL RETURNING order_id INTO oid;
  IF oid IS NULL THEN PERFORM app_error('not_found'); END IF;
  PERFORM audit('at.pay_cancel', 'at_order', oid, jsonb_build_object('payment_id', p_id));
  RETURN jsonb_build_object('ok', true);
END $$;

-- p: {order_id, name, amount, method}
CREATE FUNCTION at_cost_add(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); oid uuid := (p->>'order_id')::uuid; cid uuid;
BEGIN
  PERFORM tenant_writable();
  IF NOT EXISTS (SELECT 1 FROM at_orders WHERE tenant_id = t AND id = oid AND status <> 'cancelled') THEN PERFORM app_error('at_order_not_found'); END IF;
  IF coalesce((p->>'amount')::bigint, 0) <= 0 THEN PERFORM app_error('invalid_amount'); END IF;
  IF coalesce(p->>'method', '') NOT IN ('naqd', 'karta', 'click_payme') THEN PERFORM app_error('invalid_payment_type'); END IF;
  INSERT INTO at_costs (tenant_id, order_id, name, amount, method, user_id) VALUES (t, oid, btrim(p->>'name'), (p->>'amount')::bigint, p->>'method', app_user_id()) RETURNING id INTO cid;
  PERFORM audit('at.cost', 'at_order', oid, p);
  RETURN jsonb_build_object('id', cid);
END $$;

CREATE FUNCTION at_cost_cancel(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require();
BEGIN
  PERFORM tenant_writable();
  UPDATE at_costs SET cancelled_at = now() WHERE tenant_id = t AND id = p_id AND cancelled_at IS NULL;
  IF NOT FOUND THEN PERFORM app_error('not_found'); END IF;
  RETURN jsonb_build_object('ok', true);
END $$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON at_customers, at_orders, at_payments, at_costs TO app_user;
GRANT SELECT ON at_customers, at_orders, at_payments, at_costs TO app_worker;
GRANT EXECUTE ON FUNCTION at_paid(uuid), at_customer_save(jsonb), at_order_create(jsonb), at_order_update(jsonb), at_status(jsonb), at_pay(jsonb), at_pay_cancel(uuid), at_cost_add(jsonb), at_cost_cancel(uuid) TO app_user;
