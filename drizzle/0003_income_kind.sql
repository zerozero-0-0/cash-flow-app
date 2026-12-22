-- 給与とそれ以外（ポイント還元、返金など）を分ける。支出ではNULL
CREATE OR REPLACE VIEW v_transactions AS
SELECT
	t.id,
	t.date,
	to_char(t.date, 'YYYY-MM') AS month,
	t.type,
	t.amount,
	t.description,
	c.category,
	c.subcategory,
	a.institution_name,
	a.name AS account_name,
	CASE
		WHEN t.type <> 'income' THEN NULL
		WHEN c.subcategory IN ('給与', '賞与') THEN 'salary'
		ELSE 'other'
	END AS income_kind
FROM fact_transactions t
JOIN dim_categories c ON c.id = t.category_id
JOIN dim_accounts a ON a.id = t.account_id
WHERE NOT t.excluded;
