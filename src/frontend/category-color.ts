/** 月によって色が変わらないよう、よく使うカテゴリの色を決めておく */
const COLORS: Record<string, string> = {
  住宅: "#257de0",
  食費: "#f47230",
  交通費: "#00b894",
  "趣味・娯楽": "#f2a600",
  "衣服・美容": "#ee7fac",
  "水道・光熱費": "#008a17",
  交際費: "#6a4ce2",
  日用品: "#ec4647",
};
// 色を増やすと見分けにくくなるので、ほかのカテゴリは灰色にし、グラフに添えた名前で見分ける
const OTHER_COLOR = "#a3a3a0";

export const categoryColor = (category: string) => COLORS[category] ?? OTHER_COLOR;
