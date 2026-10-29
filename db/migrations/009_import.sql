-- 4-bosqich: eski fayllardan import (TZ 2.0, 3.2 "Import" va 3.6 "Ko'chirish").
-- Tovarlar (narx, qoldiq, shtrix-kod) va mijozlarning boshlang'ich qarzlari jadvaldan ommaviy yuklanadi.
-- Har qator alohida tekshiriladi: xato qator boshqalarini to'xtatmaydi, xatolar ro'yxati qaytadi.
-- "Tekshirish" (dry_run) rejimi hamma narsani bajarib, oxirida bekor qiladi — natija oldindan ko'rinadi.

-- ---------------------------------------------------------------- boshlang'ich qarzlar

CREATE TABLE opening_debts (
  tenant_id   uuid NOT NULL,
  id          uuid NOT NULL DEFAULT uuid_v7(),
  customer_id uuid NOT NULL,
  amount      bigint NOT NULL CHECK (amount > 0),
  due_date    date,
  note        text NOT NULL DEFAULT '' CHECK (length(note) <= 300),
  user_id     uuid,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id)
);
CREATE UNIQUE INDEX opening_debts_customer ON opening_debts (tenant_id, customer_id);   -- bitta mijozga bitta boshlang'ich qarz
ALTER TABLE opening_debts ENABLE ROW LEVEL SECURITY;
ALTER TABLE opening_debts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON opening_debts USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant());

-- Mijozga yozilgan barcha qarzlar: nasiya sotuvlar + boshlang'ich qarz. security_invoker — chaqiruvchining RLS'i bilan.
CREATE VIEW nasiya_debits WITH (security_invoker = true) AS
  SELECT tenant_id, customer_id, total, due_date, created_at, 'sale'::text AS kind, id
  FROM sales WHERE payment_type = 'nasiya' AND status = 'done'
  UNION ALL
  SELECT tenant_id, customer_id, amount, due_date, created_at, 'opening', id FROM opening_debts;

CREATE OR REPLACE FUNCTION customer_balance(p_customer uuid) RETURNS bigint
LANGUAGE sql STABLE AS $$
  SELECT coalesce((SELECT sum(total) FROM nasiya_debits WHERE tenant_id = app_tenant() AND customer_id = p_customer), 0)
       - coalesce((SELECT sum(amount) FROM payments WHERE tenant_id = app_tenant() AND customer_id = p_customer), 0);
$$;

CREATE OR REPLACE FUNCTION debts_due(p_tenant uuid, p_today date) RETURNS jsonb
LANGUAGE sql STABLE AS $$
  WITH n AS (
    SELECT customer_id, sum(total) AS total, min(due_date) AS due_date
    FROM nasiya_debits WHERE tenant_id = p_tenant GROUP BY customer_id
  ), p AS (
    SELECT customer_id, sum(amount) AS paid FROM payments WHERE tenant_id = p_tenant GROUP BY customer_id
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'name', c.name, 'phone', c.phone, 'balance', n.total - coalesce(p.paid, 0),
           'days_left', n.due_date - p_today) ORDER BY n.due_date), '[]'::jsonb)
  FROM n JOIN customers c ON c.tenant_id = p_tenant AND c.id = n.customer_id
  LEFT JOIN p ON p.customer_id = n.customer_id
  WHERE n.total - coalesce(p.paid, 0) > 0 AND n.due_date <= p_today + 2;
$$;

-- Sheets nusxasidagi "Qarzlar" varag'i ham boshlang'ich qarzni hisobga oladi
CREATE OR REPLACE FUNCTION sheets_rows(p_tenant uuid, p_module text) RETURNS jsonb
LANGUAGE plpgsql STABLE AS $$
DECLARE tz text; since timestamptz := now() - interval '12 months'; r jsonb := '{}'::jsonb;
BEGIN
  SELECT timezone INTO tz FROM tenants WHERE id = p_tenant;
  IF p_module = 'shop' THEN
    r := r || jsonb_build_object('Tovarlar', jsonb_build_array(jsonb_build_array('Kod','Nomi','Kategoriya','Birlik','Kirim narxi','Sotuv narxi','Qoldiq','Min qoldiq','Shtrix-kodlar'))
      || coalesce((SELECT jsonb_agg(jsonb_build_array(sheet_text(p.code), sheet_text(p.name), sheet_text(p.category), p.unit,
                     p.buy_price, p.sell_price, p.stock, p.min_stock,
                     sheet_text((SELECT string_agg(b.code, ', ') FROM barcodes b WHERE b.tenant_id = p.tenant_id AND b.product_id = p.id)))
                   ORDER BY p.name)
                   FROM products p WHERE p.tenant_id = p_tenant AND NOT p.archived), '[]'::jsonb));
    r := r || jsonb_build_object('Sotuvlar', jsonb_build_array(jsonb_build_array('Sana','Vaqt','Tovar','Miqdor','Narx','Summa','Foyda','To''lov','Mijoz','Holat'))
      || coalesce((SELECT jsonb_agg(jsonb_build_array(to_char(s.created_at AT TIME ZONE tz, 'YYYY-MM-DD'), to_char(s.created_at AT TIME ZONE tz, 'HH24:MI'),
                     sheet_text(p.name), i.qty, i.price, i.amount, i.amount - i.cost,
                     s.payment_type, sheet_text(c.name), CASE WHEN s.status = 'done' THEN 'Sotildi' ELSE 'Bekor' END)
                   ORDER BY s.created_at DESC)
                   FROM sales s JOIN sale_items i ON i.tenant_id = s.tenant_id AND i.sale_id = s.id
                   JOIN products p ON p.tenant_id = i.tenant_id AND p.id = i.product_id
                   LEFT JOIN customers c ON c.tenant_id = s.tenant_id AND c.id = s.customer_id
                   WHERE s.tenant_id = p_tenant AND s.created_at >= since), '[]'::jsonb));
    r := r || jsonb_build_object('Qarzlar', jsonb_build_array(jsonb_build_array('Mijoz','Telefon','Qarz','Eng yaqin muddat'))
      || coalesce((SELECT jsonb_agg(jsonb_build_array(sheet_text(x.name), coalesce(x.phone, ''), x.balance, coalesce(x.due::text, '')) ORDER BY x.due NULLS LAST)
                   FROM (SELECT c.name, c.phone,
                                coalesce((SELECT sum(total) FROM nasiya_debits s WHERE s.tenant_id = c.tenant_id AND s.customer_id = c.id), 0)
                              - coalesce((SELECT sum(amount) FROM payments y WHERE y.tenant_id = c.tenant_id AND y.customer_id = c.id), 0) AS balance,
                                (SELECT min(due_date) FROM nasiya_debits s WHERE s.tenant_id = c.tenant_id AND s.customer_id = c.id) AS due
                         FROM customers c WHERE c.tenant_id = p_tenant) x WHERE x.balance > 0), '[]'::jsonb));
    r := r || jsonb_build_object('Kirimlar', jsonb_build_array(jsonb_build_array('Sana','Tovar','Miqdor','Kirim narxi','Summa','Yetkazib beruvchi','To''lov'))
      || coalesce((SELECT jsonb_agg(jsonb_build_array(to_char(pu.created_at AT TIME ZONE tz, 'YYYY-MM-DD'), sheet_text(p.name), i.qty, i.buy_price,
                     round(i.qty * i.buy_price)::bigint, sheet_text(pu.supplier), pu.payment_type) ORDER BY pu.created_at DESC)
                   FROM purchases pu JOIN purchase_items i ON i.tenant_id = pu.tenant_id AND i.purchase_id = pu.id
                   JOIN products p ON p.tenant_id = i.tenant_id AND p.id = i.product_id
                   WHERE pu.tenant_id = p_tenant AND pu.created_at >= since), '[]'::jsonb));
  ELSIF p_module = 'staff' THEN
    r := r || jsonb_build_object('Xodimlar', jsonb_build_array(jsonb_build_array('Ism','Lavozim','Telefon','Maosh turi','Maosh','Ish boshlanishi','Holat'))
      || coalesce((SELECT jsonb_agg(jsonb_build_array(sheet_text(e.name), sheet_text(e.position), coalesce(e.phone, ''),
                     CASE e.salary_type WHEN 'monthly' THEN 'Oylik' WHEN 'daily' THEN 'Kunlik' ELSE 'Soatbay' END,
                     e.salary_amount, to_char(e.work_start, 'HH24:MI'), CASE WHEN e.status = 'active' THEN 'Ishlayapti' ELSE 'Ketgan' END) ORDER BY e.name)
                   FROM employees e WHERE e.tenant_id = p_tenant), '[]'::jsonb));
    r := r || jsonb_build_object('Davomat', jsonb_build_array(jsonb_build_array('Sana','Xodim','Keldi','Ketdi','Soat','Kechikish (daq)'))
      || coalesce((SELECT jsonb_agg(jsonb_build_array(a.day::text, sheet_text(e.name), to_char(a.check_in AT TIME ZONE tz, 'HH24:MI'),
                     coalesce(to_char(a.check_out AT TIME ZONE tz, 'HH24:MI'), ''),
                     coalesce(round((extract(epoch FROM a.check_out - a.check_in) / 3600)::numeric, 2), 0), a.late_min) ORDER BY a.day DESC, e.name)
                   FROM attendance a JOIN employees e ON e.tenant_id = a.tenant_id AND e.id = a.employee_id
                   WHERE a.tenant_id = p_tenant AND a.day >= (since AT TIME ZONE tz)::date), '[]'::jsonb));
    r := r || jsonb_build_object('Avans va jarima', jsonb_build_array(jsonb_build_array('Sana','Xodim','Turi','Summa','Izoh','Holat'))
      || coalesce((SELECT jsonb_agg(jsonb_build_array(a.day::text, sheet_text(e.name),
                     CASE a.kind WHEN 'advance' THEN 'Avans' WHEN 'fine' THEN 'Jarima' ELSE 'Bonus' END, a.amount, sheet_text(a.note),
                     CASE WHEN a.cancelled THEN 'Bekor' ELSE '' END) ORDER BY a.day DESC)
                   FROM salary_adjustments a JOIN employees e ON e.tenant_id = a.tenant_id AND e.id = a.employee_id
                   WHERE a.tenant_id = p_tenant AND a.day >= (since AT TIME ZONE tz)::date), '[]'::jsonb));
    r := r || jsonb_build_object('Oylik to''lovlari', jsonb_build_array(jsonb_build_array('Oy','Xodim','Summa','Usul','Sana'))
      || coalesce((SELECT jsonb_agg(jsonb_build_array(to_char(p.month, 'YYYY-MM'), sheet_text(e.name), p.amount, p.method,
                     to_char(p.created_at AT TIME ZONE tz, 'YYYY-MM-DD')) ORDER BY p.created_at DESC)
                   FROM salary_payments p JOIN employees e ON e.tenant_id = p.tenant_id AND e.id = p.employee_id
                   WHERE p.tenant_id = p_tenant AND p.created_at >= since), '[]'::jsonb));
  ELSIF p_module = 'crm' THEN
    r := r || jsonb_build_object('Mijozlar', jsonb_build_array(jsonb_build_array('Ism','Telefon','Kompaniya','Manba','Izoh','Qo''shilgan'))
      || coalesce((SELECT jsonb_agg(jsonb_build_array(sheet_text(c.name), coalesce(c.phone, ''), sheet_text(c.company), sheet_text(c.source),
                     sheet_text(c.note), to_char(c.created_at AT TIME ZONE tz, 'YYYY-MM-DD')) ORDER BY c.name)
                   FROM crm_contacts c WHERE c.tenant_id = p_tenant), '[]'::jsonb));
    r := r || jsonb_build_object('Buyurtmalar', jsonb_build_array(jsonb_build_array('Sana','Mijoz','Buyurtma','Summa','To''langan','Bosqich','Muddat','Mas''ul'))
      || coalesce((SELECT jsonb_agg(jsonb_build_array(to_char(o.created_at AT TIME ZONE tz, 'YYYY-MM-DD'), sheet_text(c.name), sheet_text(o.title), o.amount,
                     coalesce((SELECT sum(amount) FROM crm_payments y WHERE y.tenant_id = o.tenant_id AND y.order_id = o.id), 0),
                     CASE o.stage WHEN 'new' THEN 'Yangi' WHEN 'contacted' THEN 'Gaplashildi' WHEN 'proposal' THEN 'Taklif'
                                  WHEN 'won' THEN 'Yutildi' ELSE 'Yo''qotildi' END,
                     coalesce(o.due_date::text, ''), sheet_text(u.name)) ORDER BY o.created_at DESC)
                   FROM crm_orders o JOIN crm_contacts c ON c.tenant_id = o.tenant_id AND c.id = o.contact_id
                   LEFT JOIN users u ON u.tenant_id = o.tenant_id AND u.id = o.assignee_id
                   WHERE o.tenant_id = p_tenant AND (o.stage NOT IN ('won','lost') OR o.created_at >= since)), '[]'::jsonb));
    r := r || jsonb_build_object('Muloqot', jsonb_build_array(jsonb_build_array('Sana','Mijoz','Turi','Matn','Muddat','Bajarildi'))
      || coalesce((SELECT jsonb_agg(jsonb_build_array(to_char(a.created_at AT TIME ZONE tz, 'YYYY-MM-DD HH24:MI'), sheet_text(c.name),
                     CASE a.kind WHEN 'call' THEN 'Qo''ng''iroq' WHEN 'meeting' THEN 'Uchrashuv' WHEN 'note' THEN 'Izoh' ELSE 'Vazifa' END,
                     sheet_text(a.text), coalesce(to_char(a.due_at AT TIME ZONE tz, 'YYYY-MM-DD HH24:MI'), ''),
                     CASE WHEN a.done_at IS NOT NULL THEN 'Ha' ELSE '' END) ORDER BY a.created_at DESC)
                   FROM crm_activities a JOIN crm_contacts c ON c.tenant_id = a.tenant_id AND c.id = a.contact_id
                   WHERE a.tenant_id = p_tenant AND a.created_at >= since), '[]'::jsonb));
  END IF;
  RETURN r;
END $$;

-- ---------------------------------------------------------------- import: tovarlar

-- p: {rows: [{code, name?, category?, unit?, buy_price?, sell_price?, stock?, min_stock?, barcode?}], dry_run?}
-- Kod bo'yicha: yangi — yaratiladi (stock — boshlang'ich qoldiq); mavjud — berilgan maydonlar yangilanadi,
-- stock berilgan va farq qilsa — "Import" sababi bilan tuzatish harakati (audit va stock_moves'da ko'rinadi).
CREATE FUNCTION import_products(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  t uuid := ctx_require();
  r jsonb; i int := 0; created int := 0; updated int := 0; errs jsonb := '[]'::jsonb;
  pid uuid; v_code text; msg text; det text; dry boolean := coalesce((p->>'dry_run')::boolean, false);
BEGIN
  PERFORM tenant_writable();
  IF jsonb_typeof(p->'rows') <> 'array' OR jsonb_array_length(p->'rows') = 0 THEN PERFORM app_error('items_required'); END IF;
  IF jsonb_array_length(p->'rows') > 2000 THEN PERFORM app_error('items_count'); END IF;
  BEGIN
    FOR r IN SELECT * FROM jsonb_array_elements(p->'rows') LOOP
      i := i + 1;
      v_code := btrim(r->>'code');
      BEGIN
        IF v_code IS NULL OR v_code = '' THEN PERFORM app_error('code_required'); END IF;
        SELECT id INTO pid FROM products WHERE tenant_id = t AND products.code = btrim(r->>'code') FOR UPDATE;
        IF pid IS NULL THEN
          IF coalesce(btrim(r->>'name'), '') = '' THEN PERFORM app_error('name_required'); END IF;
          IF r->>'sell_price' IS NULL THEN PERFORM app_error('price_required'); END IF;
          pid := (create_product(jsonb_strip_nulls(jsonb_build_object(
            'code', v_code, 'name', r->>'name', 'category', r->>'category', 'unit', r->>'unit',
            'buy_price', r->'buy_price', 'sell_price', r->'sell_price', 'min_stock', r->'min_stock',
            'initial_stock', r->'stock',
            'barcodes', CASE WHEN coalesce(btrim(r->>'barcode'), '') <> '' THEN jsonb_build_array(btrim(r->>'barcode')) END)))->>'id')::uuid;
          created := created + 1;
        ELSE
          PERFORM update_product(jsonb_strip_nulls(jsonb_build_object(
            'id', pid, 'name', nullif(btrim(r->>'name'), ''), 'category', r->>'category', 'unit', r->>'unit',
            'buy_price', r->'buy_price', 'sell_price', r->'sell_price', 'min_stock', r->'min_stock')));
          IF r->>'stock' IS NOT NULL THEN
            PERFORM adjust_stock(jsonb_build_object('product_id', pid, 'actual_stock', r->'stock', 'reason', 'Import'));
          END IF;
          IF coalesce(btrim(r->>'barcode'), '') <> ''
             AND NOT EXISTS (SELECT 1 FROM barcodes b WHERE b.tenant_id = t AND b.code = btrim(r->>'barcode') AND b.product_id = pid) THEN
            PERFORM add_barcode(pid, btrim(r->>'barcode'));
          END IF;
          updated := updated + 1;
        END IF;
      EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT, det = PG_EXCEPTION_DETAIL;
        IF msg = 'tenant_readonly' THEN RAISE; END IF;
        errs := errs || jsonb_build_object('row', i, 'code', v_code, 'error', CASE WHEN SQLSTATE = 'P0001' THEN msg ELSE 'validation' END);
      END;
      pid := NULL;
    END LOOP;
    IF dry THEN RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'dry_run'; END IF;
  EXCEPTION WHEN SQLSTATE 'P0002' THEN
    NULL;   -- tekshirish rejimi: o'zgarishlar bekor, hisob natijasi qoladi
  END;
  IF NOT dry THEN
    PERFORM audit('import.products', 'tenant', t, jsonb_build_object('created', created, 'updated', updated, 'errors', jsonb_array_length(errs)));
  END IF;
  RETURN jsonb_build_object('dry_run', dry, 'total', i, 'created', created, 'updated', updated, 'errors', errs);
END $$;

-- ---------------------------------------------------------------- import: qarzlar

-- p: {rows: [{name, phone?, amount, due_date?, note?}], dry_run?}. Har mijozga bitta boshlang'ich qarz
-- (qayta import qilinsa ikki marta yozilmaydi — "already_imported").
CREATE FUNCTION import_debts(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  t uuid := ctx_require();
  r jsonb; i int := 0; created int := 0; total bigint := 0; errs jsonb := '[]'::jsonb;
  cid uuid; amt bigint; msg text; dry boolean := coalesce((p->>'dry_run')::boolean, false);
BEGIN
  PERFORM tenant_writable();
  IF jsonb_typeof(p->'rows') <> 'array' OR jsonb_array_length(p->'rows') = 0 THEN PERFORM app_error('items_required'); END IF;
  IF jsonb_array_length(p->'rows') > 2000 THEN PERFORM app_error('items_count'); END IF;
  BEGIN
    FOR r IN SELECT * FROM jsonb_array_elements(p->'rows') LOOP
      i := i + 1;
      BEGIN
        amt := (r->>'amount')::bigint;
        IF amt IS NULL OR amt <= 0 THEN PERFORM app_error('invalid_amount'); END IF;
        cid := resolve_customer(jsonb_strip_nulls(jsonb_build_object('name', r->>'name', 'phone', nullif(btrim(r->>'phone'), ''))));
        BEGIN
          INSERT INTO opening_debts (tenant_id, customer_id, amount, due_date, note, user_id)
          VALUES (t, cid, amt, (r->>'due_date')::date, coalesce(r->>'note', ''), app_user_id());
        EXCEPTION WHEN unique_violation THEN PERFORM app_error('already_imported');
        END;
        created := created + 1; total := total + amt;
      EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT;
        IF msg = 'tenant_readonly' THEN RAISE; END IF;
        errs := errs || jsonb_build_object('row', i, 'code', r->>'name', 'error', CASE WHEN SQLSTATE = 'P0001' THEN msg ELSE 'validation' END);
      END;
    END LOOP;
    IF dry THEN RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'dry_run'; END IF;
  EXCEPTION WHEN SQLSTATE 'P0002' THEN
    NULL;
  END;
  IF NOT dry THEN
    PERFORM audit('import.debts', 'tenant', t, jsonb_build_object('created', created, 'total', total, 'errors', jsonb_array_length(errs)));
    PERFORM emit('payment.created', jsonb_build_object('import', true));   -- Sheets va hisobotlar yangilansin
  END IF;
  RETURN jsonb_build_object('dry_run', dry, 'total', i, 'created', created, 'amount', total, 'errors', errs);
END $$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT SELECT, INSERT ON opening_debts TO app_user;
GRANT SELECT ON opening_debts TO app_worker;
GRANT SELECT ON nasiya_debits TO app_user, app_worker;
GRANT EXECUTE ON FUNCTION customer_balance(uuid), import_products(jsonb), import_debts(jsonb), debts_due(uuid, date) TO app_user;
GRANT EXECUTE ON FUNCTION debts_due(uuid, date), sheets_rows(uuid, text) TO app_worker;
