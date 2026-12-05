-- 057: boshlang'ich yo'riqnoma (ERPNext: Onboarding / Setup Wizard). Qadamlar ro'yxati — @biznes/schemas ONBOARDING (soha moduliga qarab);
-- bajarilgani qo'lda belgilanmaydi — haqiqiy ma'lumotdan aniqlanadi: shu do'konda tegishli jadvalda yozuv bormi.

CREATE FUNCTION onboarding_status() RETURNS jsonb
LANGUAGE plpgsql STABLE AS $$
DECLARE
  t   uuid := ctx_require();
  r   jsonb := '{}'::jsonb;
  tbl text;
  ok  boolean;
  s   jsonb;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'products', 'purchases', 'sales', 'telegram_chats', 'currency_rates', 'employees', 'crm_contacts',
    'rest_tables', 'recipe_items', 'svc_masters', 'svc_orders', 'price_lists', 'ws_orders', 'prod_bom_items', 'prod_orders',
    'edu_groups', 'edu_students', 'proj_projects', 'bk_clients', 'acc_entries', 'fa_assets', 'ms_plans', 'ms_members',
    'hb_rooms', 'hb_bookings', 'cl_services', 'cl_patients', 'cl_appointments', 'rt_units', 'rt_leases', 'dl_zones', 'dl_orders',
    'sn_units', 'fl_vehicles', 'fl_trips', 'ev_halls', 'ev_menus', 'ev_bookings', 'tr_tours', 'tr_bookings', 'mt_clients', 'mt_contracts',
    'in_contracts', 'pw_loans', 'fm_fields', 'fm_seasons', 'cw_boxes', 'cw_services', 'cw_orders', 'hoa_units', 'hoa_tariffs',
    'ld_prices', 'ld_orders'] LOOP
    EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I WHERE tenant_id = $1)', tbl) INTO ok USING t;
    r := r || jsonb_build_object(tbl, ok);
  END LOOP;
  SELECT settings INTO s FROM tenants WHERE id = t;
  RETURN jsonb_build_object(
    'hidden', coalesce((s->>'onboarding_hidden')::boolean, false),
    'done', r || jsonb_build_object(
      'users_more', (SELECT count(*) > 1 FROM users WHERE tenant_id = t),
      'pay_card', s ? 'pay_card'));
END $$;

-- Yo'riqnoma lavhasini yashirish / qayta ko'rsatish
CREATE FUNCTION onboarding_hide(p_hidden boolean) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require();
BEGIN
  PERFORM tenant_writable();
  UPDATE tenants SET settings = jsonb_set(settings, '{onboarding_hidden}', to_jsonb(p_hidden)) WHERE id = t;
  RETURN jsonb_build_object('hidden', p_hidden);
END $$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT EXECUTE ON FUNCTION onboarding_status(), onboarding_hide(boolean) TO app_user;
