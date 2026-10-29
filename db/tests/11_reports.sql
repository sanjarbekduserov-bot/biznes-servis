-- 5-bosqich: davr hisoboti — jamlar bir-biriga mos, oldingi davr, xato davr, izolyatsiya.
SELECT v AS ta FROM t.ids WHERE k = 'ta' \gset
SELECT v AS ua FROM t.ids WHERE k = 'ua' \gset
SELECT v AS tb FROM t.ids WHERE k = 'tb' \gset
SELECT v AS ub FROM t.ids WHERE k = 'ub' \gset

SET ROLE app_user;
SELECT t.ctx(:'ta', :'ua');
SELECT local_day(now(), 'Asia/Tashkent') AS today \gset
SELECT report_period(:'today'::date - 6, :'today'::date) AS r \gset
SELECT t.eq((:'r'::jsonb->>'days')::int, 7, '7 kun');
SELECT t.eq(jsonb_array_length(:'r'::jsonb->'by_day'), 7, 'har kun bor (bo''sh kunlar ham)');
SELECT t.eq((:'r'::jsonb->'totals'->>'revenue')::bigint > 0, true, 'savdo bor');
SELECT t.eq((:'r'::jsonb->'totals'->>'revenue')::bigint,
  (SELECT sum((x->>'revenue')::bigint)::bigint FROM jsonb_array_elements(:'r'::jsonb->'by_day') x), 'kunlar jami = jami');
SELECT t.eq((:'r'::jsonb->'totals'->>'revenue')::bigint,
  (SELECT sum(v::bigint)::bigint FROM jsonb_each_text(:'r'::jsonb->'by_payment') z(k, v)), 'to''lov turlari jami = jami');
SELECT t.eq((:'r'::jsonb->'totals'->>'revenue')::bigint,
  (SELECT sum((x->>'revenue')::bigint)::bigint FROM jsonb_array_elements(:'r'::jsonb->'by_category') x), 'kategoriyalar jami = jami');
SELECT t.eq((:'r'::jsonb->'totals'->>'sales_count')::int,
  (SELECT sum((x->>'sales_count')::int)::int FROM jsonb_array_elements(:'r'::jsonb->'by_cashier') x), 'kassirlar jami = soni');
SELECT t.eq((:'r'::jsonb->'totals'->>'revenue')::bigint,
  (SELECT coalesce(sum(total), 0)::bigint FROM sales WHERE status = 'done'), 'bazadagi bilan bir xil (hammasi shu hafta)');
SELECT t.eq((:'r'::jsonb->'totals'->>'cancelled')::int >= 1, true, 'bekor qilinganlar sanaladi');
SELECT t.eq(jsonb_typeof(:'r'::jsonb->'previous'), 'object', 'oldingi davr');
SELECT t.eq((:'r'::jsonb->'stock_value'->>'buy')::bigint > 0, true, 'ombor qiymati');
SELECT t.raises(format($$SELECT report_period('%s'::date, '%s'::date - 1)$$, :'today', :'today'), 'invalid_period');
SELECT t.raises(format($$SELECT report_period('%s'::date - 400, '%s'::date)$$, :'today', :'today'), 'invalid_period');

-- B do'kon A savdosini ko'rmaydi
SELECT t.ctx(:'tb', :'ub');
SELECT t.eq((report_period(:'today'::date - 6, :'today'::date)->'totals'->>'revenue')::bigint,
  (SELECT coalesce(sum(total), 0)::bigint FROM sales WHERE status = 'done'), 'B faqat o''zini');
SELECT t.eq((SELECT count(*) FROM jsonb_array_elements(report_period(:'today'::date - 6, :'today'::date)->'top_products') x
             WHERE x->>'name' = 'Choy'), 0::bigint, 'B A tovarlarini ko''rmaydi');
RESET ROLE;
