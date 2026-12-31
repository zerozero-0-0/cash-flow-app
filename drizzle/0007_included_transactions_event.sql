-- 集計に含める明細に、イベントの名前、種類、確かさを足す。
-- 1明細にイベントは1つまでなので、JOINしても行は増えない
CREATE OR REPLACE VIEW included_transactions AS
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
	accounts.name AS account_name,
	events.name AS event_name,
	events.kind AS event_kind,
	transactions.event_review_status
FROM transactions
JOIN categories ON categories.id = transactions.category_id
JOIN accounts ON accounts.id = transactions.account_id
LEFT JOIN events ON events.id = transactions.event_id
WHERE NOT transactions.is_excluded;
