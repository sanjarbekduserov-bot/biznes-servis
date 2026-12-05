-- 019: Ishlab chiqarish moduli (ERPNext: BOM, Work Order, Manufacture Stock Entry).
-- Texnologik karta (prod_bom_items) — 1 birlik mahsulot uchun xom ashyo. Restoran retseptidan (recipe_items) farqi:
-- xom ashyo ishlab chiqarilganda ayiriladi, sotuvda esa tayyor mahsulotning o'zi ayiriladi.
-- Buyurtma: planned → in_progress → done (xom ashyo chiqadi, tayyor mahsulot kiradi), bekor.
-- Tannarx: (xom ashyo + qo'shimcha xarajat) / chiqqan miqdor; mahsulot tannarxi o'rtachalanadi (014 dagi kabi).

ALTER TABLE stock_moves DROP CONSTRAINT stock_moves_kind_check;
ALTER TABLE stock_moves ADD CONSTRAINT stock_moves_kind_check
  CHECK (kind IN ('boshlangich','kirim','sotuv','qaytarish','tuzatish','kochirish','ishlab_chiqarish'));

CREATE TABLE prod_bom_items (
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  product_id    uuid NOT NULL,
  ingredient_id uuid NOT NULL,
  qty           numeric(14,4) NOT NULL CHECK (qty > 0),
  PRIMARY KEY (tenant_id, product_id, ingredient_id),
  FOREIGN KEY (tenant_id, product_id) REFERENCES products (tenant_id, id),
  FOREIGN KEY (tenant_id, ingredient_id) REFERENCES products (tenant_id, id),
  CHECK (product_id <> ingredient_id)
);

CREATE TABLE prod_orders (
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  id            uuid NOT NULL DEFAULT uuid_v7(),
  branch_id     uuid NOT NULL DEFAULT current_branch(),
  number        int NOT NULL,
  product_id    uuid NOT NULL,
  qty           numeric(14,3) NOT NULL CHECK (qty > 0),           -- reja
  produced_qty  numeric(14,3) CHECK (produced_qty > 0),          -- haqiqatda chiqdi
  status        text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned','in_progress','done','cancelled')),
  due_on        date,
  note          text NOT NULL DEFAULT '' CHECK (length(note) <= 500),
  material_cost bigint,
  extra_cost    bigint NOT NULL DEFAULT 0 CHECK (extra_cost >= 0),
  unit_cost     bigint,
  created_by    uuid NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  closed_at     timestamptz,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, product_id) REFERENCES products (tenant_id, id)
);
CREATE INDEX prod_orders_status ON prod_orders (tenant_id, status, created_at DESC);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['prod_bom_items', 'prod_orders'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
  END LOOP;
END $$;

-- Texnologik karta. p: {product_id, items: [{ingredient_id, qty}]} ([] — o'chiriladi). Ichma-ich karta yo'q (aylana bo'lmasin).
CREATE FUNCTION prod_set_bom(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); pid uuid := (p->>'product_id')::uuid; bad jsonb;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('production');
  PERFORM 1 FROM products WHERE tenant_id = t AND id = pid FOR UPDATE;
  IF NOT FOUND THEN PERFORM app_error('product_not_found'); END IF;
  IF jsonb_typeof(p->'items') <> 'array' OR jsonb_array_length(p->'items') > 60 THEN PERFORM app_error('items_count', jsonb_build_object('max', 60)); END IF;
  SELECT jsonb_agg(e) INTO bad FROM jsonb_array_elements(p->'items') e
  LEFT JOIN products i ON i.tenant_id = t AND i.id = (e->>'ingredient_id')::uuid
  WHERE i.id IS NULL OR i.archived OR i.id = pid OR coalesce((e->>'qty')::numeric, 0) <= 0
     OR EXISTS (SELECT 1 FROM prod_bom_items x WHERE x.tenant_id = t AND x.product_id = i.id);
  IF bad IS NOT NULL THEN PERFORM app_error('invalid_recipe', jsonb_build_object('items', bad)); END IF;
  IF jsonb_array_length(p->'items') > 0 AND EXISTS (SELECT 1 FROM prod_bom_items WHERE tenant_id = t AND ingredient_id = pid) THEN
    PERFORM app_error('invalid_recipe', jsonb_build_object('reason', 'xom ashyo o''zi texnologik kartali bo''lolmaydi'));
  END IF;
  DELETE FROM prod_bom_items WHERE tenant_id = t AND product_id = pid;
  INSERT INTO prod_bom_items (tenant_id, product_id, ingredient_id, qty)
  SELECT t, pid, (e->>'ingredient_id')::uuid, sum((e->>'qty')::numeric) FROM jsonb_array_elements(p->'items') e GROUP BY 1, 2, 3;
  PERFORM audit('prod.bom', 'product', pid, p);
  RETURN jsonb_build_object('product_id', pid, 'unit_cost',
    (SELECT round(coalesce(sum(b.qty * i.buy_price), 0)) FROM prod_bom_items b JOIN products i ON i.tenant_id = b.tenant_id AND i.id = b.ingredient_id
     WHERE b.tenant_id = t AND b.product_id = pid));
END $$;

-- Buyurtma. p: {id?, product_id?, qty?, due_on?, note?}
CREATE FUNCTION prod_order_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); oid uuid := (p->>'id')::uuid; st text; pid uuid; num int;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('production');
  IF oid IS NOT NULL THEN
    SELECT status, product_id INTO st, pid FROM prod_orders WHERE tenant_id = t AND id = oid FOR UPDATE;
    IF st IS NULL THEN PERFORM app_error('order_not_found'); END IF;
    IF st IN ('done', 'cancelled') THEN PERFORM app_error('order_closed'); END IF;
  END IF;
  pid := coalesce((p->>'product_id')::uuid, pid);
  IF NOT EXISTS (SELECT 1 FROM prod_bom_items WHERE tenant_id = t AND product_id = pid) THEN PERFORM app_error('bom_required'); END IF;
  IF coalesce((p->>'qty')::numeric, 1) <= 0 THEN PERFORM app_error('invalid_qty'); END IF;
  IF oid IS NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('prod_order_number:' || t::text));
    SELECT coalesce(max(number), 0) + 1 INTO num FROM prod_orders WHERE tenant_id = t;
    INSERT INTO prod_orders (tenant_id, number, product_id, qty, due_on, note, created_by)
    VALUES (t, num, pid, (p->>'qty')::numeric, (p->>'due_on')::date, coalesce(btrim(p->>'note'), ''), app_user_id())
    RETURNING id INTO oid;
  ELSE
    UPDATE prod_orders SET product_id = pid, qty = coalesce((p->>'qty')::numeric, qty),
           due_on = CASE WHEN p ? 'due_on' THEN (p->>'due_on')::date ELSE due_on END, note = coalesce(btrim(p->>'note'), note)
    WHERE tenant_id = t AND id = oid;
  END IF;
  PERFORM audit('prod.order_save', 'prod_order', oid, p);
  RETURN (SELECT jsonb_build_object('id', id, 'number', number) FROM prod_orders WHERE tenant_id = t AND id = oid);
END $$;

CREATE FUNCTION prod_order_status(p_id uuid, p_status text) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); st text;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('production');
  SELECT status INTO st FROM prod_orders WHERE tenant_id = t AND id = p_id FOR UPDATE;
  IF st IS NULL THEN PERFORM app_error('order_not_found'); END IF;
  IF NOT ((st = 'planned' AND p_status = 'in_progress') OR (p_status = 'cancelled' AND st IN ('planned', 'in_progress'))) THEN
    PERFORM app_error('invalid_status', jsonb_build_object('from', st, 'to', p_status));
  END IF;
  UPDATE prod_orders SET status = p_status, closed_at = CASE WHEN p_status = 'cancelled' THEN now() END WHERE tenant_id = t AND id = p_id;
  PERFORM audit('prod.order_status', 'prod_order', p_id, jsonb_build_object('from', st, 'to', p_status));
  RETURN jsonb_build_object('id', p_id, 'status', p_status);
END $$;

-- Bajarildi: haqiqiy miqdor bo'yicha xom ashyo chiqadi, tayyor mahsulot kiradi; tannarx hisoblanadi.
-- Xom ashyo yetmasa — insufficient_stock (filial qoldig'i triggeri). p: {id, produced_qty, extra_cost?}
CREATE FUNCTION prod_order_complete(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  t   uuid := ctx_require();
  o   record;
  q   numeric := (p->>'produced_qty')::numeric;
  ex  bigint := coalesce((p->>'extra_cost')::bigint, 0);
  r   record;
  mat numeric := 0;
  uc  bigint;
  cur_stock numeric;
  cur_price bigint;
  bad jsonb;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('production');
  SELECT * INTO o FROM prod_orders WHERE tenant_id = t AND id = (p->>'id')::uuid FOR UPDATE;
  IF NOT FOUND THEN PERFORM app_error('order_not_found'); END IF;
  IF o.status IN ('done', 'cancelled') THEN PERFORM app_error('order_closed'); END IF;
  IF q IS NULL OR q <= 0 OR q > 10000000 THEN PERFORM app_error('invalid_qty'); END IF;
  IF ex < 0 THEN PERFORM app_error('invalid_amount'); END IF;
  IF unit_whole((SELECT unit FROM products WHERE tenant_id = t AND id = o.product_id)) AND q <> trunc(q) THEN
    PERFORM app_error('qty_whole');
  END IF;

  -- Qulf: mahsulot va xom ashyo (ID tartibida)
  PERFORM 1 FROM products WHERE tenant_id = t AND id IN (
    SELECT o.product_id UNION SELECT ingredient_id FROM prod_bom_items WHERE tenant_id = t AND product_id = o.product_id)
  ORDER BY id FOR UPDATE;

  -- Yetmaydigan xom ashyo (jami qoldiq bo'yicha; filial qoldig'ini trigger tekshiradi)
  SELECT jsonb_agg(jsonb_build_object('product_id', i.id, 'name', i.name, 'stock', i.stock, 'requested', round(b.qty * q, 3))) INTO bad
  FROM prod_bom_items b JOIN products i ON i.tenant_id = b.tenant_id AND i.id = b.ingredient_id
  WHERE b.tenant_id = t AND b.product_id = o.product_id AND i.track_stock AND i.stock < round(b.qty * q, 3);
  IF bad IS NOT NULL THEN PERFORM app_error('insufficient_stock', jsonb_build_object('items', bad)); END IF;

  FOR r IN SELECT b.ingredient_id, round(b.qty * q, 3) AS need, i.buy_price, i.track_stock
           FROM prod_bom_items b JOIN products i ON i.tenant_id = b.tenant_id AND i.id = b.ingredient_id
           WHERE b.tenant_id = t AND b.product_id = o.product_id ORDER BY b.ingredient_id
  LOOP
    mat := mat + r.need * r.buy_price;
    IF r.track_stock THEN
      INSERT INTO stock_moves (tenant_id, product_id, kind, qty, ref_id, user_id)
      VALUES (t, r.ingredient_id, 'ishlab_chiqarish', -r.need, o.id, app_user_id());
      UPDATE products SET stock = stock - r.need, updated_at = now() WHERE tenant_id = t AND id = r.ingredient_id;
    END IF;
  END LOOP;

  uc := round((mat + ex) / q)::bigint;
  -- Tayyor mahsulot omborga; tannarx o'rtachalanadi
  SELECT stock, buy_price INTO cur_stock, cur_price FROM products WHERE tenant_id = t AND id = o.product_id;
  INSERT INTO stock_moves (tenant_id, product_id, kind, qty, ref_id, user_id)
  VALUES (t, o.product_id, 'ishlab_chiqarish', q, o.id, app_user_id());
  UPDATE products SET stock = stock + q, track_stock = true,
         buy_price = round((greatest(cur_stock, 0) * cur_price + q * uc) / (greatest(cur_stock, 0) + q))::bigint,
         last_buy_price = uc, updated_at = now()
  WHERE tenant_id = t AND id = o.product_id;

  UPDATE prod_orders SET status = 'done', produced_qty = q, material_cost = round(mat)::bigint, extra_cost = ex, unit_cost = uc, closed_at = now()
  WHERE tenant_id = t AND id = o.id;
  PERFORM audit('prod.order_done', 'prod_order', o.id, jsonb_build_object('produced', q, 'material_cost', round(mat), 'extra_cost', ex, 'unit_cost', uc));
  PERFORM emit('prod.done', jsonb_build_object('order_id', o.id, 'product_id', o.product_id, 'qty', q));
  RETURN jsonb_build_object('id', o.id, 'produced_qty', q, 'material_cost', round(mat), 'extra_cost', ex, 'unit_cost', uc);
END $$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT SELECT, INSERT, DELETE ON prod_bom_items TO app_user;
GRANT SELECT, INSERT, UPDATE ON prod_orders TO app_user;
GRANT SELECT ON prod_bom_items, prod_orders TO app_worker;
GRANT EXECUTE ON FUNCTION prod_set_bom(jsonb), prod_order_save(jsonb), prod_order_status(uuid, text), prod_order_complete(jsonb) TO app_user;
