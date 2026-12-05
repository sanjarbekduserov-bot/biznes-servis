-- 026: Ta'minotchiga buyurtma (ERPNext: Purchase Order, Material Request "re-order level").
-- Tavsiya (po_suggest): oxirgi 30 kun o'rtacha kunlik sotuv, qoldiq, min_stock → kam qolganlarga miqdor
-- (cover_days kunga yetadigan, kamida 2 × min_stock), qadoqqa yaxlitlanadi; ta'minotchi — tovarniki yoki oxirgi kirimdagi.
-- Buyurtma: draft → sent → partial → received; cancelled. Valyuta UZS yoki USD (kurs bilan).
-- Qabul qilish (po_receive): create_purchase orqali oddiy kirim (narx so'mga o'giriladi, o'rtacha tannarx, muddat),
-- received_qty oshadi; hammasi kelsa — received. Bitta buyurtmaga bir necha kirim bo'lishi mumkin.

ALTER TABLE products ADD COLUMN supplier_id uuid;
ALTER TABLE products ADD FOREIGN KEY (tenant_id, supplier_id) REFERENCES suppliers (tenant_id, id);

CREATE TABLE po_orders (
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  id          uuid NOT NULL DEFAULT uuid_v7(),
  number      int NOT NULL,
  supplier_id uuid NOT NULL,
  status      text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','sent','partial','received','cancelled')),
  currency    text NOT NULL DEFAULT 'UZS' CHECK (currency IN ('UZS','USD')),
  rate        numeric(12,2) CHECK (rate > 0),                -- 1 USD necha so'm (USD buyurtmada)
  expected_on date,
  note        text NOT NULL DEFAULT '' CHECK (length(note) <= 500),
  created_by  uuid NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  sent_at     timestamptz,
  closed_at   timestamptz,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, number),
  FOREIGN KEY (tenant_id, supplier_id) REFERENCES suppliers (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES users (tenant_id, id),
  CHECK (currency = 'UZS' OR rate IS NOT NULL)
);
CREATE INDEX po_orders_status ON po_orders (tenant_id, status, created_at DESC);

CREATE TABLE po_items (
  tenant_id    uuid NOT NULL,
  order_id     uuid NOT NULL,
  line_no      smallint NOT NULL,
  product_id   uuid NOT NULL,
  qty          numeric(14,3) NOT NULL CHECK (qty > 0 AND qty <= 10000000),
  price        numeric(16,2) NOT NULL CHECK (price >= 0),    -- buyurtma valyutasida
  received_qty numeric(14,3) NOT NULL DEFAULT 0 CHECK (received_qty >= 0),
  PRIMARY KEY (tenant_id, order_id, line_no),
  UNIQUE (tenant_id, order_id, product_id),
  FOREIGN KEY (tenant_id, order_id) REFERENCES po_orders (tenant_id, id),
  FOREIGN KEY (tenant_id, product_id) REFERENCES products (tenant_id, id)
);

CREATE TABLE po_receipts (
  tenant_id   uuid NOT NULL,
  order_id    uuid NOT NULL,
  purchase_id uuid NOT NULL,
  idem_key    text,
  result      jsonb NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, order_id, purchase_id),
  FOREIGN KEY (tenant_id, order_id) REFERENCES po_orders (tenant_id, id),
  FOREIGN KEY (tenant_id, purchase_id) REFERENCES purchases (tenant_id, id)
);

CREATE UNIQUE INDEX po_receipts_idem ON po_receipts (tenant_id, idem_key) WHERE idem_key IS NOT NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['po_orders', 'po_items', 'po_receipts'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
  END LOOP;
END $$;

-- Tovar ta'minotchisi: belgilangani yoki oxirgi kirimdagi
CREATE FUNCTION product_supplier(p_product uuid) RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT coalesce(
    (SELECT supplier_id FROM products WHERE tenant_id = app_tenant() AND id = p_product),
    (SELECT pu.supplier_id FROM purchase_items pi JOIN purchases pu ON pu.tenant_id = pi.tenant_id AND pu.id = pi.purchase_id
     WHERE pi.tenant_id = app_tenant() AND pi.product_id = p_product AND pu.supplier_id IS NOT NULL
     ORDER BY pu.created_at DESC LIMIT 1))
$$;

-- Tavsiya: kam qolgan tovarlar va buyurtma miqdori. Ochiq buyurtmadagi (qoralama ham) kelmagan miqdor hisobga olinadi — ikki marta buyurtma qilinmasin.
CREATE FUNCTION po_suggest(p_cover_days int DEFAULT 14)
RETURNS TABLE (product_id uuid, name text, unit text, stock numeric, min_stock numeric, daily numeric, on_order numeric,
               suggest numeric, pack_size numeric, pack_unit text, last_price bigint, supplier_id uuid, supplier_name text)
LANGUAGE sql STABLE AS $$
  WITH s AS (
    SELECT si.product_id, sum(si.qty) / 30.0 AS daily
    FROM sale_items si JOIN sales sa ON sa.tenant_id = si.tenant_id AND sa.id = si.sale_id
    WHERE si.tenant_id = app_tenant() AND sa.status = 'done' AND sa.created_at > now() - interval '30 days'
    GROUP BY si.product_id
  ), o AS (
    SELECT i.product_id, sum(greatest(i.qty - i.received_qty, 0)) AS q
    FROM po_items i JOIN po_orders po ON po.tenant_id = i.tenant_id AND po.id = i.order_id
    WHERE i.tenant_id = app_tenant() AND po.status IN ('draft', 'sent', 'partial') GROUP BY i.product_id
  ), c AS (
    SELECT p.id, p.name, p.unit, p.stock, p.min_stock, round(coalesce(s.daily, 0), 3) AS daily, coalesce(o.q, 0) AS on_order,
           greatest(2 * p.min_stock, coalesce(s.daily, 0) * greatest(p_cover_days, 1)) - p.stock - coalesce(o.q, 0) AS need,
           p.pack_size, p.pack_unit, greatest(p.last_buy_price, p.buy_price) AS last_price, product_supplier(p.id) AS sup
    FROM products p LEFT JOIN s ON s.product_id = p.id LEFT JOIN o ON o.product_id = p.id
    WHERE p.tenant_id = app_tenant() AND NOT p.archived AND p.track_stock
      AND NOT EXISTS (SELECT 1 FROM recipe_items r WHERE r.tenant_id = p.tenant_id AND r.product_id = p.id)
      AND (p.stock + coalesce(o.q, 0) <= p.min_stock OR (s.daily > 0 AND p.stock + coalesce(o.q, 0) < s.daily * 7))
  )
  SELECT c.id, c.name, c.unit, c.stock, c.min_stock, c.daily, c.on_order,
         CASE WHEN c.pack_size > 0 AND c.pack_unit <> '' THEN ceil(c.need / c.pack_size) * c.pack_size
              WHEN unit_whole(c.unit) THEN ceil(c.need) ELSE round(c.need, 1) END,
         c.pack_size, c.pack_unit, c.last_price, c.sup, sp.name
  FROM c LEFT JOIN suppliers sp ON sp.tenant_id = app_tenant() AND sp.id = c.sup
  WHERE c.need > 0
  ORDER BY sp.name NULLS LAST, c.name
$$;

-- Buyurtma (faqat qoralama o'zgaradi). p: {id?, supplier_id, currency?, rate?, expected_on?, note?, items: [{product_id, qty, price}]}
CREATE FUNCTION po_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); oid uuid := (p->>'id')::uuid; st text; num int; cur text := coalesce(p->>'currency', 'UZS'); n int := 0; e jsonb;
BEGIN
  PERFORM tenant_writable();
  IF NOT EXISTS (SELECT 1 FROM suppliers WHERE tenant_id = t AND id = (p->>'supplier_id')::uuid) THEN PERFORM app_error('supplier_not_found'); END IF;
  IF jsonb_typeof(p->'items') <> 'array' OR jsonb_array_length(p->'items') NOT BETWEEN 1 AND 300 THEN PERFORM app_error('items_required'); END IF;
  IF cur = 'USD' AND coalesce((p->>'rate')::numeric, 0) <= 0 THEN PERFORM app_error('rate_required'); END IF;
  IF oid IS NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('po_number:' || t::text));
    SELECT coalesce(max(number), 0) + 1 INTO num FROM po_orders WHERE tenant_id = t;
    INSERT INTO po_orders (tenant_id, number, supplier_id, currency, rate, expected_on, note, created_by)
    VALUES (t, num, (p->>'supplier_id')::uuid, cur, CASE WHEN cur = 'USD' THEN (p->>'rate')::numeric END, (p->>'expected_on')::date,
            coalesce(btrim(p->>'note'), ''), app_user_id())
    RETURNING id INTO oid;
  ELSE
    SELECT status INTO st FROM po_orders WHERE tenant_id = t AND id = oid FOR UPDATE;
    IF st IS NULL THEN PERFORM app_error('po_not_found'); END IF;
    IF st <> 'draft' THEN PERFORM app_error('po_not_draft'); END IF;
    UPDATE po_orders SET supplier_id = (p->>'supplier_id')::uuid, currency = cur, rate = CASE WHEN cur = 'USD' THEN (p->>'rate')::numeric END,
           expected_on = (p->>'expected_on')::date, note = coalesce(btrim(p->>'note'), '')
    WHERE tenant_id = t AND id = oid;
    DELETE FROM po_items WHERE tenant_id = t AND order_id = oid;
  END IF;
  FOR e IN SELECT * FROM jsonb_array_elements(p->'items') LOOP
    n := n + 1;
    IF NOT EXISTS (SELECT 1 FROM products WHERE tenant_id = t AND id = (e->>'product_id')::uuid AND NOT archived) THEN
      PERFORM app_error('product_not_found', jsonb_build_object('product_ids', jsonb_build_array(e->>'product_id')));
    END IF;
    IF coalesce((e->>'qty')::numeric, 0) <= 0 OR coalesce((e->>'price')::numeric, -1) < 0 THEN PERFORM app_error('invalid_item'); END IF;
    INSERT INTO po_items (tenant_id, order_id, line_no, product_id, qty, price)
    VALUES (t, oid, n, (e->>'product_id')::uuid, (e->>'qty')::numeric, round((e->>'price')::numeric, CASE WHEN cur = 'USD' THEN 2 ELSE 0 END));
  END LOOP;
  -- Ta'minotchi tovarga eslab qolinadi (keyingi tavsiyada shu ta'minotchiga tushadi)
  UPDATE products SET supplier_id = (p->>'supplier_id')::uuid
  WHERE tenant_id = t AND supplier_id IS NULL AND id IN (SELECT (e2->>'product_id')::uuid FROM jsonb_array_elements(p->'items') e2);
  PERFORM audit('po.save', 'po_order', oid, p);
  RETURN (SELECT jsonb_build_object('id', id, 'number', number) FROM po_orders WHERE tenant_id = t AND id = oid);
EXCEPTION WHEN unique_violation THEN
  PERFORM app_error('duplicate_item');
END $$;

-- Holat: draft → sent; draft/sent/partial → cancelled; partial → received (qolgani kutilmaydi)
CREATE FUNCTION po_status(p_id uuid, p_status text) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); st text;
BEGIN
  PERFORM tenant_writable();
  SELECT status INTO st FROM po_orders WHERE tenant_id = t AND id = p_id FOR UPDATE;
  IF st IS NULL THEN PERFORM app_error('po_not_found'); END IF;
  IF NOT ((st = 'draft' AND p_status = 'sent') OR (st IN ('draft', 'sent', 'partial') AND p_status = 'cancelled')
          OR (st = 'partial' AND p_status = 'received')) THEN
    PERFORM app_error('invalid_status', jsonb_build_object('from', st, 'to', p_status));
  END IF;
  UPDATE po_orders SET status = p_status, sent_at = CASE WHEN p_status = 'sent' THEN now() ELSE sent_at END,
         closed_at = CASE WHEN p_status IN ('received', 'cancelled') THEN now() END
  WHERE tenant_id = t AND id = p_id;
  PERFORM audit('po.status', 'po_order', p_id, jsonb_build_object('from', st, 'to', p_status));
  RETURN jsonb_build_object('id', p_id, 'status', p_status);
END $$;

-- Qabul qilish. p: {order_id, payment_type, due_date?, items: [{product_id, qty, price?, expiry_date?}], idempotency_key?}
-- price — buyurtma valyutasida (berilmasa buyurtmadagi); so'mga kurs bo'yicha o'giriladi.
CREATE FUNCTION po_receive(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  t uuid := ctx_require(); o record; e jsonb; it record; items jsonb := '[]'::jsonb; pur jsonb; k text := p->>'idempotency_key';
  pid uuid; done boolean; res jsonb;
BEGIN
  PERFORM tenant_writable();
  SELECT * INTO o FROM po_orders WHERE tenant_id = t AND id = (p->>'order_id')::uuid FOR UPDATE;
  IF o.id IS NULL THEN PERFORM app_error('po_not_found'); END IF;
  -- Takroriy so'rov (ikki marta bosildi): o'sha javob, ikkinchi kirim yozilmaydi
  IF k IS NOT NULL THEN
    SELECT result INTO res FROM po_receipts WHERE tenant_id = t AND idem_key = k;
    IF res IS NOT NULL THEN RETURN res || '{"replayed": true}'::jsonb; END IF;
  END IF;
  IF o.status NOT IN ('sent', 'partial') THEN PERFORM app_error('po_not_open', jsonb_build_object('status', o.status)); END IF;
  IF jsonb_typeof(p->'items') <> 'array' OR jsonb_array_length(p->'items') = 0 THEN PERFORM app_error('items_required'); END IF;
  FOR e IN SELECT * FROM jsonb_array_elements(p->'items') LOOP
    SELECT * INTO it FROM po_items WHERE tenant_id = t AND order_id = o.id AND product_id = (e->>'product_id')::uuid FOR UPDATE;
    IF it.product_id IS NULL THEN PERFORM app_error('product_not_in_order'); END IF;
    IF coalesce((e->>'qty')::numeric, 0) <= 0 THEN PERFORM app_error('invalid_item'); END IF;
    UPDATE po_items SET received_qty = received_qty + (e->>'qty')::numeric WHERE tenant_id = t AND order_id = o.id AND product_id = it.product_id;
    items := items || jsonb_build_object('product_id', it.product_id, 'qty', (e->>'qty')::numeric,
      'buy_price', round(coalesce((e->>'price')::numeric, it.price) * coalesce(o.rate, 1))::bigint, 'expiry_date', e->>'expiry_date');
  END LOOP;
  pur := create_purchase(jsonb_build_object('payment_type', p->>'payment_type', 'supplier_id', o.supplier_id,
    'due_date', p->>'due_date', 'items', items));
  pid := (pur->>'id')::uuid;
  done := NOT EXISTS (SELECT 1 FROM po_items WHERE tenant_id = t AND order_id = o.id AND received_qty < qty);
  UPDATE po_orders SET status = CASE WHEN done THEN 'received' ELSE 'partial' END, closed_at = CASE WHEN done THEN now() END
  WHERE tenant_id = t AND id = o.id;
  res := jsonb_build_object('order_id', o.id, 'purchase_id', pid, 'total', pur->'total', 'status', CASE WHEN done THEN 'received' ELSE 'partial' END);
  INSERT INTO po_receipts (tenant_id, order_id, purchase_id, idem_key, result) VALUES (t, o.id, pid, k, res);
  PERFORM audit('po.receive', 'po_order', o.id, jsonb_build_object('purchase_id', pid, 'total', pur->'total'));
  RETURN res;
END $$;

-- Tovarning ta'minotchisini belgilash
CREATE FUNCTION product_set_supplier(p_product uuid, p_supplier uuid) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM tenant_writable();
  IF p_supplier IS NOT NULL AND NOT EXISTS (SELECT 1 FROM suppliers WHERE tenant_id = app_tenant() AND id = p_supplier) THEN
    PERFORM app_error('supplier_not_found');
  END IF;
  UPDATE products SET supplier_id = p_supplier, updated_at = now() WHERE tenant_id = app_tenant() AND id = p_product;
  IF NOT FOUND THEN PERFORM app_error('product_not_found'); END IF;
END $$;

-- Yangi ta'minotchi (nomi bir xil bo'lsa — o'sha). p: {name, phone?}
CREATE FUNCTION supplier_create(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE sid uuid;
BEGIN
  PERFORM tenant_writable();
  IF nullif(btrim(p->>'name'), '') IS NULL THEN PERFORM app_error('validation'); END IF;
  sid := resolve_supplier(jsonb_build_object('name', p->>'name', 'phone', p->>'phone'));
  PERFORM audit('supplier.create', 'supplier', sid, p);
  RETURN (SELECT jsonb_build_object('id', id, 'name', name, 'phone', phone) FROM suppliers WHERE tenant_id = app_tenant() AND id = sid);
END $$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON po_orders TO app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON po_items TO app_user;
GRANT SELECT, INSERT ON po_receipts TO app_user;
GRANT SELECT ON po_orders, po_items, po_receipts TO app_worker;
GRANT EXECUTE ON FUNCTION product_supplier(uuid), po_suggest(int), po_save(jsonb), po_status(uuid, text), po_receive(jsonb),
  product_set_supplier(uuid, uuid), supplier_create(jsonb) TO app_user;
