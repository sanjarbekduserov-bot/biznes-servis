-- 045: Lombard — garov evaziga qarz (ERPNext Loan Management / Loan Security o'xshashi). Modul pawn.
-- Garov (buyum, turi, og'irligi, baholangan qiymat) → qarz (summa ≤ baho, oylik foiz %, muddat kunlarda). Foiz kunbay:
-- qarz × foiz% / 30 × kunlar (kamida 1 kun), foiz hisoblanish boshidan (interest_from). Muddat uzaytirish — shu kungacha foizni to'lash
-- (interest_from = bugun). Qaytarib olish — qarz + foiz. Muddati o'tgach — garov lombardga o'tadi (forfeited) → sotiladi.
-- Buxgalteriya: berish Dt 4790 — Kt kassa; asosiy qarz qaytishi Dt kassa — Kt 4790; foiz Dt kassa — Kt 9390;
-- sotuv: Dt kassa — Kt 4790 (qarz), farq foyda Kt 9390 yoki zarar Dt 9430.

CREATE TABLE pw_loans (
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  id            uuid NOT NULL DEFAULT uuid_v7(),
  number        int NOT NULL,
  customer_name text NOT NULL CHECK (length(customer_name) BETWEEN 1 AND 160),
  phone         text NOT NULL CHECK (phone ~ '^\+998[0-9]{9}$'),
  passport      text NOT NULL CHECK (passport ~ '^[A-Z]{2}[0-9]{7}$'),
  item          text NOT NULL CHECK (length(item) BETWEEN 1 AND 300),
  category      text NOT NULL DEFAULT 'oltin' CHECK (category IN ('oltin','telefon','texnika','avto','boshqa')),
  weight_g      numeric(10,2) CHECK (weight_g > 0),
  appraised     bigint NOT NULL CHECK (appraised > 0),
  amount        bigint NOT NULL CHECK (amount > 0),
  rate_pct      numeric(5,2) NOT NULL CHECK (rate_pct > 0 AND rate_pct <= 30),
  term_days     smallint NOT NULL DEFAULT 30 CHECK (term_days BETWEEN 1 AND 365),
  issued_on     date NOT NULL,
  issue_method  text NOT NULL DEFAULT 'naqd' CHECK (issue_method IN ('naqd','karta','click_payme','otkazma')),
  interest_from date NOT NULL,
  status        text NOT NULL DEFAULT 'active' CHECK (status IN ('active','redeemed','forfeited','sold')),
  sold_price    bigint CHECK (sold_price >= 0),
  sold_method   text CHECK (sold_method IN ('naqd','karta','click_payme','otkazma')),
  closed_on     date,
  note          text NOT NULL DEFAULT '' CHECK (length(note) <= 300),
  created_by    uuid NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, number),
  CHECK (amount <= appraised)
);
CREATE INDEX pw_loans_status ON pw_loans (tenant_id, status);

CREATE TABLE pw_payments (
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  id           uuid NOT NULL DEFAULT uuid_v7(),
  loan_id      uuid NOT NULL,
  kind         text NOT NULL CHECK (kind IN ('foiz','qaytarish')),
  principal    bigint NOT NULL DEFAULT 0 CHECK (principal >= 0),
  interest     bigint NOT NULL DEFAULT 0 CHECK (interest >= 0),
  prev_from    date NOT NULL,
  payment_type text NOT NULL CHECK (payment_type IN ('naqd','karta','click_payme','otkazma')),
  paid_on      date NOT NULL,
  user_id      uuid NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  idem_key     text,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, loan_id) REFERENCES pw_loans (tenant_id, id),
  CHECK (principal + interest > 0)
);
CREATE UNIQUE INDEX pw_payments_idem ON pw_payments (tenant_id, idem_key) WHERE idem_key IS NOT NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pw_loans', 'pw_payments'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
  END LOOP;
END $$;

CREATE FUNCTION pw_today() RETURNS date LANGUAGE sql STABLE AS $$ SELECT local_day(now(), timezone) FROM tenants WHERE id = app_tenant() $$;
-- Foiz: qarz × foiz% / 30 × kunlar (kamida 1 kun)
CREATE FUNCTION pw_interest(p_amount bigint, p_rate numeric, p_from date, p_to date) RETURNS bigint
LANGUAGE sql IMMUTABLE AS $$ SELECT round(p_amount * p_rate / 100 / 30 * greatest(p_to - p_from, 1))::bigint $$;

-- p: {customer_name, phone, passport, item, category?, weight_g?, appraised, amount, rate_pct, term_days?, issue_method?, note?}
CREATE FUNCTION pw_issue(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); lid uuid; num int;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('pawn');
  IF coalesce((p->>'amount')::bigint, 0) <= 0 OR (p->>'amount')::bigint > coalesce((p->>'appraised')::bigint, 0) THEN PERFORM app_error('pawn_over_appraisal'); END IF;
  PERFORM pg_advisory_xact_lock(hashtext('pw_number:' || t::text));
  SELECT coalesce(max(number), 0) + 1 INTO num FROM pw_loans WHERE tenant_id = t;
  INSERT INTO pw_loans (tenant_id, number, customer_name, phone, passport, item, category, weight_g, appraised, amount, rate_pct, term_days, issued_on, issue_method,
                        interest_from, note, created_by)
  VALUES (t, num, btrim(p->>'customer_name'), p->>'phone', upper(btrim(p->>'passport')), btrim(p->>'item'), coalesce(p->>'category', 'oltin'), (p->>'weight_g')::numeric,
          (p->>'appraised')::bigint, (p->>'amount')::bigint, (p->>'rate_pct')::numeric, coalesce((p->>'term_days')::smallint, 30), pw_today(),
          coalesce(p->>'issue_method', 'naqd'), pw_today(), coalesce(btrim(p->>'note'), ''), app_user_id())
  RETURNING id INTO lid;
  PERFORM audit('pw.issue', 'pw_loan', lid, p);
  RETURN jsonb_build_object('id', lid, 'number', num);
END $$;

-- To'lov. p: {loan_id, kind: foiz|qaytarish, payment_type, idempotency_key?} — foiz: shu kungacha foiz, muddat bugundan qayta;
-- qaytarish: qarz + foiz, garov egasiga qaytadi
CREATE FUNCTION pw_pay(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); l record; pid uuid; intr bigint; k text := p->>'kind'; today date := pw_today();
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('pawn');
  IF p->>'idempotency_key' IS NOT NULL THEN
    SELECT id INTO pid FROM pw_payments WHERE tenant_id = t AND idem_key = p->>'idempotency_key';
    IF pid IS NOT NULL THEN RETURN jsonb_build_object('id', pid, 'replayed', true); END IF;
  END IF;
  SELECT * INTO l FROM pw_loans WHERE tenant_id = t AND id = (p->>'loan_id')::uuid FOR UPDATE;
  IF l.id IS NULL THEN PERFORM app_error('pawn_not_found'); END IF;
  IF l.status <> 'active' THEN PERFORM app_error('pawn_closed'); END IF;
  IF k NOT IN ('foiz', 'qaytarish') THEN PERFORM app_error('invalid_status'); END IF;
  IF coalesce(p->>'payment_type', '') NOT IN ('naqd','karta','click_payme','otkazma') THEN PERFORM app_error('invalid_payment_type'); END IF;
  intr := pw_interest(l.amount, l.rate_pct, l.interest_from, today);
  INSERT INTO pw_payments (tenant_id, loan_id, kind, principal, interest, prev_from, payment_type, paid_on, user_id, idem_key)
  VALUES (t, l.id, k, CASE WHEN k = 'qaytarish' THEN l.amount ELSE 0 END, intr, l.interest_from, p->>'payment_type', today, app_user_id(), p->>'idempotency_key')
  RETURNING id INTO pid;
  UPDATE pw_loans SET interest_from = today, status = CASE WHEN k = 'qaytarish' THEN 'redeemed' ELSE status END,
    closed_on = CASE WHEN k = 'qaytarish' THEN today END
  WHERE tenant_id = t AND id = l.id;
  PERFORM audit('pw.pay', 'pw_loan', l.id, p - 'idempotency_key');
  RETURN jsonb_build_object('id', pid, 'interest', intr, 'principal', CASE WHEN k = 'qaytarish' THEN l.amount ELSE 0 END);
END $$;

-- Oxirgi to'lovni bekor qilish (xato kiritilgan): foiz boshlanishi va holat qaytadi
CREATE FUNCTION pw_pay_cancel(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); py record;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('pawn');
  SELECT * INTO py FROM pw_payments WHERE tenant_id = t AND id = p_id FOR UPDATE;
  IF py.id IS NULL THEN PERFORM app_error('payment_not_found'); END IF;
  IF py.cancelled_at IS NOT NULL THEN PERFORM app_error('already_cancelled'); END IF;
  PERFORM 1 FROM pw_loans WHERE tenant_id = t AND id = py.loan_id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM pw_payments WHERE tenant_id = t AND loan_id = py.loan_id AND cancelled_at IS NULL AND created_at > py.created_at) THEN
    PERFORM app_error('pawn_not_last_payment');
  END IF;
  IF EXISTS (SELECT 1 FROM pw_loans WHERE tenant_id = t AND id = py.loan_id AND status IN ('forfeited', 'sold')) THEN PERFORM app_error('pawn_closed'); END IF;
  UPDATE pw_payments SET cancelled_at = now() WHERE tenant_id = t AND id = p_id;
  UPDATE pw_loans SET interest_from = py.prev_from, status = 'active', closed_on = NULL WHERE tenant_id = t AND id = py.loan_id;
  PERFORM audit('pw.pay_cancel', 'pw_loan', py.loan_id, jsonb_build_object('id', p_id));
  RETURN jsonb_build_object('id', p_id);
END $$;

-- Muddati o'tgan garov lombardga o'tadi (muddat: foiz boshlanishi + muddat kunlari)
CREATE FUNCTION pw_forfeit(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); l record;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('pawn');
  SELECT * INTO l FROM pw_loans WHERE tenant_id = t AND id = p_id FOR UPDATE;
  IF l.id IS NULL THEN PERFORM app_error('pawn_not_found'); END IF;
  IF l.status <> 'active' THEN PERFORM app_error('pawn_closed'); END IF;
  IF l.interest_from + l.term_days >= pw_today() THEN PERFORM app_error('pawn_not_overdue'); END IF;
  UPDATE pw_loans SET status = 'forfeited', closed_on = pw_today() WHERE tenant_id = t AND id = l.id;
  PERFORM audit('pw.forfeit', 'pw_loan', l.id, '{}');
  RETURN jsonb_build_object('id', l.id, 'status', 'forfeited');
END $$;

-- Lombardga o'tgan garovni sotish. p: {id, price, payment_type}
CREATE FUNCTION pw_sell(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); l record;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('pawn');
  SELECT * INTO l FROM pw_loans WHERE tenant_id = t AND id = (p->>'id')::uuid FOR UPDATE;
  IF l.id IS NULL THEN PERFORM app_error('pawn_not_found'); END IF;
  IF l.status <> 'forfeited' THEN PERFORM app_error('pawn_not_forfeited'); END IF;
  IF coalesce((p->>'price')::bigint, 0) <= 0 THEN PERFORM app_error('invalid_amount'); END IF;
  IF coalesce(p->>'payment_type', '') NOT IN ('naqd','karta','click_payme','otkazma') THEN PERFORM app_error('invalid_payment_type'); END IF;
  UPDATE pw_loans SET status = 'sold', sold_price = (p->>'price')::bigint, sold_method = p->>'payment_type', closed_on = pw_today() WHERE tenant_id = t AND id = l.id;
  PERFORM audit('pw.sell', 'pw_loan', l.id, p);
  RETURN jsonb_build_object('id', l.id, 'profit', (p->>'price')::bigint - l.amount);
END $$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON pw_loans, pw_payments TO app_user;
GRANT SELECT ON pw_loans, pw_payments TO app_worker;
GRANT EXECUTE ON FUNCTION pw_today(), pw_interest(bigint, numeric, date, date), pw_issue(jsonb), pw_pay(jsonb), pw_pay_cancel(uuid), pw_forfeit(uuid), pw_sell(jsonb) TO app_user;
