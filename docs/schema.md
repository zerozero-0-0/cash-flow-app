# DBの表とカラム

DBの構造と、各カラムを置いた理由。型と制約の定義は[schema.ts](../src/server/db/schema.ts)にある。

Museは、データを週1回送ってくるAIエージェント。MFは、そのデータの元になる家計簿アプリのマネーフォワード ME。

## 全体図

```mermaid
erDiagram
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
```

PKは行を1つに決める列。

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
| `range_to` | 対象期間の末日。採用すると、この期間の明細を丸ごと入れ替える |

`export_id`以降の4列は、`rejected`のときだけ空にできる。形式が壊れていて読み取れないことがあるため。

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
