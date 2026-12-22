import { useSyncExternalStore } from "react";
import { type Status, useMonths, useStatus } from "./api.ts";
import { ErrorBoundary } from "./ErrorBoundary.tsx";
import { dateTime, longDate } from "./format.ts";
import { Empty, Loading } from "./parts.tsx";
import { Analyses } from "./views/Analyses.tsx";
import { Events } from "./views/Events.tsx";
import { Expenses } from "./views/Expenses.tsx";
import { Income } from "./views/Income.tsx";
import { Trend } from "./views/Trend.tsx";

const TABS = [
  { id: "expenses", name: "支出" },
  { id: "trend", name: "推移" },
  { id: "income", name: "収入" },
  { id: "events", name: "イベント" },
  { id: "analyses", name: "分析" },
] as const;

const subscribe = (onChange: () => void) => {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
};

/** URLの # 以降（例: #/expenses/2026-12）に表示中の画面を持たせ、戻るボタンを使えるようにする */
function useRoute() {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash);
  const [, id, argument] = hash.split("/");
  return { tab: TABS.find((t) => t.id === id)?.id ?? "expenses", argument };
}

const open = (tab: string, argument: string | number) => {
  window.location.hash = `/${tab}/${argument}`;
};

const toTop = () => window.scrollTo(0, 0);

export function App() {
  const { tab, argument } = useRoute();
  const { data: status, error: statusError } = useStatus();
  return (
    <>
      <header>
        <h1>家計</h1>
        {status?.receivedAt && status.lastDay && (
          <p className="muted">
            {longDate(status.lastDay)}までの明細（{dateTime(status.receivedAt)}受信）
          </p>
        )}
      </header>
      <nav aria-label="画面">
        {TABS.map(({ id, name }) => (
          <a
            key={id}
            href={`#/${id}`}
            aria-current={id === tab ? "page" : undefined}
            onClick={toTop}
          >
            {name}
          </a>
        ))}
      </nav>
      {statusError && (
        <p className="notice critical" role="alert">
          <strong>受信状況を確認できません。</strong>
          表示中の金額が古い可能性があります。
        </p>
      )}
      {status && <Notices status={status} />}
      <main>
        <ErrorBoundary
          key={tab}
          fallback={<Loading error="この画面を表示できませんでした。ほかのタブは使えます。" />}
        >
          {(tab === "expenses" || tab === "trend") && <Monthly tab={tab} argument={argument} />}
          {tab === "income" && <Income />}
          {tab === "events" && (
            <Events
              selectedId={argument ? Number(argument) : null}
              onSelect={(id) => open("events", id)}
            />
          )}
          {tab === "analyses" && <Analyses />}
        </ErrorBoundary>
      </main>
    </>
  );
}

const openMonth = (month: string) => open("expenses", month);

function Monthly({ tab, argument }: { tab: "expenses" | "trend"; argument: string | undefined }) {
  const { data, error } = useMonths();
  if (!data) return <Loading error={error} />;
  const newest = data.months.at(-1);
  if (!newest) return <Empty>まだデータを受信していません。</Empty>;
  if (tab === "trend")
    return (
      <Trend
        data={data}
        onOpenMonth={(month) => {
          openMonth(month);
          toTop();
        }}
      />
    );
  const month = data.months.find((m) => m.month === argument) ?? newest;
  return <Expenses data={data} month={month.month} onMonthChange={openMonth} />;
}

function Notices({ status }: { status: Status }) {
  return (
    <>
      {status.isStale && (
        <p className="notice critical" role="alert">
          <strong>更新が止まっています。</strong>
          8日以上、Museからデータが届いていません。
        </p>
      )}
      {status.problems.map(({ id, status: kind, reasons }) => (
        <div key={id} className="notice critical">
          <strong>
            受信 {id} を{kind === "held" ? "保留しています" : "拒否しました"}。
            {status.receivedAt && "前回のデータを表示中です。"}
          </strong>
          <ul>
            {reasons.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        </div>
      ))}
      {(status.needsReview > 0 || status.warnings.length > 0) && (
        <details className="notice">
          <summary>
            {[
              status.needsReview > 0 && `要確認のラベルが付いた明細 ${status.needsReview}件`,
              status.warnings.length > 0 && `取り込み時の警告 ${status.warnings.length}件`,
            ]
              .filter(Boolean)
              .join("、")}
          </summary>
          <p className="muted">ラベルはMuseで直すと、次の受信で反映されます。</p>
          <ul>
            {status.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}
