-- 集計に含める明細。明細からの集計はここを土台にする
CREATE VIEW included_transactions AS
SELECT
	transactions.id,
	transactions.date,
	to_char(transactions.date, 'YYYY-MM') AS month,
	transactions.type,
	transactions.amount,
	transactions.description,
	categories.category,
	categories.subcategory,
	accounts.institution_name,
	accounts.name AS account_name
FROM transactions
JOIN categories ON categories.id = transactions.category_id
JOIN accounts ON accounts.id = transactions.account_id
WHERE NOT transactions.is_excluded;
