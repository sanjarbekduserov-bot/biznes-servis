-- 054: hujjat faoliyati (ERPNext: Comment, File attachment, Timeline). Tovar, mijoz, ta'minotchi, sotuv, kirim, CRM kontakt va
-- buyurtma, loyiha, tijorat taklifi, xodim kartasiga: izohlar, fayllar (rasm, PDF, Excel/Word; 5 MB, do'konga jami 500 MB)
-- va tarix (audit_log dan — kim, qachon, nima qildi). Kim ko'ra oladi — API hujjat turiga qarab ruxsatni tekshiradi.

CREATE TABLE doc_comments (
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  id         uuid NOT NULL DEFAULT uuid_v7(),
  entity     text NOT NULL,
  entity_id  uuid NOT NULL,
  user_id    uuid NOT NULL,
  body       text NOT NULL CHECK (length(btrim(body)) BETWEEN 1 AND 2000),
  created_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id)
);
CREATE INDEX doc_comments_entity ON doc_comments (tenant_id, entity, entity_id, created_at DESC);

CREATE TABLE doc_files (
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  id         uuid NOT NULL DEFAULT uuid_v7(),
  entity     text NOT NULL,
  entity_id  uuid NOT NULL,
  name       text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  mime       text NOT NULL CHECK (mime IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf',
               'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
               'application/vnd.openxmlformats-officedocument.wordprocessingml.document')),
  size       int NOT NULL CHECK (size BETWEEN 1 AND 5242880),
  data       bytea NOT NULL,
  user_id    uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id)
);
CREATE INDEX doc_files_entity ON doc_files (tenant_id, entity, entity_id) WHERE deleted_at IS NULL;
CREATE INDEX audit_entity ON audit_log (tenant_id, entity_id, at DESC) WHERE entity_id IS NOT NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['doc_comments', 'doc_files'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
  END LOOP;
END $$;

-- Hujjat turi → jadval; hujjat shu do'konda borligini tekshiradi
CREATE FUNCTION doc_check(p_entity text, p_id uuid) RETURNS void
LANGUAGE plpgsql STABLE AS $$
DECLARE
  t   uuid := ctx_require();
  tbl text := CASE p_entity
    WHEN 'product' THEN 'products' WHEN 'customer' THEN 'customers' WHEN 'supplier' THEN 'suppliers'
    WHEN 'sale' THEN 'sales' WHEN 'purchase' THEN 'purchases' WHEN 'crm_contact' THEN 'crm_contacts'
    WHEN 'crm_order' THEN 'crm_orders' WHEN 'project' THEN 'proj_projects' WHEN 'quote' THEN 'q_quotes'
    WHEN 'employee' THEN 'employees' END;
  ok  boolean;
BEGIN
  IF tbl IS NULL THEN PERFORM app_error('invalid_entity'); END IF;
  EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I WHERE tenant_id = $1 AND id = $2)', tbl) INTO ok USING t, p_id;
  IF NOT ok THEN PERFORM app_error('not_found'); END IF;
END $$;

-- p: {entity, entity_id, body}
CREATE FUNCTION doc_comment_add(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  t   uuid := ctx_require();
  eid uuid := (p->>'entity_id')::uuid;
  b   text := btrim(coalesce(p->>'body', ''));
  cid uuid;
BEGIN
  PERFORM tenant_writable();
  PERFORM doc_check(p->>'entity', eid);
  IF length(b) NOT BETWEEN 1 AND 2000 THEN PERFORM app_error('invalid_comment'); END IF;
  INSERT INTO doc_comments (tenant_id, entity, entity_id, user_id, body) VALUES (t, p->>'entity', eid, app_user_id(), b)
  RETURNING id INTO cid;
  RETURN jsonb_build_object('id', cid);
END $$;

-- O'z izohini yoki egasi/boshqaruvchi istalganini o'chiradi
CREATE FUNCTION doc_comment_delete(p_entity text, p_entity_id uuid, p_id uuid) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  t   uuid := ctx_require();
  own uuid;
BEGIN
  PERFORM tenant_writable();
  SELECT user_id INTO own FROM doc_comments
  WHERE tenant_id = t AND id = p_id AND entity = p_entity AND entity_id = p_entity_id AND deleted_at IS NULL FOR UPDATE;
  IF own IS NULL THEN PERFORM app_error('not_found'); END IF;
  IF own <> app_user_id() AND coalesce(caller_role(), '') NOT IN ('owner', 'manager') THEN PERFORM app_error('forbidden'); END IF;
  UPDATE doc_comments SET deleted_at = now() WHERE tenant_id = t AND id = p_id;
  PERFORM audit('doc.comment_delete', p_entity, p_entity_id, jsonb_build_object('comment_id', p_id));
  RETURN jsonb_build_object('ok', true);
END $$;

-- p: {entity, entity_id, name, mime, data (base64)}. Turi API'da fayl boshidan aniqlanadi (kengaytmaga ishonilmaydi).
CREATE FUNCTION doc_file_add(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  t    uuid := ctx_require();
  eid  uuid := (p->>'entity_id')::uuid;
  bin  bytea := decode(coalesce(p->>'data', ''), 'base64');
  used bigint;
  fid  uuid;
BEGIN
  PERFORM tenant_writable();
  PERFORM doc_check(p->>'entity', eid);
  IF length(bin) = 0 OR length(bin) > 5242880 THEN PERFORM app_error('file_too_big'); END IF;
  -- Do'konga jami 500 MB (bir vaqtda ikki yuklashda ham oshmasin)
  PERFORM pg_advisory_xact_lock(hashtext('doc_files:' || t::text));
  SELECT coalesce(sum(size), 0) INTO used FROM doc_files WHERE tenant_id = t AND deleted_at IS NULL;
  IF used + length(bin) > 524288000 THEN PERFORM app_error('storage_full'); END IF;
  INSERT INTO doc_files (tenant_id, entity, entity_id, name, mime, size, data, user_id)
  VALUES (t, p->>'entity', eid, left(btrim(p->>'name'), 200), p->>'mime', length(bin), bin, app_user_id())
  RETURNING id INTO fid;
  PERFORM audit('doc.file', p->>'entity', eid, jsonb_build_object('file_id', fid, 'name', left(btrim(p->>'name'), 200), 'size', length(bin)));
  RETURN jsonb_build_object('id', fid, 'size', length(bin));
END $$;

-- O'chirilgan fayl mazmuni darhol bo'shatiladi
CREATE FUNCTION doc_file_delete(p_entity text, p_entity_id uuid, p_id uuid) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  t   uuid := ctx_require();
  own uuid;
  nm  text;
BEGIN
  PERFORM tenant_writable();
  SELECT user_id, name INTO own, nm FROM doc_files
  WHERE tenant_id = t AND id = p_id AND entity = p_entity AND entity_id = p_entity_id AND deleted_at IS NULL FOR UPDATE;
  IF own IS NULL THEN PERFORM app_error('not_found'); END IF;
  IF own <> app_user_id() AND coalesce(caller_role(), '') NOT IN ('owner', 'manager') THEN PERFORM app_error('forbidden'); END IF;
  UPDATE doc_files SET deleted_at = now(), data = '\x'::bytea WHERE tenant_id = t AND id = p_id;
  PERFORM audit('doc.file_delete', p_entity, p_entity_id, jsonb_build_object('file_id', p_id, 'name', nm));
  RETURN jsonb_build_object('ok', true);
END $$;

-- Hujjat faoliyati: izohlar, fayllar (mazmunsiz) va tarix (audit_log), eng yangisi birinchi
CREATE FUNCTION doc_activity(p_entity text, p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE AS $$
DECLARE
  t uuid := ctx_require();
BEGIN
  PERFORM doc_check(p_entity, p_id);
  RETURN jsonb_build_object(
    'comments', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'body', c.body, 'at', c.created_at, 'user_id', c.user_id,
                            'user_name', u.name) ORDER BY c.created_at DESC)
                          FROM doc_comments c LEFT JOIN users u ON u.tenant_id = c.tenant_id AND u.id = c.user_id
                          WHERE c.tenant_id = t AND c.entity = p_entity AND c.entity_id = p_id AND c.deleted_at IS NULL), '[]'::jsonb),
    'files', coalesce((SELECT jsonb_agg(jsonb_build_object('id', f.id, 'name', f.name, 'mime', f.mime, 'size', f.size, 'at', f.created_at,
                         'user_id', f.user_id, 'user_name', u.name) ORDER BY f.created_at DESC)
                       FROM doc_files f LEFT JOIN users u ON u.tenant_id = f.tenant_id AND u.id = f.user_id
                       WHERE f.tenant_id = t AND f.entity = p_entity AND f.entity_id = p_id AND f.deleted_at IS NULL), '[]'::jsonb),
    'history', coalesce((SELECT jsonb_agg(x ORDER BY at DESC, id DESC) FROM (
                         SELECT a.at, a.id, jsonb_build_object('action', a.action, 'at', a.at, 'user_name', u.name,
                                  'data', a.data - 'pin_hash' - 'idempotency_key') AS x
                         FROM audit_log a LEFT JOIN users u ON u.tenant_id = a.tenant_id AND u.id = a.user_id
                         WHERE a.tenant_id = t AND a.entity_id = p_id AND a.entity = p_entity
                         ORDER BY a.at DESC LIMIT 200) h), '[]'::jsonb));
END $$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON doc_comments, doc_files TO app_user;
GRANT EXECUTE ON FUNCTION doc_check(text, uuid), doc_comment_add(jsonb), doc_comment_delete(text, uuid, uuid),
  doc_file_add(jsonb), doc_file_delete(text, uuid, uuid), doc_activity(text, uuid) TO app_user;
