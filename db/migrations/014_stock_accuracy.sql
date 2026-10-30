-- 014: ombor aniqligi (docs/ERPNEXT_TAHLIL.md, 2-navbat; ERPNext: Moving Average, UOM Conversion, Batch/Expiry).
-- 1) O'rtacha tannarx: kirimda buy_price = (qoldiq × eski tannarx + kirim × narx) / (qoldiq + kirim).
--    Oxirgi kirim narxi — last_buy_price (ko'rsatish uchun).
-- 2) Qadoq (quti → dona): pack_unit, pack_size, pack_barcode. Ombor va sotuv asosiy birlikda,
--    qadoq — kirim va skanerlash uchun (qadoq shtrix-kodi pack_size dona qo'shadi).
-- 3) Yaroqlilik muddati: kirim qatorida expiry_date. Ombordagi qoldiq eng oxirgi kirimlardan deb olinadi
--    (FIFO: avval eskisi sotiladi) — partiya bo'yicha alohida hisob yuritmasdan muddati yaqinlarini topadi.

ALTER TABLE products ADD COLUMN last_buy_price bigint NOT NULL DEFAULT 0 CHECK (last_buy_price >= 0);
UPDATE products SET last_buy_price = buy_price;
ALTER TABLE products ADD COLUMN pack_unit text NOT NULL DEFAULT '' CHECK (length(pack_unit) <= 20);
ALTER TABLE products ADD COLUMN pack_size numeric(14,3) NOT NULL DEFAULT 0 CHECK (pack_size >= 0 AND pack_size <= 100000);
ALTER TABLE products ADD COLUMN pack_barcode text CHECK (pack_barcode ~ '^[0-9A-Za-z-]{4,64}$');
CREATE UNIQUE INDEX products_pack_barcode ON products (tenant_id, pack_barcode) WHERE pack_barcode IS NOT NULL;

ALTER TABLE purchase_items ADD COLUMN expiry_date date;
CREATE INDEX purchase_items_product ON purchase_items (tenant_id, product_id);

-- Oddiy shtrix-kod qadoq shtrix-kodi bilan to'qnashmasin
CREATE FUNCTION barcodes_no_pack() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM products WHERE tenant_id = NEW.tenant_id AND pack_barcode = NEW.code) THEN
    PERFORM app_error('barcode_taken', jsonb_build_object('code', NEW.code));
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER barcodes_no_pack BEFORE INSERT ON barcodes FOR EACH ROW EXECUTE FUNCTION barcodes_no_pack();

-- p: {id, pack_unit, pack_size, pack_barcode?}. pack_size 0 yoki pack_unit bo'sh — qadoq o'chiriladi.
CREATE FUNCTION set_product_pack(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  t   uuid := ctx_require();
  pid uuid := (p->>'id')::uuid;
  un  text := btrim(coalesce(p->>'pack_unit', ''));
  sz  numeric := coalesce((p->>'pack_size')::numeric, 0);
  bc  text := nullif(btrim(coalesce(p->>'pack_barcode', '')), '');
BEGIN
  PERFORM tenant_writable();
  PERFORM 1 FROM products WHERE tenant_id = t AND id = pid FOR UPDATE;
  IF NOT FOUND THEN PERFORM app_error('product_not_found'); END IF;
  IF un = '' OR sz = 0 THEN un := ''; sz := 0; bc := NULL; END IF;
  IF sz < 0 OR sz > 100000 OR (sz > 0 AND sz < 1) THEN PERFORM app_error('invalid_pack'); END IF;
  IF bc IS NOT NULL AND (EXISTS (SELECT 1 FROM barcodes WHERE tenant_id = t AND code = bc)
     OR EXISTS (SELECT 1 FROM products WHERE tenant_id = t AND pack_barcode = bc AND id <> pid)) THEN
    PERFORM app_error('barcode_taken', jsonb_build_object('code', bc));
  END IF;
  UPDATE products SET pack_unit = un, pack_size = sz, pack_barcode = bc, updated_at = now() WHERE tenant_id = t AND id = pid;
  PERFORM audit('product.pack', 'product', pid, jsonb_build_object('pack_unit', un, 'pack_size', sz, 'pack_barcode', bc));
  RETURN jsonb_build_object('id', pid, 'pack_unit', un, 'pack_size', sz, 'pack_barcode', bc);
END $$;

-- create_purchase (003 versiyasi) + o'rtacha tannarx, last_buy_price, expiry_date.
CREATE OR REPLACE FUNCTION create_purchase(p jsonb) RETURNS jsonb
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
  sup  uuid;
  due  date;
  cur_stock numeric;
  cur_price bigint;
  base numeric;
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

  SELECT jsonb_agg(jsonb_build_object('pid', e->>'product_id', 'q', e->>'qty', 'price', e->>'buy_price',
                                      'exp', e->>'expiry_date', 'ord', o))
  INTO req
  FROM jsonb_array_elements(p->'items') WITH ORDINALITY AS x(e, o);

  IF EXISTS (SELECT 1 FROM jsonb_to_recordset(req) AS _preq(pid uuid, q numeric, price bigint, exp date, ord int)
             WHERE pid IS NULL OR q IS NULL OR q <= 0 OR q > 10000000 OR price IS NULL OR price < 0) THEN
    PERFORM app_error('invalid_item');
  END IF;

  PERFORM 1 FROM products WHERE tenant_id = t
    AND id IN (SELECT pid FROM jsonb_to_recordset(req) AS _preq(pid uuid, q numeric, price bigint, exp date, ord int))
  ORDER BY id FOR UPDATE;

  SELECT jsonb_agg(_preq.pid) INTO bad
  FROM jsonb_to_recordset(req) AS _preq(pid uuid, q numeric, price bigint, exp date, ord int)
  LEFT JOIN products pr ON pr.tenant_id = t AND pr.id = _preq.pid
  WHERE pr.id IS NULL;
  IF bad IS NOT NULL THEN PERFORM app_error('product_not_found', jsonb_build_object('product_ids', bad)); END IF;

  SELECT coalesce(sum(round(q * price)), 0)::bigint INTO tot
  FROM jsonb_to_recordset(req) AS _preq(pid uuid, q numeric, price bigint, exp date, ord int);

  sup := resolve_supplier(CASE
           WHEN p ? 'supplier_id' THEN jsonb_build_object('id', p->>'supplier_id')
           WHEN nullif(btrim(p->>'supplier'), '') IS NOT NULL
             THEN jsonb_build_object('name', p->>'supplier', 'phone', p->>'supplier_phone')
         END);
  IF pay = 'nasiya' THEN
    IF sup IS NULL THEN PERFORM app_error('supplier_required'); END IF;
    due := coalesce((p->>'due_date')::date,
                    local_day(now(), (SELECT timezone FROM tenants WHERE id = t)) + tenant_setting_int('payable_days', 7));
  END IF;

  INSERT INTO purchases (tenant_id, id, user_id, supplier, supplier_id, payment_type, due_date, total)
  VALUES (t, pur, app_user_id(),
          coalesce((SELECT name FROM suppliers WHERE tenant_id = t AND id = sup), btrim(p->>'supplier'), ''),
          sup, pay, due, tot);

  FOR r IN SELECT * FROM jsonb_to_recordset(req) AS _preq(pid uuid, q numeric, price bigint, exp date, ord int) ORDER BY ord LOOP
    line := line + 1;
    INSERT INTO purchase_items (tenant_id, purchase_id, line_no, product_id, qty, buy_price, amount, expiry_date)
    VALUES (t, pur, line, r.pid, r.q, r.price, round(r.q * r.price)::bigint, r.exp);
    -- O'rtacha tannarx: manfiy yoki nol qoldiq hisobga olinmaydi
    SELECT stock, buy_price INTO cur_stock, cur_price FROM products WHERE tenant_id = t AND id = r.pid;
    base := greatest(cur_stock, 0);
    INSERT INTO stock_moves (tenant_id, product_id, kind, qty, ref_id, user_id)
    VALUES (t, r.pid, 'kirim', r.q, pur, app_user_id());
    UPDATE products SET stock = stock + r.q,
           buy_price = round((base * cur_price + r.q * r.price) / (base + r.q))::bigint,
           last_buy_price = r.price, updated_at = now()
    WHERE tenant_id = t AND id = r.pid;
  END LOOP;

  res := jsonb_build_object('id', pur, 'total', tot, 'lines', line);
  PERFORM audit('purchase.create', 'purchase', pur, jsonb_build_object('total', tot, 'supplier_id', sup));
  PERFORM emit('purchase.created', jsonb_build_object('purchase_id', pur, 'total', tot));
  PERFORM idem_finish(k, res);
  RETURN res;
END $$;

-- Muddati o'tgan yoki p_days kun ichida o'tadigan tovarlar (qoldiqdagi miqdori bilan).
-- p_branch — filial tanlangan bo'lsa: shu filial qoldig'i va shu filial kirimlari.
CREATE FUNCTION expiring_goods(p_tenant uuid, p_days int, p_branch uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE sql STABLE AS $$
  WITH st AS (
    SELECT p.id, p.name, p.unit,
           CASE WHEN p_branch IS NULL THEN p.stock
                ELSE coalesce((SELECT bs.stock FROM branch_stock bs WHERE bs.tenant_id = p.tenant_id
                                 AND bs.branch_id = p_branch AND bs.product_id = p.id), 0) END AS stock
    FROM products p WHERE p.tenant_id = p_tenant AND NOT p.archived
  ), pi AS (
    SELECT i.product_id, i.qty, i.expiry_date,
           coalesce(sum(i.qty) OVER (PARTITION BY i.product_id ORDER BY pu.created_at DESC, i.purchase_id DESC, i.line_no DESC
                                     ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS before
    FROM purchase_items i JOIN purchases pu ON pu.tenant_id = i.tenant_id AND pu.id = i.purchase_id
    WHERE i.tenant_id = p_tenant AND (p_branch IS NULL OR pu.branch_id = p_branch)
  ), today AS (SELECT local_day(now(), timezone) AS d FROM tenants WHERE id = p_tenant)
  SELECT coalesce(jsonb_agg(jsonb_build_object('product_id', x.id, 'name', x.name, 'unit', x.unit, 'expiry_date', x.expiry_date,
           'qty', x.qty, 'days_left', x.expiry_date - (SELECT d FROM today)) ORDER BY x.expiry_date, x.name), '[]'::jsonb)
  FROM (
    SELECT st.id, st.name, st.unit, pi.expiry_date, sum(least(pi.qty, st.stock - pi.before)) AS qty
    FROM st JOIN pi ON pi.product_id = st.id
    WHERE st.stock > 0 AND pi.before < st.stock AND pi.expiry_date IS NOT NULL
      AND pi.expiry_date <= (SELECT d FROM today) + p_days
    GROUP BY st.id, st.name, st.unit, pi.expiry_date
    LIMIT 200
  ) x;
$$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT SELECT ON purchase_items, purchases TO app_worker;
GRANT EXECUTE ON FUNCTION barcodes_no_pack(), set_product_pack(jsonb), create_purchase(jsonb),
  expiring_goods(uuid, int, uuid) TO app_user;
GRANT EXECUTE ON FUNCTION expiring_goods(uuid, int, uuid) TO app_worker;
