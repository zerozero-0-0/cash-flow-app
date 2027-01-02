/** 月によって色が変わらないよう、よく使うカテゴリの色を決めておく */
const COLORS: Record<string, string> = {
  通信費: "#257de0",
  食費: "#f47230",
  交通費: "#00b894",
  "趣味・娯楽": "#f2a600",
  "衣服・美容": "#ee7fac",
  "健康・医療": "#008a17",
  "教養・教育": "#6a4ce2",
  特別な支出: "#ec4647",
};
// 色を増やすと見分けにくくなるので、ほかのカテゴリは灰色にし、グラフに添えた名前で見分ける
const OTHER_COLOR = "#a3a3a0";

export const categoryColor = (category: string) => COLORS[category] ?? OTHER_COLOR;
