# DBの表とカラム

DBの構造と、各カラムを置いた理由。型と制約の定義は[schema.ts](../src/server/db/schema.ts)にある。

Museは、データを週1回送ってくるAIエージェント。MFは、そのデータの元になる家計簿アプリのマネーフォワード ME。

## 全体図

中心は`transactions`（明細）。ほかの表は、明細の出どころか、集計の切り口になる。

```mermaid
erDiagram
  raw_exports ||--o{ transactions : "受信した明細"
  accounts ||--o{ transactions : "口座"
  categories ||--o{ transactions : "カテゴリ"
  events |o--o{ transactions : "出来事"
  raw_exports ||--o{ mf_monthly_totals : "受信した集計"
  raw_exports ||--o{ analyses : "受信した分析文"
  raw_exports {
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
  transactions {
    uuid id PK "内容から計算するID"
    bigint raw_export_id FK
    date date "明細の日付"
    bigint account_id FK
    bigint category_id FK
    text description "摘要"
    bigint amount "円"
    text type "expense / income"
    boolean is_excluded "集計から外すか"
    bigint event_id FK
    boolean is_event_confirmed "イベントを本人が確定したか"
  }
  accounts {
    bigint id PK
    text institution_name "金融機関名"
    text name "口座名"
  }
  categories {
    bigint id PK
    text category "例: 食費"
    text subcategory "例: 食料品"
  }
  events {
    bigint id PK
    text name "例: 京都旅行"
    text kind "例: 旅行"
  }
  mf_monthly_totals {
    text month PK "YYYY-MM"
    text type PK "expense / income"
    text category PK
    bigint amount "円"
    bigint raw_export_id FK
  }
  analyses {
    bigint id PK
    bigint raw_export_id FK
    date period_from "分析対象の初日"
    date period_to "分析対象の末日"
    text body "Museが書いた文章"
  }
```

PKは行を1つに決める列、FKはほかの表の行を指す列。PKが複数の列に付く表は、その組み合わせで1行に決まる。

## 表

### raw_exports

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
| `range_to` | 対象期間の末日。採用すると、この期間の明細を、受信した内容に合わせる。届かなかった明細は消し、同じ`id`の明細はイベントを残して更新する |

`export_id`以降の4列は、`rejected`のときだけ空にできる。形式が壊れていて読み取れないことがあるため。

### transactions

1行＝1明細。集計で足し算する金額を持つ、中心の表。

| カラム | 意図 |
|---|---|
| `id` | 明細を1つに決めるID。MFの明細にIDがないため、内容から計算する（下で説明） |
| `raw_export_id` | 最後に届いたのはどの受信か |
| `date` | MFに載っている明細の日付 |
| `account_id` | どの口座か |
| `category_id` | どのカテゴリか |
| `description` | 店名など。種類が多く、別の表に分けても集計の役に立たないため、この表に直接持つ |
| `amount` | 円の整数。支出か収入かは、符号ではなく`type`で表す。負の金額もありうる |
| `type` | お金の向き。`expense`は支出、`income`は収入 |
| `is_excluded` | この明細を集計から外すか。支出でも収入でもないもの（口座間の移動、チャージ）と、二重計上になるもの（カードの引き落とし）は`true`。Museの判断ではなく、送信スクリプトの固定ルールで決める |
| `event_id` | どの出来事の明細か。なければ空。合計が重複しないよう、1明細に1つまで |
| `is_event_confirmed` | イベントの判断を本人が確定したか。確定したものは、Museの未確定の判断では変えない。`event_id`が空で`true`なら、「どのイベントでもない」と本人が決めた明細。未確定の明細もイベントの合計に入る |

`id`は、日付、金融機関、口座、摘要、MFの元の金額、種別と、それらがすべて同じ明細の中で何件目かから計算する（UUID v5）。同じ日に同じ店で500円を2回払っても、何件目かが違うので別のIDになる。

内容が同じなら、取り込み直しても同じIDになる。MFで摘要などが直されると、IDも変わる。カテゴリは後から直されるので、計算に使わない。作り方を変えると全明細のIDが変わり、確定済みのイベントとのつながりが切れるので、本番で使い始めたら変えない。

口座Aから口座Bへ移したお金は、支出でも収入でもないため、集計に入れない。MFが振替と判定した明細は、Museから届かないので、この表にも入らない。振替と判定されず、Aの支出とBの収入として届いたときは、行は残し、両方の`is_excluded`を`true`にして集計から外す。

### accounts

1行＝1口座。

| カラム | 意図 |
|---|---|
| `id` | DB内で行を指すための番号 |
| `institution_name` | 銀行やカード会社の名前 |
| `name` | 口座の名前。金融機関名との組で重複を禁じる |

### categories

1行＝カテゴリとサブカテゴリの組み合わせ1つ。

| カラム | 意図 |
|---|---|
| `id` | DB内で行を指すための番号 |
| `category` | MFの大分類。円グラフの1切れになる |
| `subcategory` | MFの中分類。大分類をクリックしたときの内訳に使う |

### events

1行＝1回きりの出来事。正本はMuseの台帳にある。

| カラム | 意図 |
|---|---|
| `id` | DB内で行を指すための番号 |
| `name` | 出来事の名前。重複できない。毎年あるものは「忘年会2026」のように区別する |
| `kind` | 出来事の種類。1つのイベントは1つの種類に属する。同じ種類のイベントをまとめて集計するために使う |

### mf_monthly_totals

1行＝月×収支×カテゴリ。MFが計算した金額で、月の初日からの明細がない古い月の表示と、明細の検算に使う。届いた月だけを入れ替えるので、MFから取れなくなった月も残る。

| カラム | 意図 |
|---|---|
| `month` | 対象の月（`YYYY-MM`） |
| `type` | 支出か収入か |
| `category` | カテゴリ名。サブカテゴリがないため、`categories`にはつながず文字で持つ |
| `amount` | その月、そのカテゴリの合計（円） |
| `raw_export_id` | どの受信で入った値か |

### analyses

1行＝1つの期間の分析文。書き直して送られた分も残るので、同じ期間のものは最後に届いた受信の分を表示する。

| カラム | 意図 |
|---|---|
| `id` | DB内で行を指すための番号 |
| `raw_export_id` | どの受信に付いてきたか。1回の受信に複数入るが、同じ期間は1件まで |
| `period_from` | 分析の対象期間の初日。1週間、1か月など、長さは自由 |
| `period_to` | 分析の対象期間の末日 |
| `body` | 分析の本文。Museが書いたMarkdownの文章。数字の正しさは保証されないため、集計には使わない |

## ビュー

データは持たず、読むたびに上の表から計算する。定義は`drizzle/`のマイグレーションにある。

| ビュー | 内容 |
|---|---|
| `included_transactions` | 集計に含める明細。口座とカテゴリの名前を付け、`is_excluded`が`true`の明細を抜いてある。イベントの名前と種類も付く。明細からの集計はここから始める |
| `monthly_category_totals` | 月×収支×カテゴリの金額。明細と月次集計を両方足さないよう、月ごとに片方だけを使い、`source`で示す。`detail`は明細の合計で、月の初日から明細がある月に使う。`summary`はMFの月次集計で、それより古い月に使う（`is_excluded`は反映されない）。境目は、採用した受信の中で一番古い`range_from`で決まる |
