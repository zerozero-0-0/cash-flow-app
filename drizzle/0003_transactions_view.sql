-- 集計対象の明細。明細からの集計はここを土台にする
CREATE VIEW v_transactions AS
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
	a.name AS account_name
FROM fact_transactions t
JOIN dim_categories c ON c.id = t.category_id
JOIN dim_accounts a ON a.id = t.account_id
WHERE NOT t.excluded;
