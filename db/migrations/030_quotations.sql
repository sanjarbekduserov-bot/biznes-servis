-- 030: Tijorat takliflari (ERPNext: Quotation). Mijozga narx taklifi: tovarlar, kelishilgan narx, amal qilish muddati.
-- Holat: draft → sent → accepted / rejected; accepted (yoki sent) → converted (sotuv). Muddati o'tgani ro'yxatda "eskirgan".
-- Sotuvga aylantirish create_sale orqali: miqdorlar taklifdagi, narx farqi chegirma (taklif summasi chakana narxdan
-- yuqori bo'lsa — quote_above_list; ombor yetmasa — create_sale xatosi). Sotuv idempotent.

CREATE TABLE q_quotes (
  tenant_id      uuid NOT NULL REFERENCES tenants(id),
  id             uuid NOT NULL DEFAULT uuid_v7(),
  number         int NOT NULL,
  customer_id    uuid,
  customer_name  text NOT NULL CHECK (length(customer_name) BETWEEN 1 AND 160),
  customer_phone text NOT NULL DEFAULT '' CHECK (customer_phone = '' OR customer_phone ~ '^\+998[0-9]{9}$'),
  valid_until    date NOT NULL,
  status         text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','sent','accepted','rejected','converted')),
  note           text NOT NULL DEFAULT '' CHECK (length(note) <= 1000),
  sale_id        uuid,
  created_by     uuid NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  closed_at      timestamptz,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, number),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id),
  FOREIGN KEY (tenant_id, sale_id) REFERENCES sales (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES users (tenant_id, id)
);
CREATE INDEX q_quotes_status ON q_quotes (tenant_id, status, created_at DESC);

CREATE TABLE q_items (
  tenant_id  uuid NOT NULL,
  quote_id   uuid NOT NULL,
  line_no    smallint NOT NULL,
  product_id uuid NOT NULL,
  qty        numeric(14,3) NOT NULL CHECK (qty > 0 AND qty <= 1000000),
  price      bigint NOT NULL CHECK (price >= 0),
  PRIMARY KEY (tenant_id, quote_id, line_no),
  UNIQUE (tenant_id, quote_id, product_id),
  FOREIGN KEY (tenant_id, quote_id) REFERENCES q_quotes (tenant_id, id),
  FOREIGN KEY (tenant_id, product_id) REFERENCES products (tenant_id, id)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['q_quotes', 'q_items'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
  END LOOP;
END $$;

CREATE FUNCTION q_total(p_quote uuid) RETURNS bigint
LANGUAGE sql STABLE AS $$ SELECT coalesce(sum(round(qty * price)), 0)::bigint FROM q_items WHERE tenant_id = app_tenant() AND quote_id = p_quote $$;

-- Taklif (qoralama yoki yuborilgan — o'zgartirsa bo'ladi). p: {id?, customer_id?, customer_name, customer_phone?, valid_until?, note?,
-- items: [{product_id, qty, price?}]} — narx berilmasa chakana narx.
CREATE FUNCTION q_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); qid uuid := (p->>'id')::uuid; st text; num int; n int := 0; e jsonb; cid uuid := (p->>'customer_id')::uuid;
        today date := local_day(now(), (SELECT timezone FROM tenants WHERE id = t)); nm text := btrim(p->>'customer_name'); ph text := coalesce(p->>'customer_phone', '');
BEGIN
  PERFORM tenant_writable();
  IF jsonb_typeof(p->'items') <> 'array' OR jsonb_array_length(p->'items') NOT BETWEEN 1 AND 200 THEN PERFORM app_error('items_required'); END IF;
  IF cid IS NOT NULL THEN
    SELECT coalesce(nullif(nm, ''), name), CASE WHEN ph = '' THEN coalesce(phone, '') ELSE ph END INTO nm, ph FROM customers WHERE tenant_id = t AND id = cid;
    IF NOT FOUND THEN PERFORM app_error('customer_not_found'); END IF;
  END IF;
  IF coalesce(nm, '') = '' THEN PERFORM app_error('customer_name_required'); END IF;
  IF (p->>'valid_until')::date < today THEN PERFORM app_error('invalid_date'); END IF;
  IF qid IS NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('q_number:' || t::text));
    SELECT coalesce(max(number), 0) + 1 INTO num FROM q_quotes WHERE tenant_id = t;
    INSERT INTO q_quotes (tenant_id, number, customer_id, customer_name, customer_phone, valid_until, note, created_by)
    VALUES (t, num, cid, nm, ph, coalesce((p->>'valid_until')::date, today + 14), coalesce(btrim(p->>'note'), ''), app_user_id())
    RETURNING id INTO qid;
  ELSE
    SELECT status INTO st FROM q_quotes WHERE tenant_id = t AND id = qid FOR UPDATE;
    IF st IS NULL THEN PERFORM app_error('quote_not_found'); END IF;
    IF st NOT IN ('draft', 'sent') THEN PERFORM app_error('quote_closed'); END IF;
    UPDATE q_quotes SET customer_id = cid, customer_name = nm, customer_phone = ph,
           valid_until = coalesce((p->>'valid_until')::date, valid_until), note = coalesce(btrim(p->>'note'), note)
    WHERE tenant_id = t AND id = qid;
    DELETE FROM q_items WHERE tenant_id = t AND quote_id = qid;
  END IF;
  FOR e IN SELECT * FROM jsonb_array_elements(p->'items') LOOP
    n := n + 1;
    IF NOT EXISTS (SELECT 1 FROM products WHERE tenant_id = t AND id = (e->>'product_id')::uuid AND NOT archived) THEN
      PERFORM app_error('product_not_found', jsonb_build_object('product_ids', jsonb_build_array(e->>'product_id')));
    END IF;
    IF coalesce((e->>'qty')::numeric, 0) <= 0 OR coalesce((e->>'price')::bigint, 0) < 0 THEN PERFORM app_error('invalid_item'); END IF;
    INSERT INTO q_items (tenant_id, quote_id, line_no, product_id, qty, price)
    VALUES (t, qid, n, (e->>'product_id')::uuid, (e->>'qty')::numeric,
            coalesce((e->>'price')::bigint, (SELECT sell_price FROM products WHERE tenant_id = t AND id = (e->>'product_id')::uuid)));
  END LOOP;
  PERFORM audit('quote.save', 'quote', qid, p);
  RETURN (SELECT jsonb_build_object('id', id, 'number', number, 'total', q_total(id)) FROM q_quotes WHERE tenant_id = t AND id = qid);
EXCEPTION WHEN unique_violation THEN
  PERFORM app_error('duplicate_item');
END $$;

-- Holat: draft → sent; draft/sent → accepted / rejected; rejected → sent (qayta taklif)
CREATE FUNCTION q_status(p_id uuid, p_status text) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); st text;
BEGIN
  PERFORM tenant_writable();
  SELECT status INTO st FROM q_quotes WHERE tenant_id = t AND id = p_id FOR UPDATE;
  IF st IS NULL THEN PERFORM app_error('quote_not_found'); END IF;
  IF NOT ((st IN ('draft', 'rejected') AND p_status = 'sent') OR (st IN ('draft', 'sent') AND p_status IN ('accepted', 'rejected'))) THEN
    PERFORM app_error('invalid_status', jsonb_build_object('from', st, 'to', p_status));
  END IF;
  UPDATE q_quotes SET status = p_status, closed_at = CASE WHEN p_status = 'rejected' THEN now() END WHERE tenant_id = t AND id = p_id;
  PERFORM audit('quote.status', 'quote', p_id, jsonb_build_object('from', st, 'to', p_status));
  RETURN jsonb_build_object('id', p_id, 'status', p_status);
END $$;

-- Sotuvga aylantirish. p: {id, payment_type, due_date?, idempotency_key}
CREATE FUNCTION q_convert(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); q record; items jsonb; gross bigint; tot bigint; sale jsonb; cust jsonb;
BEGIN
  PERFORM tenant_writable();
  SELECT * INTO q FROM q_quotes WHERE tenant_id = t AND id = (p->>'id')::uuid FOR UPDATE;
  IF q.id IS NULL THEN PERFORM app_error('quote_not_found'); END IF;
  IF q.status = 'converted' THEN
    RETURN (SELECT jsonb_build_object('id', id, 'total', total, 'payment_type', payment_type, 'replayed', true, 'quote_id', q.id)
            FROM sales WHERE tenant_id = t AND id = q.sale_id);
  END IF;
  IF q.status NOT IN ('sent', 'accepted') THEN PERFORM app_error('quote_not_accepted', jsonb_build_object('status', q.status)); END IF;
  SELECT jsonb_agg(jsonb_build_object('product_id', i.product_id, 'qty', i.qty) ORDER BY i.line_no), sum(round(i.qty * pr.sell_price))::bigint
  INTO items, gross
  FROM q_items i JOIN products pr ON pr.tenant_id = i.tenant_id AND pr.id = i.product_id WHERE i.tenant_id = t AND i.quote_id = q.id;
  tot := q_total(q.id);
  IF tot > gross THEN PERFORM app_error('quote_above_list', jsonb_build_object('total', tot, 'list', gross)); END IF;
  cust := CASE WHEN q.customer_id IS NOT NULL THEN jsonb_build_object('id', q.customer_id)
               WHEN q.customer_phone <> '' THEN jsonb_build_object('name', q.customer_name, 'phone', q.customer_phone)
               WHEN p->>'payment_type' = 'nasiya' THEN jsonb_build_object('name', q.customer_name) END;
  sale := create_sale(jsonb_strip_nulls(jsonb_build_object('idempotency_key', p->>'idempotency_key', 'payment_type', p->>'payment_type',
    'items', items, 'discount', CASE WHEN gross > tot THEN gross - tot END, 'customer', cust, 'due_date', p->>'due_date')));
  UPDATE q_quotes SET status = 'converted', sale_id = (sale->>'id')::uuid, closed_at = now(),
         customer_id = coalesce(customer_id, (sale->>'customer_id')::uuid)
  WHERE tenant_id = t AND id = q.id;
  PERFORM audit('quote.convert', 'quote', q.id, jsonb_build_object('sale_id', sale->>'id', 'total', sale->'total'));
  RETURN sale || jsonb_build_object('quote_id', q.id);
END $$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON q_quotes TO app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON q_items TO app_user;
GRANT SELECT ON q_quotes, q_items TO app_worker;
GRANT EXECUTE ON FUNCTION q_total(uuid), q_save(jsonb), q_status(uuid, text), q_convert(jsonb) TO app_user;
