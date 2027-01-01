-- 月×収支×カテゴリの金額。明細と月次集計を両方足さないよう、月ごとに片方だけを使う。
--   detail : 明細の合計。月の初日から明細がある月
--   summary: MFの月次集計。それより古い月。除外の指定は反映されない
CREATE VIEW monthly_category_totals AS
WITH details AS (
	SELECT min(range_from) AS first_day FROM raw_exports WHERE status = 'accepted'
)
SELECT month, type, category, sum(amount)::bigint AS amount, 'detail' AS source
FROM included_transactions
CROSS JOIN details
WHERE to_date(month, 'YYYY-MM') >= details.first_day
GROUP BY month, type, category
UNION ALL
SELECT month, type, category, amount, 'summary' AS source
FROM mf_monthly_totals
CROSS JOIN details
WHERE to_date(month, 'YYYY-MM') < details.first_day;
