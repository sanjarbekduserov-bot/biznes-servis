-- 065: Suv — mijozdagi idish manfiy bo'lmaydi. Mijoz olganidan ko'p idish qaytara olmaydi (wd_bottles_too_many).
-- Dastur ishlatilgunicha mijozda turgan idish — wd_clients.bottles_start. Eski yozuvlarda manfiy bo'lib qolgani shu ustunga o'tkaziladi.

ALTER TABLE wd_clients ADD COLUMN bottles_start int NOT NULL DEFAULT 0 CHECK (bottles_start BETWEEN 0 AND 100000);

UPDATE wd_clients c SET bottles_start = x.over
FROM (SELECT tenant_id, client_id, sum(bottles_back - delivered)::int AS over FROM wd_orders WHERE status = 'done' GROUP BY tenant_id, client_id HAVING sum(bottles_back - delivered) > 0) x
WHERE x.tenant_id = c.tenant_id AND x.client_id = c.id;

CREATE OR REPLACE FUNCTION wd_bottles(p_client uuid) RETURNS bigint
LANGUAGE sql STABLE AS $$
  SELECT coalesce((SELECT bottles_start FROM wd_clients WHERE tenant_id = app_tenant() AND id = p_client), 0)
    + coalesce((SELECT sum(delivered - bottles_back) FROM wd_orders WHERE tenant_id = app_tenant() AND client_id = p_client AND status = 'done'), 0)::bigint
$$;

-- p: {id?, name, phone, address?, price?, interval_days?, bottles_start?, archived?}
CREATE OR REPLACE FUNCTION wd_client_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); cid uuid := (p->>'id')::uuid;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('water');
  IF cid IS NULL THEN
    INSERT INTO wd_clients (tenant_id, name, phone, address, price, interval_days, bottles_start)
    VALUES (t, btrim(p->>'name'), p->>'phone', coalesce(btrim(p->>'address'), ''), (p->>'price')::bigint, (p->>'interval_days')::smallint, coalesce((p->>'bottles_start')::int, 0)) RETURNING id INTO cid;
  ELSE
    UPDATE wd_clients SET name = coalesce(btrim(p->>'name'), name), phone = coalesce(p->>'phone', phone), address = coalesce(btrim(p->>'address'), address),
      price = CASE WHEN p ? 'price' THEN (p->>'price')::bigint ELSE price END, interval_days = CASE WHEN p ? 'interval_days' THEN (p->>'interval_days')::smallint ELSE interval_days END,
      bottles_start = coalesce((p->>'bottles_start')::int, bottles_start), archived = coalesce((p->>'archived')::boolean, archived) WHERE tenant_id = t AND id = cid;
    IF NOT FOUND THEN PERFORM app_error('wd_client_not_found'); END IF;
    IF wd_bottles(cid) < 0 THEN PERFORM app_error('wd_bottles_too_many'); END IF;
  END IF;
  RETURN jsonb_build_object('id', cid);
EXCEPTION WHEN unique_violation THEN
  PERFORM app_error('wd_client_exists');
END $$;

-- Yetkazildi: p: {id, delivered?, bottles_back?, cash?, payment_type?}. Qaytgan idish mijozdagidan (shu safar berilgani bilan) ko'p bo'lmaydi.
CREATE OR REPLACE FUNCTION wd_deliver(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); oid uuid := (p->>'id')::uuid; st text; cid uuid; q int; pr bigint; cur uuid; d int; back int := coalesce((p->>'bottles_back')::int, 0); cash bigint := coalesce((p->>'cash')::bigint, 0); amt bigint; pay text := coalesce(p->>'payment_type', 'naqd');
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('water');
  SELECT status, client_id, qty, price, courier_id INTO st, cid, q, pr, cur FROM wd_orders WHERE tenant_id = t AND id = oid FOR UPDATE;
  IF st IS NULL THEN PERFORM app_error('wd_order_not_found'); END IF;
  IF st = 'done' THEN RETURN jsonb_build_object('id', oid, 'status', 'done', 'replayed', true); END IF;
  IF st NOT IN ('new', 'way') THEN PERFORM app_error('invalid_status'); END IF;
  d := coalesce((p->>'delivered')::int, q);
  IF d < 1 OR d > 10000 OR back < 0 OR back > 10000 OR cash < 0 THEN PERFORM app_error('invalid_qty'); END IF;
  IF pay NOT IN ('naqd', 'karta', 'click_payme') THEN PERFORM app_error('invalid_payment_type'); END IF;
  IF back > wd_bottles(cid) + d THEN PERFORM app_error('wd_bottles_too_many'); END IF;
  amt := d * pr;
  UPDATE wd_orders SET status = 'done', delivered = d, bottles_back = back, amount = amt, done_at = now(), courier_id = coalesce(courier_id, app_user_id()) WHERE tenant_id = t AND id = oid;
  IF cash > 0 THEN
    INSERT INTO wd_payments (tenant_id, client_id, order_id, amount, payment_type, courier_id, user_id)
    VALUES (t, cid, oid, cash, pay, CASE WHEN pay = 'naqd' THEN coalesce(cur, app_user_id()) END, app_user_id());
  END IF;
  PERFORM audit('wd.deliver', 'wd_order', oid, jsonb_build_object('delivered', d, 'back', back, 'cash', cash));
  RETURN jsonb_build_object('id', oid, 'status', 'done', 'amount', amt, 'debt', wd_debt(cid), 'bottles', wd_bottles(cid));
END $$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT EXECUTE ON FUNCTION wd_bottles(uuid), wd_client_save(jsonb), wd_deliver(jsonb) TO app_user;
