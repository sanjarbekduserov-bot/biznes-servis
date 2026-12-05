-- 013: kassa smenasi va xarajatlar (ERPNext: POS Opening/Closing Entry, Expense — docs/ERPNEXT_TAHLIL.md).
-- Smena: kassir smenani kassadagi naqd bilan ochadi, yopishda sanaydi. Kutilgan naqd:
--   boshlang'ich + naqd sotuvlar + naqd qarz to'lovlari − naqd qaytarishlar − naqd xarajatlar.
-- Sotuvlar smenaga bog'lanmaydi (oflayn sotuv kech kelishi mumkin): hisob kassir va vaqt oralig'i bo'yicha,
-- oflayn sotuv uchun mijoz qurilmasidagi vaqt (offline_created_at) olinadi.

CREATE TABLE cash_shifts (
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  id            uuid NOT NULL DEFAULT uuid_v7(),
  branch_id     uuid NOT NULL DEFAULT current_branch(),
  user_id       uuid NOT NULL,
  opened_at     timestamptz NOT NULL DEFAULT now(),
  opening_cash  bigint NOT NULL CHECK (opening_cash >= 0),
  closed_at     timestamptz,
  closed_by     uuid,
  closing_cash  bigint CHECK (closing_cash >= 0),
  expected_cash bigint,
  summary       jsonb,
  note          text NOT NULL DEFAULT '' CHECK (length(note) <= 300),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id),
  CHECK ((closed_at IS NULL) = (closing_cash IS NULL))
);
-- Har kassirda bir vaqtda bitta ochiq smena
CREATE UNIQUE INDEX cash_shifts_open ON cash_shifts (tenant_id, user_id) WHERE closed_at IS NULL;
CREATE INDEX cash_shifts_time ON cash_shifts (tenant_id, opened_at DESC);

CREATE TABLE expenses (
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  id           uuid NOT NULL DEFAULT uuid_v7(),
  created_at   timestamptz NOT NULL DEFAULT now(),
  day          date NOT NULL,
  branch_id    uuid NOT NULL DEFAULT current_branch(),
  user_id      uuid NOT NULL,
  category     text NOT NULL CHECK (category IN ('ijara','kommunal','maosh','transport','soliq','xojalik','boshqa')),
  amount       bigint NOT NULL CHECK (amount > 0 AND amount <= 1000000000000),
  method       text NOT NULL CHECK (method IN ('naqd','karta','click_payme')),
  note         text NOT NULL DEFAULT '' CHECK (length(note) <= 300),
  cancelled_at timestamptz,
  cancelled_by uuid,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id)
);
CREATE INDEX expenses_day ON expenses (tenant_id, day DESC) WHERE cancelled_at IS NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['cash_shifts', 'expenses'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
  END LOOP;
END $$;

-- ---------------------------------------------------------------- smena hisobi

-- Smena davridagi pul harakati (ochiq smena uchun — hozirgacha).
CREATE FUNCTION shift_summary(p_shift uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE AS $$
DECLARE
  t   uuid := ctx_require();
  s   record;
  f   timestamptz;
  e   timestamptz;
  pay jsonb;
  cnt int;
  pmt jsonb;
  ref bigint;
  exp bigint;
  exp_all bigint;
BEGIN
  SELECT * INTO s FROM cash_shifts WHERE tenant_id = t AND id = p_shift;
  IF NOT FOUND THEN PERFORM app_error('shift_not_found'); END IF;
  f := s.opened_at; e := coalesce(s.closed_at, now());

  -- Sotuvlar (bekor qilinmagan, qaytarishdan keyingi summa) to'lov turi bo'yicha
  SELECT coalesce(jsonb_object_agg(payment_type, total), '{}'::jsonb), coalesce(sum(n), 0)::int INTO pay, cnt
  FROM (SELECT payment_type, sum(total)::bigint AS total, count(*) AS n FROM sales
        WHERE tenant_id = t AND cashier_id = s.user_id AND status = 'done'
          AND coalesce(offline_created_at, created_at) >= f AND coalesce(offline_created_at, created_at) < e
        GROUP BY payment_type) x;

  -- Qarz to'lovlari (shu kassir qabul qilgan)
  SELECT coalesce(jsonb_object_agg(method, amount), '{}'::jsonb) INTO pmt
  FROM (SELECT method, sum(amount)::bigint AS amount FROM payments
        WHERE tenant_id = t AND user_id = s.user_id AND created_at >= f AND created_at < e GROUP BY method) x;

  -- Naqd qaytarishlar: oldingi smenalardagi naqd sotuvlar shu smenada bekor qilingan yoki qisman qaytarilgan
  -- (shu smenada qilingan sotuv qaytarilsa, u yuqoridagi summada allaqachon kamaygan).
  SELECT coalesce(sum(total), 0) INTO ref FROM sales
  WHERE tenant_id = t AND cancelled_by = s.user_id AND status = 'cancelled' AND payment_type = 'naqd'
    AND cancelled_at >= f AND cancelled_at < e AND coalesce(offline_created_at, created_at) < f;
  ref := ref + coalesce((
    SELECT sum((a.data->>'refund')::bigint) FROM audit_log a
    JOIN sales sl ON sl.tenant_id = a.tenant_id AND sl.id = a.entity_id
    WHERE a.tenant_id = t AND a.action = 'sale.return' AND a.user_id = s.user_id AND a.at >= f AND a.at < e
      AND sl.payment_type = 'naqd' AND coalesce(sl.offline_created_at, sl.created_at) < f), 0);

  SELECT coalesce(sum(amount) FILTER (WHERE method = 'naqd'), 0), coalesce(sum(amount), 0) INTO exp, exp_all
  FROM expenses WHERE tenant_id = t AND user_id = s.user_id AND cancelled_at IS NULL AND created_at >= f AND created_at < e;

  RETURN jsonb_build_object(
    'opening_cash', s.opening_cash, 'sales', pay, 'sales_count', cnt, 'payments', pmt,
    'cash_refunds', ref, 'cash_expenses', exp, 'expenses', exp_all,
    'expected_cash', s.opening_cash + coalesce((pay->>'naqd')::bigint, 0) + coalesce((pmt->>'naqd')::bigint, 0) - ref - exp);
END $$;

-- p: {opening_cash, note?}
CREATE FUNCTION shift_open(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  t   uuid := ctx_require();
  sid uuid;
  amt bigint := (p->>'opening_cash')::bigint;
BEGIN
  PERFORM tenant_writable();
  IF amt IS NULL OR amt < 0 THEN PERFORM app_error('invalid_amount'); END IF;
  IF EXISTS (SELECT 1 FROM cash_shifts WHERE tenant_id = t AND user_id = app_user_id() AND closed_at IS NULL) THEN
    PERFORM app_error('shift_already_open');
  END IF;
  INSERT INTO cash_shifts (tenant_id, user_id, opening_cash, note)
  VALUES (t, app_user_id(), amt, coalesce(btrim(p->>'note'), ''))
  RETURNING id INTO sid;
  PERFORM audit('shift.open', 'shift', sid, jsonb_build_object('opening_cash', amt));
  RETURN (SELECT to_jsonb(c) - 'tenant_id' FROM cash_shifts c WHERE tenant_id = t AND id = sid);
END $$;

-- p: {shift_id, closing_cash, note?}. O'z smenasini yoki egasi/boshqaruvchi — istalganini yopadi.
CREATE FUNCTION shift_close(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  t   uuid := ctx_require();
  sid uuid := (p->>'shift_id')::uuid;
  amt bigint := (p->>'closing_cash')::bigint;
  s   record;
  sm  jsonb;
BEGIN
  PERFORM tenant_writable();
  IF amt IS NULL OR amt < 0 THEN PERFORM app_error('invalid_amount'); END IF;
  SELECT * INTO s FROM cash_shifts WHERE tenant_id = t AND id = sid FOR UPDATE;
  IF NOT FOUND THEN PERFORM app_error('shift_not_found'); END IF;
  IF s.closed_at IS NOT NULL THEN PERFORM app_error('shift_closed'); END IF;
  IF s.user_id <> app_user_id() AND coalesce(caller_role(), '') NOT IN ('owner', 'manager') THEN
    PERFORM app_error('forbidden');
  END IF;
  sm := shift_summary(sid);
  UPDATE cash_shifts SET closed_at = now(), closed_by = app_user_id(), closing_cash = amt,
         expected_cash = (sm->>'expected_cash')::bigint, summary = sm,
         note = CASE WHEN coalesce(btrim(p->>'note'), '') = '' THEN note ELSE btrim(p->>'note') END
  WHERE tenant_id = t AND id = sid;
  PERFORM audit('shift.close', 'shift', sid, jsonb_build_object(
    'closing_cash', amt, 'expected_cash', sm->'expected_cash', 'difference', amt - (sm->>'expected_cash')::bigint));
  PERFORM emit('shift.closed', jsonb_build_object('shift_id', sid, 'user_id', s.user_id,
    'difference', amt - (sm->>'expected_cash')::bigint));
  RETURN (SELECT to_jsonb(c) - 'tenant_id' || jsonb_build_object('difference', c.closing_cash - c.expected_cash)
          FROM cash_shifts c WHERE tenant_id = t AND id = sid);
END $$;

-- ---------------------------------------------------------------- xarajatlar

-- p: {category, amount, method, note?, day?}
CREATE FUNCTION add_expense(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  t   uuid := ctx_require();
  tz  text;
  eid uuid;
  d   date;
BEGIN
  tz := tenant_writable();
  d := coalesce((p->>'day')::date, local_day(now(), tz));
  IF d > local_day(now(), tz) OR d < local_day(now(), tz) - 366 THEN PERFORM app_error('invalid_period'); END IF;
  INSERT INTO expenses (tenant_id, day, user_id, category, amount, method, note)
  VALUES (t, d, app_user_id(), p->>'category', (p->>'amount')::bigint, coalesce(p->>'method', 'naqd'), coalesce(btrim(p->>'note'), ''))
  RETURNING id INTO eid;
  PERFORM audit('expense.create', 'expense', eid, p);
  RETURN jsonb_build_object('id', eid);
END $$;

-- Xarajatni bekor qilish: egasi/boshqaruvchi — istalganini, boshqalar — faqat o'zinikini va shu kuni.
CREATE FUNCTION cancel_expense(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  t  uuid := ctx_require();
  tz text;
  x  record;
BEGIN
  tz := tenant_writable();
  SELECT * INTO x FROM expenses WHERE tenant_id = t AND id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM app_error('expense_not_found'); END IF;
  IF x.cancelled_at IS NOT NULL THEN RETURN jsonb_build_object('id', p_id, 'cancelled', true); END IF;
  IF coalesce(caller_role(), '') NOT IN ('owner', 'manager')
     AND (x.user_id <> app_user_id() OR local_day(x.created_at, tz) <> local_day(now(), tz)) THEN
    PERFORM app_error('forbidden');
  END IF;
  UPDATE expenses SET cancelled_at = now(), cancelled_by = app_user_id() WHERE tenant_id = t AND id = p_id;
  PERFORM audit('expense.cancel', 'expense', p_id, jsonb_build_object('amount', x.amount));
  RETURN jsonb_build_object('id', p_id, 'cancelled', true);
END $$;

-- Davr xarajatlari (hisobot uchun): jami va toifa bo'yicha. p_branch — filial tanlangan bo'lsa.
CREATE FUNCTION expenses_period(p_from date, p_to date, p_branch uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object(
    'total', coalesce(sum(amount), 0),
    'by_category', coalesce((SELECT jsonb_object_agg(category, s) FROM (
       SELECT category, sum(amount) AS s FROM expenses
       WHERE tenant_id = app_tenant() AND cancelled_at IS NULL AND day BETWEEN p_from AND p_to
         AND (p_branch IS NULL OR branch_id = p_branch) GROUP BY category) c), '{}'::jsonb))
  FROM expenses
  WHERE tenant_id = app_tenant() AND cancelled_at IS NULL AND day BETWEEN p_from AND p_to
    AND (p_branch IS NULL OR branch_id = p_branch);
$$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON cash_shifts, expenses TO app_user;
GRANT SELECT ON cash_shifts, expenses TO app_worker;
GRANT EXECUTE ON FUNCTION shift_summary(uuid), shift_open(jsonb), shift_close(jsonb),
  add_expense(jsonb), cancel_expense(uuid), expenses_period(date, date, uuid) TO app_user;
