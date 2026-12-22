import Markdown from "react-markdown";
import { useAnalyses } from "../api.ts";
import { ErrorBoundary } from "../ErrorBoundary.tsx";
import { dateTime, longDate } from "../format.ts";
import { Empty, Loading } from "../parts.tsx";

// 分析文は明細の摘要など外部の文字列の影響を受けるため、外部へ通信する要素を描かない
const DISALLOWED = ["img", "a"];

export function Analyses() {
  const { data, error } = useAnalyses();
  if (!data) return <Loading error={error} />;
  if (data.length === 0) return <Empty>分析文はまだありません。</Empty>;
  return (
    <>
      <p className="notice">
        MuseのAIが生成した文章です。数字が誤っていることがあるため、金額はほかのタブで確認してください。
      </p>
      {data.map((analysis) => (
        <article key={analysis.id} className="panel report">
          <p className="muted">
            対象 {longDate(analysis.from)}〜{longDate(analysis.to)}、作成{" "}
            {dateTime(analysis.createdAt)}
          </p>
          {/* 入れ子が極端に深い文章では、Markdownの描画に失敗する */}
          <ErrorBoundary fallback={<pre>{analysis.markdown}</pre>}>
            <Markdown disallowedElements={DISALLOWED} unwrapDisallowed skipHtml>
              {analysis.markdown}
            </Markdown>
          </ErrorBoundary>
        </article>
      ))}
    </>
  );
}
