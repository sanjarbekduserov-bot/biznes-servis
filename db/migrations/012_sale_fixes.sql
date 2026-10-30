-- 012: kassa tuzatishlari
-- 1) Donali tovar (dona, quti) faqat butun son bilan sotiladi va kirim qilinadi.
-- 2) Nasiya muddati bugundan oldin bo'lishi mumkin emas (sotuv va kirim).
-- 3) Chegirma: sotuv summasidan so'mda. Egasi va boshqaruvchi — cheklovsiz,
--    boshqalar — sozlamadagi foizgacha (max_discount_pct, standart 10).
-- 4) Qisman qaytarish: sotuvdan bir nechta tovarni qaytarish (qoldiq tiklanadi, sotuv summasi kamayadi).

ALTER TABLE sales ADD COLUMN discount bigint NOT NULL DEFAULT 0 CHECK (discount >= 0);
ALTER TABLE sales ADD COLUMN returned bigint NOT NULL DEFAULT 0 CHECK (returned >= 0);

-- Qaytarilgan qator saqlanadi (tarix uchun): qty 0 gacha kamayishi mumkin, returned_qty — qaytarilgan miqdor.
ALTER TABLE sale_items DROP CONSTRAINT sale_items_qty_check;
ALTER TABLE sale_items ADD CONSTRAINT sale_items_qty_check CHECK (qty >= 0);
ALTER TABLE sale_items ADD COLUMN returned_qty numeric(14,3) NOT NULL DEFAULT 0 CHECK (returned_qty >= 0);
GRANT UPDATE ON sale_items TO app_user;

UPDATE tenants SET settings = settings || '{"max_discount_pct": 10}'::jsonb WHERE NOT settings ? 'max_discount_pct';
ALTER TABLE tenants ALTER COLUMN settings SET DEFAULT
  '{"nasiya_days": 7, "payable_days": 7, "report_hour": 21, "reminder_hour": 9, "max_discount_pct": 10}'::jsonb;

-- Donali birlik: kasr miqdor ma'nosiz
CREATE FUNCTION unit_whole(p_unit text) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$ SELECT p_unit IN ('dona', 'quti') $$;

-- 006 dagi versiya + max_discount_pct.
-- p: {name?, timezone?, nasiya_days?, payable_days?, report_hour?, reminder_hour?, work_days?, max_discount_pct?}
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
  FOREACH k IN ARRAY ARRAY['nasiya_days','payable_days','report_hour','reminder_hour','work_days','max_discount_pct'] LOOP
    IF p ? k THEN
      v := (p->>k)::int;
      IF (k IN ('nasiya_days','payable_days') AND (v < 0 OR v > 365))
         OR (k LIKE '%_hour' AND (v < 0 OR v > 23))
         OR (k = 'work_days' AND (v < 1 OR v > 31))
         OR (k = 'max_discount_pct' AND (v < 0 OR v > 100)) THEN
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

-- p: {idempotency_key, payment_type, items: [{product_id, qty}], customer?, due_date?, offline_created_at?, discount?}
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
  due   date;
  off   timestamptz;
  sid   uuid := uuid_v7();
  gross bigint := 0;
  disc  bigint := coalesce((p->>'discount')::bigint, 0);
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

  SELECT jsonb_agg(jsonb_build_object('product_id', pr.id, 'name', pr.name, 'unit', pr.unit)) INTO bad
  FROM jsonb_to_recordset(req) AS _req(pid uuid, q numeric, ord int) JOIN products pr ON pr.tenant_id = t AND pr.id = _req.pid
  WHERE unit_whole(pr.unit) AND _req.q <> trunc(_req.q);
  IF bad IS NOT NULL THEN PERFORM app_error('qty_whole', jsonb_build_object('items', bad)); END IF;

  SELECT jsonb_agg(jsonb_build_object('product_id', pr.id, 'name', pr.name, 'stock', pr.stock, 'requested', _req.q))
  INTO bad
  FROM jsonb_to_recordset(req) AS _req(pid uuid, q numeric, ord int) JOIN products pr ON pr.tenant_id = t AND pr.id = _req.pid
  WHERE pr.stock < _req.q;
  IF bad IS NOT NULL THEN PERFORM app_error('insufficient_stock', jsonb_build_object('items', bad)); END IF;

  SELECT coalesce(sum(round(_req.q * pr.sell_price)), 0)::bigint,
         coalesce(sum(round(_req.q * pr.buy_price)), 0)::bigint
  INTO gross, cst
  FROM jsonb_to_recordset(req) AS _req(pid uuid, q numeric, ord int) JOIN products pr ON pr.tenant_id = t AND pr.id = _req.pid;

  -- Chegirma: summadan oshmaydi; egasi/boshqaruvchidan boshqalar — sozlamadagi foizgacha
  IF disc < 0 OR disc > gross THEN PERFORM app_error('invalid_discount', jsonb_build_object('max', gross)); END IF;
  IF disc > 0 AND coalesce(caller_role(), '') NOT IN ('owner', 'manager')
     AND disc * 100 > gross * tenant_setting_int('max_discount_pct', 10) THEN
    PERFORM app_error('discount_too_big', jsonb_build_object('max_pct', tenant_setting_int('max_discount_pct', 10),
      'max', gross * tenant_setting_int('max_discount_pct', 10) / 100));
  END IF;
  tot := gross - disc;

  cust := resolve_customer(p->'customer');
  IF pay = 'nasiya' THEN
    IF cust IS NULL THEN PERFORM app_error('customer_required'); END IF;
    due := coalesce((p->>'due_date')::date, local_day(now(), tz) + tenant_setting_int('nasiya_days', 7));
    IF due < local_day(now(), tz) THEN PERFORM app_error('due_date_past'); END IF;
  END IF;

  off := (p->>'offline_created_at')::timestamptz;
  IF off IS NOT NULL AND (off > now() + interval '5 minutes' OR off < now() - interval '7 days') THEN
    off := NULL;
  END IF;

  INSERT INTO sales (tenant_id, id, offline_created_at, cashier_id, payment_type, customer_id,
                     due_date, total, cost, profit, discount)
  VALUES (t, sid, off, app_user_id(), pay, cust, due, tot, cst, tot - cst, disc);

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
    'id', sid, 'total', tot, 'profit', tot - cst, 'payment_type', pay, 'discount', disc,
    'customer_id', cust, 'due_date', due, 'created_at', now());

  PERFORM audit('sale.create', 'sale', sid,
    jsonb_build_object('total', tot, 'discount', disc, 'payment_type', pay, 'lines', line, 'customer_id', cust));
  PERFORM emit('sale.created', jsonb_build_object(
    'sale_id', sid, 'day', local_day(now(), tz), 'total', tot, 'profit', tot - cst, 'payment_type', pay));
  PERFORM idem_finish(k, res);
  RETURN res;
END $$;

-- Qisman qaytarish. p: {idempotency_key, sale_id, reason, items: [{product_id, qty}]}
-- Qaytarilgan summa chegirmaga mutanosib: chegirmali sotuvda mijozga to'langan narx qaytariladi.
-- Hamma tovar qaytarilsa — sotuvni bekor qilish kerak (cancel_sale).
CREATE FUNCTION return_sale(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  t     uuid := ctx_require();
  tz    text;
  k     text := p->>'idempotency_key';
  prev  jsonb;
  sid   uuid := (p->>'sale_id')::uuid;
  rsn   text := btrim(coalesce(p->>'reason', ''));
  s     record;
  r     record;
  l     record;
  req   jsonb;
  bad   jsonb;
  gross bigint;
  ramt  bigint := 0;
  rcst  bigint := 0;
  left_q numeric;
  take  numeric;
  a     bigint;
  c     bigint;
  refund bigint;
  res   jsonb;
BEGIN
  tz := tenant_writable();
  prev := idem_begin(k, p - 'idempotency_key');
  IF prev IS NOT NULL THEN RETURN prev; END IF;
  IF rsn = '' THEN PERFORM app_error('reason_required'); END IF;
  IF jsonb_typeof(p->'items') <> 'array' OR jsonb_array_length(p->'items') = 0 THEN PERFORM app_error('items_required'); END IF;

  SELECT * INTO s FROM sales WHERE tenant_id = t AND id = sid FOR UPDATE;
  IF NOT FOUND THEN PERFORM app_error('sale_not_found'); END IF;
  IF s.status = 'cancelled' THEN PERFORM app_error('sale_already_cancelled'); END IF;

  SELECT jsonb_agg(jsonb_build_object('pid', pid, 'q', q)) INTO req
  FROM (SELECT (e->>'product_id')::uuid AS pid, sum((e->>'qty')::numeric) AS q
        FROM jsonb_array_elements(p->'items') AS x(e) GROUP BY 1) g;
  IF EXISTS (SELECT 1 FROM jsonb_to_recordset(req) AS _r(pid uuid, q numeric) WHERE pid IS NULL OR q IS NULL OR q <= 0) THEN
    PERFORM app_error('invalid_qty');
  END IF;

  PERFORM 1 FROM products
  WHERE tenant_id = t AND id IN (SELECT pid FROM jsonb_to_recordset(req) AS _r(pid uuid, q numeric))
  ORDER BY id FOR UPDATE;

  -- Sotuvda yo'q tovar yoki sotilgandan ko'p qaytarish
  SELECT jsonb_agg(jsonb_build_object('product_id', _r.pid, 'requested', _r.q, 'sold', coalesce(i.q, 0))) INTO bad
  FROM jsonb_to_recordset(req) AS _r(pid uuid, q numeric)
  LEFT JOIN (SELECT product_id, sum(qty) AS q FROM sale_items WHERE tenant_id = t AND sale_id = sid GROUP BY 1) i
    ON i.product_id = _r.pid
  WHERE coalesce(i.q, 0) < _r.q;
  IF bad IS NOT NULL THEN PERFORM app_error('return_too_much', jsonb_build_object('items', bad)); END IF;

  SELECT jsonb_agg(jsonb_build_object('product_id', pr.id, 'name', pr.name, 'unit', pr.unit)) INTO bad
  FROM jsonb_to_recordset(req) AS _r(pid uuid, q numeric) JOIN products pr ON pr.tenant_id = t AND pr.id = _r.pid
  WHERE unit_whole(pr.unit) AND _r.q <> trunc(_r.q);
  IF bad IS NOT NULL THEN PERFORM app_error('qty_whole', jsonb_build_object('items', bad)); END IF;

  -- Hammasi qaytarilyaptimi
  IF NOT EXISTS (
    SELECT 1 FROM (SELECT product_id, sum(qty) AS q FROM sale_items WHERE tenant_id = t AND sale_id = sid GROUP BY 1) i
    LEFT JOIN jsonb_to_recordset(req) AS _r(pid uuid, q numeric) ON _r.pid = i.product_id
    WHERE i.q > coalesce(_r.q, 0)) THEN
    PERFORM app_error('return_all');
  END IF;

  SELECT coalesce(sum(amount), 0) INTO gross FROM sale_items WHERE tenant_id = t AND sale_id = sid;

  -- Har tovar: sotuv qatorlaridan (odatda bitta) kerakli miqdor ayiriladi
  FOR r IN SELECT pid, q FROM jsonb_to_recordset(req) AS _r(pid uuid, q numeric) ORDER BY pid LOOP
    left_q := r.q;
    FOR l IN SELECT line_no, qty, price, amount, cost FROM sale_items
             WHERE tenant_id = t AND sale_id = sid AND product_id = r.pid AND qty > 0 ORDER BY line_no
    LOOP
      EXIT WHEN left_q <= 0;
      take := least(l.qty, left_q);
      a := CASE WHEN take = l.qty THEN l.amount ELSE round(take * l.price)::bigint END;
      c := CASE WHEN take = l.qty THEN l.cost ELSE round(l.cost * take / l.qty)::bigint END;
      UPDATE sale_items SET qty = qty - take, returned_qty = returned_qty + take,
                            amount = amount - a, cost = cost - c
      WHERE tenant_id = t AND sale_id = sid AND line_no = l.line_no;
      ramt := ramt + a; rcst := rcst + c; left_q := left_q - take;
    END LOOP;
    INSERT INTO stock_moves (tenant_id, product_id, kind, qty, ref_id, user_id)
    VALUES (t, r.pid, 'qaytarish', r.q, sid, app_user_id());
    UPDATE products SET stock = stock + r.q, updated_at = now() WHERE tenant_id = t AND id = r.pid;
  END LOOP;

  -- Mijozga qaytariladigan pul: chegirma ulushi ayirilgan
  refund := CASE WHEN gross = 0 THEN 0 ELSE round(ramt::numeric * s.total / gross)::bigint END;
  UPDATE sales SET total = total - refund, discount = discount - (ramt - refund), cost = cost - rcst,
                   profit = (total - refund) - (cost - rcst), returned = returned + refund
  WHERE tenant_id = t AND id = sid;

  res := (SELECT jsonb_build_object('id', id, 'total', total, 'profit', profit, 'refund', refund, 'returned', returned)
          FROM sales WHERE tenant_id = t AND id = sid);
  PERFORM audit('sale.return', 'sale', sid, jsonb_build_object('reason', rsn, 'refund', refund, 'items', p->'items'));
  PERFORM emit('sale.returned', jsonb_build_object('sale_id', sid, 'day', local_day(s.created_at, tz)));
  PERFORM idem_finish(k, res);
  RETURN res;
END $$;

-- Kirim: nasiya muddati o'tmishda bo'lmasin, donali tovar butun son
CREATE FUNCTION purchase_checks() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.payment_type = 'nasiya' AND NEW.due_date IS NOT NULL
     AND NEW.due_date < local_day(now(), (SELECT timezone FROM tenants WHERE id = NEW.tenant_id)) THEN
    PERFORM app_error('due_date_past');
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER purchases_checks BEFORE INSERT ON purchases FOR EACH ROW EXECUTE FUNCTION purchase_checks();

CREATE FUNCTION purchase_item_checks() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE u text; nm text;
BEGIN
  SELECT unit, name INTO u, nm FROM products WHERE tenant_id = NEW.tenant_id AND id = NEW.product_id;
  IF unit_whole(u) AND NEW.qty <> trunc(NEW.qty) THEN
    PERFORM app_error('qty_whole', jsonb_build_object('items', jsonb_build_array(
      jsonb_build_object('product_id', NEW.product_id, 'name', nm, 'unit', u))));
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER purchase_items_checks BEFORE INSERT ON purchase_items FOR EACH ROW EXECUTE FUNCTION purchase_item_checks();

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT EXECUTE ON FUNCTION unit_whole(text), update_tenant_settings(jsonb), create_sale(jsonb), return_sale(jsonb),
  purchase_checks(), purchase_item_checks() TO app_user;
