-- 051: ERPNext'dagi, bizda yo'q bo'lgan uchta asosiy narsa.
-- 1) Inventarizatsiya hujjati (Stock Reconciliation): sanoq boshlanadi (filial qoldig'i suratga olinadi) → tovarlar sanaladi
--    (skaner bilan qayta-qayta qo'shish yoki son yozish) → farqlar (kam / ortiqcha, so'mda) → bir tugma bilan qo'llanadi.
--    Farq = sanalgan − sanoq boshidagi qoldiq (sanoq paytida bo'lgan sotuvlar buzmaydi). Provodka — ombor tuzatish (023 dagidek).
-- 2) Ta'minotchiga qaytarish (Purchase Return / Debit Note): tovar ombordan chiqadi; ta'minotchi qarzimizdan ayiradi (nasiya)
--    yoki pulni qaytaradi. Provodka: Dt 6010 yoki kassa — Kt 2910.
-- 3) Qarzdorlik muddati (Accounts Receivable / Payable Ageing): mijoz va ta'minotchi qarzi 0–30, 31–60, 61–90, 90+ kun;
--    to'lovlar eng eski qarzni birinchi yopadi (FIFO).

ALTER TABLE stock_moves DROP CONSTRAINT stock_moves_kind_check;
ALTER TABLE stock_moves ADD CONSTRAINT stock_moves_kind_check
  CHECK (kind IN ('boshlangich','kirim','sotuv','qaytarish','tuzatish','kochirish','ishlab_chiqarish','loyiha','muddatli','taminotchiga'));

-- ---------------------------------------------------------------- inventarizatsiya

CREATE TABLE inv_counts (
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  id         uuid NOT NULL DEFAULT uuid_v7(),
  number     int NOT NULL,
  branch_id  uuid NOT NULL,
  category   text NOT NULL DEFAULT '',
  status     text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','applied','cancelled')),
  note       text NOT NULL DEFAULT '' CHECK (length(note) <= 300),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  applied_by uuid,
  applied_at timestamptz,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, number),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id)
);
-- Bir filialda bir vaqtda bitta ochiq sanoq
CREATE UNIQUE INDEX inv_counts_open ON inv_counts (tenant_id, branch_id) WHERE status = 'draft';

CREATE TABLE inv_count_lines (
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  count_id   uuid NOT NULL,
  product_id uuid NOT NULL,
  expected   numeric(14,3) NOT NULL,
  counted    numeric(14,3) CHECK (counted >= 0),
  buy_price  bigint NOT NULL DEFAULT 0,
  counted_at timestamptz,
  PRIMARY KEY (tenant_id, count_id, product_id),
  FOREIGN KEY (tenant_id, count_id) REFERENCES inv_counts (tenant_id, id),
  FOREIGN KEY (tenant_id, product_id) REFERENCES products (tenant_id, id)
);

-- ---------------------------------------------------------------- ta'minotchiga qaytarish

CREATE TABLE purchase_returns (
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  id            uuid NOT NULL DEFAULT uuid_v7(),
  number        int NOT NULL,
  supplier_id   uuid NOT NULL,
  purchase_id   uuid,
  branch_id     uuid NOT NULL,
  total         bigint NOT NULL CHECK (total >= 0),
  refund_method text NOT NULL CHECK (refund_method IN ('nasiya','naqd','karta','click_payme')),
  reason        text NOT NULL CHECK (length(reason) BETWEEN 1 AND 300),
  user_id       uuid NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  idem_key      text,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, number),
  FOREIGN KEY (tenant_id, supplier_id) REFERENCES suppliers (tenant_id, id),
  FOREIGN KEY (tenant_id, purchase_id) REFERENCES purchases (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id)
);
CREATE UNIQUE INDEX purchase_returns_idem ON purchase_returns (tenant_id, idem_key) WHERE idem_key IS NOT NULL;
CREATE INDEX purchase_returns_supplier ON purchase_returns (tenant_id, supplier_id, created_at);

CREATE TABLE purchase_return_items (
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  return_id  uuid NOT NULL,
  line_no    smallint NOT NULL,
  product_id uuid NOT NULL,
  qty        numeric(14,3) NOT NULL CHECK (qty > 0),
  price      bigint NOT NULL CHECK (price >= 0),
  amount     bigint NOT NULL CHECK (amount >= 0),
  PRIMARY KEY (tenant_id, return_id, line_no),
  FOREIGN KEY (tenant_id, return_id) REFERENCES purchase_returns (tenant_id, id),
  FOREIGN KEY (tenant_id, product_id) REFERENCES products (tenant_id, id)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['inv_counts', 'inv_count_lines', 'purchase_returns', 'purchase_return_items'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
  END LOOP;
END $$;

-- Sanoqni boshlash. p: {category?, note?} — joriy filialning qoldiq yuritiladigan tovarlari (toifa bo'yicha ham) suratga olinadi
CREATE FUNCTION inv_count_start(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); br uuid := current_branch(); cid uuid; num int; n int;
BEGIN
  PERFORM tenant_writable();
  IF EXISTS (SELECT 1 FROM inv_counts WHERE tenant_id = t AND branch_id = br AND status = 'draft') THEN PERFORM app_error('count_open'); END IF;
  PERFORM pg_advisory_xact_lock(hashtext('inv_number:' || t::text));
  SELECT coalesce(max(number), 0) + 1 INTO num FROM inv_counts WHERE tenant_id = t;
  INSERT INTO inv_counts (tenant_id, number, branch_id, category, note, created_by)
  VALUES (t, num, br, coalesce(btrim(p->>'category'), ''), coalesce(btrim(p->>'note'), ''), app_user_id()) RETURNING id INTO cid;
  INSERT INTO inv_count_lines (tenant_id, count_id, product_id, expected, buy_price)
  SELECT t, cid, pr.id, coalesce(bs.stock, 0), pr.buy_price
  FROM products pr LEFT JOIN branch_stock bs ON bs.tenant_id = pr.tenant_id AND bs.branch_id = br AND bs.product_id = pr.id
  WHERE pr.tenant_id = t AND NOT pr.archived AND pr.track_stock
    AND (coalesce(btrim(p->>'category'), '') = '' OR pr.category = btrim(p->>'category'));
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM audit('inv.start', 'inv_count', cid, jsonb_build_object('lines', n, 'category', p->>'category'));
  RETURN jsonb_build_object('id', cid, 'number', num, 'lines', n);
END $$;

-- Sanalganni yozish. p: {count_id, product_id, counted?} yoki {count_id, product_id, add} (skaner: har o'qishda +1).
-- Ro'yxatda bo'lmagan tovar (masalan boshqa toifadan) qo'shiladi, kutilgani — shu paytdagi qoldiq.
CREATE FUNCTION inv_count_set(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); c record; pid uuid := (p->>'product_id')::uuid; res numeric;
BEGIN
  PERFORM tenant_writable();
  SELECT * INTO c FROM inv_counts WHERE tenant_id = t AND id = (p->>'count_id')::uuid FOR UPDATE;
  IF c.id IS NULL THEN PERFORM app_error('count_not_found'); END IF;
  IF c.status <> 'draft' THEN PERFORM app_error('count_closed'); END IF;
  IF NOT EXISTS (SELECT 1 FROM products WHERE tenant_id = t AND id = pid) THEN PERFORM app_error('product_not_found'); END IF;
  IF (p ? 'counted' AND (p->>'counted')::numeric < 0) OR (NOT p ? 'counted' AND p->>'add' IS NULL) THEN PERFORM app_error('invalid_qty'); END IF;
  INSERT INTO inv_count_lines (tenant_id, count_id, product_id, expected, buy_price, counted, counted_at)
  SELECT t, c.id, pr.id, coalesce((SELECT stock FROM branch_stock WHERE tenant_id = t AND branch_id = c.branch_id AND product_id = pr.id), 0), pr.buy_price,
         CASE WHEN p ? 'counted' THEN (p->>'counted')::numeric ELSE greatest((p->>'add')::numeric, 0) END, now()
  FROM products pr WHERE pr.tenant_id = t AND pr.id = pid
  ON CONFLICT (tenant_id, count_id, product_id) DO UPDATE SET
    counted = CASE WHEN p ? 'counted' THEN (p->>'counted')::numeric ELSE greatest(coalesce(inv_count_lines.counted, 0) + (p->>'add')::numeric, 0) END,
    counted_at = now()
  RETURNING counted INTO res;
  RETURN jsonb_build_object('product_id', pid, 'counted', res);
END $$;

-- Qo'llash: sanalgan qatorlarda farq (sanalgan − kutilgan) qoldiqqa qo'shiladi; sanalmaganlar o'zgarmaydi
-- (p_zero_uncounted = true bo'lsa — sanalmagan tovar 0 deb olinadi).
CREATE FUNCTION inv_count_apply(p_id uuid, p_zero_uncounted boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); c record; r record; n int := 0; short bigint := 0; surplus bigint := 0; d numeric;
BEGIN
  PERFORM tenant_writable();
  SELECT * INTO c FROM inv_counts WHERE tenant_id = t AND id = p_id FOR UPDATE;
  IF c.id IS NULL THEN PERFORM app_error('count_not_found'); END IF;
  IF c.status <> 'draft' THEN PERFORM app_error('count_closed'); END IF;
  -- Tovarlarni ID tartibida qulflaymiz (AGENTS.md 4)
  PERFORM 1 FROM products WHERE tenant_id = t AND id IN (SELECT product_id FROM inv_count_lines WHERE tenant_id = t AND count_id = c.id) ORDER BY id FOR UPDATE;
  FOR r IN SELECT l.product_id, l.expected, l.buy_price, CASE WHEN l.counted IS NULL AND p_zero_uncounted THEN 0 ELSE l.counted END AS counted
           FROM inv_count_lines l WHERE l.tenant_id = t AND l.count_id = c.id ORDER BY l.product_id LOOP
    CONTINUE WHEN r.counted IS NULL;
    d := r.counted - r.expected;
    CONTINUE WHEN d = 0;
    -- Filial qoldig'i manfiy bo'lmasin: sanoqdan keyin sotilgan bo'lsa, farq shu bilan cheklanadi
    d := greatest(d, -coalesce((SELECT stock FROM branch_stock WHERE tenant_id = t AND branch_id = c.branch_id AND product_id = r.product_id), 0));
    CONTINUE WHEN d = 0;
    INSERT INTO stock_moves (tenant_id, product_id, kind, qty, ref_id, user_id, branch_id) VALUES (t, r.product_id, 'tuzatish', d, c.id, app_user_id(), c.branch_id);
    UPDATE products SET stock = stock + d, updated_at = now() WHERE tenant_id = t AND id = r.product_id;
    PERFORM emit('product.changed', jsonb_build_object('product_id', r.product_id));
    n := n + 1;
    IF d < 0 THEN short := short + round(-d * r.buy_price); ELSE surplus := surplus + round(d * r.buy_price); END IF;
  END LOOP;
  UPDATE inv_counts SET status = 'applied', applied_by = app_user_id(), applied_at = now() WHERE tenant_id = t AND id = c.id;
  PERFORM audit('inv.apply', 'inv_count', c.id, jsonb_build_object('changed', n, 'shortage', short, 'surplus', surplus, 'zero_uncounted', p_zero_uncounted));
  RETURN jsonb_build_object('id', c.id, 'changed', n, 'shortage', short, 'surplus', surplus);
END $$;

CREATE FUNCTION inv_count_cancel(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require();
BEGIN
  PERFORM tenant_writable();
  UPDATE inv_counts SET status = 'cancelled' WHERE tenant_id = t AND id = p_id AND status = 'draft';
  IF NOT FOUND THEN PERFORM app_error('count_closed'); END IF;
  RETURN jsonb_build_object('id', p_id, 'status', 'cancelled');
END $$;

-- Ta'minotchiga qaytarish. p: {supplier_id, purchase_id?, items: [{product_id, qty, price?}], refund_method, reason, idempotency_key?}
-- Narx berilmasa — kirimdagi narx (purchase_id bo'lsa) yoki o'rtacha tannarx.
CREATE FUNCTION create_purchase_return(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); br uuid := current_branch(); rid uuid; num int; r record; ln int := 0; tot bigint := 0; pr bigint;
BEGIN
  PERFORM tenant_writable();
  IF p->>'idempotency_key' IS NOT NULL THEN
    SELECT id INTO rid FROM purchase_returns WHERE tenant_id = t AND idem_key = p->>'idempotency_key';
    IF rid IS NOT NULL THEN RETURN (SELECT jsonb_build_object('id', id, 'number', number, 'total', total, 'replayed', true) FROM purchase_returns WHERE tenant_id = t AND id = rid); END IF;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM suppliers WHERE tenant_id = t AND id = (p->>'supplier_id')::uuid) THEN PERFORM app_error('supplier_not_found'); END IF;
  IF p->>'purchase_id' IS NOT NULL AND NOT EXISTS (SELECT 1 FROM purchases WHERE tenant_id = t AND id = (p->>'purchase_id')::uuid AND supplier_id = (p->>'supplier_id')::uuid) THEN
    PERFORM app_error('purchase_not_found');
  END IF;
  IF coalesce(p->>'refund_method', '') NOT IN ('nasiya','naqd','karta','click_payme') THEN PERFORM app_error('invalid_payment_type'); END IF;
  IF coalesce(btrim(p->>'reason'), '') = '' THEN PERFORM app_error('reason_required'); END IF;
  IF jsonb_typeof(p->'items') <> 'array' OR jsonb_array_length(p->'items') = 0 OR jsonb_array_length(p->'items') > 200 THEN PERFORM app_error('lines_required'); END IF;
  PERFORM 1 FROM products WHERE tenant_id = t AND id IN (SELECT (i->>'product_id')::uuid FROM jsonb_array_elements(p->'items') i) ORDER BY id FOR UPDATE;
  PERFORM pg_advisory_xact_lock(hashtext('pr_number:' || t::text));
  SELECT coalesce(max(number), 0) + 1 INTO num FROM purchase_returns WHERE tenant_id = t;
  INSERT INTO purchase_returns (tenant_id, number, supplier_id, purchase_id, branch_id, total, refund_method, reason, user_id, idem_key)
  VALUES (t, num, (p->>'supplier_id')::uuid, (p->>'purchase_id')::uuid, br, 0, p->>'refund_method', btrim(p->>'reason'), app_user_id(), p->>'idempotency_key')
  RETURNING id INTO rid;
  FOR r IN SELECT (i->>'product_id')::uuid AS pid, (i->>'qty')::numeric AS q, (i->>'price')::bigint AS price, pd.buy_price, pd.track_stock
           FROM jsonb_array_elements(p->'items') i JOIN products pd ON pd.tenant_id = t AND pd.id = (i->>'product_id')::uuid LOOP
    IF r.q IS NULL OR r.q <= 0 THEN PERFORM app_error('invalid_qty'); END IF;
    pr := coalesce(r.price, (SELECT max(pi.buy_price) FROM purchase_items pi WHERE pi.tenant_id = t AND pi.purchase_id = (p->>'purchase_id')::uuid AND pi.product_id = r.pid), r.buy_price);
    ln := ln + 1;
    INSERT INTO purchase_return_items (tenant_id, return_id, line_no, product_id, qty, price, amount) VALUES (t, rid, ln, r.pid, r.q, pr, round(r.q * pr));
    tot := tot + round(r.q * pr);
    IF r.track_stock THEN
      -- Filial qoldig'idan ko'p qaytarib bo'lmaydi (stock_moves_apply triggeri tekshiradi)
      INSERT INTO stock_moves (tenant_id, product_id, kind, qty, ref_id, user_id, branch_id) VALUES (t, r.pid, 'taminotchiga', -r.q, rid, app_user_id(), br);
      UPDATE products SET stock = stock - r.q, updated_at = now() WHERE tenant_id = t AND id = r.pid;
      PERFORM emit('product.changed', jsonb_build_object('product_id', r.pid));
    END IF;
  END LOOP;
  IF ln <> jsonb_array_length(p->'items') THEN PERFORM app_error('product_not_found'); END IF;
  UPDATE purchase_returns SET total = tot WHERE tenant_id = t AND id = rid;
  PERFORM audit('purchase.return', 'purchase_return', rid, p - 'idempotency_key');
  RETURN jsonb_build_object('id', rid, 'number', num, 'total', tot, 'supplier_balance', supplier_balance((p->>'supplier_id')::uuid));
END $$;

-- Ta'minotchi qarzi: nasiya kirimlar − to'lovlar − qarzdan ayirilgan qaytarishlar
CREATE OR REPLACE FUNCTION supplier_balance(p_supplier uuid) RETURNS bigint
LANGUAGE sql STABLE AS $$
  SELECT coalesce((SELECT sum(total) FROM purchases WHERE tenant_id = app_tenant() AND supplier_id = p_supplier AND payment_type = 'nasiya'), 0)
       - coalesce((SELECT sum(amount) FROM supplier_payments WHERE tenant_id = app_tenant() AND supplier_id = p_supplier), 0)
       - coalesce((SELECT sum(total) FROM purchase_returns WHERE tenant_id = app_tenant() AND supplier_id = p_supplier AND refund_method = 'nasiya'), 0);
$$;

-- ---------------------------------------------------------------- qarzdorlik muddati (FIFO)

-- Mijozlar: har nasiya (va boshlang'ich qarz) qoldig'i, to'lovlar eng eskisini birinchi yopadi
CREATE FUNCTION ar_aging(p_today date) RETURNS TABLE (customer_id uuid, total bigint, d0_30 bigint, d31_60 bigint, d61_90 bigint, d90 bigint, overdue bigint, oldest date)
LANGUAGE sql STABLE AS $$
  WITH tz AS (SELECT timezone FROM tenants WHERE id = app_tenant()),
  deb AS (
    SELECT n.customer_id, local_day(n.created_at, tz.timezone) AS day, n.due_date, n.total::bigint AS amt,
           sum(n.total) OVER (PARTITION BY n.customer_id ORDER BY n.created_at, n.id) AS cum
    FROM nasiya_debits n, tz WHERE n.tenant_id = app_tenant() AND n.customer_id IS NOT NULL
  ),
  paid AS (SELECT customer_id, sum(amount)::bigint AS s FROM payments WHERE tenant_id = app_tenant() GROUP BY customer_id),
  rem AS (
    SELECT d.customer_id, d.day, d.due_date, greatest(0, least(d.amt, d.cum - coalesce(p.s, 0)))::bigint AS left_amt
    FROM deb d LEFT JOIN paid p ON p.customer_id = d.customer_id
  )
  SELECT customer_id, sum(left_amt)::bigint,
         sum(left_amt) FILTER (WHERE p_today - day <= 30)::bigint, sum(left_amt) FILTER (WHERE p_today - day BETWEEN 31 AND 60)::bigint,
         sum(left_amt) FILTER (WHERE p_today - day BETWEEN 61 AND 90)::bigint, sum(left_amt) FILTER (WHERE p_today - day > 90)::bigint,
         sum(left_amt) FILTER (WHERE due_date < p_today)::bigint, min(day) FILTER (WHERE left_amt > 0)
  FROM rem GROUP BY customer_id HAVING sum(left_amt) > 0
$$;

-- Ta'minotchilar: nasiya kirimlar; to'lovlar va qarzdan ayirilgan qaytarishlar eng eskisini yopadi
CREATE FUNCTION ap_aging(p_today date) RETURNS TABLE (supplier_id uuid, total bigint, d0_30 bigint, d31_60 bigint, d61_90 bigint, d90 bigint, overdue bigint, oldest date)
LANGUAGE sql STABLE AS $$
  WITH tz AS (SELECT timezone FROM tenants WHERE id = app_tenant()),
  deb AS (
    SELECT pu.supplier_id, local_day(pu.created_at, tz.timezone) AS day, pu.due_date, pu.total::bigint AS amt,
           sum(pu.total) OVER (PARTITION BY pu.supplier_id ORDER BY pu.created_at, pu.id) AS cum
    FROM purchases pu, tz WHERE pu.tenant_id = app_tenant() AND pu.payment_type = 'nasiya' AND pu.supplier_id IS NOT NULL
  ),
  paid AS (
    SELECT supplier_id, sum(s)::bigint AS s FROM (
      SELECT supplier_id, amount AS s FROM supplier_payments WHERE tenant_id = app_tenant()
      UNION ALL SELECT supplier_id, total FROM purchase_returns WHERE tenant_id = app_tenant() AND refund_method = 'nasiya') x
    GROUP BY supplier_id
  ),
  rem AS (
    SELECT d.supplier_id, d.day, d.due_date, greatest(0, least(d.amt, d.cum - coalesce(p.s, 0)))::bigint AS left_amt
    FROM deb d LEFT JOIN paid p ON p.supplier_id = d.supplier_id
  )
  SELECT supplier_id, sum(left_amt)::bigint,
         sum(left_amt) FILTER (WHERE p_today - day <= 30)::bigint, sum(left_amt) FILTER (WHERE p_today - day BETWEEN 31 AND 60)::bigint,
         sum(left_amt) FILTER (WHERE p_today - day BETWEEN 61 AND 90)::bigint, sum(left_amt) FILTER (WHERE p_today - day > 90)::bigint,
         sum(left_amt) FILTER (WHERE due_date < p_today)::bigint, min(day) FILTER (WHERE left_amt > 0)
  FROM rem GROUP BY supplier_id HAVING sum(left_amt) > 0
$$;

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
  FROM purchase_returns r JOIN tenants tn ON tn.id = r.tenant_id WHERE r.total > 0;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON inv_counts, inv_count_lines, purchase_returns, purchase_return_items TO app_user;
GRANT SELECT ON inv_counts, inv_count_lines, purchase_returns, purchase_return_items TO app_worker;
GRANT SELECT ON acc_auto_lines TO app_user;
GRANT EXECUTE ON FUNCTION inv_count_start(jsonb), inv_count_set(jsonb), inv_count_apply(uuid, boolean), inv_count_cancel(uuid),
  create_purchase_return(jsonb), supplier_balance(uuid), ar_aging(date), ap_aging(date) TO app_user;
