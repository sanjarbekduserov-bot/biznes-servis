-- 3-bosqich: obuna va onlayn to'lov (TZ 2.0, 2.3 va 3.5): tariflar, to'lov hisoblari (invoice),
-- Payme (Merchant API) va Click (SHOP API) tranzaksiyalari, muddati o'tganda "faqat o'qish",
-- super-admin funksiyalari. Oylik ish kunlari sozlamasi.
--
-- To'lov tizimi so'rovlarida mijoz konteksti (JWT) yo'q, shuning uchun ular SECURITY DEFINER
-- funksiyalar orqali ishlaydi (login qidiruvlari kabi): imzo/kalit API'da tekshiriladi,
-- funksiya faqat hisob raqami bo'yicha bitta yozuvni o'zgartiradi.

-- ---------------------------------------------------------------- tariflar

-- Oylik narx, so'mda (TZ 2.3). Pro — kelishilgan holda, onlayn sotilmaydi.
CREATE FUNCTION plan_price(p_plan text) RETURNS bigint
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE p_plan WHEN 'start' THEN 150000 WHEN 'biznes' THEN 300000 END::bigint
$$;

-- ---------------------------------------------------------------- jadvallar

CREATE TABLE billing_invoices (
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  id         uuid NOT NULL DEFAULT uuid_v7(),
  number     bigint GENERATED ALWAYS AS IDENTITY (START WITH 100001) UNIQUE,   -- to'lov tizimidagi hisob raqami
  plan       text NOT NULL CHECK (plan IN ('start','biznes')),
  months     int NOT NULL CHECK (months BETWEEN 1 AND 12),
  amount     bigint NOT NULL CHECK (amount > 0),                              -- so'm
  status     text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','cancelled')),
  provider   text CHECK (provider IN ('payme','click','manual')),
  user_id    uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  paid_at    timestamptz,
  PRIMARY KEY (tenant_id, id)
);
CREATE INDEX billing_invoices_tenant ON billing_invoices (tenant_id, created_at DESC);

-- Payme tranzaksiyalari. Vaqtlar Payme talabiga ko'ra millisekundda (bigint).
-- state: 1 yaratildi, 2 bajarildi, -1 bajarilmasdan bekor, -2 bajarilgandan keyin bekor.
CREATE TABLE payme_transactions (
  id           uuid PRIMARY KEY DEFAULT uuid_v7(),  -- bizning ID ("transaction")
  payme_id     text NOT NULL UNIQUE,
  tenant_id    uuid NOT NULL,
  invoice_id   uuid NOT NULL,
  amount       bigint NOT NULL,                     -- tiyin
  payme_time   bigint NOT NULL,
  state        smallint NOT NULL CHECK (state IN (1, 2, -1, -2)),
  create_time  bigint NOT NULL,
  perform_time bigint NOT NULL DEFAULT 0,
  cancel_time  bigint NOT NULL DEFAULT 0,
  reason       int,
  FOREIGN KEY (tenant_id, invoice_id) REFERENCES billing_invoices (tenant_id, id)
);
CREATE INDEX payme_transactions_time ON payme_transactions (create_time);
-- Bitta hisobga bir vaqtda faqat bitta ochiq (state=1) tranzaksiya
CREATE UNIQUE INDEX payme_transactions_open ON payme_transactions (invoice_id) WHERE state = 1;

CREATE TABLE click_transactions (
  click_trans_id bigint PRIMARY KEY,
  prepare_id     bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  tenant_id      uuid NOT NULL,
  invoice_id     uuid NOT NULL,
  amount         numeric(14,2) NOT NULL,
  status         text NOT NULL DEFAULT 'prepared' CHECK (status IN ('prepared','completed','cancelled')),
  created_at     timestamptz NOT NULL DEFAULT now(),
  completed_at   timestamptz,
  FOREIGN KEY (tenant_id, invoice_id) REFERENCES billing_invoices (tenant_id, id)
);

ALTER TABLE billing_invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing_invoices FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON billing_invoices USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant());
-- Tranzaksiya jadvallari faqat DEFINER funksiyalar orqali (app_owner); boshqa rollar uchun siyosat yo'q = hech narsa ko'rinmaydi.
ALTER TABLE payme_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE payme_transactions FORCE ROW LEVEL SECURITY;
ALTER TABLE click_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE click_transactions FORCE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------- mijoz tomoni

-- To'lov hisobi yaratish (egasi). Obuna tugagan ("faqat o'qish") mijoz ham to'lay oladi.
-- p: {plan, months}. DEFINER: ochiq Payme tranzaksiyasini tekshirish kerak (u jadval app_user'ga yopiq);
-- mijoz faqat sessiya kontekstidan (ctx_require), har so'rovda aniq tenant_id filtri bilan.
CREATE FUNCTION billing_create_invoice(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  t uuid := ctx_require(); price bigint := plan_price(p->>'plan'); m int := coalesce((p->>'months')::int, 1);
  iid uuid := uuid_v7(); num bigint; amt bigint;
BEGIN
  IF price IS NULL THEN PERFORM app_error('plan_not_found'); END IF;
  IF m NOT BETWEEN 1 AND 12 THEN PERFORM app_error('validation'); END IF;
  -- Yillik (12 oy) — 2 oy chegirma
  amt := price * CASE WHEN m = 12 THEN 10 ELSE m END;
  -- Eski to'lanmagan hisoblar bekor (bitta ochiq hisob — chalkashlik bo'lmasin)
  UPDATE billing_invoices SET status = 'cancelled' WHERE tenant_id = t AND status = 'pending'
    AND NOT EXISTS (SELECT 1 FROM payme_transactions x WHERE x.invoice_id = billing_invoices.id AND x.state = 1);
  INSERT INTO billing_invoices (tenant_id, id, plan, months, amount, user_id)
  VALUES (t, iid, p->>'plan', m, amt, app_user_id()) RETURNING number INTO num;
  PERFORM audit('billing.invoice', 'tenant', t, jsonb_build_object('invoice', num, 'plan', p->>'plan', 'months', m, 'amount', amt));
  RETURN jsonb_build_object('id', iid, 'number', num, 'plan', p->>'plan', 'months', m, 'amount', amt);
END $$;

-- ---------------------------------------------------------------- to'langanda

-- Hisob to'landi: obuna uzaytiriladi (qolgan kunlar yo'qolmaydi), tarif o'rnatiladi, "faqat o'qish" olib tashlanadi.
-- Biznes tarifi — uchala modul. Faqat DEFINER funksiyalardan chaqiriladi.
CREATE FUNCTION billing_apply_paid(p_invoice uuid, p_provider text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE inv record; tz text; today date;
BEGIN
  SELECT * INTO inv FROM billing_invoices WHERE id = p_invoice FOR UPDATE;
  IF inv.status = 'paid' THEN RETURN; END IF;
  UPDATE billing_invoices SET status = 'paid', provider = p_provider, paid_at = now() WHERE id = p_invoice;
  SELECT timezone INTO tz FROM tenants WHERE id = inv.tenant_id;
  today := local_day(now(), tz);
  UPDATE tenants SET
    plan = inv.plan,
    subscription_until = greatest(coalesce(subscription_until, today), today) + make_interval(months => inv.months),
    status = CASE WHEN status = 'readonly' THEN 'active' ELSE status END,
    modules = CASE WHEN inv.plan = 'biznes' THEN ARRAY['shop','staff','crm'] ELSE modules END
  WHERE id = inv.tenant_id;
  INSERT INTO audit_log (tenant_id, user_id, action, entity, entity_id, data)
  VALUES (inv.tenant_id, NULL, 'billing.paid', 'tenant', inv.tenant_id,
          jsonb_build_object('invoice', inv.number, 'provider', p_provider, 'amount', inv.amount, 'months', inv.months));
  INSERT INTO outbox (tenant_id, topic, payload)
  VALUES (inv.tenant_id, 'billing.paid', jsonb_build_object('invoice', inv.number, 'plan', inv.plan, 'months', inv.months));
END $$;

-- ---------------------------------------------------------------- Payme Merchant API

CREATE FUNCTION payme_err(code int, uz text, ru text, en text, data text DEFAULT NULL) RETURNS jsonb
LANGUAGE sql IMMUTABLE AS $$
  SELECT jsonb_build_object('error', jsonb_strip_nulls(jsonb_build_object('code', code,
    'message', jsonb_build_object('uz', uz, 'ru', ru, 'en', en), 'data', data)))
$$;

CREATE FUNCTION payme_now() RETURNS bigint
LANGUAGE sql VOLATILE AS $$ SELECT floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint $$;

-- JSON-RPC: {"result": ...} yoki {"error": ...}. Avtorizatsiya API'da tekshiriladi.
-- Hisob: params.account.invoice = billing_invoices.number; summa tiyinda.
CREATE FUNCTION payme_rpc(p_method text, p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  inv  record;
  tx   record;
  now_ms bigint := payme_now();
  timeout_ms constant bigint := 43200000;   -- 12 soat
  acc  text;
BEGIN
  IF p_method IN ('CheckPerformTransaction', 'CreateTransaction') THEN
    acc := p->'account'->>'invoice';
    IF acc IS NULL OR acc !~ '^\d{1,18}$' THEN
      RETURN payme_err(-31050, 'Hisob topilmadi', 'Счёт не найден', 'Invoice not found', 'invoice');
    END IF;
  END IF;

  IF p_method = 'CheckPerformTransaction' THEN
    SELECT * INTO inv FROM billing_invoices WHERE number = acc::bigint;
    IF inv.id IS NULL THEN RETURN payme_err(-31050, 'Hisob topilmadi', 'Счёт не найден', 'Invoice not found', 'invoice'); END IF;
    IF inv.status <> 'pending' THEN
      RETURN payme_err(-31051, 'Hisob to''langan yoki bekor qilingan', 'Счёт оплачен или отменён', 'Invoice is not payable', 'invoice');
    END IF;
    IF NOT (p->>'amount') ~ '^\d{1,18}(\.0+)?$' OR (p->>'amount')::numeric <> inv.amount * 100 THEN
      RETURN payme_err(-31001, 'Summa noto''g''ri', 'Неверная сумма', 'Wrong amount');
    END IF;
    RETURN jsonb_build_object('result', jsonb_build_object('allow', true));

  ELSIF p_method = 'CreateTransaction' THEN
    SELECT * INTO tx FROM payme_transactions WHERE payme_id = p->>'id' FOR UPDATE;
    IF tx.id IS NOT NULL THEN
      IF tx.state <> 1 THEN
        RETURN payme_err(-31008, 'Amalni bajarib bo''lmaydi', 'Невозможно выполнить операцию', 'Unable to complete operation');
      END IF;
      IF now_ms - tx.create_time > timeout_ms THEN
        UPDATE payme_transactions SET state = -1, cancel_time = now_ms, reason = 4 WHERE id = tx.id;
        RETURN payme_err(-31008, 'Tranzaksiya muddati o''tdi', 'Время транзакции истекло', 'Transaction timed out');
      END IF;
      RETURN jsonb_build_object('result', jsonb_build_object('create_time', tx.create_time, 'transaction', tx.id::text, 'state', tx.state));
    END IF;
    SELECT * INTO inv FROM billing_invoices WHERE number = acc::bigint FOR UPDATE;
    IF inv.id IS NULL THEN RETURN payme_err(-31050, 'Hisob topilmadi', 'Счёт не найден', 'Invoice not found', 'invoice'); END IF;
    IF inv.status <> 'pending' THEN
      RETURN payme_err(-31051, 'Hisob to''langan yoki bekor qilingan', 'Счёт оплачен или отменён', 'Invoice is not payable', 'invoice');
    END IF;
    IF NOT (p->>'amount') ~ '^\d{1,18}(\.0+)?$' OR (p->>'amount')::numeric <> inv.amount * 100 THEN
      RETURN payme_err(-31001, 'Summa noto''g''ri', 'Неверная сумма', 'Wrong amount');
    END IF;
    IF EXISTS (SELECT 1 FROM payme_transactions WHERE invoice_id = inv.id AND state = 1) THEN
      RETURN payme_err(-31051, 'Bu hisob bo''yicha boshqa to''lov kutilmoqda', 'Ожидается другая оплата', 'Another transaction is pending', 'invoice');
    END IF;
    INSERT INTO payme_transactions (payme_id, tenant_id, invoice_id, amount, payme_time, state, create_time)
    VALUES (p->>'id', inv.tenant_id, inv.id, (p->>'amount')::numeric::bigint, coalesce((p->>'time')::bigint, now_ms), 1, now_ms)
    RETURNING * INTO tx;
    RETURN jsonb_build_object('result', jsonb_build_object('create_time', tx.create_time, 'transaction', tx.id::text, 'state', 1));

  ELSIF p_method = 'PerformTransaction' THEN
    SELECT * INTO tx FROM payme_transactions WHERE payme_id = p->>'id' FOR UPDATE;
    IF tx.id IS NULL THEN RETURN payme_err(-31003, 'Tranzaksiya topilmadi', 'Транзакция не найдена', 'Transaction not found'); END IF;
    IF tx.state = 1 THEN
      IF now_ms - tx.create_time > timeout_ms THEN
        UPDATE payme_transactions SET state = -1, cancel_time = now_ms, reason = 4 WHERE id = tx.id;
        RETURN payme_err(-31008, 'Tranzaksiya muddati o''tdi', 'Время транзакции истекло', 'Transaction timed out');
      END IF;
      PERFORM billing_apply_paid(tx.invoice_id, 'payme');
      UPDATE payme_transactions SET state = 2, perform_time = now_ms WHERE id = tx.id RETURNING * INTO tx;
    ELSIF tx.state <> 2 THEN
      RETURN payme_err(-31008, 'Amalni bajarib bo''lmaydi', 'Невозможно выполнить операцию', 'Unable to complete operation');
    END IF;
    RETURN jsonb_build_object('result', jsonb_build_object('transaction', tx.id::text, 'perform_time', tx.perform_time, 'state', tx.state));

  ELSIF p_method = 'CancelTransaction' THEN
    SELECT * INTO tx FROM payme_transactions WHERE payme_id = p->>'id' FOR UPDATE;
    IF tx.id IS NULL THEN RETURN payme_err(-31003, 'Tranzaksiya topilmadi', 'Транзакция не найдена', 'Transaction not found'); END IF;
    IF tx.state = 1 THEN
      UPDATE payme_transactions SET state = -1, cancel_time = now_ms, reason = (p->>'reason')::int WHERE id = tx.id RETURNING * INTO tx;
    ELSIF tx.state = 2 THEN
      -- Obuna allaqachon berilgan: qaytarish faqat qo'lda (super-admin orqali)
      RETURN payme_err(-31007, 'Xizmat ko''rsatilgan, bekor qilib bo''lmaydi', 'Услуга оказана, отмена невозможна', 'Service already provided');
    END IF;
    RETURN jsonb_build_object('result', jsonb_build_object('transaction', tx.id::text, 'cancel_time', tx.cancel_time, 'state', tx.state));

  ELSIF p_method = 'CheckTransaction' THEN
    SELECT * INTO tx FROM payme_transactions WHERE payme_id = p->>'id';
    IF tx.id IS NULL THEN RETURN payme_err(-31003, 'Tranzaksiya topilmadi', 'Транзакция не найдена', 'Transaction not found'); END IF;
    RETURN jsonb_build_object('result', jsonb_build_object('create_time', tx.create_time, 'perform_time', tx.perform_time,
      'cancel_time', tx.cancel_time, 'transaction', tx.id::text, 'state', tx.state, 'reason', tx.reason));

  ELSIF p_method = 'GetStatement' THEN
    RETURN jsonb_build_object('result', jsonb_build_object('transactions', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', x.payme_id, 'time', x.payme_time, 'amount', x.amount,
               'account', jsonb_build_object('invoice', i.number::text), 'create_time', x.create_time,
               'perform_time', x.perform_time, 'cancel_time', x.cancel_time, 'transaction', x.id::text,
               'state', x.state, 'reason', x.reason) ORDER BY x.create_time)
      FROM payme_transactions x JOIN billing_invoices i ON i.id = x.invoice_id
      WHERE x.create_time BETWEEN coalesce((p->>'from')::numeric, 0) AND coalesce((p->>'to')::numeric, 0)), '[]'::jsonb)));
  END IF;

  RETURN payme_err(-32601, 'Metod topilmadi', 'Метод не найден', 'Method not found', p_method);
END $$;

-- ---------------------------------------------------------------- Click SHOP API

-- Imzo (sign_string) API'da tekshiriladi. Javob: {error, error_note, merchant_prepare_id | merchant_confirm_id}.
-- Xato kodlari Click hujjatiga ko'ra: -2 summa, -4 allaqachon to'langan, -5 hisob topilmadi,
-- -6 tranzaksiya topilmadi, -9 bekor qilingan.
CREATE FUNCTION click_prepare(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE inv record; tx record; acc text := p->>'merchant_trans_id';
BEGIN
  IF acc IS NULL OR acc !~ '^\d{1,18}$' THEN RETURN jsonb_build_object('error', -5, 'error_note', 'Invoice not found'); END IF;
  SELECT * INTO inv FROM billing_invoices WHERE number = acc::bigint FOR UPDATE;
  IF inv.id IS NULL THEN RETURN jsonb_build_object('error', -5, 'error_note', 'Invoice not found'); END IF;
  IF inv.status = 'paid' THEN RETURN jsonb_build_object('error', -4, 'error_note', 'Already paid'); END IF;
  IF inv.status = 'cancelled' THEN RETURN jsonb_build_object('error', -9, 'error_note', 'Invoice cancelled'); END IF;
  IF abs((p->>'amount')::numeric - inv.amount) >= 0.01 THEN RETURN jsonb_build_object('error', -2, 'error_note', 'Incorrect amount'); END IF;
  INSERT INTO click_transactions (click_trans_id, tenant_id, invoice_id, amount)
  VALUES ((p->>'click_trans_id')::bigint, inv.tenant_id, inv.id, (p->>'amount')::numeric)
  ON CONFLICT (click_trans_id) DO NOTHING;
  SELECT * INTO tx FROM click_transactions WHERE click_trans_id = (p->>'click_trans_id')::bigint;
  IF tx.invoice_id <> inv.id THEN RETURN jsonb_build_object('error', -8, 'error_note', 'Error in request'); END IF;
  RETURN jsonb_build_object('error', 0, 'error_note', 'Success', 'merchant_prepare_id', tx.prepare_id);
END $$;

CREATE FUNCTION click_complete(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE inv record; tx record;
BEGIN
  SELECT * INTO tx FROM click_transactions
   WHERE click_trans_id = (p->>'click_trans_id')::bigint AND prepare_id = (p->>'merchant_prepare_id')::bigint FOR UPDATE;
  IF tx.click_trans_id IS NULL THEN RETURN jsonb_build_object('error', -6, 'error_note', 'Transaction not found'); END IF;
  SELECT * INTO inv FROM billing_invoices WHERE id = tx.invoice_id FOR UPDATE;
  IF inv.number::text IS DISTINCT FROM p->>'merchant_trans_id' THEN RETURN jsonb_build_object('error', -5, 'error_note', 'Invoice not found'); END IF;
  IF tx.status = 'completed' THEN
    RETURN jsonb_build_object('error', -4, 'error_note', 'Already paid', 'merchant_confirm_id', tx.prepare_id);
  END IF;
  IF tx.status = 'cancelled' THEN RETURN jsonb_build_object('error', -9, 'error_note', 'Transaction cancelled'); END IF;
  -- Click to'lov amalga oshmaganini bildirsa (error < 0) — bekor qilamiz
  IF coalesce((p->>'error')::int, 0) < 0 THEN
    UPDATE click_transactions SET status = 'cancelled' WHERE click_trans_id = tx.click_trans_id;
    RETURN jsonb_build_object('error', -9, 'error_note', 'Transaction cancelled');
  END IF;
  IF abs((p->>'amount')::numeric - inv.amount) >= 0.01 THEN RETURN jsonb_build_object('error', -2, 'error_note', 'Incorrect amount'); END IF;
  IF inv.status = 'paid' THEN RETURN jsonb_build_object('error', -4, 'error_note', 'Already paid'); END IF;
  IF inv.status = 'cancelled' THEN RETURN jsonb_build_object('error', -9, 'error_note', 'Invoice cancelled'); END IF;
  PERFORM billing_apply_paid(inv.id, 'click');
  UPDATE click_transactions SET status = 'completed', completed_at = now() WHERE click_trans_id = tx.click_trans_id;
  RETURN jsonb_build_object('error', 0, 'error_note', 'Success', 'merchant_confirm_id', tx.prepare_id);
END $$;

-- ---------------------------------------------------------------- muddati o'tgan obuna

-- Worker har kuni: obuna tugaganiga 7 kundan oshgan faol mijozlar — "faqat o'qish" (TZ 2.3).
-- Ma'lumot o'chirilmaydi. subscription_until bo'sh (cheksiz) mijozlarga tegilmaydi.
CREATE FUNCTION billing_expire() RETURNS int
LANGUAGE plpgsql AS $$
DECLARE n int;
BEGIN
  WITH x AS (
    UPDATE tenants SET status = 'readonly'
    WHERE status = 'active' AND subscription_until IS NOT NULL
      AND subscription_until + 7 < local_day(now(), timezone)
    RETURNING id
  ), a AS (
    INSERT INTO audit_log (tenant_id, user_id, action, entity, entity_id, data)
    SELECT id, NULL, 'billing.expired', 'tenant', id, '{}'::jsonb FROM x
  )
  SELECT count(*) INTO n FROM x;
  RETURN n;
END $$;

-- Ogohlantirish: obuna tugashiga 3 kun qolgan yoki tugagan (7 kunlik imtiyoz davrida) mijozlar.
CREATE FUNCTION billing_due_warnings() RETURNS TABLE (tenant_id uuid, days_left int, chat_ids bigint[])
LANGUAGE sql STABLE AS $$
  SELECT t.id, (t.subscription_until - local_day(now(), t.timezone))::int,
         array_agg(c.chat_id)
  FROM tenants t JOIN telegram_chats c ON c.tenant_id = t.id
  WHERE t.status = 'active' AND t.subscription_until IS NOT NULL
    AND t.subscription_until - local_day(now(), t.timezone) BETWEEN -7 AND 3
  GROUP BY t.id, t.subscription_until, t.timezone
$$;

-- ---------------------------------------------------------------- super-admin

CREATE FUNCTION admin_list_tenants() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', t.id, 'slug', t.slug, 'name', t.name, 'plan', t.plan, 'status', t.status, 'modules', t.modules,
    'subscription_until', t.subscription_until, 'created_at', t.created_at,
    'users', (SELECT count(*) FROM users u WHERE u.tenant_id = t.id AND u.status = 'active'),
    'last_sale_at', (SELECT max(created_at) FROM sales s WHERE s.tenant_id = t.id),
    'paid_total', (SELECT coalesce(sum(amount), 0) FROM billing_invoices i WHERE i.tenant_id = t.id AND i.status = 'paid')
  ) ORDER BY t.created_at DESC), '[]'::jsonb)
  FROM tenants t
$$;

-- p: {plan?, status?, modules?, subscription_until?, months_paid_manually?}
CREATE FUNCTION admin_update_tenant(p_id uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE r record;
BEGIN
  UPDATE tenants SET
    plan    = coalesce(p->>'plan', plan),
    status  = coalesce(p->>'status', status),
    modules = CASE WHEN p ? 'modules' THEN ARRAY(SELECT jsonb_array_elements_text(p->'modules')) ELSE modules END,
    subscription_until = CASE WHEN p ? 'subscription_until' THEN (p->>'subscription_until')::date ELSE subscription_until END
  WHERE id = p_id RETURNING * INTO r;
  IF r.id IS NULL THEN PERFORM app_error('tenant_not_found'); END IF;
  INSERT INTO audit_log (tenant_id, user_id, action, entity, entity_id, data)
  VALUES (p_id, NULL, 'admin.tenant.update', 'tenant', p_id, p);
  RETURN jsonb_build_object('id', r.id, 'plan', r.plan, 'status', r.status, 'modules', r.modules,
                            'subscription_until', r.subscription_until);
END $$;

-- ---------------------------------------------------------------- sozlamalar: oylik ish kunlari

CREATE OR REPLACE FUNCTION update_tenant_settings(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  t   uuid := ctx_require();
  s   jsonb;
  k   text;
  v   int;
BEGIN
  PERFORM tenant_writable();
  SELECT settings INTO s FROM tenants WHERE id = t FOR UPDATE;
  FOREACH k IN ARRAY ARRAY['nasiya_days','payable_days','report_hour','reminder_hour','work_days'] LOOP
    IF p ? k THEN
      v := (p->>k)::int;
      IF (k IN ('nasiya_days','payable_days') AND (v < 0 OR v > 365))
         OR (k LIKE '%_hour' AND (v < 0 OR v > 23))
         OR (k = 'work_days' AND (v < 1 OR v > 31)) THEN
        PERFORM app_error('invalid_setting', jsonb_build_object('key', k));
      END IF;
      s := jsonb_set(s, ARRAY[k], to_jsonb(v));
    END IF;
  END LOOP;
  IF p ? 'timezone' AND NOT EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = p->>'timezone') THEN
    PERFORM app_error('invalid_setting', jsonb_build_object('key', 'timezone'));
  END IF;
  UPDATE tenants SET settings = s,
         name = coalesce(nullif(btrim(p->>'name'), ''), name),
         timezone = coalesce(p->>'timezone', timezone)
  WHERE id = t;
  PERFORM audit('tenant.settings', 'tenant', t, p);
  RETURN (SELECT jsonb_build_object('name', name, 'timezone', timezone, 'settings', settings) FROM tenants WHERE id = t);
END $$;

-- ---------------------------------------------------------------- huquqlar

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;

GRANT SELECT ON billing_invoices TO app_user;
GRANT SELECT, UPDATE (status) ON tenants TO app_worker;
GRANT INSERT ON audit_log TO app_worker;
GRANT EXECUTE ON FUNCTION plan_price(text), billing_create_invoice(jsonb), update_tenant_settings(jsonb),
  payme_rpc(text, jsonb), click_prepare(jsonb), click_complete(jsonb),
  admin_list_tenants(), admin_update_tenant(uuid, jsonb) TO app_user;
GRANT EXECUTE ON FUNCTION billing_expire(), billing_due_warnings() TO app_worker;
