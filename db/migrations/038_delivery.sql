-- 038: Yetkazib berish (ERPNext Delivery Trip). Modul delivery, rol courier (kuryer).
-- Buyurtma (mijoz, manzil, hudud, tovar summasi, yetkazish narxi, to'lov turi) → kuryerga biriktirish → yo'lda →
-- yetkazildi (kuryer naqd oladi) yoki qaytdi. Kuryer qo'lidagi pul = yetkazilganlarda olingan − kassaga topshirilgan.
-- Kuryer haqi har buyurtmada (hududdan olinadi). Pul buxgalteriyaga bu modulda yozilmaydi: tovar kassada sotilgan bo'lishi
-- mumkin (ikki marta hisoblanmasin) — bu kuryerlar pulini nazorat qilish vositasi.

ALTER TABLE users DROP CONSTRAINT users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check
  CHECK (role IN ('owner','manager','cashier','crm_manager','staff','waiter','cook','master','agent','teacher','foreman','bookkeeper','accountant','receptionist','doctor','courier','driver'));

CREATE TABLE dl_zones (
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  id          uuid NOT NULL DEFAULT uuid_v7(),
  name        text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  fee         bigint NOT NULL DEFAULT 0 CHECK (fee >= 0),
  courier_fee bigint NOT NULL DEFAULT 0 CHECK (courier_fee >= 0),
  archived    boolean NOT NULL DEFAULT false,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, name)
);

CREATE TABLE dl_orders (
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  id            uuid NOT NULL DEFAULT uuid_v7(),
  number        int NOT NULL,
  customer_name text NOT NULL CHECK (length(customer_name) BETWEEN 1 AND 160),
  phone         text NOT NULL CHECK (phone ~ '^\+998[0-9]{9}$'),
  address       text NOT NULL CHECK (length(address) BETWEEN 1 AND 300),
  zone_id       uuid,
  amount        bigint NOT NULL DEFAULT 0 CHECK (amount >= 0),
  fee           bigint NOT NULL DEFAULT 0 CHECK (fee >= 0),
  courier_fee   bigint NOT NULL DEFAULT 0 CHECK (courier_fee >= 0),
  pay_mode      text NOT NULL DEFAULT 'naqd' CHECK (pay_mode IN ('naqd','oldindan')),
  courier_id    uuid,
  status        text NOT NULL DEFAULT 'new' CHECK (status IN ('new','assigned','on_way','delivered','returned','cancelled')),
  collected     bigint NOT NULL DEFAULT 0 CHECK (collected >= 0),
  reason        text NOT NULL DEFAULT '' CHECK (length(reason) <= 300),
  note          text NOT NULL DEFAULT '' CHECK (length(note) <= 300),
  deliver_on    date NOT NULL,
  created_by    uuid NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  closed_at     timestamptz,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, number),
  FOREIGN KEY (tenant_id, zone_id) REFERENCES dl_zones (tenant_id, id),
  FOREIGN KEY (tenant_id, courier_id) REFERENCES users (tenant_id, id)
);
CREATE INDEX dl_orders_courier ON dl_orders (tenant_id, courier_id, status);
CREATE INDEX dl_orders_day ON dl_orders (tenant_id, deliver_on);

CREATE TABLE dl_handovers (
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  id           uuid NOT NULL DEFAULT uuid_v7(),
  courier_id   uuid NOT NULL,
  amount       bigint NOT NULL CHECK (amount > 0),
  user_id      uuid NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  idem_key     text,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, courier_id) REFERENCES users (tenant_id, id)
);
CREATE UNIQUE INDEX dl_handovers_idem ON dl_handovers (tenant_id, idem_key) WHERE idem_key IS NOT NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['dl_zones', 'dl_orders', 'dl_handovers'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
  END LOOP;
END $$;

CREATE FUNCTION dl_today() RETURNS date LANGUAGE sql STABLE AS $$ SELECT local_day(now(), timezone) FROM tenants WHERE id = app_tenant() $$;

-- Kuryer qo'lidagi naqd
CREATE FUNCTION dl_courier_cash(p_courier uuid) RETURNS bigint
LANGUAGE sql STABLE AS $$
  SELECT (SELECT coalesce(sum(collected), 0) FROM dl_orders WHERE tenant_id = app_tenant() AND courier_id = p_courier AND status = 'delivered')
       - (SELECT coalesce(sum(amount), 0) FROM dl_handovers WHERE tenant_id = app_tenant() AND courier_id = p_courier AND cancelled_at IS NULL)
$$;

-- p: {id?, name, fee?, courier_fee?, archived?}
CREATE FUNCTION dl_zone_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); zid uuid := (p->>'id')::uuid;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('delivery');
  IF zid IS NULL THEN
    INSERT INTO dl_zones (tenant_id, name, fee, courier_fee) VALUES (t, btrim(p->>'name'), coalesce((p->>'fee')::bigint, 0), coalesce((p->>'courier_fee')::bigint, 0))
    RETURNING id INTO zid;
  ELSE
    UPDATE dl_zones SET name = coalesce(btrim(p->>'name'), name), fee = coalesce((p->>'fee')::bigint, fee),
      courier_fee = coalesce((p->>'courier_fee')::bigint, courier_fee), archived = coalesce((p->>'archived')::boolean, archived)
    WHERE tenant_id = t AND id = zid;
    IF NOT FOUND THEN PERFORM app_error('zone_not_found'); END IF;
  END IF;
  RETURN jsonb_build_object('id', zid);
EXCEPTION WHEN unique_violation THEN
  PERFORM app_error('zone_exists');
END $$;

-- Buyurtma. p: {customer_name, phone, address, zone_id?, amount?, fee?, courier_fee?, pay_mode?, deliver_on?, note?, courier_id?}
-- Narxlar berilmasa — hududdan.
CREATE FUNCTION dl_order_create(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); zid uuid; zfee bigint; zcfee bigint; oid uuid; num int; d date := coalesce((p->>'deliver_on')::date, dl_today()); cid uuid := (p->>'courier_id')::uuid;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('delivery');
  IF p->>'zone_id' IS NOT NULL THEN
    SELECT id, fee, courier_fee INTO zid, zfee, zcfee FROM dl_zones WHERE tenant_id = t AND id = (p->>'zone_id')::uuid AND NOT archived;
    IF zid IS NULL THEN PERFORM app_error('zone_not_found'); END IF;
  END IF;
  IF d < dl_today() - 1 OR d > dl_today() + 60 THEN PERFORM app_error('invalid_date'); END IF;
  IF cid IS NOT NULL AND NOT EXISTS (SELECT 1 FROM users WHERE tenant_id = t AND id = cid AND status = 'active') THEN PERFORM app_error('user_not_found'); END IF;
  PERFORM pg_advisory_xact_lock(hashtext('dl_number:' || t::text));
  SELECT coalesce(max(number), 0) + 1 INTO num FROM dl_orders WHERE tenant_id = t;
  INSERT INTO dl_orders (tenant_id, number, customer_name, phone, address, zone_id, amount, fee, courier_fee, pay_mode, courier_id, status, deliver_on, note, created_by)
  VALUES (t, num, btrim(p->>'customer_name'), p->>'phone', btrim(p->>'address'), zid, coalesce((p->>'amount')::bigint, 0),
          coalesce((p->>'fee')::bigint, zfee, 0), coalesce((p->>'courier_fee')::bigint, zcfee, 0), coalesce(p->>'pay_mode', 'naqd'),
          cid, CASE WHEN cid IS NULL THEN 'new' ELSE 'assigned' END, d, coalesce(btrim(p->>'note'), ''), app_user_id())
  RETURNING id INTO oid;
  PERFORM audit('dl.order', 'dl_order', oid, p);
  RETURN jsonb_build_object('id', oid, 'number', num);
END $$;

-- Kuryerga biriktirish (yoki boshqasiga o'tkazish). p: {id, courier_id}
CREATE FUNCTION dl_assign(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); o record; cid uuid := (p->>'courier_id')::uuid;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('delivery');
  SELECT * INTO o FROM dl_orders WHERE tenant_id = t AND id = (p->>'id')::uuid FOR UPDATE;
  IF o.id IS NULL THEN PERFORM app_error('dl_order_not_found'); END IF;
  IF o.status NOT IN ('new', 'assigned') THEN PERFORM app_error('dl_order_closed'); END IF;
  IF NOT EXISTS (SELECT 1 FROM users WHERE tenant_id = t AND id = cid AND status = 'active') THEN PERFORM app_error('user_not_found'); END IF;
  UPDATE dl_orders SET courier_id = cid, status = 'assigned' WHERE tenant_id = t AND id = o.id;
  PERFORM audit('dl.assign', 'dl_order', o.id, p);
  RETURN jsonb_build_object('id', o.id, 'status', 'assigned');
END $$;

-- Holat. p: {id, status, collected?, reason?}
-- assigned → on_way → delivered | returned; new/assigned → cancelled. Yetkazilganda naqd: berilmasa — tovar + yetkazish (oldindan to'langanda 0).
CREATE FUNCTION dl_status(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); o record; ns text := p->>'status'; col bigint;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('delivery');
  SELECT * INTO o FROM dl_orders WHERE tenant_id = t AND id = (p->>'id')::uuid FOR UPDATE;
  IF o.id IS NULL THEN PERFORM app_error('dl_order_not_found'); END IF;
  IF NOT ((o.status = 'assigned' AND ns IN ('on_way', 'cancelled')) OR (o.status = 'new' AND ns = 'cancelled')
          OR (o.status = 'on_way' AND ns IN ('delivered', 'returned'))) THEN
    PERFORM app_error('invalid_status', jsonb_build_object('from', o.status, 'to', ns));
  END IF;
  IF ns = 'returned' AND coalesce(btrim(p->>'reason'), '') = '' THEN PERFORM app_error('reason_required'); END IF;
  col := CASE WHEN ns <> 'delivered' THEN 0
              ELSE coalesce((p->>'collected')::bigint, CASE WHEN o.pay_mode = 'naqd' THEN o.amount + o.fee ELSE 0 END) END;
  IF col < 0 THEN PERFORM app_error('invalid_amount'); END IF;
  UPDATE dl_orders SET status = ns, collected = col, reason = coalesce(btrim(p->>'reason'), reason),
    closed_at = CASE WHEN ns IN ('delivered', 'returned', 'cancelled') THEN now() END
  WHERE tenant_id = t AND id = o.id;
  PERFORM audit('dl.status', 'dl_order', o.id, jsonb_build_object('from', o.status, 'to', ns, 'collected', col));
  RETURN jsonb_build_object('id', o.id, 'status', ns, 'collected', col);
END $$;

-- Kuryer pulni kassaga topshiradi. p: {courier_id, amount?, idempotency_key?} — summa berilmasa hammasi
CREATE FUNCTION dl_handover(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); cid uuid := (p->>'courier_id')::uuid; hid uuid; cash bigint; amt bigint;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('delivery');
  IF p->>'idempotency_key' IS NOT NULL THEN
    SELECT id INTO hid FROM dl_handovers WHERE tenant_id = t AND idem_key = p->>'idempotency_key';
    IF hid IS NOT NULL THEN RETURN jsonb_build_object('id', hid, 'cash', dl_courier_cash(cid), 'replayed', true); END IF;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM users WHERE tenant_id = t AND id = cid) THEN PERFORM app_error('user_not_found'); END IF;
  PERFORM pg_advisory_xact_lock(hashtext('dl_cash:' || cid::text));
  cash := dl_courier_cash(cid);
  amt := coalesce((p->>'amount')::bigint, cash);
  IF amt <= 0 THEN PERFORM app_error('invalid_amount'); END IF;
  IF amt > cash THEN PERFORM app_error('handover_too_big', jsonb_build_object('cash', cash)); END IF;
  INSERT INTO dl_handovers (tenant_id, courier_id, amount, user_id, idem_key) VALUES (t, cid, amt, app_user_id(), p->>'idempotency_key')
  RETURNING id INTO hid;
  PERFORM audit('dl.handover', 'user', cid, p - 'idempotency_key');
  RETURN jsonb_build_object('id', hid, 'cash', cash - amt);
END $$;

CREATE FUNCTION dl_handover_cancel(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); c timestamptz; cid uuid;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('delivery');
  SELECT cancelled_at, courier_id INTO c, cid FROM dl_handovers WHERE tenant_id = t AND id = p_id FOR UPDATE;
  IF cid IS NULL THEN PERFORM app_error('payment_not_found'); END IF;
  IF c IS NOT NULL THEN PERFORM app_error('already_cancelled'); END IF;
  UPDATE dl_handovers SET cancelled_at = now() WHERE tenant_id = t AND id = p_id;
  PERFORM audit('dl.handover_cancel', 'user', cid, jsonb_build_object('id', p_id));
  RETURN jsonb_build_object('id', p_id, 'cash', dl_courier_cash(cid));
END $$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON dl_zones, dl_orders, dl_handovers TO app_user;
GRANT SELECT ON dl_zones, dl_orders, dl_handovers TO app_worker;
GRANT EXECUTE ON FUNCTION dl_today(), dl_courier_cash(uuid), dl_zone_save(jsonb), dl_order_create(jsonb), dl_assign(jsonb), dl_status(jsonb),
  dl_handover(jsonb), dl_handover_cancel(uuid) TO app_user;
