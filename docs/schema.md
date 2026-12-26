# DBの表とカラム

DBの構造と、各カラムを置いた理由。型と制約の定義は[schema.ts](../src/server/db/schema.ts)にある。

Museは、データを週1回送ってくるAIエージェント。MFは、そのデータの元になる家計簿アプリのマネーフォワード ME。

## 全体図

`fact_`は出来事と金額、`dim_`は集計の切り口、`bridge_`は多対多の組み合わせを持つ表。受信の原本など、集計に使わない表には付けない。

```mermaid
erDiagram
  ingestions ||--o{ fact_transactions : "受信した明細"
  dim_accounts ||--o{ fact_transactions : "口座"
  dim_categories ||--o{ fact_transactions : "カテゴリ"
  fact_transactions ||--o{ bridge_transaction_labels : "付いたラベル"
  dim_labels ||--o{ bridge_transaction_labels : "付けた明細"
  dim_labels |o--o{ dim_labels : "親子"
  ingestions ||--o{ fact_monthly_summaries : "受信した集計"
  ingestions ||--o| analyses : "受信した分析文"
  ingestions {
    bigint id PK
    timestamptz received_at "サーバーが受け取った日時"
    text status "accepted / held / rejected"
    text body "届いた本文そのまま"
    text body_sha256 "本文のハッシュ"
    jsonb result "検証と取り込みの結果"
    text export_id "送信1回ごとのID"
    timestamptz exported_at "Museが書き出した日時"
    date range_from "対象期間の初日"
    date range_to "対象期間の末日"
  }
  fact_transactions {
    bigint id PK
    bigint ingestion_id FK
    text content_hash "内容のハッシュ"
    integer occurrence_no "同じ内容の何件目か"
    date date "明細の日付"
    bigint account_id FK
    bigint category_id FK
    text description "摘要"
    bigint amount "円"
    text type "expense / income"
    boolean excluded "集計から外すか"
  }
  dim_accounts {
    bigint id PK
    text institution_name "金融機関名"
    text name "口座名"
  }
  dim_categories {
    bigint id PK
    text category "食費など"
    text subcategory "食料品など"
  }
  dim_labels {
    bigint id PK
    text name "旅行、京都旅行など"
    bigint parent_id FK "親ラベル"
    boolean is_defined "一覧に載っているか"
  }
  bridge_transaction_labels {
    bigint transaction_id PK,FK
    bigint label_id PK,FK
    text status "auto / confirmed / needs_review"
  }
  fact_monthly_summaries {
    text month PK "YYYY-MM"
    text type PK "expense / income"
    text category PK
    bigint amount "円"
    bigint ingestion_id FK
  }
  analyses {
    bigint id PK
    bigint ingestion_id FK
    date period_from "分析対象の初日"
    date period_to "分析対象の末日"
    text markdown "Museが書いた文章"
  }
```

PKは行を1つに決める列、FKはほかの表か同じ表の行を指す列。PKが複数の列に付く表は、その組み合わせで1行に決まる。

## 表

### ingestions

1行＝1回の受信。Museから届いた本文の原本で、集計に使う表は、採用した受信から作り直せるようにする。

| カラム | 意図 |
|---|---|
| `id` | DB内で行を指すための番号 |
| `received_at` | サーバーが受け取った日時。受信が止まっていないかを見る |
| `status` | 今の扱い。`accepted`は採用、`held`は人の承認待ち、`rejected`は拒否。`held`は、承認か破棄で後から変わる |
| `body` | 届いたJSONの本文。集計を間違えても、ここからやり直せる |
| `body_sha256` | 本文のハッシュ（内容から計算する短い文字列。内容が同じなら同じ値になる）。同じ`export_id`が再び届いたとき、内容も同じかを見分ける |
| `result` | エラー、保留の理由、警告、件数。Museへの返事と画面の警告に使う |
| `export_id` | 送信1回ごとにMuseが付けるID。`rejected`の行を除いて同じ値は1つだけなので、二重に取り込まない。拒否されたら、同じIDで直して送り直せる |
| `exported_at` | Museがデータを書き出した日時。古いデータで新しいデータを上書きしないために比べる |
| `range_from` | 届いた明細の対象期間の初日 |
| `range_to` | 対象期間の末日。採用すると、この期間の明細を丸ごと入れ替える |

`export_id`以降の4列は、`rejected`のときだけ空にできる。形式が壊れていて読み取れないことがあるため。

### fact_transactions

1行＝1明細。集計で足し算する金額を持つ、中心の表。

| カラム | 意図 |
|---|---|
| `id` | DB内で行を指すための番号。取り込み直すと変わる |
| `ingestion_id` | どの受信で入った明細か |
| `content_hash` | 日付、金融機関、口座、摘要、金額、種別から作るハッシュ。MFの明細にIDがないため、代わりに使う |
| `occurrence_no` | 内容がまったく同じ明細の中で何件目か。ほとんどの明細は1。同じ日に同じ店で500円を2回払うと、1件目が1、2件目が2になる |
| `date` | MFに載っている明細の日付 |
| `account_id` | どの口座か |
| `category_id` | どのカテゴリか |
| `description` | 店名など。種類が多く、別の表に分けても集計の役に立たないため、この表に直接持つ |
| `amount` | 円の整数。支出か収入かは、符号ではなく`type`で表す。負の金額もありうる |
| `type` | お金の向き。`expense`は支出、`income`は収入 |
| `excluded` | 二重計上などで集計から外す明細か |

`content_hash`と`occurrence_no`の組は重複できない。

口座Aから口座Bへ移したお金は、支出でも収入でもないため、集計に入れない。MFが振替と判定した明細は、Museから届かないので、この表にも入らない。振替と判定されず、Aの支出とBの収入として届いたときは、行は残し、Museが両方に`excluded`を指定して集計から外す。

### dim_accounts

1行＝1口座。

| カラム | 意図 |
|---|---|
| `id` | DB内で行を指すための番号 |
| `institution_name` | 銀行やカード会社の名前 |
| `name` | 口座の名前。金融機関名との組で重複を禁じる |

### dim_categories

1行＝カテゴリとサブカテゴリの組み合わせ1つ。

| カラム | 意図 |
|---|---|
| `id` | DB内で行を指すための番号 |
| `category` | MFの大分類。円グラフの1切れになる |
| `subcategory` | MFの中分類。大分類をクリックしたときの内訳に使う |

### dim_labels

1行＝1ラベル（`extra_label`）。

| カラム | 意図 |
|---|---|
| `id` | DB内で行を指すための番号 |
| `name` | ラベルの名前。重複できない |
| `parent_id` | 親ラベルの`id`。「京都旅行」の親は「旅行」。最上位なら空 |
| `is_defined` | Museのラベル一覧に載っているか。`false`は、一覧にないのに明細で使われたラベル |

### bridge_transaction_labels

1行＝「この明細に、このラベル」の組み合わせ1つ。明細とラベルは多対多なので、間に置く。

| カラム | 意図 |
|---|---|
| `transaction_id` | どの明細か |
| `label_id` | どのラベルか |
| `status` | `auto`はMuseが付けた、`confirmed`は本人が確定した、`needs_review`は確認待ち |

### fact_monthly_summaries

1行＝月×収支×カテゴリ。MFが計算した金額で、明細が揃わない月の表示と検算に使う。

| カラム | 意図 |
|---|---|
| `month` | 対象の月（`YYYY-MM`） |
| `type` | 支出か収入か |
| `category` | カテゴリ名。サブカテゴリがないため、`dim_categories`にはつながず文字で持つ |
| `amount` | その月、そのカテゴリの合計（円） |
| `ingestion_id` | どの受信で入った値か |

### analyses

1行＝1回分の分析文。

| カラム | 意図 |
|---|---|
| `id` | DB内で行を指すための番号 |
| `ingestion_id` | どの受信に付いてきたか。1回の受信につき1件まで |
| `period_from` | 分析の対象期間の初日 |
| `period_to` | 分析の対象期間の末日 |
| `markdown` | Museが書いた文章。数字の正しさは保証されないため、AIが書いたことを画面に示す |

## ビュー

データは持たず、読むたびに上の表から計算する。

| ビュー | 内容 |
|---|---|
| `v_transactions` | 明細に口座とカテゴリの名前を付け、`excluded`の明細を抜いたもの。明細からの集計はここから始める |
| `v_label_tree` | ラベルと、その全子孫（自分を含む）の組。「旅行」で「京都旅行」の明細も集めるために使う |
| `v_monthly_categories` | 月×収支×カテゴリの金額。月と収支ごとに出どころを選び、`source`で示す。`detail`は明細が揃っている、`summary`は揃わないためMFの月次集計で代用（`excluded`は反映されない）、`partial`は月次集計もなく届いた明細だけ |
