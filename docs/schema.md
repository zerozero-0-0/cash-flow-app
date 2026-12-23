# DBの表とカラム

DBの構造と、各カラムを置いた理由。型と制約の定義は[schema.ts](../src/server/db/schema.ts)にある。

## 全体図

```mermaid
erDiagram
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
```

PKは行を1つに決める列、FKはほかの表の行を指す列。

## 表

### ingestions

1行＝1回の受信。Museから届いた本文の原本で、ほかの表はすべてここから作り直せる。

| カラム | 意図 |
|---|---|
| `id` | DB内で行を指すための番号 |
| `received_at` | サーバーが受け取った日時。受信が止まっていないかを見る |
| `status` | 検証の結果。`accepted`は採用、`held`は人の承認待ち、`rejected`は拒否 |
| `body` | 届いたJSONの本文。集計を間違えても、ここからやり直せる |
| `body_sha256` | 本文のハッシュ。同じ`export_id`が再び届いたとき、内容も同じかを見分ける |
| `result` | エラー、保留の理由、警告、件数。Museへの返事と画面の警告に使う |
| `export_id` | 送信1回ごとにMuseが付けるID。拒否以外で重複を禁じ、二重に取り込まない |
| `exported_at` | Museがデータを書き出した日時。古いデータで新しいデータを上書きしないために比べる |
| `range_from` | 届いた明細の対象期間の初日 |
| `range_to` | 対象期間の末日。この期間の明細を丸ごと入れ替える |

`export_id`以降の4列は、形式が壊れた受信からは読み取れないため、`rejected`のときだけ空にできる。
