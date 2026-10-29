-- 002_functions.sql — biznes mantiqi tranzaksiya ichida, baza funksiyalarida.
-- Nega bazada: qoldiqni qulflash, sotuv, qoldiq harakati, audit va outbox bitta
-- tranzaksiyada bo'lishi shart (TZ 3.3). Funksiyalar SECURITY INVOKER — ya'ni
-- chaqiruvchi (app_user) huquqi va RLS bilan ishlaydi; boshqa mijoz qatoriga tegolmaydi.
-- Faqat kirish (login) qidiruvlari SECURITY DEFINER: ular tenant hali noma'lum paytda ishlaydi.

-- ---------------------------------------------------------------- yordamchilar

CREATE FUNCTION ctx_require() RETURNS uuid
LANGUAGE plpgsql STABLE AS $$
DECLARE t uuid := app_tenant();
BEGIN
  IF t IS NULL OR app_user_id() IS NULL THEN PERFORM app_error('no_context'); END IF;
  RETURN t;
END $$;

-- Mijoz yozish huquqiga egami (obuna tugasa — faqat o'qish, TZ 2.3).
CREATE FUNCTION tenant_writable() RETURNS text
LANGUAGE plpgsql STABLE AS $$
DECLARE s text; tz text;
BEGIN
  SELECT status, timezone INTO s, tz FROM tenants WHERE id = app_tenant();
  IF s IS NULL THEN PERFORM app_error('tenant_not_found'); END IF;
  IF s <> 'active' THEN PERFORM app_error('tenant_readonly', jsonb_build_object('status', s)); END IF;
  RETURN tz;
END $$;

-- Idempotency: birinchi chaqiruv kalitni band qiladi (NULL qaytaradi),
-- takroriy chaqiruv saqlangan javobni qaytaradi. Parallel bir xil kalit: ikkinchisi
-- birinchisining commit'ini kutadi, keyin saqlangan javobni oladi.
CREATE FUNCTION idem_begin(k text, payload jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE h text := md5(payload::text); r record;
BEGIN
  IF k IS NULL THEN RETURN NULL; END IF;
  INSERT INTO idempotency_keys (tenant_id, key, user_id, request_hash)
  VALUES (app_tenant(), k, app_user_id(), h)
  ON CONFLICT DO NOTHING;
  IF FOUND THEN RETURN NULL; END IF;
  SELECT request_hash, response INTO r FROM idempotency_keys WHERE tenant_id = app_tenant() AND key = k;
  IF r.request_hash <> h THEN PERFORM app_error('idempotency_mismatch'); END IF;
  RETURN coalesce(r.response, '{}'::jsonb) || '{"replayed": true}'::jsonb;
END $$;

CREATE FUNCTION idem_finish(k text, result jsonb) RETURNS void
LANGUAGE sql AS $$
  UPDATE idempotency_keys SET response = result WHERE tenant_id = app_tenant() AND key = k AND k IS NOT NULL;
$$;

CREATE FUNCTION audit(p_action text, p_entity text, p_entity_id uuid, p_data jsonb) RETURNS void
LANGUAGE sql AS $$
  INSERT INTO audit_log (tenant_id, user_id, action, entity, entity_id, data)
  VALUES (app_tenant(), app_user_id(), p_action, p_entity, p_entity_id, coalesce(p_data, '{}'::jsonb));
$$;

CREATE FUNCTION emit(p_topic text, p_payload jsonb) RETURNS void
LANGUAGE sql AS $$
  INSERT INTO outbox (tenant_id, topic, payload) VALUES (app_tenant(), p_topic, p_payload);
$$;

CREATE FUNCTION local_day(ts timestamptz, tz text) RETURNS date
LANGUAGE sql IMMUTABLE AS $$ SELECT (ts AT TIME ZONE tz)::date $$;

-- Mijoz qarzi: nasiya savdolar (bekor qilinmagan) minus to'lovlar.
CREATE FUNCTION customer_balance(p_customer uuid) RETURNS bigint
LANGUAGE sql STABLE AS $$
  SELECT coalesce((SELECT sum(total) FROM sales
                   WHERE tenant_id = app_tenant() AND customer_id = p_customer
                     AND payment_type = 'nasiya' AND status = 'done'), 0)
       - coalesce((SELECT sum(amount) FROM payments
                   WHERE tenant_id = app_tenant() AND customer_id = p_customer), 0);
$$;

-- Nasiya uchun mijozni topish yoki yaratish: {id} yoki {name, phone}.
CREATE FUNCTION resolve_customer(c jsonb) RETURNS uuid
LANGUAGE plpgsql AS $$
DECLARE cid uuid; nm text; ph text;
BEGIN
  IF c IS NULL OR c = 'null'::jsonb THEN RETURN NULL; END IF;
  IF c ? 'id' THEN
    SELECT id INTO cid FROM customers WHERE tenant_id = app_tenant() AND id = (c->>'id')::uuid;
    IF cid IS NULL THEN PERFORM app_error('customer_not_found'); END IF;
    RETURN cid;
  END IF;
  nm := btrim(c->>'name');
  ph := nullif(btrim(c->>'phone'), '');
  IF nm IS NULL OR nm = '' THEN PERFORM app_error('customer_name_required'); END IF;
  IF ph IS NOT NULL THEN
    INSERT INTO customers (tenant_id, name, phone) VALUES (app_tenant(), nm, ph)
    ON CONFLICT (tenant_id, phone) WHERE phone IS NOT NULL DO UPDATE SET name = EXCLUDED.name
    RETURNING id INTO cid;
  ELSE
    INSERT INTO customers (tenant_id, name) VALUES (app_tenant(), nm) RETURNING id INTO cid;
  END IF;
  RETURN cid;
END $$;

-- ---------------------------------------------------------------- tovar

-- p: {code, name, category?, unit?, buy_price?, sell_price, min_stock?, initial_stock?, barcodes?: [..]}
CREATE FUNCTION create_product(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  t uuid := ctx_require();
  pid uuid := uuid_v7();
  init numeric := coalesce((p->>'initial_stock')::numeric, 0);
  bc text;
BEGIN
  PERFORM tenant_writable();
  IF init < 0 THEN PERFORM app_error('invalid_qty'); END IF;
  BEGIN
    INSERT INTO products (tenant_id, id, code, name, category, unit, buy_price, sell_price, min_stock, stock)
    VALUES (t, pid, btrim(p->>'code'), btrim(p->>'name'), coalesce(p->>'category', ''),
            coalesce(p->>'unit', 'dona'), coalesce((p->>'buy_price')::bigint, 0),
            (p->>'sell_price')::bigint, coalesce((p->>'min_stock')::numeric, 0), init);
  EXCEPTION WHEN unique_violation THEN
    PERFORM app_error('product_code_taken', jsonb_build_object('code', p->>'code'));
  END;
  IF init > 0 THEN
    INSERT INTO stock_moves (tenant_id, product_id, kind, qty, user_id)
    VALUES (t, pid, 'boshlangich', init, app_user_id());
  END IF;
  FOR bc IN SELECT jsonb_array_elements_text(coalesce(p->'barcodes', '[]'::jsonb)) LOOP
    BEGIN
      INSERT INTO barcodes (tenant_id, code, product_id) VALUES (t, bc, pid);
    EXCEPTION WHEN unique_violation THEN
      PERFORM app_error('barcode_taken', jsonb_build_object('barcode', bc));
    END;
  END LOOP;
  PERFORM audit('product.create', 'product', pid, p);
  PERFORM emit('product.changed', jsonb_build_object('product_id', pid));
  RETURN jsonb_build_object('id', pid);
END $$;

-- ---------------------------------------------------------------- sotuv

-- p: {idempotency_key?, payment_type, items: [{product_id, qty}], customer?: {id}|{name, phone},
--     due_date?, offline_created_at?}
-- Narx — tovarning joriy sotuv narxi (kassir narxni o'zgartira olmaydi).
CREATE FUNCTION create_sale(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  t     uuid := ctx_require();
  tz    text;
  k     text := p->>'idempotency_key';
  prev  jsonb;
  pay   text := p->>'payment_type';
  n     int;
  cust  uuid;
  due   date;
  off   timestamptz;
  sid   uuid := uuid_v7();
  tot   bigint := 0;
  cst   bigint := 0;
  line  int := 0;
  r     record;
  bad   jsonb;
  res   jsonb;
  req   jsonb;
BEGIN
  tz := tenant_writable();
  prev := idem_begin(k, p - 'idempotency_key');
  IF prev IS NOT NULL THEN RETURN prev; END IF;

  IF pay IS NULL OR pay NOT IN ('naqd','karta','click_payme','nasiya') THEN
    PERFORM app_error('invalid_payment_type');
  END IF;
  IF jsonb_typeof(p->'items') <> 'array' THEN PERFORM app_error('items_required'); END IF;
  n := jsonb_array_length(p->'items');
  IF n = 0 OR n > 200 THEN PERFORM app_error('items_count', jsonb_build_object('max', 200)); END IF;

  -- So'rovdagi qatorlar (bir xil tovar bir necha marta kelsa — qo'shiladi).
  -- Vaqtinchalik jadval o'rniga jsonb: katta yuklamada katalog shishmaydi.
  SELECT jsonb_agg(jsonb_build_object('pid', pid, 'q', q, 'ord', ord)) INTO req
  FROM (SELECT (e->>'product_id')::uuid AS pid, sum((e->>'qty')::numeric) AS q, min(o)::int AS ord
        FROM jsonb_array_elements(p->'items') WITH ORDINALITY AS x(e, o)
        GROUP BY 1) g;

  IF EXISTS (SELECT 1 FROM jsonb_to_recordset(req) AS _req(pid uuid, q numeric, ord int)
             WHERE pid IS NULL OR q IS NULL OR q <= 0 OR q > 1000000) THEN
    PERFORM app_error('invalid_qty');
  END IF;

  -- Qulf: tovar qatorlari ID tartibida (deadlock bo'lmasligi uchun).
  PERFORM 1 FROM products
  WHERE tenant_id = t AND id IN (SELECT pid FROM jsonb_to_recordset(req) AS _req(pid uuid, q numeric, ord int))
  ORDER BY id FOR UPDATE;

  SELECT jsonb_agg(_req.pid) INTO bad
  FROM jsonb_to_recordset(req) AS _req(pid uuid, q numeric, ord int) LEFT JOIN products pr ON pr.tenant_id = t AND pr.id = _req.pid
  WHERE pr.id IS NULL OR pr.archived;
  IF bad IS NOT NULL THEN PERFORM app_error('product_not_found', jsonb_build_object('product_ids', bad)); END IF;

  SELECT jsonb_agg(jsonb_build_object('product_id', pr.id, 'name', pr.name, 'stock', pr.stock, 'requested', _req.q))
  INTO bad
  FROM jsonb_to_recordset(req) AS _req(pid uuid, q numeric, ord int) JOIN products pr ON pr.tenant_id = t AND pr.id = _req.pid
  WHERE pr.stock < _req.q;
  IF bad IS NOT NULL THEN PERFORM app_error('insufficient_stock', jsonb_build_object('items', bad)); END IF;

  SELECT coalesce(sum(round(_req.q * pr.sell_price)), 0)::bigint,
         coalesce(sum(round(_req.q * pr.buy_price)), 0)::bigint
  INTO tot, cst
  FROM jsonb_to_recordset(req) AS _req(pid uuid, q numeric, ord int) JOIN products pr ON pr.tenant_id = t AND pr.id = _req.pid;

  cust := resolve_customer(p->'customer');
  IF pay = 'nasiya' THEN
    IF cust IS NULL THEN PERFORM app_error('customer_required'); END IF;
    due := coalesce((p->>'due_date')::date, local_day(now(), tz) + 7);
  END IF;

  off := (p->>'offline_created_at')::timestamptz;
  IF off IS NOT NULL AND (off > now() + interval '5 minutes' OR off < now() - interval '7 days') THEN
    off := NULL;
  END IF;

  INSERT INTO sales (tenant_id, id, offline_created_at, cashier_id, payment_type, customer_id,
                     due_date, total, cost, profit)
  VALUES (t, sid, off, app_user_id(), pay, cust, due, tot, cst, tot - cst);

  FOR r IN
    SELECT _req.pid, _req.q, pr.sell_price, pr.buy_price
    FROM jsonb_to_recordset(req) AS _req(pid uuid, q numeric, ord int) JOIN products pr ON pr.tenant_id = t AND pr.id = _req.pid
    ORDER BY _req.ord
  LOOP
    line := line + 1;
    INSERT INTO sale_items (tenant_id, sale_id, line_no, product_id, qty, price, amount, cost)
    VALUES (t, sid, line, r.pid, r.q, r.sell_price,
            round(r.q * r.sell_price)::bigint, round(r.q * r.buy_price)::bigint);
    INSERT INTO stock_moves (tenant_id, product_id, kind, qty, ref_id, user_id)
    VALUES (t, r.pid, 'sotuv', -r.q, sid, app_user_id());
    UPDATE products SET stock = stock - r.q, updated_at = now()
    WHERE tenant_id = t AND id = r.pid;
  END LOOP;

  res := jsonb_build_object(
    'id', sid, 'total', tot, 'profit', tot - cst, 'payment_type', pay,
    'customer_id', cust, 'due_date', due, 'created_at', now());

  PERFORM audit('sale.create', 'sale', sid,
    jsonb_build_object('total', tot, 'payment_type', pay, 'lines', line, 'customer_id', cust));
  PERFORM emit('sale.created', jsonb_build_object(
    'sale_id', sid, 'day', local_day(now(), tz), 'total', tot, 'profit', tot - cst, 'payment_type', pay));
  PERFORM idem_finish(k, res);
  RETURN res;
END $$;

-- Bekor qilish: tovar omborga qaytadi, savdo o'chirilmaydi — "cancelled" belgisi (TZ 6.1).
CREATE FUNCTION cancel_sale(p_sale uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  t  uuid := ctx_require();
  tz text;
  s  record;
  r  record;
BEGIN
  tz := tenant_writable();
  IF coalesce(btrim(p_reason), '') = '' THEN PERFORM app_error('reason_required'); END IF;
  SELECT * INTO s FROM sales WHERE tenant_id = t AND id = p_sale FOR UPDATE;
  IF NOT FOUND THEN PERFORM app_error('sale_not_found'); END IF;
  IF s.status = 'cancelled' THEN PERFORM app_error('sale_already_cancelled'); END IF;

  PERFORM 1 FROM products
  WHERE tenant_id = t AND id IN (SELECT product_id FROM sale_items WHERE tenant_id = t AND sale_id = p_sale)
  ORDER BY id FOR UPDATE;

  FOR r IN SELECT product_id, sum(qty) AS q FROM sale_items
           WHERE tenant_id = t AND sale_id = p_sale GROUP BY product_id
  LOOP
    INSERT INTO stock_moves (tenant_id, product_id, kind, qty, ref_id, user_id)
    VALUES (t, r.product_id, 'qaytarish', r.q, p_sale, app_user_id());
    UPDATE products SET stock = stock + r.q, updated_at = now()
    WHERE tenant_id = t AND id = r.product_id;
  END LOOP;

  UPDATE sales SET status = 'cancelled', cancelled_at = now(), cancelled_by = app_user_id(),
                   cancel_reason = btrim(p_reason)
  WHERE tenant_id = t AND id = p_sale;

  PERFORM audit('sale.cancel', 'sale', p_sale, jsonb_build_object('reason', p_reason, 'total', s.total));
  PERFORM emit('sale.cancelled', jsonb_build_object('sale_id', p_sale, 'day', local_day(s.created_at, tz)));
  RETURN jsonb_build_object('id', p_sale, 'status', 'cancelled');
END $$;

-- ---------------------------------------------------------------- kirim

-- p: {idempotency_key?, supplier?, payment_type, due_date?, items: [{product_id, qty, buy_price}]}
-- Kirim narxi tovarning yangi kirim narxi bo'ladi.
CREATE FUNCTION create_purchase(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  t    uuid := ctx_require();
  k    text := p->>'idempotency_key';
  prev jsonb;
  pay  text := p->>'payment_type';
  pur  uuid := uuid_v7();
  tot  bigint := 0;
  line int := 0;
  r    record;
  bad  jsonb;
  res  jsonb;
  req  jsonb;
BEGIN
  PERFORM tenant_writable();
  prev := idem_begin(k, p - 'idempotency_key');
  IF prev IS NOT NULL THEN RETURN prev; END IF;
  IF pay IS NULL OR pay NOT IN ('naqd','karta','click_payme','nasiya') THEN
    PERFORM app_error('invalid_payment_type');
  END IF;
  IF jsonb_typeof(p->'items') <> 'array' OR jsonb_array_length(p->'items') NOT BETWEEN 1 AND 500 THEN
    PERFORM app_error('items_required');
  END IF;

  SELECT jsonb_agg(jsonb_build_object('pid', e->>'product_id', 'q', e->>'qty', 'price', e->>'buy_price', 'ord', o))
  INTO req
  FROM jsonb_array_elements(p->'items') WITH ORDINALITY AS x(e, o);

  IF EXISTS (SELECT 1 FROM jsonb_to_recordset(req) AS _preq(pid uuid, q numeric, price bigint, ord int) WHERE pid IS NULL OR q IS NULL OR q <= 0 OR q > 10000000 OR price IS NULL OR price < 0) THEN
    PERFORM app_error('invalid_item');
  END IF;

  PERFORM 1 FROM products WHERE tenant_id = t AND id IN (SELECT pid FROM jsonb_to_recordset(req) AS _preq(pid uuid, q numeric, price bigint, ord int)) ORDER BY id FOR UPDATE;

  SELECT jsonb_agg(_preq.pid) INTO bad
  FROM jsonb_to_recordset(req) AS _preq(pid uuid, q numeric, price bigint, ord int) LEFT JOIN products pr ON pr.tenant_id = t AND pr.id = _preq.pid
  WHERE pr.id IS NULL;
  IF bad IS NOT NULL THEN PERFORM app_error('product_not_found', jsonb_build_object('product_ids', bad)); END IF;

  SELECT coalesce(sum(round(q * price)), 0)::bigint INTO tot FROM jsonb_to_recordset(req) AS _preq(pid uuid, q numeric, price bigint, ord int);

  INSERT INTO purchases (tenant_id, id, user_id, supplier, payment_type, due_date, total)
  VALUES (t, pur, app_user_id(), coalesce(btrim(p->>'supplier'), ''), pay,
          CASE WHEN pay = 'nasiya' THEN (p->>'due_date')::date END, tot);

  FOR r IN SELECT * FROM jsonb_to_recordset(req) AS _preq(pid uuid, q numeric, price bigint, ord int) ORDER BY ord LOOP
    line := line + 1;
    INSERT INTO purchase_items (tenant_id, purchase_id, line_no, product_id, qty, buy_price, amount)
    VALUES (t, pur, line, r.pid, r.q, r.price, round(r.q * r.price)::bigint);
    INSERT INTO stock_moves (tenant_id, product_id, kind, qty, ref_id, user_id)
    VALUES (t, r.pid, 'kirim', r.q, pur, app_user_id());
    UPDATE products SET stock = stock + r.q, buy_price = r.price, updated_at = now()
    WHERE tenant_id = t AND id = r.pid;
  END LOOP;

  res := jsonb_build_object('id', pur, 'total', tot, 'lines', line);
  PERFORM audit('purchase.create', 'purchase', pur, jsonb_build_object('total', tot, 'supplier', p->>'supplier'));
  PERFORM emit('purchase.created', jsonb_build_object('purchase_id', pur, 'total', tot));
  PERFORM idem_finish(k, res);
  RETURN res;
END $$;

-- ---------------------------------------------------------------- qarz to'lovi

-- p: {idempotency_key?, customer_id, amount, method, note?}
CREATE FUNCTION add_payment(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  t    uuid := ctx_require();
  k    text := p->>'idempotency_key';
  prev jsonb;
  cid  uuid := (p->>'customer_id')::uuid;
  amt  bigint := (p->>'amount')::bigint;
  bal  bigint;
  pid  uuid := uuid_v7();
  res  jsonb;
BEGIN
  PERFORM tenant_writable();
  prev := idem_begin(k, p - 'idempotency_key');
  IF prev IS NOT NULL THEN RETURN prev; END IF;
  IF amt IS NULL OR amt <= 0 THEN PERFORM app_error('invalid_amount'); END IF;
  -- Mijoz qatorini qulflaymiz: bir vaqtdagi ikki to'lov qarzdan oshib ketmasin.
  PERFORM 1 FROM customers WHERE tenant_id = t AND id = cid FOR UPDATE;
  IF NOT FOUND THEN PERFORM app_error('customer_not_found'); END IF;
  bal := customer_balance(cid);
  IF amt > bal THEN PERFORM app_error('overpayment', jsonb_build_object('balance', bal)); END IF;

  INSERT INTO payments (tenant_id, id, user_id, customer_id, amount, method, note)
  VALUES (t, pid, app_user_id(), cid, amt, p->>'method', coalesce(p->>'note', ''));

  res := jsonb_build_object('id', pid, 'balance', bal - amt);
  PERFORM audit('payment.create', 'payment', pid, jsonb_build_object('customer_id', cid, 'amount', amt));
  PERFORM emit('payment.created', jsonb_build_object('payment_id', pid, 'customer_id', cid, 'amount', amt));
  PERFORM idem_finish(k, res);
  RETURN res;
END $$;

-- ---------------------------------------------------------------- hisobot

-- Bosh sahifa: tanlangan kun (mijoz vaqt mintaqasida) bo'yicha jonli hisob.
CREATE FUNCTION dashboard_day(p_day date) RETURNS jsonb
LANGUAGE plpgsql STABLE AS $$
DECLARE
  t  uuid := ctx_require();
  tz text;
  d0 timestamptz;
  d1 timestamptz;
  res jsonb;
BEGIN
  SELECT timezone INTO tz FROM tenants WHERE id = t;
  d0 := p_day::timestamp AT TIME ZONE tz;
  d1 := (p_day + 1)::timestamp AT TIME ZONE tz;
  SELECT jsonb_build_object(
    'day', p_day,
    'revenue', coalesce(sum(total), 0),
    'profit', coalesce(sum(profit), 0),
    'sales_count', count(*))
  || jsonb_build_object('by_payment', coalesce((
       SELECT jsonb_object_agg(payment_type, s) FROM (
         SELECT payment_type, sum(total) s FROM sales
         WHERE tenant_id = t AND status = 'done' AND created_at >= d0 AND created_at < d1
         GROUP BY payment_type) z), '{}'::jsonb))
  || jsonb_build_object('low_stock', (
       SELECT count(*) FROM products
       WHERE tenant_id = t AND NOT archived AND min_stock > 0 AND stock <= min_stock))
  INTO res
  FROM sales
  WHERE tenant_id = t AND status = 'done' AND created_at >= d0 AND created_at < d1;
  RETURN res;
END $$;

-- Worker: kunlik agregatni qayta hisoblash (idempotent — necha marta chaqirilsa ham natija bir xil).
CREATE FUNCTION refresh_daily_stats(p_tenant uuid, p_day date) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE tz text; d0 timestamptz; d1 timestamptz;
BEGIN
  SELECT timezone INTO tz FROM tenants WHERE id = p_tenant;
  IF tz IS NULL THEN RETURN; END IF;
  d0 := p_day::timestamp AT TIME ZONE tz;
  d1 := (p_day + 1)::timestamp AT TIME ZONE tz;
  INSERT INTO daily_stats (tenant_id, day, revenue, profit, sales_count, by_payment, updated_at)
  SELECT p_tenant, p_day,
         coalesce(sum(total), 0), coalesce(sum(profit), 0), count(*),
         coalesce((SELECT jsonb_object_agg(payment_type, s) FROM (
            SELECT payment_type, sum(total) s FROM sales
            WHERE tenant_id = p_tenant AND status = 'done' AND created_at >= d0 AND created_at < d1
            GROUP BY payment_type) z), '{}'::jsonb),
         now()
  FROM sales
  WHERE tenant_id = p_tenant AND status = 'done' AND created_at >= d0 AND created_at < d1
  ON CONFLICT (tenant_id, day) DO UPDATE SET
    revenue = EXCLUDED.revenue, profit = EXCLUDED.profit, sales_count = EXCLUDED.sales_count,
    by_payment = EXCLUDED.by_payment, updated_at = now();
END $$;

-- ---------------------------------------------------------------- kirish (SECURITY DEFINER)

CREATE FUNCTION auth_lookup_pin(p_slug text, p_phone text)
RETURNS TABLE (tenant_id uuid, tenant_status text, user_id uuid, name text, role text,
               extra_perms text[], pin_hash text, status text, failed_pin int, locked_until timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT t.id, t.status, u.id, u.name, u.role, u.extra_perms, u.pin_hash, u.status, u.failed_pin, u.locked_until
  FROM tenants t JOIN users u ON u.tenant_id = t.id
  WHERE t.slug = lower(p_slug) AND u.phone = p_phone;
$$;

CREATE FUNCTION auth_lookup_google(p_sub text)
RETURNS TABLE (tenant_id uuid, tenant_status text, user_id uuid, name text, role text,
               extra_perms text[], status text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT t.id, t.status, u.id, u.name, u.role, u.extra_perms, u.status
  FROM users u JOIN tenants t ON t.id = u.tenant_id
  WHERE u.google_sub = p_sub;
$$;

CREATE FUNCTION auth_session_by_hash(p_hash bytea)
RETURNS TABLE (tenant_id uuid, session_id uuid, user_id uuid, family_id uuid, device_id uuid,
               expires_at timestamptz, rotated_at timestamptz, revoked_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT s.tenant_id, s.id, s.user_id, s.family_id, s.device_id, s.expires_at, s.rotated_at, s.revoked_at
  FROM sessions s WHERE s.token_hash = p_hash;
$$;

-- Super-admin: yangi mijoz va uning egasi. API buni faqat ADMIN_API_KEY bilan chaqiradi.
CREATE FUNCTION admin_create_tenant(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE tid uuid := uuid_v7(); uid uuid := uuid_v7();
BEGIN
  BEGIN
    INSERT INTO tenants (id, slug, name, plan, modules, subscription_until)
    VALUES (tid, lower(p->>'slug'), p->>'name', coalesce(p->>'plan', 'pilot'),
            coalesce(ARRAY(SELECT jsonb_array_elements_text(p->'modules')), '{shop}'),
            (p->>'subscription_until')::date);
  EXCEPTION WHEN unique_violation THEN
    PERFORM app_error('slug_taken', jsonb_build_object('slug', p->>'slug'));
  END;
  INSERT INTO users (tenant_id, id, name, phone, role, pin_hash, google_sub)
  VALUES (tid, uid, p->'owner'->>'name', p->'owner'->>'phone', 'owner',
          p->'owner'->>'pin_hash', nullif(p->'owner'->>'google_sub', ''));
  INSERT INTO audit_log (tenant_id, user_id, action, entity, entity_id, data)
  VALUES (tid, NULL, 'tenant.create', 'tenant', tid, p - 'owner');
  RETURN jsonb_build_object('tenant_id', tid, 'owner_id', uid);
END $$;

-- ---------------------------------------------------------------- huquqlar

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;

GRANT EXECUTE ON FUNCTION uuid_v7(), app_tenant(), app_user_id(), app_error(text, jsonb),
  local_day(timestamptz, text) TO app_user, app_worker;

GRANT EXECUTE ON FUNCTION ctx_require(), tenant_writable(), idem_begin(text, jsonb),
  idem_finish(text, jsonb), audit(text, text, uuid, jsonb), emit(text, jsonb),
  customer_balance(uuid), resolve_customer(jsonb), create_product(jsonb), create_sale(jsonb),
  cancel_sale(uuid, text), create_purchase(jsonb), add_payment(jsonb), dashboard_day(date),
  auth_lookup_pin(text, text), auth_lookup_google(text), auth_session_by_hash(bytea),
  admin_create_tenant(jsonb)
  TO app_user;

GRANT EXECUTE ON FUNCTION refresh_daily_stats(uuid, date) TO app_worker;
