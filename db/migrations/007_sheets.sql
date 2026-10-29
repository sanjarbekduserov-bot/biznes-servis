-- 3-bosqich: Google Sheets nusxasi (TZ 2.0, 3.2). Bir tomonlama: bazadan Sheets'ga.
-- Har modul — mijozning bitta Sheets fayli. Worker "o'zgargan" (dirty) fayllarni navbat bilan yangilaydi.

CREATE TABLE sheets_links (
  tenant_id       uuid NOT NULL REFERENCES tenants(id),
  module          text NOT NULL CHECK (module IN ('shop','staff','crm')),
  spreadsheet_id  text NOT NULL CHECK (spreadsheet_id ~ '^[A-Za-z0-9_-]{20,100}$'),
  dirty           boolean NOT NULL DEFAULT true,
  last_synced_at  timestamptz,
  last_attempt_at timestamptz,
  last_error      text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, module)
);
CREATE INDEX sheets_links_due ON sheets_links (last_attempt_at) WHERE dirty;

ALTER TABLE sheets_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE sheets_links FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sheets_links USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant());

-- Fayl ulash (egasi). Fayl havolasi yoki ID; modul yoqilgan bo'lishi shart.
CREATE FUNCTION sheets_link(p_module text, p_id text) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); sid text;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module(p_module);
  sid := coalesce(substring(p_id FROM '/spreadsheets/d/([A-Za-z0-9_-]+)'), btrim(p_id));
  IF sid !~ '^[A-Za-z0-9_-]{20,100}$' THEN PERFORM app_error('invalid_sheet'); END IF;
  INSERT INTO sheets_links (tenant_id, module, spreadsheet_id) VALUES (t, p_module, sid)
  ON CONFLICT (tenant_id, module) DO UPDATE
    SET spreadsheet_id = EXCLUDED.spreadsheet_id, dirty = true, last_error = NULL, last_attempt_at = NULL;
  PERFORM audit('sheets.link', 'tenant', t, jsonb_build_object('module', p_module, 'spreadsheet_id', sid));
  RETURN jsonb_build_object('module', p_module, 'spreadsheet_id', sid);
END $$;

-- Matnni Sheets uchun xavfsiz qilish: =, +, -, @ bilan boshlansa oldiga ' (formula bo'lib ketmasin, TZ 6.1).
-- Worker baribir RAW rejimda yozadi; bu ikkinchi himoya qatlami (foydalanuvchi faylni qayta import qilsa).
CREATE FUNCTION sheet_text(v text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$ SELECT CASE WHEN v ~ '^[=+\-@]' THEN '''' || v ELSE coalesce(v, '') END $$;

-- Bir modul uchun varaqlar: {"Varaq nomi": [[sarlavha...], [qator...], ...]}.
-- Worker app_worker roli bilan, aniq tenant parametri bilan chaqiradi. Oxirgi 12 oy (TZ 3.2).
CREATE FUNCTION sheets_rows(p_tenant uuid, p_module text) RETURNS jsonb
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
                                coalesce((SELECT sum(total) FROM sales s WHERE s.tenant_id = c.tenant_id AND s.customer_id = c.id AND s.payment_type = 'nasiya' AND s.status = 'done'), 0)
                              - coalesce((SELECT sum(amount) FROM payments y WHERE y.tenant_id = c.tenant_id AND y.customer_id = c.id), 0) AS balance,
                                (SELECT min(due_date) FROM sales s WHERE s.tenant_id = c.tenant_id AND s.customer_id = c.id AND s.payment_type = 'nasiya' AND s.status = 'done') AS due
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

-- Worker: navbatdagi fayllarni oladi (xato bo'lganlari 30 daqiqadan keyin qayta). Bir nechta worker
-- nusxasi bir faylni ikki marta olmasin — SKIP LOCKED va last_attempt_at belgisi.
CREATE FUNCTION sheets_claim(p_limit int) RETURNS TABLE (tenant_id uuid, module text, spreadsheet_id text)
LANGUAGE sql AS $$
  UPDATE sheets_links l SET last_attempt_at = now()
  FROM (SELECT tenant_id, module FROM sheets_links
        WHERE dirty AND (last_attempt_at IS NULL
              OR last_attempt_at < now() - CASE WHEN last_error IS NULL THEN interval '2 minutes' ELSE interval '30 minutes' END)
        ORDER BY last_attempt_at NULLS FIRST LIMIT p_limit FOR UPDATE SKIP LOCKED) x
  WHERE l.tenant_id = x.tenant_id AND l.module = x.module
  RETURNING l.tenant_id, l.module, l.spreadsheet_id
$$;

-- Yangilash natijasi. Muvaffaqiyatli bo'lsa dirty faqat yangilash boshlangandan keyin o'zgarmagan bo'lsa olib tashlanadi.
CREATE FUNCTION sheets_done(p_tenant uuid, p_module text, p_started timestamptz, p_error text) RETURNS void
LANGUAGE sql AS $$
  UPDATE sheets_links SET
    last_error = p_error,
    last_synced_at = CASE WHEN p_error IS NULL THEN now() ELSE last_synced_at END,
    dirty = CASE WHEN p_error IS NULL AND NOT EXISTS (
              SELECT 1 FROM outbox o WHERE o.tenant_id = p_tenant AND o.created_at > p_started) THEN false ELSE dirty END
  WHERE tenant_id = p_tenant AND module = p_module
$$;

-- Hodisa kelganda — shu mijozning fayllari "o'zgargan".
CREATE FUNCTION sheets_touch(p_tenant uuid) RETURNS void
LANGUAGE sql AS $$
  UPDATE sheets_links SET dirty = true WHERE tenant_id = p_tenant AND NOT dirty
$$;

-- Har kuni bir marta to'liq yangilash (o'zgarish bo'lmasa ham — qo'lda o'zgartirilgan bo'lsa tiklanadi)
CREATE FUNCTION sheets_daily_refresh() RETURNS void
LANGUAGE sql AS $$
  UPDATE sheets_links SET dirty = true WHERE NOT dirty AND (last_synced_at IS NULL OR last_synced_at < now() - interval '24 hours')
$$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT SELECT, DELETE ON sheets_links TO app_user;
GRANT INSERT, UPDATE (spreadsheet_id, dirty, last_error, last_attempt_at) ON sheets_links TO app_user;
GRANT SELECT, UPDATE ON sheets_links TO app_worker;
GRANT EXECUTE ON FUNCTION sheets_link(text, text) TO app_user;
GRANT EXECUTE ON FUNCTION sheet_text(text), sheets_rows(uuid, text), sheets_claim(int), sheets_done(uuid, text, timestamptz, text),
  sheets_touch(uuid), sheets_daily_refresh() TO app_worker;
GRANT SELECT ON purchases, purchase_items, barcodes, products, sales, sale_items, customers, payments TO app_worker;
