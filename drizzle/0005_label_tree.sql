-- ラベルとその全子孫（自分自身を含む）の組。
-- 親子が循環していても止まるよう、UNION ALL ではなく UNION を使う
CREATE VIEW v_label_tree AS
WITH RECURSIVE tree(ancestor_id, descendant_id) AS (
	SELECT id, id FROM dim_labels
	UNION
	SELECT tree.ancestor_id, child.id
	FROM tree
	JOIN dim_labels child ON child.parent_id = tree.descendant_id
)
SELECT ancestor_id, descendant_id FROM tree;
