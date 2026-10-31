-- 028: aksiyalar faqat kassa sotuvida (so'rovda promo = true). 025 da create_sale ni restoran, xizmat va ulgurji buyurtma
-- to'lovi ham chaqiradi — ularda aksiya ekranda ko'rinmagan holda summa kamayardi. Endi kassa aniq so'raydi.

CREATE OR REPLACE FUNCTION create_sale(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  t     uuid := ctx_require();
  tz    text;
  k     text := p->>'idempotency_key';
  prev  jsonb;
  pay   text := p->>'payment_type';
  n     int;
  cust  uuid;
  plist uuid;
  lim   bigint;
  due   date;
  off   timestamptz;
  sid   uuid := uuid_v7();
  gross bigint := 0;
  disc  bigint := coalesce((p->>'discount')::bigint, 0);
  srv   bigint := coalesce((p->>'service')::bigint, 0);
  tot   bigint := 0;
  cst   bigint := 0;
  line  int := 0;
  r     record;
  bad   jsonb;
  res   jsonb;
  req   jsonb;
  preq  jsonb;
  promo jsonb := '{"discount":0,"lines":[],"threshold":null}'::jsonb;
  pd    bigint := 0;
  bu    bigint := coalesce((p->>'bonus_use')::bigint, 0);
  be    bigint := 0;
  bbal  bigint;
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

  SELECT jsonb_agg(jsonb_build_object('pid', pid, 'q', q, 'ord', ord)) INTO req
  FROM (SELECT (e->>'product_id')::uuid AS pid, sum((e->>'qty')::numeric) AS q, min(o)::int AS ord
        FROM jsonb_array_elements(p->'items') WITH ORDINALITY AS x(e, o)
        GROUP BY 1) g;

  IF EXISTS (SELECT 1 FROM jsonb_to_recordset(req) AS _req(pid uuid, q numeric, ord int)
             WHERE pid IS NULL OR q IS NULL OR q <= 0 OR q > 1000000) THEN
    PERFORM app_error('invalid_qty');
  END IF;

  PERFORM lock_products(ARRAY(SELECT pid FROM jsonb_to_recordset(req) AS _req(pid uuid, q numeric, ord int)));

  SELECT jsonb_agg(_req.pid) INTO bad
  FROM jsonb_to_recordset(req) AS _req(pid uuid, q numeric, ord int) LEFT JOIN products pr ON pr.tenant_id = t AND pr.id = _req.pid
  WHERE pr.id IS NULL OR pr.archived;
  IF bad IS NOT NULL THEN PERFORM app_error('product_not_found', jsonb_build_object('product_ids', bad)); END IF;

  SELECT jsonb_agg(jsonb_build_object('product_id', pr.id, 'name', pr.name, 'unit', pr.unit)) INTO bad
  FROM jsonb_to_recordset(req) AS _req(pid uuid, q numeric, ord int) JOIN products pr ON pr.tenant_id = t AND pr.id = _req.pid
  WHERE unit_whole(pr.unit) AND _req.q <> trunc(_req.q);
  IF bad IS NOT NULL THEN PERFORM app_error('qty_whole', jsonb_build_object('items', bad)); END IF;

  SELECT jsonb_agg(jsonb_build_object('product_id', pr.id, 'name', pr.name, 'stock', pr.stock, 'requested', _req.q))
  INTO bad
  FROM jsonb_to_recordset(req) AS _req(pid uuid, q numeric, ord int) JOIN products pr ON pr.tenant_id = t AND pr.id = _req.pid
  WHERE pr.track_stock AND pr.stock < _req.q
    AND NOT EXISTS (SELECT 1 FROM recipe_items ri WHERE ri.tenant_id = t AND ri.product_id = pr.id);
  IF bad IS NOT NULL THEN PERFORM app_error('insufficient_stock', jsonb_build_object('items', bad)); END IF;

  -- Mijoz va narx turi: so'rovdagi yoki mijozniki
  cust := resolve_customer(p->'customer');
  plist := coalesce((p->>'price_list_id')::uuid, (SELECT price_list_id FROM customers WHERE tenant_id = t AND id = cust));
  IF plist IS NOT NULL AND NOT EXISTS (SELECT 1 FROM price_lists WHERE tenant_id = t AND id = plist) THEN
    PERFORM app_error('price_list_not_found');
  END IF;

  SELECT coalesce(sum(round(_req.q * list_price(pr.id, plist))), 0)::bigint,
         coalesce(sum(round(_req.q * product_unit_cost(pr.id))), 0)::bigint
  INTO gross, cst
  FROM jsonb_to_recordset(req) AS _req(pid uuid, q numeric, ord int) JOIN products pr ON pr.tenant_id = t AND pr.id = _req.pid;

  -- Aksiyalar (025, 028): faqat so'rovda promo = true bo'lsa (kassa — chegirmani ekranda ko'rsatadi); narx turi bilan sotuvda yo'q.
  -- Restoran, xizmat va ulgurji buyurtma to'lovi aksiyasiz — ularning ekrani aksiyani ko'rsatmaydi.
  IF plist IS NULL AND coalesce((p->>'promo')::boolean, false) THEN
    SELECT jsonb_agg(jsonb_build_object('pid', _req.pid, 'q', _req.q, 'price', pr.sell_price, 'category', pr.category)) INTO preq
    FROM jsonb_to_recordset(req) AS _req(pid uuid, q numeric, ord int) JOIN products pr ON pr.tenant_id = t AND pr.id = _req.pid;
    promo := promo_calc(preq, local_day(now(), tz));
    pd := (promo->>'discount')::bigint;
  END IF;

  IF disc < 0 OR disc > gross - pd THEN PERFORM app_error('invalid_discount', jsonb_build_object('max', gross - pd)); END IF;
  IF disc > 0 AND coalesce(caller_role(), '') NOT IN ('owner', 'manager')
     AND disc * 100 > (gross - pd) * tenant_setting_int('max_discount_pct', 10) THEN
    PERFORM app_error('discount_too_big', jsonb_build_object('max_pct', tenant_setting_int('max_discount_pct', 10),
      'max', (gross - pd) * tenant_setting_int('max_discount_pct', 10) / 100));
  END IF;
  IF srv < 0 OR srv > gross THEN PERFORM app_error('invalid_service'); END IF;

  -- Bonus bilan to'lov: mijoz kerak, balansdan va chekning bonus_max_pct foizidan oshmaydi (mijoz qatori qulflanadi)
  IF bu < 0 THEN PERFORM app_error('invalid_bonus'); END IF;
  IF bu > 0 THEN
    IF cust IS NULL THEN PERFORM app_error('customer_required'); END IF;
    PERFORM 1 FROM customers WHERE tenant_id = t AND id = cust FOR UPDATE;
    bbal := bonus_balance(cust);
    IF bu > bbal OR bu * 100 > (gross - pd - disc) * tenant_setting_int('bonus_max_pct', 50) THEN
      PERFORM app_error('bonus_too_big', jsonb_build_object('balance', bbal,
        'max', least(bbal, (gross - pd - disc) * tenant_setting_int('bonus_max_pct', 50) / 100)));
    END IF;
  END IF;
  tot := gross - pd - disc - bu + srv;

  IF pay = 'nasiya' THEN
    IF cust IS NULL THEN PERFORM app_error('customer_required'); END IF;
    due := coalesce((p->>'due_date')::date, local_day(now(), tz) + tenant_setting_int('nasiya_days', 7));
    IF due < local_day(now(), tz) THEN PERFORM app_error('due_date_past'); END IF;
    -- Qarz limiti: mijoz qatori qulflanadi (bir vaqtda ikki nasiya limitni chetlab o'tmasin)
    SELECT credit_limit INTO lim FROM customers WHERE tenant_id = t AND id = cust FOR UPDATE;
    IF lim IS NOT NULL AND customer_balance(cust) + tot > lim THEN
      PERFORM app_error('credit_limit', jsonb_build_object('limit', lim, 'balance', customer_balance(cust), 'total', tot));
    END IF;
  END IF;

  off := (p->>'offline_created_at')::timestamptz;
  IF off IS NOT NULL AND (off > now() + interval '5 minutes' OR off < now() - interval '7 days') THEN
    off := NULL;
  END IF;

  -- Bonus yig'ish: mijozli, nasiya bo'lmagan sotuvdan (xizmat haqisiz)
  IF cust IS NOT NULL AND pay <> 'nasiya' AND tenant_setting_int('bonus_pct', 0) > 0 THEN
    be := floor((tot - srv) * tenant_setting_int('bonus_pct', 0) / 100.0)::bigint;
  END IF;

  -- discount — jami chegirma (qo'lda + aksiya + bonus): qaytarishda ulushi shundan hisoblanadi
  INSERT INTO sales (tenant_id, id, offline_created_at, cashier_id, payment_type, customer_id,
                     due_date, total, cost, profit, discount, service, price_list_id, promo_discount, bonus_used, bonus_earned, promo)
  VALUES (t, sid, off, app_user_id(), pay, cust, due, tot, cst, tot - cst, disc + pd + bu, srv, plist, pd, bu, be,
          CASE WHEN pd > 0 THEN promo - 'discount' END);
  IF bu > 0 THEN INSERT INTO bonus_moves (tenant_id, customer_id, sale_id, kind, amount) VALUES (t, cust, sid, 'spend', -bu); END IF;
  IF be > 0 THEN INSERT INTO bonus_moves (tenant_id, customer_id, sale_id, kind, amount) VALUES (t, cust, sid, 'earn', be); END IF;

  FOR r IN
    SELECT _req.pid, _req.q, list_price(pr.id, plist) AS price, product_unit_cost(pr.id) AS unit_cost
    FROM jsonb_to_recordset(req) AS _req(pid uuid, q numeric, ord int) JOIN products pr ON pr.tenant_id = t AND pr.id = _req.pid
    ORDER BY _req.ord
  LOOP
    line := line + 1;
    INSERT INTO sale_items (tenant_id, sale_id, line_no, product_id, qty, price, amount, cost)
    VALUES (t, sid, line, r.pid, r.q, r.price, round(r.q * r.price)::bigint, round(r.q * r.unit_cost)::bigint);
    PERFORM stock_apply(r.pid, -r.q, 'sotuv', sid);
  END LOOP;

  res := jsonb_build_object(
    'id', sid, 'total', tot, 'profit', tot - cst, 'payment_type', pay, 'discount', disc, 'service', srv,
    'customer_id', cust, 'due_date', due, 'created_at', now(),
    'promo_discount', pd, 'promo', CASE WHEN pd > 0 THEN promo - 'discount' END, 'bonus_used', bu, 'bonus_earned', be,
    'bonus_balance', CASE WHEN cust IS NOT NULL THEN bonus_balance(cust) END);

  PERFORM audit('sale.create', 'sale', sid,
    jsonb_build_object('total', tot, 'discount', disc, 'service', srv, 'payment_type', pay, 'lines', line, 'customer_id', cust,
      'price_list_id', plist, 'promo_discount', pd, 'bonus_used', bu, 'bonus_earned', be));
  PERFORM emit('sale.created', jsonb_build_object(
    'sale_id', sid, 'day', local_day(now(), tz), 'total', tot, 'profit', tot - cst, 'payment_type', pay));
  PERFORM idem_finish(k, res);
  RETURN res;
END $$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT EXECUTE ON FUNCTION create_sale(jsonb) TO app_user;
