-- 039: Seriya raqami (IMEI) va kafolat (ERPNext Serial No, Warranty Claim). Modul warranty: telefon, maishiy texnika do'koni.
-- Kirimdan keyin har dona seriya raqami bilan ro'yxatga olinadi (ombor qoldig'i kirimda o'zgaradi, bu yerda — faqat raqamlar).
-- Sotish: tanlangan raqamlar → create_sale (qoldiq, tushum, tannarx va provodka kassadagidek) → raqam "sotilgan", mijoz, sana.
-- Sotuv bekor qilinsa (trigger) raqam yana omborda. Kafolat muddati = sotilgan kun + oylar.
-- Kafolat murojaati: qabul → ta'mirda → tayyor → topshirildi (natija: ta'mirlandi / almashtirildi / rad etildi).
-- Kafolat tugagan bo'lsa ta'mir pullik: to'lov provodkasi Dt kassa — Kt 9030. Almashtirilsa: eski dona "nuqsonli",
-- yangisi shu mijozga o'tadi (kafolat eski sotuv sanasidan davom etadi).

CREATE TABLE sn_units (
  tenant_id       uuid NOT NULL REFERENCES tenants(id),
  id              uuid NOT NULL DEFAULT uuid_v7(),
  product_id      uuid NOT NULL,
  serial          text NOT NULL CHECK (serial ~ '^[0-9A-Za-z/-]{3,40}$'),
  status          text NOT NULL DEFAULT 'in_stock' CHECK (status IN ('in_stock','sold','defective')),
  warranty_months smallint NOT NULL DEFAULT 12 CHECK (warranty_months BETWEEN 0 AND 120),
  received_on     date NOT NULL,
  sale_id         uuid,
  customer_name   text NOT NULL DEFAULT '' CHECK (length(customer_name) <= 160),
  customer_phone  text CHECK (customer_phone ~ '^\+998[0-9]{9}$'),
  sold_on         date,
  price           bigint CHECK (price >= 0),
  note            text NOT NULL DEFAULT '' CHECK (length(note) <= 300),
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, serial),
  FOREIGN KEY (tenant_id, product_id) REFERENCES products (tenant_id, id),
  FOREIGN KEY (tenant_id, sale_id) REFERENCES sales (tenant_id, id)
);
CREATE INDEX sn_units_product ON sn_units (tenant_id, product_id, status);
CREATE INDEX sn_units_sale ON sn_units (tenant_id, sale_id) WHERE sale_id IS NOT NULL;
CREATE INDEX sn_units_phone ON sn_units (tenant_id, customer_phone) WHERE customer_phone IS NOT NULL;

CREATE TABLE wc_claims (
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  id           uuid NOT NULL DEFAULT uuid_v7(),
  number       int NOT NULL,
  unit_id      uuid NOT NULL,
  complaint    text NOT NULL CHECK (length(complaint) BETWEEN 1 AND 1000),
  in_warranty  boolean NOT NULL,
  status       text NOT NULL DEFAULT 'received' CHECK (status IN ('received','in_repair','ready','closed')),
  outcome      text CHECK (outcome IN ('repaired','replaced','rejected')),
  resolution   text NOT NULL DEFAULT '' CHECK (length(resolution) <= 1000),
  new_unit_id  uuid,
  cost         bigint NOT NULL DEFAULT 0 CHECK (cost >= 0),
  payment_type text CHECK (payment_type IN ('naqd','karta','click_payme')),
  created_by   uuid NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  closed_at    timestamptz,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, number),
  FOREIGN KEY (tenant_id, unit_id) REFERENCES sn_units (tenant_id, id),
  FOREIGN KEY (tenant_id, new_unit_id) REFERENCES sn_units (tenant_id, id),
  CHECK (status <> 'closed' OR outcome IS NOT NULL),
  CHECK (cost = 0 OR payment_type IS NOT NULL)
);
CREATE INDEX wc_claims_unit ON wc_claims (tenant_id, unit_id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['sn_units', 'wc_claims'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
  END LOOP;
END $$;

CREATE FUNCTION sn_today() RETURNS date LANGUAGE sql STABLE AS $$ SELECT local_day(now(), timezone) FROM tenants WHERE id = app_tenant() $$;

-- Kafolat tugash kuni (sotilmagan — NULL)
CREATE FUNCTION sn_warranty_until(p_sold date, p_months int) RETURNS date
LANGUAGE sql IMMUTABLE AS $$ SELECT CASE WHEN p_sold IS NOT NULL THEN (p_sold + make_interval(months => p_months))::date END $$;

-- Ro'yxatga olish. p: {product_id, serials: [..], warranty_months?, received_on?, note?}
CREATE FUNCTION sn_receive(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); s text; dup text[] := '{}'; n int := 0; d date := coalesce((p->>'received_on')::date, sn_today());
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('warranty');
  IF NOT EXISTS (SELECT 1 FROM products WHERE tenant_id = t AND id = (p->>'product_id')::uuid) THEN PERFORM app_error('product_not_found'); END IF;
  IF jsonb_typeof(p->'serials') <> 'array' OR jsonb_array_length(p->'serials') = 0 OR jsonb_array_length(p->'serials') > 500 THEN PERFORM app_error('invalid_serial'); END IF;
  IF d > sn_today() THEN PERFORM app_error('invalid_date'); END IF;
  FOR s IN SELECT DISTINCT upper(btrim(x)) FROM jsonb_array_elements_text(p->'serials') x LOOP
    IF s !~ '^[0-9A-Z/-]{3,40}$' THEN PERFORM app_error('invalid_serial', jsonb_build_object('serial', s)); END IF;
    INSERT INTO sn_units (tenant_id, product_id, serial, warranty_months, received_on, note)
    VALUES (t, (p->>'product_id')::uuid, s, coalesce((p->>'warranty_months')::smallint, 12), d, coalesce(btrim(p->>'note'), ''))
    ON CONFLICT (tenant_id, serial) DO NOTHING;
    IF FOUND THEN n := n + 1; ELSE dup := dup || s; END IF;
  END LOOP;
  IF cardinality(dup) > 0 THEN PERFORM app_error('serial_exists', jsonb_build_object('serials', dup)); END IF;
  PERFORM audit('sn.receive', 'product', (p->>'product_id')::uuid, jsonb_build_object('count', n));
  RETURN jsonb_build_object('count', n);
END $$;

-- Sotish. p: {serials: [..], payment_type, customer?: {name, phone}, discount?, idempotency_key?}
CREATE FUNCTION sn_sell(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); k text := p->>'idempotency_key'; prev jsonb; items jsonb; cnt int; want int; sale jsonb; bad text;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('warranty');
  IF k IS NOT NULL THEN
    SELECT response INTO prev FROM idempotency_keys WHERE tenant_id = t AND key = k AND response IS NOT NULL;
    IF prev IS NOT NULL THEN RETURN prev || '{"replayed": true}'::jsonb; END IF;
  END IF;
  SELECT count(DISTINCT upper(btrim(x))) INTO want FROM jsonb_array_elements_text(coalesce(p->'serials', '[]')) x;
  IF want = 0 OR want > 100 THEN PERFORM app_error('invalid_serial'); END IF;
  PERFORM 1 FROM sn_units WHERE tenant_id = t AND serial IN (SELECT upper(btrim(x)) FROM jsonb_array_elements_text(p->'serials') x) ORDER BY id FOR UPDATE;
  SELECT x INTO bad FROM (SELECT DISTINCT upper(btrim(x)) x FROM jsonb_array_elements_text(p->'serials') x) s
  WHERE NOT EXISTS (SELECT 1 FROM sn_units u WHERE u.tenant_id = t AND u.serial = s.x AND u.status = 'in_stock') LIMIT 1;
  IF bad IS NOT NULL THEN PERFORM app_error('serial_not_available', jsonb_build_object('serial', bad)); END IF;
  SELECT jsonb_agg(jsonb_build_object('product_id', product_id, 'qty', c)), sum(c) INTO items, cnt
  FROM (SELECT product_id, count(*) AS c FROM sn_units WHERE tenant_id = t AND serial IN (SELECT upper(btrim(x)) FROM jsonb_array_elements_text(p->'serials') x)
        GROUP BY product_id ORDER BY product_id) g;
  sale := create_sale(jsonb_strip_nulls(jsonb_build_object('idempotency_key', k, 'payment_type', p->>'payment_type', 'items', items,
            'discount', p->'discount', 'customer', CASE WHEN p->'customer'->>'phone' IS NOT NULL OR p->>'payment_type' = 'nasiya' THEN p->'customer' END)));
  UPDATE sn_units u SET status = 'sold', sale_id = (sale->>'id')::uuid, sold_on = sn_today(), price = pr.sell_price,
    customer_name = coalesce(btrim(p->'customer'->>'name'), ''), customer_phone = nullif(p->'customer'->>'phone', '')
  FROM products pr
  WHERE u.tenant_id = t AND u.serial IN (SELECT upper(btrim(x)) FROM jsonb_array_elements_text(p->'serials') x) AND pr.tenant_id = u.tenant_id AND pr.id = u.product_id;
  PERFORM audit('sn.sell', 'sale', (sale->>'id')::uuid, jsonb_build_object('serials', p->'serials'));
  RETURN sale || jsonb_build_object('units', cnt);
END $$;

-- Sotuv bekor qilinsa — raqamlar yana omborda
CREATE FUNCTION sn_on_sale_cancel() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE sn_units SET status = 'in_stock', sale_id = NULL, sold_on = NULL, price = NULL, customer_name = '', customer_phone = NULL
  WHERE tenant_id = NEW.tenant_id AND sale_id = NEW.id AND status = 'sold';
  RETURN NULL;
END $$;
CREATE TRIGGER sales_sn_cancel AFTER UPDATE OF status ON sales
  FOR EACH ROW WHEN (NEW.status = 'cancelled' AND OLD.status IS DISTINCT FROM 'cancelled') EXECUTE FUNCTION sn_on_sale_cancel();

-- Qo'lda: nuqsonli deb belgilash yoki omborga qaytarish. p: {id, status: in_stock|defective, note?}
CREATE FUNCTION sn_set_status(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); u record; ns text := p->>'status';
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('warranty');
  SELECT * INTO u FROM sn_units WHERE tenant_id = t AND id = (p->>'id')::uuid FOR UPDATE;
  IF u.id IS NULL THEN PERFORM app_error('serial_not_found'); END IF;
  IF ns NOT IN ('in_stock', 'defective') OR u.status = 'sold' THEN PERFORM app_error('invalid_status', jsonb_build_object('from', u.status, 'to', ns)); END IF;
  UPDATE sn_units SET status = ns, note = coalesce(btrim(p->>'note'), note) WHERE tenant_id = t AND id = u.id;
  PERFORM audit('sn.status', 'sn_unit', u.id, jsonb_build_object('from', u.status, 'to', ns));
  RETURN jsonb_build_object('id', u.id, 'status', ns);
END $$;

-- Kafolat murojaati. p: {serial, complaint}
CREATE FUNCTION wc_claim_create(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); u record; cid uuid; num int; inw boolean;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('warranty');
  SELECT * INTO u FROM sn_units WHERE tenant_id = t AND serial = upper(btrim(p->>'serial')) FOR UPDATE;
  IF u.id IS NULL THEN PERFORM app_error('serial_not_found'); END IF;
  IF u.status <> 'sold' THEN PERFORM app_error('serial_not_sold'); END IF;
  IF EXISTS (SELECT 1 FROM wc_claims WHERE tenant_id = t AND unit_id = u.id AND status <> 'closed') THEN PERFORM app_error('claim_open'); END IF;
  inw := sn_warranty_until(u.sold_on, u.warranty_months) >= sn_today();
  PERFORM pg_advisory_xact_lock(hashtext('wc_number:' || t::text));
  SELECT coalesce(max(number), 0) + 1 INTO num FROM wc_claims WHERE tenant_id = t;
  INSERT INTO wc_claims (tenant_id, number, unit_id, complaint, in_warranty, created_by)
  VALUES (t, num, u.id, btrim(p->>'complaint'), inw, app_user_id()) RETURNING id INTO cid;
  PERFORM audit('wc.claim', 'wc_claim', cid, p);
  RETURN jsonb_build_object('id', cid, 'number', num, 'in_warranty', inw);
END $$;

-- Holat. p: {id, status, outcome?, resolution?, new_serial?, cost?, payment_type?}
-- received → in_repair → ready; istalgan ochiq holatdan closed (natija bilan). Kafolatda bo'lsa ta'mir bepul (cost = 0).
CREATE FUNCTION wc_status(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); c record; u record; nu record; nid uuid; ns text := p->>'status'; oc text := p->>'outcome'; amt bigint := coalesce((p->>'cost')::bigint, 0);
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('warranty');
  SELECT * INTO c FROM wc_claims WHERE tenant_id = t AND id = (p->>'id')::uuid FOR UPDATE;
  IF c.id IS NULL THEN PERFORM app_error('claim_not_found'); END IF;
  IF c.status = 'closed' THEN PERFORM app_error('claim_closed'); END IF;
  IF NOT ((c.status = 'received' AND ns IN ('in_repair', 'closed')) OR (c.status = 'in_repair' AND ns IN ('ready', 'closed')) OR (c.status = 'ready' AND ns = 'closed')) THEN
    PERFORM app_error('invalid_status', jsonb_build_object('from', c.status, 'to', ns));
  END IF;
  IF ns = 'closed' THEN
    IF oc IS NULL OR oc NOT IN ('repaired', 'replaced', 'rejected') THEN PERFORM app_error('outcome_required'); END IF;
    IF amt < 0 OR (c.in_warranty AND oc <> 'rejected' AND amt > 0) THEN PERFORM app_error('invalid_amount'); END IF;
    IF amt > 0 AND coalesce(p->>'payment_type', '') NOT IN ('naqd','karta','click_payme') THEN PERFORM app_error('invalid_payment_type'); END IF;
    IF oc = 'replaced' THEN
      SELECT * INTO u FROM sn_units WHERE tenant_id = t AND id = c.unit_id FOR UPDATE;
      SELECT * INTO nu FROM sn_units WHERE tenant_id = t AND serial = upper(btrim(p->>'new_serial')) FOR UPDATE;
      IF nu.id IS NULL THEN PERFORM app_error('serial_not_found'); END IF;
      IF nu.status <> 'in_stock' THEN PERFORM app_error('serial_not_available', jsonb_build_object('serial', nu.serial)); END IF;
      nid := nu.id;
      UPDATE sn_units SET status = 'sold', sale_id = u.sale_id, sold_on = u.sold_on, price = u.price, customer_name = u.customer_name,
        customer_phone = u.customer_phone, warranty_months = u.warranty_months WHERE tenant_id = t AND id = nu.id;
      UPDATE sn_units SET status = 'defective', note = btrim('Almashtirildi: ' || nu.serial || ' ' || note) WHERE tenant_id = t AND id = u.id;
    END IF;
  END IF;
  UPDATE wc_claims SET status = ns, outcome = CASE WHEN ns = 'closed' THEN oc END, resolution = coalesce(btrim(p->>'resolution'), resolution),
    new_unit_id = nid,
    cost = CASE WHEN ns = 'closed' THEN amt ELSE 0 END, payment_type = CASE WHEN ns = 'closed' AND amt > 0 THEN p->>'payment_type' END,
    closed_at = CASE WHEN ns = 'closed' THEN now() END
  WHERE tenant_id = t AND id = c.id;
  PERFORM audit('wc.status', 'wc_claim', c.id, jsonb_build_object('from', c.status, 'to', ns, 'outcome', oc, 'cost', amt));
  RETURN jsonb_build_object('id', c.id, 'status', ns);
END $$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON sn_units, wc_claims TO app_user;
GRANT SELECT ON sn_units, wc_claims TO app_worker;
GRANT EXECUTE ON FUNCTION sn_today(), sn_warranty_until(date, int), sn_receive(jsonb), sn_sell(jsonb), sn_on_sale_cancel(), sn_set_status(jsonb),
  wc_claim_create(jsonb), wc_status(jsonb) TO app_user;
