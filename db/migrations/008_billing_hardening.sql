-- To'lov kodi bo'yicha mustaqil tekshiruv natijalari (3-bosqich):
-- 1) Bitta hisob Payme va Click orqali ikki marta to'lanmasin: PerformTransaction hisob holatini tekshiradi,
--    Click ochiq Payme tranzaksiyasi bor hisobni qabul qilmaydi.
-- 2) Hisob yaratishda ochiq Payme tranzaksiyasi bor hisob bekor qilinmasin (qulf + yangi snapshot).
-- 3) To'lov va super-admin funksiyalari alohida `app_system` roliga o'tkazildi (app_user — mijoz so'rovlari —
--    ularni chaqira olmaydi; SQL xatosi bo'lsa ham obunani o'zi uzaytira olmaydi).
-- 4) amount yo'q so'rov rad etiladi; 5) parallel CreateTransaction to'g'ri javob beradi;
-- 8) GetStatement Payme vaqti (time) bo'yicha.

CREATE OR REPLACE FUNCTION payme_rpc(p_method text, p jsonb) RETURNS jsonb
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
    IF p->>'amount' IS NULL OR NOT (p->>'amount') ~ '^\d{1,18}(\.0+)?$' OR (p->>'amount')::numeric <> inv.amount * 100 THEN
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
    IF p->>'amount' IS NULL OR NOT (p->>'amount') ~ '^\d{1,18}(\.0+)?$' OR (p->>'amount')::numeric <> inv.amount * 100 THEN
      RETURN payme_err(-31001, 'Summa noto''g''ri', 'Неверная сумма', 'Wrong amount');
    END IF;
    IF EXISTS (SELECT 1 FROM payme_transactions WHERE invoice_id = inv.id AND state = 1) THEN
      RETURN payme_err(-31051, 'Bu hisob bo''yicha boshqa to''lov kutilmoqda', 'Ожидается другая оплата', 'Another transaction is pending', 'invoice');
    END IF;
    BEGIN
      INSERT INTO payme_transactions (payme_id, tenant_id, invoice_id, amount, payme_time, state, create_time)
      VALUES (p->>'id', inv.tenant_id, inv.id, (p->>'amount')::numeric::bigint, coalesce((p->>'time')::bigint, now_ms), 1, now_ms)
      RETURNING * INTO tx;
    EXCEPTION WHEN unique_violation THEN
      -- Parallel so'rov: o'sha Payme ID bo'lsa — idempotent javob; boshqa ochiq tranzaksiya bo'lsa — rad
      SELECT * INTO tx FROM payme_transactions WHERE payme_id = p->>'id';
      IF tx.id IS NULL OR tx.state <> 1 THEN
        RETURN payme_err(-31051, 'Bu hisob bo''yicha boshqa to''lov kutilmoqda', 'Ожидается другая оплата', 'Another transaction is pending', 'invoice');
      END IF;
    END;
    RETURN jsonb_build_object('result', jsonb_build_object('create_time', tx.create_time, 'transaction', tx.id::text, 'state', tx.state));

  ELSIF p_method = 'PerformTransaction' THEN
    SELECT * INTO tx FROM payme_transactions WHERE payme_id = p->>'id' FOR UPDATE;
    IF tx.id IS NULL THEN RETURN payme_err(-31003, 'Tranzaksiya topilmadi', 'Транзакция не найдена', 'Transaction not found'); END IF;
    IF tx.state = 1 THEN
      IF now_ms - tx.create_time > timeout_ms THEN
        UPDATE payme_transactions SET state = -1, cancel_time = now_ms, reason = 4 WHERE id = tx.id;
        RETURN payme_err(-31008, 'Tranzaksiya muddati o''tdi', 'Время транзакции истекло', 'Transaction timed out');
      END IF;
      SELECT * INTO inv FROM billing_invoices WHERE id = tx.invoice_id FOR UPDATE;
      IF inv.status <> 'pending' THEN
        -- Hisob boshqa usul (Click) bilan to'langan yoki bekor: pul ikki marta olinmasin
        UPDATE payme_transactions SET state = -1, cancel_time = now_ms, reason = 5 WHERE id = tx.id;
        RETURN payme_err(-31008, 'Hisob allaqachon to''langan yoki bekor qilingan', 'Счёт уже оплачен или отменён', 'Invoice is not payable');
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
               'state', x.state, 'reason', x.reason) ORDER BY x.payme_time)
      FROM payme_transactions x JOIN billing_invoices i ON i.id = x.invoice_id
      WHERE x.payme_time BETWEEN coalesce((p->>'from')::numeric, 0) AND coalesce((p->>'to')::numeric, 0)), '[]'::jsonb)));
  END IF;

  RETURN payme_err(-32601, 'Metod topilmadi', 'Метод не найден', 'Method not found', p_method);
END $$;

CREATE OR REPLACE FUNCTION click_prepare(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE inv record; tx record; acc text := p->>'merchant_trans_id';
BEGIN
  IF acc IS NULL OR acc !~ '^\d{1,18}$' THEN RETURN jsonb_build_object('error', -5, 'error_note', 'Invoice not found'); END IF;
  SELECT * INTO inv FROM billing_invoices WHERE number = acc::bigint FOR UPDATE;
  IF inv.id IS NULL THEN RETURN jsonb_build_object('error', -5, 'error_note', 'Invoice not found'); END IF;
  IF inv.status = 'paid' THEN RETURN jsonb_build_object('error', -4, 'error_note', 'Already paid'); END IF;
  IF inv.status = 'cancelled' THEN RETURN jsonb_build_object('error', -9, 'error_note', 'Invoice cancelled'); END IF;
  IF abs((p->>'amount')::numeric - inv.amount) >= 0.01 THEN RETURN jsonb_build_object('error', -2, 'error_note', 'Incorrect amount'); END IF;
  IF EXISTS (SELECT 1 FROM payme_transactions WHERE invoice_id = inv.id AND state = 1) THEN
    RETURN jsonb_build_object('error', -9, 'error_note', 'Another payment is in progress');
  END IF;
  INSERT INTO click_transactions (click_trans_id, tenant_id, invoice_id, amount)
  VALUES ((p->>'click_trans_id')::bigint, inv.tenant_id, inv.id, (p->>'amount')::numeric)
  ON CONFLICT (click_trans_id) DO NOTHING;
  SELECT * INTO tx FROM click_transactions WHERE click_trans_id = (p->>'click_trans_id')::bigint;
  IF tx.invoice_id <> inv.id THEN RETURN jsonb_build_object('error', -8, 'error_note', 'Error in request'); END IF;
  RETURN jsonb_build_object('error', 0, 'error_note', 'Success', 'merchant_prepare_id', tx.prepare_id);
END $$;

CREATE OR REPLACE FUNCTION click_complete(p jsonb) RETURNS jsonb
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
  IF EXISTS (SELECT 1 FROM payme_transactions WHERE invoice_id = inv.id AND state = 1) THEN
    UPDATE click_transactions SET status = 'cancelled' WHERE click_trans_id = tx.click_trans_id;
    RETURN jsonb_build_object('error', -9, 'error_note', 'Another payment is in progress');
  END IF;
  PERFORM billing_apply_paid(inv.id, 'click');
  UPDATE click_transactions SET status = 'completed', completed_at = now() WHERE click_trans_id = tx.click_trans_id;
  RETURN jsonb_build_object('error', 0, 'error_note', 'Success', 'merchant_confirm_id', tx.prepare_id);
END $$;

CREATE OR REPLACE FUNCTION billing_create_invoice(p jsonb) RETURNS jsonb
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
  -- Avval qulf: parallel Payme CreateTransaction tugashini kutamiz, keyingi UPDATE yangi holatni ko'radi
  PERFORM 1 FROM billing_invoices WHERE tenant_id = t AND status = 'pending' FOR UPDATE;
  UPDATE billing_invoices SET status = 'cancelled' WHERE tenant_id = t AND status = 'pending'
    AND NOT EXISTS (SELECT 1 FROM payme_transactions x WHERE x.invoice_id = billing_invoices.id AND x.state = 1);
  INSERT INTO billing_invoices (tenant_id, id, plan, months, amount, user_id)
  VALUES (t, iid, p->>'plan', m, amt, app_user_id()) RETURNING number INTO num;
  PERFORM audit('billing.invoice', 'tenant', t, jsonb_build_object('invoice', num, 'plan', p->>'plan', 'months', m, 'amount', amt));
  RETURN jsonb_build_object('id', iid, 'number', num, 'plan', p->>'plan', 'months', m, 'amount', amt);
END $$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION payme_rpc(text, jsonb), click_prepare(jsonb), click_complete(jsonb),
  admin_list_tenants(), admin_update_tenant(uuid, jsonb), admin_create_tenant(jsonb) FROM app_user;
GRANT USAGE ON SCHEMA public TO app_system;
GRANT EXECUTE ON FUNCTION payme_rpc(text, jsonb), click_prepare(jsonb), click_complete(jsonb),
  admin_list_tenants(), admin_update_tenant(uuid, jsonb), admin_create_tenant(jsonb) TO app_system;
