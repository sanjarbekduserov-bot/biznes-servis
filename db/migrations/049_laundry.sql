-- 049: Kir yuvish va kimyoviy tozalash (ximchistka, gilam yuvish). Modul laundry.
-- Narxlar ro'yxati (buyum, birligi: dona / m² / kg, narx) → qabul: mijoz, buyumlar (soni yoki o'lchami, izoh — rangi, dog'i),
-- tayyor bo'lish kuni, chipta raqami → yuvilmoqda → tayyor → berildi (to'liq to'langanda; aks holda force) / bekor (to'lovsiz).
-- To'lov qabulda (oldindan) yoki berishda. Tayyor bo'lib 7 kundan ko'p olib ketilmaganlar — eslatish uchun ro'yxat.
-- To'lov provodkasi Dt kassa — Kt 9030. Shu yerda acc_auto_lines'ga avtoyuvish (047) va TSJ (048) ham qo'shiladi.

CREATE TABLE ld_prices (
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  id        uuid NOT NULL DEFAULT uuid_v7(),
  name      text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  unit      text NOT NULL DEFAULT 'dona' CHECK (unit IN ('dona','m2','kg')),
  price     bigint NOT NULL CHECK (price >= 0),
  days      smallint NOT NULL DEFAULT 2 CHECK (days BETWEEN 0 AND 60),
  archived  boolean NOT NULL DEFAULT false,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, name)
);

CREATE TABLE ld_orders (
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  id            uuid NOT NULL DEFAULT uuid_v7(),
  number        int NOT NULL,
  customer_name text NOT NULL CHECK (length(customer_name) BETWEEN 1 AND 160),
  phone         text NOT NULL CHECK (phone ~ '^\+998[0-9]{9}$'),
  status        text NOT NULL DEFAULT 'received' CHECK (status IN ('received','washing','ready','issued','cancelled')),
  ready_on      date NOT NULL,
  total         bigint NOT NULL DEFAULT 0 CHECK (total >= 0),
  delivery      boolean NOT NULL DEFAULT false,
  address       text NOT NULL DEFAULT '' CHECK (length(address) <= 300),
  note          text NOT NULL DEFAULT '' CHECK (length(note) <= 300),
  created_by    uuid NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  ready_at      timestamptz,
  issued_at     timestamptz,
  idem_key      text,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, number)
);
CREATE INDEX ld_orders_status ON ld_orders (tenant_id, status, ready_on);
CREATE UNIQUE INDEX ld_orders_idem ON ld_orders (tenant_id, idem_key) WHERE idem_key IS NOT NULL;

CREATE TABLE ld_lines (
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  order_id  uuid NOT NULL,
  line_no   smallint NOT NULL,
  price_id  uuid NOT NULL,
  name      text NOT NULL,
  unit      text NOT NULL,
  qty       numeric(10,2) NOT NULL CHECK (qty > 0),
  price     bigint NOT NULL CHECK (price >= 0),
  amount    bigint GENERATED ALWAYS AS (round(qty * price)::bigint) STORED,
  note      text NOT NULL DEFAULT '' CHECK (length(note) <= 200),
  PRIMARY KEY (tenant_id, order_id, line_no),
  FOREIGN KEY (tenant_id, order_id) REFERENCES ld_orders (tenant_id, id),
  FOREIGN KEY (tenant_id, price_id) REFERENCES ld_prices (tenant_id, id)
);

CREATE TABLE ld_payments (
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  id           uuid NOT NULL DEFAULT uuid_v7(),
  order_id     uuid NOT NULL,
  amount       bigint NOT NULL CHECK (amount > 0),
  payment_type text NOT NULL CHECK (payment_type IN ('naqd','karta','click_payme')),
  user_id      uuid NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  idem_key     text,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, order_id) REFERENCES ld_orders (tenant_id, id)
);
CREATE UNIQUE INDEX ld_payments_idem ON ld_payments (tenant_id, idem_key) WHERE idem_key IS NOT NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ld_prices', 'ld_orders', 'ld_lines', 'ld_payments'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
  END LOOP;
END $$;

CREATE FUNCTION ld_today() RETURNS date LANGUAGE sql STABLE AS $$ SELECT local_day(now(), timezone) FROM tenants WHERE id = app_tenant() $$;
CREATE FUNCTION ld_paid(p_order uuid) RETURNS bigint
LANGUAGE sql STABLE AS $$ SELECT coalesce(sum(amount), 0)::bigint FROM ld_payments WHERE tenant_id = app_tenant() AND order_id = p_order AND cancelled_at IS NULL $$;

-- p: {id?, name, unit?, price, days?, archived?}
CREATE FUNCTION ld_price_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); pid uuid := (p->>'id')::uuid;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('laundry');
  IF pid IS NULL THEN
    INSERT INTO ld_prices (tenant_id, name, unit, price, days) VALUES (t, btrim(p->>'name'), coalesce(p->>'unit', 'dona'), (p->>'price')::bigint, coalesce((p->>'days')::smallint, 2))
    RETURNING id INTO pid;
  ELSE
    UPDATE ld_prices SET name = coalesce(btrim(p->>'name'), name), price = coalesce((p->>'price')::bigint, price), days = coalesce((p->>'days')::smallint, days),
      archived = coalesce((p->>'archived')::boolean, archived)
    WHERE tenant_id = t AND id = pid;
    IF NOT FOUND THEN PERFORM app_error('ld_price_not_found'); END IF;
  END IF;
  RETURN jsonb_build_object('id', pid);
EXCEPTION WHEN unique_violation THEN
  PERFORM app_error('ld_price_exists');
END $$;

-- Qabul. p: {customer_name, phone, lines: [{price_id, qty, note?}], ready_on?, delivery?, address?, note?, prepay?, payment_type?, idempotency_key?}
-- Tayyor bo'lish kuni berilmasa — buyumlarning eng uzun muddati. Oldindan to'lov darhol yoziladi.
CREATE FUNCTION ld_order_create(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); oid uuid; num int; tot bigint; mx int; n int; pre bigint := coalesce((p->>'prepay')::bigint, 0);
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('laundry');
  IF p->>'idempotency_key' IS NOT NULL THEN
    SELECT id INTO oid FROM ld_orders WHERE tenant_id = t AND idem_key = p->>'idempotency_key';
    IF oid IS NOT NULL THEN RETURN jsonb_build_object('id', oid, 'replayed', true); END IF;
  END IF;
  IF jsonb_typeof(p->'lines') <> 'array' OR jsonb_array_length(p->'lines') = 0 OR jsonb_array_length(p->'lines') > 100 THEN PERFORM app_error('lines_required'); END IF;
  SELECT count(*), max(pr.days) INTO n, mx FROM jsonb_array_elements(p->'lines') l
    JOIN ld_prices pr ON pr.tenant_id = t AND pr.id = (l->>'price_id')::uuid AND NOT pr.archived;
  IF n <> jsonb_array_length(p->'lines') THEN PERFORM app_error('ld_price_not_found'); END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p->'lines') l WHERE coalesce((l->>'qty')::numeric, 0) <= 0) THEN PERFORM app_error('invalid_amount'); END IF;
  IF (p->>'ready_on')::date < ld_today() THEN PERFORM app_error('invalid_date'); END IF;
  PERFORM pg_advisory_xact_lock(hashtext('ld_number:' || t::text));
  SELECT coalesce(max(number), 0) + 1 INTO num FROM ld_orders WHERE tenant_id = t;
  INSERT INTO ld_orders (tenant_id, number, customer_name, phone, ready_on, delivery, address, note, created_by, idem_key)
  VALUES (t, num, btrim(p->>'customer_name'), p->>'phone', coalesce((p->>'ready_on')::date, ld_today() + mx), coalesce((p->>'delivery')::boolean, false),
          coalesce(btrim(p->>'address'), ''), coalesce(btrim(p->>'note'), ''), app_user_id(), p->>'idempotency_key')
  RETURNING id INTO oid;
  INSERT INTO ld_lines (tenant_id, order_id, line_no, price_id, name, unit, qty, price, note)
  SELECT t, oid, l.ord, pr.id, pr.name, pr.unit, (l.v->>'qty')::numeric, pr.price, coalesce(btrim(l.v->>'note'), '')
  FROM jsonb_array_elements(p->'lines') WITH ORDINALITY AS l(v, ord) JOIN ld_prices pr ON pr.tenant_id = t AND pr.id = (l.v->>'price_id')::uuid;
  SELECT coalesce(sum(amount), 0) INTO tot FROM ld_lines WHERE tenant_id = t AND order_id = oid;
  UPDATE ld_orders SET total = tot WHERE tenant_id = t AND id = oid;
  IF pre > 0 THEN
    IF pre > tot THEN PERFORM app_error('invalid_amount'); END IF;
    IF coalesce(p->>'payment_type', '') NOT IN ('naqd','karta','click_payme') THEN PERFORM app_error('invalid_payment_type'); END IF;
    INSERT INTO ld_payments (tenant_id, order_id, amount, payment_type, user_id) VALUES (t, oid, pre, p->>'payment_type', app_user_id());
  END IF;
  PERFORM audit('ld.order', 'ld_order', oid, p - 'idempotency_key');
  RETURN jsonb_build_object('id', oid, 'number', num, 'total', tot, 'ready_on', (SELECT ready_on FROM ld_orders WHERE tenant_id = t AND id = oid));
END $$;

-- Holat. p: {id, status, force?} — received → washing → ready → issued; received/washing → cancelled (to'lovsiz).
-- Berish — to'liq to'langanda (force bilan — qarzga).
CREATE FUNCTION ld_status(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); o record; ns text := p->>'status';
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('laundry');
  SELECT * INTO o FROM ld_orders WHERE tenant_id = t AND id = (p->>'id')::uuid FOR UPDATE;
  IF o.id IS NULL THEN PERFORM app_error('ld_order_not_found'); END IF;
  IF NOT ((o.status = 'received' AND ns IN ('washing', 'ready', 'cancelled')) OR (o.status = 'washing' AND ns IN ('ready', 'cancelled'))
          OR (o.status = 'ready' AND ns IN ('issued', 'washing'))) THEN
    PERFORM app_error('invalid_status', jsonb_build_object('from', o.status, 'to', ns));
  END IF;
  IF ns = 'issued' AND ld_paid(o.id) < o.total AND NOT coalesce((p->>'force')::boolean, false) THEN
    PERFORM app_error('ld_unpaid', jsonb_build_object('debt', o.total - ld_paid(o.id)));
  END IF;
  IF ns = 'cancelled' AND ld_paid(o.id) > 0 THEN PERFORM app_error('event_has_payments'); END IF;
  UPDATE ld_orders SET status = ns, ready_at = CASE WHEN ns = 'ready' THEN now() WHEN ns = 'washing' THEN NULL ELSE ready_at END,
    issued_at = CASE WHEN ns = 'issued' THEN now() END
  WHERE tenant_id = t AND id = o.id;
  PERFORM audit('ld.status', 'ld_order', o.id, jsonb_build_object('from', o.status, 'to', ns));
  RETURN jsonb_build_object('id', o.id, 'status', ns);
END $$;

-- To'lov. p: {order_id, amount?, payment_type, idempotency_key?} — summa berilmasa qolgan qarz
CREATE FUNCTION ld_pay(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); o record; pid uuid; amt bigint;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('laundry');
  IF p->>'idempotency_key' IS NOT NULL THEN
    SELECT id INTO pid FROM ld_payments WHERE tenant_id = t AND idem_key = p->>'idempotency_key';
    IF pid IS NOT NULL THEN RETURN jsonb_build_object('id', pid, 'replayed', true); END IF;
  END IF;
  SELECT * INTO o FROM ld_orders WHERE tenant_id = t AND id = (p->>'order_id')::uuid FOR UPDATE;
  IF o.id IS NULL THEN PERFORM app_error('ld_order_not_found'); END IF;
  IF o.status = 'cancelled' THEN PERFORM app_error('ld_order_closed'); END IF;
  amt := coalesce((p->>'amount')::bigint, o.total - ld_paid(o.id));
  IF amt <= 0 OR amt > o.total - ld_paid(o.id) THEN PERFORM app_error('invalid_amount'); END IF;
  IF coalesce(p->>'payment_type', '') NOT IN ('naqd','karta','click_payme') THEN PERFORM app_error('invalid_payment_type'); END IF;
  INSERT INTO ld_payments (tenant_id, order_id, amount, payment_type, user_id, idem_key) VALUES (t, o.id, amt, p->>'payment_type', app_user_id(), p->>'idempotency_key')
  RETURNING id INTO pid;
  PERFORM audit('ld.pay', 'ld_order', o.id, p - 'idempotency_key');
  RETURN jsonb_build_object('id', pid, 'paid', ld_paid(o.id), 'debt', o.total - ld_paid(o.id));
END $$;

CREATE FUNCTION ld_pay_cancel(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); c timestamptz; oid uuid;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('laundry');
  SELECT cancelled_at, order_id INTO c, oid FROM ld_payments WHERE tenant_id = t AND id = p_id FOR UPDATE;
  IF oid IS NULL THEN PERFORM app_error('payment_not_found'); END IF;
  IF c IS NOT NULL THEN PERFORM app_error('already_cancelled'); END IF;
  UPDATE ld_payments SET cancelled_at = now() WHERE tenant_id = t AND id = p_id;
  PERFORM audit('ld.pay_cancel', 'ld_order', oid, jsonb_build_object('id', p_id));
  RETURN jsonb_build_object('id', p_id, 'paid', ld_paid(oid));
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
  FROM ld_payments p JOIN tenants tn ON tn.id = p.tenant_id WHERE p.cancelled_at IS NULL;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON ld_prices, ld_orders, ld_lines, ld_payments TO app_user;
GRANT SELECT ON ld_prices, ld_orders, ld_lines, ld_payments TO app_worker;
GRANT SELECT ON acc_auto_lines TO app_user;
GRANT EXECUTE ON FUNCTION ld_today(), ld_paid(uuid), ld_price_save(jsonb), ld_order_create(jsonb), ld_status(jsonb), ld_pay(jsonb), ld_pay_cancel(uuid) TO app_user;
