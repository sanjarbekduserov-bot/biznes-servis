-- 027: Ichki shtrix-kod (yorliq chop etish uchun). Shtrix-kodi yo'q tovarga EAN-13: "20" + 10 xonali tartib raqami +
-- nazorat raqami ("20"–"29" — do'kon ichki kodlari uchun ajratilgan, ishlab chiqaruvchi kodlari bilan to'qnashmaydi).

CREATE FUNCTION ean13_check(d12 text) RETURNS int
LANGUAGE sql IMMUTABLE AS $$
  SELECT (10 - sum(substr(d12, i, 1)::int * CASE WHEN i % 2 = 0 THEN 3 ELSE 1 END) % 10) % 10 FROM generate_series(1, 12) i
$$;

-- Shtrix-kodi yo'q tovarlarga kod beradi. Natija: [{product_id, code}] (kodi bor tovarlar o'tkazib yuboriladi)
CREATE FUNCTION product_gen_barcodes(p_ids uuid[]) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); r record; n bigint; c text; res jsonb := '[]'::jsonb;
BEGIN
  PERFORM tenant_writable();
  IF cardinality(p_ids) > 500 THEN PERFORM app_error('items_count', jsonb_build_object('max', 500)); END IF;
  PERFORM pg_advisory_xact_lock(hashtext('barcode_seq:' || t::text));
  SELECT coalesce(max(substr(code, 3, 10)::bigint), 0) INTO n FROM barcodes WHERE tenant_id = t AND code ~ '^20[0-9]{11}$';
  FOR r IN SELECT p.id FROM products p
           WHERE p.tenant_id = t AND p.id = ANY (p_ids) AND NOT p.archived
             AND NOT EXISTS (SELECT 1 FROM barcodes b WHERE b.tenant_id = t AND b.product_id = p.id)
           ORDER BY p.code, p.id
  LOOP
    LOOP
      n := n + 1;
      c := '20' || lpad(n::text, 10, '0');
      c := c || ean13_check(c);
      EXIT WHEN NOT EXISTS (SELECT 1 FROM products WHERE tenant_id = t AND (pack_barcode = c OR code = c));
    END LOOP;
    INSERT INTO barcodes (tenant_id, code, product_id) VALUES (t, c, r.id);
    res := res || jsonb_build_object('product_id', r.id, 'code', c);
  END LOOP;
  IF jsonb_array_length(res) > 0 THEN PERFORM audit('product.gen_barcodes', 'tenant', t, jsonb_build_object('count', jsonb_array_length(res))); END IF;
  RETURN res;
END $$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ean13_check(text), product_gen_barcodes(uuid[]) TO app_user;
