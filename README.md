# cash-flow-app

個人用のキャッシュフロー可視化サイト。AIエージェントのMuseがマネーフォワード MEから取得した明細を週1回受け取り、支出・収入・イベント別の内訳を表示する。

> **このリポジトリは公開されている。** 実在の口座名、明細、エクスポートファイル、トークンはコミットしない。例とテストには架空のデータだけを使う。

## 全体像

```text
マネーフォワード ME
   ↓ 参照専用コネクタ
Muse（取得・イベント付け・分析文の作成）
   ↓ 週1回 HTTPS POST /api/exports
Cloudflare Access → Tunnel
   ↓
自宅サーバー（Docker Compose）
   cloudflared → app（Hono + React） → postgres ← backup
```

- 通信はMuseからサイトへの一方向。サイトからMuseへは何も要求しない。
- どの明細がどのイベント（「京都旅行」など）かの正本はMuseにあり、サイトは表示専用。
- 金額の集計はサーバーが行う。Museの分析文にある数字は集計に使わない。

## 画面

| タブ | 内容 |
|---|---|
| 支出 | カテゴリ別の円グラフ。クリックで割合、サブカテゴリ、明細を表示 |
| 推移 | 月別の積み上げ棒と収支の線 |
| 収入 | 月ごとの給与とそれ以外 |
| イベント | 「京都旅行」のような1回ごとと、「旅行」のような種類ごとの合計と内訳 |
| 分析 | Museが書いた分析文 |

## 技術スタック

TypeScript / Node.js 26 / Hono / Zod / Drizzle / PostgreSQL 18 / React / ECharts / Docker Compose

## 開発

Node.js 26、pnpm、Dockerが必要。

```bash
pnpm install
cp .env.example .env
pnpm db:up        # 開発用PostgreSQL（127.0.0.1:55432）
pnpm db:migrate
pnpm seed         # 空のDBに架空データを投入
pnpm dev          # http://localhost:5173
```

| コマンド | 内容 |
|---|---|
| `pnpm check` | フォーマット、リント、型チェック |
| `pnpm test` | テスト（開発用PostgreSQLが必要） |
| `pnpm dev` | 開発用のサーバーと画面を一緒に起動（http://localhost:5173） |
| `pnpm dev:server` | 開発用のサーバーの起動。認証なし（http://localhost:8787） |
| `pnpm start` | 本番用のサーバーの起動。認証あり |
| `pnpm build` | 画面のビルド |
| `pnpm db:reset` | 開発用DBを空に戻し、架空データを今日の日付で入れ直す。`pnpm dev`を止めてから使う |
| `pnpm db:generate` | `schema.ts`の変更からマイグレーションを生成 |

## 文書

- [運用の方針](docs/operations.md)
- [受け渡しJSONの仕様](docs/export-format.md)
- [サーバーへの配置と運用](docs/deploy.md)
- [設計判断の記録（ADR）](docs/adr/)
