-- 5-bosqich: hisobotlar (TZ 2.0, 2.1 "hisobotlar"): davr bo'yicha savdo, foyda, oldingi davr bilan solishtirish,
-- kunlar, to'lov turlari, eng ko'p sotilgan tovarlar, kategoriyalar, kassirlar, qarz va kirimlar.
-- Hammasi SECURITY INVOKER — RLS bilan, faqat o'z do'koni. Davr 366 kungacha.

CREATE INDEX IF NOT EXISTS payments_time ON payments (tenant_id, created_at);
CREATE INDEX IF NOT EXISTS purchases_time ON purchases (tenant_id, created_at);

CREATE FUNCTION report_period(p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE AS $$
DECLARE
  tz text; f timestamptz; t timestamptz; pf timestamptz; len int; r jsonb;
BEGIN
  SELECT timezone INTO tz FROM tenants WHERE id = app_tenant();
  IF tz IS NULL THEN PERFORM app_error('no_context'); END IF;
  IF p_to < p_from OR p_to - p_from > 366 THEN PERFORM app_error('invalid_period'); END IF;
  len := p_to - p_from + 1;
  f  := p_from::timestamp AT TIME ZONE tz;
  t  := (p_to + 1)::timestamp AT TIME ZONE tz;
  pf := (p_from - len)::timestamp AT TIME ZONE tz;     -- oldingi teng davr boshi

  WITH s AS (
    SELECT * FROM sales WHERE tenant_id = app_tenant() AND created_at >= f AND created_at < t
  ), ok AS (SELECT * FROM s WHERE status = 'done'),
  prev AS (
    SELECT coalesce(sum(total), 0) AS revenue, coalesce(sum(profit), 0) AS profit, count(*) AS cnt
    FROM sales WHERE tenant_id = app_tenant() AND status = 'done' AND created_at >= pf AND created_at < f
  ),
  items AS (
    SELECT i.product_id, i.qty, i.amount, i.cost FROM sale_items i JOIN ok ON ok.tenant_id = i.tenant_id AND ok.id = i.sale_id
  )
  SELECT jsonb_build_object(
    'from', p_from, 'to', p_to, 'days', len,
    'totals', (SELECT jsonb_build_object(
        'revenue', coalesce(sum(total), 0), 'profit', coalesce(sum(profit), 0), 'sales_count', count(*),
        'avg_check', coalesce(round(avg(total)), 0),
        'margin', CASE WHEN sum(total) > 0 THEN round(sum(profit) * 100.0 / sum(total), 1) ELSE 0 END,
        'cancelled', (SELECT count(*) FROM s WHERE status = 'cancelled'),
        'nasiya_given', coalesce(sum(total) FILTER (WHERE payment_type = 'nasiya'), 0),
        'debt_collected', (SELECT coalesce(sum(amount), 0) FROM payments
                            WHERE tenant_id = app_tenant() AND created_at >= f AND created_at < t),
        'purchases', (SELECT coalesce(sum(total), 0) FROM purchases
                       WHERE tenant_id = app_tenant() AND created_at >= f AND created_at < t)
      ) FROM ok),
    'previous', (SELECT jsonb_build_object('revenue', revenue, 'profit', profit, 'sales_count', cnt) FROM prev),
    'by_day', coalesce((SELECT jsonb_agg(jsonb_build_object('day', d::date, 'revenue', coalesce(x.revenue, 0),
                         'profit', coalesce(x.profit, 0), 'sales_count', coalesce(x.cnt, 0)) ORDER BY d)
                        FROM generate_series(p_from, p_to, interval '1 day') d
                        LEFT JOIN (SELECT local_day(created_at, tz) AS day, sum(total) AS revenue, sum(profit) AS profit, count(*) AS cnt
                                   FROM ok GROUP BY 1) x ON x.day = d::date), '[]'::jsonb),
    'by_hour', coalesce((SELECT jsonb_agg(jsonb_build_object('hour', h, 'revenue', revenue, 'sales_count', cnt) ORDER BY h)
                         FROM (SELECT extract(hour FROM created_at AT TIME ZONE tz)::int AS h, sum(total) AS revenue, count(*) AS cnt
                               FROM ok GROUP BY 1) z), '[]'::jsonb),
    'by_payment', coalesce((SELECT jsonb_object_agg(payment_type, v) FROM (SELECT payment_type, sum(total) AS v FROM ok GROUP BY 1) z), '{}'::jsonb),
    'top_products', coalesce((SELECT jsonb_agg(jsonb_build_object('product_id', z.product_id, 'code', p.code, 'name', p.name,
                               'unit', p.unit, 'qty', z.qty, 'revenue', z.revenue, 'profit', z.profit) ORDER BY z.revenue DESC)
                              FROM (SELECT product_id, sum(qty) AS qty, sum(amount) AS revenue, sum(amount - cost) AS profit
                                    FROM items GROUP BY 1 ORDER BY 3 DESC LIMIT 15) z
                              JOIN products p ON p.tenant_id = app_tenant() AND p.id = z.product_id), '[]'::jsonb),
    'by_category', coalesce((SELECT jsonb_agg(jsonb_build_object('category', cat, 'revenue', revenue, 'profit', profit) ORDER BY revenue DESC)
                             FROM (SELECT coalesce(nullif(p.category, ''), 'Boshqa') AS cat, sum(i.amount) AS revenue, sum(i.amount - i.cost) AS profit
                                   FROM items i JOIN products p ON p.tenant_id = app_tenant() AND p.id = i.product_id GROUP BY 1) z), '[]'::jsonb),
    'by_cashier', coalesce((SELECT jsonb_agg(jsonb_build_object('user_id', z.cashier_id, 'name', u.name, 'sales_count', z.cnt,
                              'revenue', z.revenue, 'cancelled', z.cancelled) ORDER BY z.revenue DESC)
                            FROM (SELECT cashier_id, count(*) FILTER (WHERE status = 'done') AS cnt,
                                         coalesce(sum(total) FILTER (WHERE status = 'done'), 0) AS revenue,
                                         count(*) FILTER (WHERE status = 'cancelled') AS cancelled
                                  FROM s GROUP BY 1) z
                            JOIN users u ON u.tenant_id = app_tenant() AND u.id = z.cashier_id), '[]'::jsonb),
    -- Sotilmagan tovarlar (davrda bir marta ham sotilmagan, qoldig'i bor) — "o'lik tovar"
    'not_sold', coalesce((SELECT jsonb_agg(jsonb_build_object('code', p.code, 'name', p.name, 'stock', p.stock,
                            'value', round(p.stock * p.buy_price)) ORDER BY p.stock * p.buy_price DESC)
                          FROM (SELECT * FROM products p
                                WHERE p.tenant_id = app_tenant() AND NOT p.archived AND p.stock > 0
                                  AND NOT EXISTS (SELECT 1 FROM items i WHERE i.product_id = p.id)
                                ORDER BY p.stock * p.buy_price DESC LIMIT 15) p), '[]'::jsonb),
    'stock_value', (SELECT jsonb_build_object('buy', coalesce(round(sum(stock * buy_price)), 0), 'sell', coalesce(round(sum(stock * sell_price)), 0))
                    FROM products WHERE tenant_id = app_tenant() AND NOT archived AND stock > 0)
  ) INTO r;
  RETURN r;
END $$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT EXECUTE ON FUNCTION report_period(date, date) TO app_user;
