-- 月×収支×カテゴリの金額。source は次のいずれか
--   detail : 月の全日程の明細を受信済み（最後に受信した期間の末日を含む月は、その日まで）
--   summary: 明細が揃わないため、MFの月次集計で代用。除外の指定は反映されない
--   partial: 明細が揃わず、月次集計もない
CREATE VIEW monthly_category_totals AS
WITH received AS (
	SELECT
		range_agg(daterange(range_from, range_to, '[]')) AS days,
		max(range_to) AS last_day
	FROM raw_exports
	WHERE status = 'accepted'
),
months AS (
	SELECT to_char(date, 'YYYY-MM') AS month FROM transactions
	UNION
	SELECT month FROM mf_monthly_totals
),
month_days AS (
	SELECT
		month,
		to_date(month, 'YYYY-MM') AS first_day,
		(to_date(month, 'YYYY-MM') + interval '1 month - 1 day')::date AS last_day
	FROM months
),
month_sources AS (
	SELECT
		month_days.month,
		types.type,
		CASE
			WHEN month_days.first_day <= received.last_day
				AND received.days
					@> daterange(month_days.first_day, LEAST(month_days.last_day, received.last_day), '[]')
				THEN 'detail'
			WHEN EXISTS (
				SELECT 1 FROM mf_monthly_totals
				WHERE mf_monthly_totals.month = month_days.month
					AND mf_monthly_totals.type = types.type
			)
				THEN 'summary'
			ELSE 'partial'
		END AS source
	FROM month_days
	CROSS JOIN received
	CROSS JOIN (VALUES ('expense'), ('income')) AS types(type)
)
SELECT month, type, category, sum(amount)::bigint AS amount, source
FROM included_transactions
JOIN month_sources USING (month, type)
WHERE source <> 'summary'
GROUP BY month, type, category, source
UNION ALL
SELECT month, type, category, amount, source
FROM mf_monthly_totals
JOIN month_sources USING (month, type)
WHERE source = 'summary';
