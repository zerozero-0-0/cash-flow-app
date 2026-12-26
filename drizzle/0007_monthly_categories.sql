-- 月×収支×カテゴリの金額。source は次のいずれか
--   detail : 月の全日程の明細を受信済み（最終受信日を含む月は、その日まで）
--   summary: 明細が揃わないため、MFの月次集計で代用。除外の指定は反映されない
--   partial: 明細が揃わず、月次集計もない
CREATE VIEW v_monthly_categories AS
WITH covered AS (
	SELECT
		range_agg(daterange(range_from, range_to, '[]')) AS days,
		max(range_to) AS last_day
	FROM ingestions
	WHERE status = 'accepted'
),
months AS (
	SELECT to_char(date, 'YYYY-MM') AS month FROM fact_transactions
	UNION
	SELECT month FROM fact_monthly_summaries
),
bounds AS (
	SELECT
		month,
		to_date(month, 'YYYY-MM') AS first_day,
		(to_date(month, 'YYYY-MM') + interval '1 month - 1 day')::date AS last_day
	FROM months
),
month_sources AS (
	SELECT
		b.month,
		k.type,
		CASE
			WHEN b.first_day <= c.last_day
				AND c.days @> daterange(b.first_day, LEAST(b.last_day, c.last_day), '[]')
				THEN 'detail'
			WHEN EXISTS (SELECT 1 FROM fact_monthly_summaries s WHERE s.month = b.month AND s.type = k.type)
				THEN 'summary'
			ELSE 'partial'
		END AS source
	FROM bounds b
	CROSS JOIN covered c
	CROSS JOIN (VALUES ('expense'), ('income')) AS k(type)
)
SELECT t.month, t.type, t.category, sum(t.amount)::bigint AS amount, m.source
FROM v_transactions t
JOIN month_sources m ON m.month = t.month AND m.type = t.type AND m.source <> 'summary'
GROUP BY t.month, t.type, t.category, m.source
UNION ALL
SELECT s.month, s.type, s.category, s.amount, m.source
FROM fact_monthly_summaries s
JOIN month_sources m ON m.month = s.month AND m.type = s.type AND m.source = 'summary';
