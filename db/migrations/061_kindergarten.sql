-- 061: Bog'cha (xususiy maktabgacha ta'lim). Modul kindergarten.
-- Guruhlar (tarbiyachi, oylik narx, sig'im, kunlik ovqat puli) → bolalar (ota-ona telefoni, chegirma %) → kg_generate(oy) — oylik hisob (takrorlanmaydi),
-- kunlik davomat (31 kun orqaga; kelmagan kunga ovqat puli qarzdan ayiriladi), to'lov (idempotent), qarz = hisoblangan − ovqat qaytimi − to'langan.
-- Tarbiyachi (kindergarten.teach) — faqat o'z guruhi davomati, pulsiz (API). To'lov provodkasi Dt kassa — Kt 9030.

CREATE TABLE kg_groups (
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  id          uuid NOT NULL DEFAULT uuid_v7(),
  name        text NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  teacher_id  uuid,
  price       bigint NOT NULL CHECK (price >= 0),
  meal_refund bigint NOT NULL DEFAULT 0 CHECK (meal_refund >= 0),
  capacity    int NOT NULL DEFAULT 25 CHECK (capacity BETWEEN 1 AND 500),
  archived    boolean NOT NULL DEFAULT false,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, name),
  FOREIGN KEY (tenant_id, teacher_id) REFERENCES users (tenant_id, id)
);

CREATE TABLE kg_children (
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  id           uuid NOT NULL DEFAULT uuid_v7(),
  name         text NOT NULL CHECK (length(name) BETWEEN 2 AND 160),
  birth_date   date,
  parent_name  text NOT NULL DEFAULT '' CHECK (length(parent_name) <= 160),
  parent_phone text NOT NULL CHECK (parent_phone ~ '^\+998[0-9]{9}$'),
  group_id     uuid NOT NULL,
  discount_pct smallint NOT NULL DEFAULT 0 CHECK (discount_pct BETWEEN 0 AND 100),
  start_on     date NOT NULL,
  left_on      date,
  note         text NOT NULL DEFAULT '' CHECK (length(note) <= 500),
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, group_id) REFERENCES kg_groups (tenant_id, id)
);
CREATE INDEX kg_children_group ON kg_children (tenant_id, group_id) WHERE left_on IS NULL;

CREATE TABLE kg_attendance (
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  child_id  uuid NOT NULL,
  day       date NOT NULL,
  present   boolean NOT NULL,
  refund    bigint NOT NULL DEFAULT 0 CHECK (refund >= 0),
  marked_by uuid NOT NULL,
  PRIMARY KEY (tenant_id, child_id, day),
  FOREIGN KEY (tenant_id, child_id) REFERENCES kg_children (tenant_id, id)
);
CREATE INDEX kg_attendance_day ON kg_attendance (tenant_id, day);

CREATE TABLE kg_charges (
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  child_id  uuid NOT NULL,
  month     date NOT NULL CHECK (extract(day FROM month) = 1),
  amount    bigint NOT NULL CHECK (amount >= 0),
  PRIMARY KEY (tenant_id, child_id, month),
  FOREIGN KEY (tenant_id, child_id) REFERENCES kg_children (tenant_id, id)
);

CREATE TABLE kg_payments (
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  id           uuid NOT NULL DEFAULT uuid_v7(),
  child_id     uuid NOT NULL,
  amount       bigint NOT NULL CHECK (amount > 0),
  payment_type text NOT NULL CHECK (payment_type IN ('naqd', 'karta', 'click_payme')),
  paid_on      date NOT NULL,
  note         text NOT NULL DEFAULT '' CHECK (length(note) <= 200),
  user_id      uuid NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  idem_key     text,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, child_id) REFERENCES kg_children (tenant_id, id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id)
);
CREATE INDEX kg_payments_child ON kg_payments (tenant_id, child_id, paid_on DESC);
CREATE UNIQUE INDEX kg_payments_idem ON kg_payments (tenant_id, idem_key) WHERE idem_key IS NOT NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['kg_groups', 'kg_children', 'kg_attendance', 'kg_charges', 'kg_payments'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
  END LOOP;
END $$;

-- Qarz: hisoblangan − kelmagan kunlar ovqat puli − to'langan (manfiy — oldindan to'lagan)
CREATE FUNCTION kg_balance(p_child uuid) RETURNS bigint
LANGUAGE sql STABLE AS $$
  SELECT coalesce((SELECT sum(amount) FROM kg_charges WHERE tenant_id = app_tenant() AND child_id = p_child), 0)
       - coalesce((SELECT sum(refund) FROM kg_attendance WHERE tenant_id = app_tenant() AND child_id = p_child), 0)
       - coalesce((SELECT sum(amount) FROM kg_payments WHERE tenant_id = app_tenant() AND child_id = p_child AND cancelled_at IS NULL), 0);
$$;

-- p: {id?, name, teacher_id?, price, meal_refund?, capacity?, archived?}
CREATE FUNCTION kg_group_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); gid uuid := (p->>'id')::uuid;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('kindergarten');
  IF nullif(p->>'teacher_id', '') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM users WHERE tenant_id = t AND id = (p->>'teacher_id')::uuid AND status = 'active') THEN
    PERFORM app_error('user_not_found');
  END IF;
  IF gid IS NULL THEN
    INSERT INTO kg_groups (tenant_id, name, teacher_id, price, meal_refund, capacity)
    VALUES (t, btrim(p->>'name'), nullif(p->>'teacher_id', '')::uuid, (p->>'price')::bigint, coalesce((p->>'meal_refund')::bigint, 0), coalesce((p->>'capacity')::int, 25))
    RETURNING id INTO gid;
  ELSE
    UPDATE kg_groups SET name = coalesce(btrim(p->>'name'), name),
      teacher_id = CASE WHEN p ? 'teacher_id' THEN nullif(p->>'teacher_id', '')::uuid ELSE teacher_id END,
      price = coalesce((p->>'price')::bigint, price), meal_refund = coalesce((p->>'meal_refund')::bigint, meal_refund),
      capacity = coalesce((p->>'capacity')::int, capacity), archived = coalesce((p->>'archived')::boolean, archived)
    WHERE tenant_id = t AND id = gid;
    IF NOT FOUND THEN PERFORM app_error('kg_group_not_found'); END IF;
  END IF;
  RETURN jsonb_build_object('id', gid);
EXCEPTION WHEN unique_violation THEN
  PERFORM app_error('kg_group_exists');
END $$;

-- p: {id?, name, birth_date?, parent_name?, parent_phone, group_id, discount_pct?, start_on?, left_on?, note?}
CREATE FUNCTION kg_child_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); cid uuid := (p->>'id')::uuid; gid uuid := (p->>'group_id')::uuid; cap int; cnt int; old_g uuid; was_left date;
  today date := local_day(now(), (SELECT timezone FROM tenants WHERE id = t));
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('kindergarten');
  IF cid IS NOT NULL THEN
    SELECT group_id, left_on INTO old_g, was_left FROM kg_children WHERE tenant_id = t AND id = cid FOR UPDATE;
    IF old_g IS NULL THEN PERFORM app_error('kg_child_not_found'); END IF;
  END IF;
  gid := coalesce(gid, old_g);
  -- Guruh sig'imi: yangi bola yoki boshqa guruhga o'tkazish
  IF gid IS DISTINCT FROM old_g THEN
    SELECT capacity INTO cap FROM kg_groups WHERE tenant_id = t AND id = gid AND NOT archived FOR UPDATE;
    IF cap IS NULL THEN PERFORM app_error('kg_group_not_found'); END IF;
    SELECT count(*) INTO cnt FROM kg_children WHERE tenant_id = t AND group_id = gid AND left_on IS NULL;
    IF cnt >= cap THEN PERFORM app_error('kg_group_full'); END IF;
  END IF;
  IF cid IS NULL THEN
    INSERT INTO kg_children (tenant_id, name, birth_date, parent_name, parent_phone, group_id, discount_pct, start_on, note)
    VALUES (t, btrim(p->>'name'), (p->>'birth_date')::date, coalesce(btrim(p->>'parent_name'), ''), p->>'parent_phone', gid,
            coalesce((p->>'discount_pct')::smallint, 0), coalesce((p->>'start_on')::date, today), coalesce(btrim(p->>'note'), ''))
    RETURNING id INTO cid;
  ELSE
    UPDATE kg_children SET name = coalesce(btrim(p->>'name'), name), birth_date = coalesce((p->>'birth_date')::date, birth_date),
      parent_name = coalesce(btrim(p->>'parent_name'), parent_name), parent_phone = coalesce(p->>'parent_phone', parent_phone), group_id = gid,
      discount_pct = coalesce((p->>'discount_pct')::smallint, discount_pct), note = coalesce(btrim(p->>'note'), note),
      left_on = CASE WHEN p ? 'left_on' THEN (p->>'left_on')::date ELSE left_on END
    WHERE tenant_id = t AND id = cid;
  END IF;
  PERFORM audit('kg.child', 'kg_child', cid, p);
  RETURN jsonb_build_object('id', cid);
END $$;

-- Oylik hisob: shu oyda bog'chada bo'lgan har bola uchun (oy o'rtasida kelgan ham to'liq); takror chaqirilsa — faqat yetishmagani
CREATE FUNCTION kg_generate(p_month date) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); m date := date_trunc('month', p_month)::date; n int; s bigint;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('kindergarten');
  WITH ins AS (
    INSERT INTO kg_charges (tenant_id, child_id, month, amount)
    SELECT t, c.id, m, round(g.price * (100 - c.discount_pct) / 100.0)::bigint
    FROM kg_children c JOIN kg_groups g ON g.tenant_id = c.tenant_id AND g.id = c.group_id
    WHERE c.tenant_id = t AND c.start_on < (m + interval '1 month')::date AND (c.left_on IS NULL OR c.left_on >= m)
    ON CONFLICT DO NOTHING RETURNING amount)
  SELECT count(*), coalesce(sum(amount), 0) INTO n, s FROM ins;
  IF n > 0 THEN PERFORM audit('kg.generate', 'tenant', t, jsonb_build_object('month', m, 'charges', n, 'sum', s)); END IF;
  RETURN jsonb_build_object('month', m, 'charges', n, 'sum', s);
END $$;

-- Kunlik davomat: p: {day?, group_id, marks: [{child_id, present}]}. Kelmagan kunga — guruhning ovqat puli qarzdan ayiriladi.
CREATE FUNCTION kg_attendance_mark(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); gid uuid := (p->>'group_id')::uuid; d date; today date := local_day(now(), (SELECT timezone FROM tenants WHERE id = t)); meal bigint; n int;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('kindergarten');
  d := coalesce((p->>'day')::date, today);
  IF d > today OR d < today - 31 THEN PERFORM app_error('invalid_day'); END IF;
  SELECT meal_refund INTO meal FROM kg_groups WHERE tenant_id = t AND id = gid;
  IF meal IS NULL THEN PERFORM app_error('kg_group_not_found'); END IF;
  IF jsonb_typeof(p->'marks') <> 'array' THEN PERFORM app_error('invalid_item'); END IF;
  INSERT INTO kg_attendance (tenant_id, child_id, day, present, refund, marked_by)
  SELECT t, c.id, d, (m->>'present')::boolean, CASE WHEN (m->>'present')::boolean THEN 0 ELSE meal END, app_user_id()
  FROM jsonb_array_elements(p->'marks') m JOIN kg_children c ON c.tenant_id = t AND c.id = (m->>'child_id')::uuid AND c.group_id = gid
  ON CONFLICT (tenant_id, child_id, day) DO UPDATE SET present = EXCLUDED.present, refund = EXCLUDED.refund, marked_by = EXCLUDED.marked_by;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN jsonb_build_object('day', d, 'marked', n);
END $$;

-- p: {child_id, amount, payment_type, paid_on?, note?, idempotency_key?}
CREATE FUNCTION kg_pay(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); cid uuid := (p->>'child_id')::uuid; pid uuid; amt bigint := (p->>'amount')::bigint;
  today date := local_day(now(), (SELECT timezone FROM tenants WHERE id = t)); d date;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('kindergarten');
  IF p->>'idempotency_key' IS NOT NULL THEN
    SELECT id INTO pid FROM kg_payments WHERE tenant_id = t AND idem_key = p->>'idempotency_key';
    IF pid IS NOT NULL THEN RETURN jsonb_build_object('id', pid, 'balance', kg_balance(cid), 'replayed', true); END IF;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM kg_children WHERE tenant_id = t AND id = cid) THEN PERFORM app_error('kg_child_not_found'); END IF;
  IF amt IS NULL OR amt <= 0 THEN PERFORM app_error('invalid_amount'); END IF;
  IF coalesce(p->>'payment_type', '') NOT IN ('naqd', 'karta', 'click_payme') THEN PERFORM app_error('invalid_payment_type'); END IF;
  d := coalesce((p->>'paid_on')::date, today);
  IF d > today THEN PERFORM app_error('invalid_day'); END IF;
  INSERT INTO kg_payments (tenant_id, child_id, amount, payment_type, paid_on, note, user_id, idem_key)
  VALUES (t, cid, amt, p->>'payment_type', d, coalesce(btrim(p->>'note'), ''), app_user_id(), p->>'idempotency_key') RETURNING id INTO pid;
  PERFORM audit('kg.pay', 'kg_child', cid, p - 'idempotency_key');
  RETURN jsonb_build_object('id', pid, 'balance', kg_balance(cid));
END $$;

CREATE FUNCTION kg_pay_cancel(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); cid uuid;
BEGIN
  PERFORM tenant_writable();
  UPDATE kg_payments SET cancelled_at = now() WHERE tenant_id = t AND id = p_id AND cancelled_at IS NULL RETURNING child_id INTO cid;
  IF cid IS NULL THEN PERFORM app_error('not_found'); END IF;
  PERFORM audit('kg.pay_cancel', 'kg_child', cid, jsonb_build_object('payment_id', p_id));
  RETURN jsonb_build_object('ok', true, 'balance', kg_balance(cid));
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
  FROM kg_payments p WHERE p.cancelled_at IS NULL;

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
    'ld_prices', 'ld_orders', 'tc_stations', 'tc_sessions', 'pk_settings', 'pk_entries', 'kg_groups', 'kg_children'] LOOP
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
GRANT SELECT, INSERT, UPDATE ON kg_groups, kg_children, kg_attendance, kg_charges, kg_payments TO app_user;
GRANT SELECT ON kg_groups, kg_children, kg_attendance, kg_charges, kg_payments TO app_worker;
GRANT EXECUTE ON FUNCTION kg_balance(uuid), kg_group_save(jsonb), kg_child_save(jsonb), kg_generate(date), kg_attendance_mark(jsonb), kg_pay(jsonb), kg_pay_cancel(uuid),
  onboarding_status() TO app_user;
