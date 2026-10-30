-- 018: Dorixona moduli (ERPNext Healthcare qismi: dori ma'lumoti, retsept jurnali).
-- 1) Dori ma'lumoti (products): xalqaro nomi (inn — ta'sir qiluvchi modda), ishlab chiqaruvchi, shakli va dozasi, rx (retsept bilan).
--    Analoglar — inn bir xil tovarlar.
-- 2) Retseptli dori faqat retsept bilan sotiladi: sale_items triggeri (dorixona moduli yoqilgan do'konda) tekshiradi —
--    kassa, oflayn navbat va boshqa yo'llar bir xil qoidaga bo'ysunadi. Retsept pharm_create_sale orqali yoziladi.
-- 3) Retseptlar jurnali (pharm_prescriptions): raqam, shifokor, sana, bemor — sotuvga bog'langan.

ALTER TABLE products ADD COLUMN inn text NOT NULL DEFAULT '' CHECK (length(inn) <= 120);
ALTER TABLE products ADD COLUMN manufacturer text NOT NULL DEFAULT '' CHECK (length(manufacturer) <= 120);
ALTER TABLE products ADD COLUMN dosage_form text NOT NULL DEFAULT '' CHECK (length(dosage_form) <= 80);
ALTER TABLE products ADD COLUMN rx boolean NOT NULL DEFAULT false;
CREATE INDEX products_inn ON products (tenant_id, lower(inn)) WHERE inn <> '';

CREATE TABLE pharm_prescriptions (
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  sale_id    uuid NOT NULL,
  number     text NOT NULL CHECK (length(number) BETWEEN 1 AND 40),
  doctor     text NOT NULL CHECK (length(doctor) BETWEEN 2 AND 120),
  issued_on  date,
  patient    text NOT NULL DEFAULT '' CHECK (length(patient) <= 120),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, sale_id),
  FOREIGN KEY (tenant_id, sale_id) REFERENCES sales (tenant_id, id)
);
CREATE INDEX pharm_prescriptions_time ON pharm_prescriptions (tenant_id, created_at DESC);
ALTER TABLE pharm_prescriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE pharm_prescriptions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pharm_prescriptions USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant());

-- Retseptli dori sotuvi: retsept bo'lmasa — rad (faqat dorixona moduli yoqilgan do'konda)
CREATE FUNCTION sale_items_rx_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE nm text;
BEGIN
  SELECT name INTO nm FROM products WHERE tenant_id = NEW.tenant_id AND id = NEW.product_id AND rx;
  IF nm IS NOT NULL AND coalesce(current_setting('app.rx_prescription', true), '') <> '1'
     AND EXISTS (SELECT 1 FROM tenants WHERE id = NEW.tenant_id AND 'pharmacy' = ANY (modules)) THEN
    PERFORM app_error('prescription_required', jsonb_build_object('product_id', NEW.product_id, 'name', nm));
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER sale_items_rx_guard BEFORE INSERT ON sale_items FOR EACH ROW EXECUTE FUNCTION sale_items_rx_guard();

-- Dori ma'lumoti. p: {id, inn?, manufacturer?, dosage_form?, rx?}
CREATE FUNCTION set_drug_info(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); pid uuid := (p->>'id')::uuid;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('pharmacy');
  UPDATE products SET inn = coalesce(btrim(p->>'inn'), inn), manufacturer = coalesce(btrim(p->>'manufacturer'), manufacturer),
         dosage_form = coalesce(btrim(p->>'dosage_form'), dosage_form), rx = coalesce((p->>'rx')::boolean, rx), updated_at = now()
  WHERE tenant_id = t AND id = pid;
  IF NOT FOUND THEN PERFORM app_error('product_not_found'); END IF;
  PERFORM audit('pharm.drug_info', 'product', pid, p);
  RETURN jsonb_build_object('id', pid);
END $$;

-- Retsept bilan sotuv: create_sale + jurnal. p: create_sale maydonlari + prescription: {number, doctor, issued_on?, patient?}
-- Retseptsiz chaqirilsa — oddiy sotuv (retseptli dori bo'lsa trigger rad etadi).
CREATE FUNCTION pharm_create_sale(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  t   uuid := ctx_require();
  tz  text;
  rx  jsonb := p->'prescription';
  res jsonb;
BEGIN
  tz := tenant_writable();
  IF rx IS NULL OR rx = 'null'::jsonb THEN RETURN create_sale(p); END IF;
  PERFORM require_module('pharmacy');
  IF coalesce(btrim(rx->>'number'), '') = '' OR length(btrim(coalesce(rx->>'doctor', ''))) < 2 THEN
    PERFORM app_error('prescription_invalid');
  END IF;
  IF (rx->>'issued_on')::date > local_day(now(), tz) OR (rx->>'issued_on')::date < local_day(now(), tz) - 365 THEN
    PERFORM app_error('prescription_invalid', jsonb_build_object('field', 'issued_on'));
  END IF;
  PERFORM set_config('app.rx_prescription', '1', true);
  res := create_sale(p - 'prescription');
  PERFORM set_config('app.rx_prescription', '', true);
  -- Takror so'rovda (idempotency) sotuv o'sha — jurnalga ikkinchi marta yozilmaydi
  INSERT INTO pharm_prescriptions (tenant_id, sale_id, number, doctor, issued_on, patient, created_by)
  VALUES (t, (res->>'id')::uuid, btrim(rx->>'number'), btrim(rx->>'doctor'), (rx->>'issued_on')::date,
          coalesce(btrim(rx->>'patient'), ''), app_user_id())
  ON CONFLICT (tenant_id, sale_id) DO NOTHING;
  PERFORM audit('pharm.prescription', 'sale', (res->>'id')::uuid, rx);
  RETURN res;
END $$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT SELECT, INSERT ON pharm_prescriptions TO app_user;
GRANT SELECT ON pharm_prescriptions TO app_worker;
GRANT EXECUTE ON FUNCTION sale_items_rx_guard(), set_drug_info(jsonb), pharm_create_sale(jsonb) TO app_user;
