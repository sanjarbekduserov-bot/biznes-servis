-- 044: Muddatli to'lov — bo'lib to'lashga savdo (ERPNext Payment Schedule / Loan). Modul installment.
-- Shartnoma: mijoz (pasport, manzil, kafil), tovar (ombordan — product_id va soni, yoki matn bilan), naqd narx, ustama %,
-- boshlang'ich to'lov, muddat (oy). Jami = narx × (1 + ustama %); oylik = (jami − boshlang'ich) / oylar, 1000 so'mga yaxlit (qoldiq oxirgi oyga).
-- To'lov jadvali: har oy shartnoma kunida. Muddati o'tgan qarz = boshlang'ich + kuni kelgan oyliklar − to'langan.
-- Ombor: tovar chiqadi (stock_moves 'muddatli'), bekor qilinsa qaytadi. To'liq to'langanda shartnoma yopiladi.
-- Buxgalteriya: shartnoma Dt 4010 — Kt 9020 (jami), tannarx Dt 9120 — Kt 2910; to'lovlar Dt kassa — Kt 4010.

ALTER TABLE stock_moves DROP CONSTRAINT stock_moves_kind_check;
ALTER TABLE stock_moves ADD CONSTRAINT stock_moves_kind_check
  CHECK (kind IN ('boshlangich','kirim','sotuv','qaytarish','tuzatish','kochirish','ishlab_chiqarish','loyiha','muddatli'));

CREATE TABLE in_contracts (
  tenant_id       uuid NOT NULL REFERENCES tenants(id),
  id              uuid NOT NULL DEFAULT uuid_v7(),
  number          int NOT NULL,
  customer_name   text NOT NULL CHECK (length(customer_name) BETWEEN 1 AND 160),
  phone           text NOT NULL CHECK (phone ~ '^\+998[0-9]{9}$'),
  passport        text NOT NULL DEFAULT '' CHECK (passport ~ '^([A-Z]{2}[0-9]{7})?$'),
  address         text NOT NULL DEFAULT '' CHECK (length(address) <= 300),
  guarantor       text NOT NULL DEFAULT '' CHECK (length(guarantor) <= 160),
  guarantor_phone text CHECK (guarantor_phone ~ '^\+998[0-9]{9}$'),
  product_id      uuid,
  item            text NOT NULL CHECK (length(item) BETWEEN 1 AND 200),
  qty             numeric(14,3) NOT NULL DEFAULT 1 CHECK (qty > 0),
  price           bigint NOT NULL CHECK (price > 0),
  markup_pct      numeric(5,2) NOT NULL DEFAULT 0 CHECK (markup_pct BETWEEN 0 AND 200),
  total           bigint NOT NULL CHECK (total >= price),
  down_payment    bigint NOT NULL DEFAULT 0 CHECK (down_payment >= 0),
  months          smallint NOT NULL CHECK (months BETWEEN 1 AND 36),
  monthly         bigint NOT NULL CHECK (monthly >= 0),
  cost            bigint NOT NULL DEFAULT 0 CHECK (cost >= 0),
  start_on        date NOT NULL,
  status          text NOT NULL DEFAULT 'active' CHECK (status IN ('active','closed','cancelled')),
  note            text NOT NULL DEFAULT '' CHECK (length(note) <= 300),
  created_by      uuid NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, number),
  FOREIGN KEY (tenant_id, product_id) REFERENCES products (tenant_id, id),
  CHECK (down_payment < total)
);

CREATE TABLE in_schedule (
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  contract_id uuid NOT NULL,
  n           smallint NOT NULL,
  due_on      date NOT NULL,
  amount      bigint NOT NULL CHECK (amount > 0),
  PRIMARY KEY (tenant_id, contract_id, n),
  FOREIGN KEY (tenant_id, contract_id) REFERENCES in_contracts (tenant_id, id)
);

CREATE TABLE in_payments (
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  id           uuid NOT NULL DEFAULT uuid_v7(),
  contract_id  uuid NOT NULL,
  amount       bigint NOT NULL CHECK (amount > 0),
  payment_type text NOT NULL CHECK (payment_type IN ('naqd','karta','click_payme','otkazma')),
  paid_on      date NOT NULL,
  user_id      uuid NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  idem_key     text,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, contract_id) REFERENCES in_contracts (tenant_id, id)
);
CREATE UNIQUE INDEX in_payments_idem ON in_payments (tenant_id, idem_key) WHERE idem_key IS NOT NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['in_contracts', 'in_schedule', 'in_payments'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
  END LOOP;
END $$;

CREATE FUNCTION in_today() RETURNS date LANGUAGE sql STABLE AS $$ SELECT local_day(now(), timezone) FROM tenants WHERE id = app_tenant() $$;

-- Holat: to'langan, qarz, muddati o'tgan, keyingi to'lov kuni
CREATE FUNCTION in_balance(p_contract uuid) RETURNS jsonb
LANGUAGE sql STABLE AS $$
  WITH c AS (SELECT total, down_payment FROM in_contracts WHERE tenant_id = app_tenant() AND id = p_contract),
       p AS (SELECT coalesce(sum(amount), 0)::bigint AS s FROM in_payments WHERE tenant_id = app_tenant() AND contract_id = p_contract AND cancelled_at IS NULL),
       d AS (SELECT coalesce(sum(amount), 0)::bigint AS s FROM in_schedule WHERE tenant_id = app_tenant() AND contract_id = p_contract AND due_on <= in_today())
  SELECT jsonb_build_object('total', c.total, 'paid', p.s, 'debt', c.total - p.s, 'overdue', greatest(c.down_payment + d.s - p.s, 0),
    'next_due', (SELECT min(s.due_on) FROM in_schedule s WHERE s.tenant_id = app_tenant() AND s.contract_id = p_contract
                  AND (SELECT coalesce(sum(x.amount), 0) FROM in_schedule x WHERE x.tenant_id = s.tenant_id AND x.contract_id = s.contract_id AND x.n <= s.n) + c.down_payment > p.s))
  FROM c, p, d
$$;

-- Shartnoma. p: {customer_name, phone, passport?, address?, guarantor?, guarantor_phone?, product_id?, item?, qty?, price?, markup_pct?, down_payment?,
--               months, start_on?, payment_type?, note?, idempotency_key?}
-- Tovar ombordan bo'lsa: narx berilmasa — sotuv narxi × soni, tannarx — o'rtacha × soni, qoldiq kamayadi. Boshlang'ich to'lov darhol yoziladi.
CREATE FUNCTION in_create(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); cid uuid; num int; prid uuid; pname text; psell bigint; pbuy numeric; ptrack boolean; q numeric := coalesce((p->>'qty')::numeric, 1); prc bigint; tot bigint; dp bigint; m int; mon bigint;
        s date := coalesce((p->>'start_on')::date, in_today()); i int; cst bigint := 0;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('installment');
  IF p->>'idempotency_key' IS NOT NULL THEN
    SELECT c.id INTO cid FROM in_payments ip JOIN in_contracts c ON c.tenant_id = ip.tenant_id AND c.id = ip.contract_id WHERE ip.tenant_id = t AND ip.idem_key = p->>'idempotency_key';
    IF cid IS NOT NULL THEN RETURN jsonb_build_object('id', cid, 'replayed', true); END IF;
  END IF;
  IF p->>'product_id' IS NOT NULL THEN
    SELECT id, name, sell_price, buy_price, track_stock INTO prid, pname, psell, pbuy, ptrack FROM products WHERE tenant_id = t AND id = (p->>'product_id')::uuid FOR UPDATE;
    IF prid IS NULL THEN PERFORM app_error('product_not_found'); END IF;
    cst := round(pbuy * q);
  ELSIF coalesce(btrim(p->>'item'), '') = '' THEN
    PERFORM app_error('item_required');
  END IF;
  prc := coalesce((p->>'price')::bigint, round(psell * q));
  IF prc IS NULL OR prc <= 0 THEN PERFORM app_error('invalid_amount'); END IF;
  tot := round(prc * (1 + coalesce((p->>'markup_pct')::numeric, 0) / 100));
  dp := coalesce((p->>'down_payment')::bigint, 0);
  m := (p->>'months')::int;
  IF m IS NULL OR m < 1 OR m > 36 THEN PERFORM app_error('invalid_months'); END IF;
  IF dp < 0 OR dp >= tot THEN PERFORM app_error('invalid_amount'); END IF;
  IF s > in_today() OR s < in_today() - 31 THEN PERFORM app_error('invalid_date'); END IF;
  IF dp > 0 AND coalesce(p->>'payment_type', '') NOT IN ('naqd','karta','click_payme','otkazma') THEN PERFORM app_error('invalid_payment_type'); END IF;
  -- Oylik 1000 so'mga yaxlitlanadi (pastga), qoldiq oxirgi oyga
  mon := (tot - dp) / m;
  IF mon >= 1000 THEN mon := mon / 1000 * 1000; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('in_number:' || t::text));
  SELECT coalesce(max(number), 0) + 1 INTO num FROM in_contracts WHERE tenant_id = t;
  INSERT INTO in_contracts (tenant_id, number, customer_name, phone, passport, address, guarantor, guarantor_phone, product_id, item, qty, price, markup_pct,
                            total, down_payment, months, monthly, cost, start_on, note, created_by)
  VALUES (t, num, btrim(p->>'customer_name'), p->>'phone', upper(coalesce(btrim(p->>'passport'), '')), coalesce(btrim(p->>'address'), ''),
          coalesce(btrim(p->>'guarantor'), ''), nullif(p->>'guarantor_phone', ''), prid, coalesce(nullif(btrim(p->>'item'), ''), pname), q, prc,
          coalesce((p->>'markup_pct')::numeric, 0), tot, dp, m, mon, cst, s, coalesce(btrim(p->>'note'), ''), app_user_id())
  RETURNING id INTO cid;
  -- Jadval: har oy, qoldiq oxirgi oyga
  FOR i IN 1..m LOOP
    INSERT INTO in_schedule (tenant_id, contract_id, n, due_on, amount)
    VALUES (t, cid, i, (s + make_interval(months => i))::date, CASE WHEN i = m THEN tot - dp - mon * (m - 1) ELSE mon END);
  END LOOP;
  IF prid IS NOT NULL AND ptrack THEN
    INSERT INTO stock_moves (tenant_id, product_id, kind, qty, ref_id, user_id) VALUES (t, prid, 'muddatli', -q, cid, app_user_id());
    UPDATE products SET stock = stock - q, updated_at = now() WHERE tenant_id = t AND id = prid;
  END IF;
  IF dp > 0 THEN
    INSERT INTO in_payments (tenant_id, contract_id, amount, payment_type, paid_on, user_id, idem_key) VALUES (t, cid, dp, p->>'payment_type', s, app_user_id(), p->>'idempotency_key');
  END IF;
  PERFORM audit('in.create', 'in_contract', cid, p - 'idempotency_key');
  RETURN jsonb_build_object('id', cid, 'number', num, 'total', tot, 'monthly', mon);
END $$;

-- To'lov. p: {contract_id, amount, payment_type, paid_on?, idempotency_key?} — qarzdan ortiq emas; to'liq to'lansa yopiladi
CREATE FUNCTION in_pay(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); c record; pid uuid; d date := coalesce((p->>'paid_on')::date, in_today()); debt bigint;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('installment');
  IF p->>'idempotency_key' IS NOT NULL THEN
    SELECT id INTO pid FROM in_payments WHERE tenant_id = t AND idem_key = p->>'idempotency_key';
    IF pid IS NOT NULL THEN RETURN jsonb_build_object('id', pid, 'balance', in_balance((p->>'contract_id')::uuid), 'replayed', true); END IF;
  END IF;
  SELECT * INTO c FROM in_contracts WHERE tenant_id = t AND id = (p->>'contract_id')::uuid FOR UPDATE;
  IF c.id IS NULL THEN PERFORM app_error('in_contract_not_found'); END IF;
  IF c.status <> 'active' THEN PERFORM app_error('in_contract_closed'); END IF;
  debt := (in_balance(c.id)->>'debt')::bigint;
  IF coalesce((p->>'amount')::bigint, 0) <= 0 OR (p->>'amount')::bigint > debt THEN PERFORM app_error('invalid_amount', jsonb_build_object('debt', debt)); END IF;
  IF coalesce(p->>'payment_type', '') NOT IN ('naqd','karta','click_payme','otkazma') THEN PERFORM app_error('invalid_payment_type'); END IF;
  IF d > in_today() OR d < in_today() - 31 THEN PERFORM app_error('invalid_date'); END IF;
  INSERT INTO in_payments (tenant_id, contract_id, amount, payment_type, paid_on, user_id, idem_key)
  VALUES (t, c.id, (p->>'amount')::bigint, p->>'payment_type', d, app_user_id(), p->>'idempotency_key') RETURNING id INTO pid;
  IF (p->>'amount')::bigint = debt THEN UPDATE in_contracts SET status = 'closed' WHERE tenant_id = t AND id = c.id; END IF;
  PERFORM audit('in.pay', 'in_contract', c.id, p - 'idempotency_key');
  RETURN jsonb_build_object('id', pid, 'balance', in_balance(c.id));
END $$;

CREATE FUNCTION in_pay_cancel(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); c timestamptz; cid uuid;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('installment');
  SELECT cancelled_at, contract_id INTO c, cid FROM in_payments WHERE tenant_id = t AND id = p_id FOR UPDATE;
  IF cid IS NULL THEN PERFORM app_error('payment_not_found'); END IF;
  IF c IS NOT NULL THEN PERFORM app_error('already_cancelled'); END IF;
  PERFORM 1 FROM in_contracts WHERE tenant_id = t AND id = cid AND status <> 'cancelled' FOR UPDATE;
  IF NOT FOUND THEN PERFORM app_error('in_contract_closed'); END IF;
  UPDATE in_payments SET cancelled_at = now() WHERE tenant_id = t AND id = p_id;
  UPDATE in_contracts SET status = 'active' WHERE tenant_id = t AND id = cid AND status = 'closed';
  PERFORM audit('in.pay_cancel', 'in_contract', cid, jsonb_build_object('id', p_id));
  RETURN jsonb_build_object('id', p_id, 'balance', in_balance(cid));
END $$;

-- Bekor qilish (tovar qaytdi): to'lovlar avval bekor qilinadi; ombordan chiqqan tovar qaytadi
CREATE FUNCTION in_cancel(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); c record;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('installment');
  SELECT * INTO c FROM in_contracts WHERE tenant_id = t AND id = p_id FOR UPDATE;
  IF c.id IS NULL THEN PERFORM app_error('in_contract_not_found'); END IF;
  IF c.status = 'cancelled' THEN PERFORM app_error('already_cancelled'); END IF;
  IF (in_balance(c.id)->>'paid')::bigint > 0 THEN PERFORM app_error('event_has_payments'); END IF;
  UPDATE in_contracts SET status = 'cancelled' WHERE tenant_id = t AND id = c.id;
  IF c.product_id IS NOT NULL AND EXISTS (SELECT 1 FROM stock_moves WHERE tenant_id = t AND ref_id = c.id AND kind = 'muddatli') THEN
    INSERT INTO stock_moves (tenant_id, product_id, kind, qty, ref_id, user_id) VALUES (t, c.product_id, 'muddatli', c.qty, c.id, app_user_id());
    UPDATE products SET stock = stock + c.qty, updated_at = now() WHERE tenant_id = t AND id = c.product_id;
  END IF;
  PERFORM audit('in.cancel', 'in_contract', c.id, '{}');
  RETURN jsonb_build_object('id', c.id, 'status', 'cancelled');
END $$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON in_contracts, in_schedule, in_payments TO app_user;
GRANT SELECT ON in_contracts, in_schedule, in_payments TO app_worker;
GRANT EXECUTE ON FUNCTION in_today(), in_balance(uuid), in_create(jsonb), in_pay(jsonb), in_pay_cancel(uuid), in_cancel(uuid) TO app_user;
