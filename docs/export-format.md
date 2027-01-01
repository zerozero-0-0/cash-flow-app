# 受け渡しJSONの仕様

Museの環境で動く送信スクリプトが、サーバーに送るJSONの形。検証は[`src/shared/export-payload.ts`](../src/shared/export-payload.ts)で行う。

```json
{
  "schema_version": 1,
  "export_id": "2026-12-20-weekly-1",
  "exported_at": "2026-12-20T21:00:00+09:00",
  "script_sha256": "0000000000000000000000000000000000000000000000000000000000000000",
  "range": { "from": "2026-09-01", "to": "2026-12-20" },
  "transactions": [
    {
      "id": "00000000-0000-5000-8000-000000000001",
      "date": "2026-12-16",
      "institution_name": "みどり銀行",
      "account_name": "普通",
      "description": "架空食堂",
      "amount": 1800,
      "type": "expense",
      "category": "食費",
      "subcategory": "外食",
      "is_excluded": false
    }
  ],
  "events": [{ "name": "京都旅行", "kind": "旅行" }],
  "annotations": [
    {
      "transaction_id": "00000000-0000-5000-8000-000000000001",
      "event": "京都旅行",
      "is_event_confirmed": true
    }
  ],
  "mf_monthly_totals": [
    { "month": "2026-11", "type": "expense", "category": "食費", "amount": 42000 }
  ],
  "analyses": [
    { "from": "2026-12-14", "to": "2026-12-20", "markdown": "外食が1回ありました。" },
    { "from": "2026-11-01", "to": "2026-11-30", "markdown": "食費は42,000円でした。" }
  ]
}
```

## 項目

すべて必須。金額は円の整数、日付は日本時間。

| 項目 | 内容 | 送る範囲 |
|---|---|---|
| `schema_version` | この仕様の版 | 毎回 |
| `export_id` | 書き出し1回ごとに違う値。同じものを再送するときは同じ値にする | 毎回 |
| `exported_at` | 書き出した日時。時差を付ける | 毎回 |
| `script_sha256` | 送信スクリプトのハッシュ。書き換えに気づくため | 毎回 |
| `range` | 明細を送る期間。両端の日を含む | 毎回 |
| `transactions` | 明細。MFから取った内容と、固定ルールで決めた`is_excluded` | `range`の全件 |
| `events` | イベントとその種類の一覧 | 全件 |
| `annotations` | 明細ごとの判断。Museの台帳の中身 | 全件 |
| `mf_monthly_totals` | MFが計算した月ごとの合計 | 取れる分すべて |
| `analyses` | 分析文。期間は1週間、1か月など自由で、`range`の外でもよい。なければ空の配列 | まだ受け取られていない分。送信に失敗したら次回も載せる |

空にできる文字列は、明細の`description`（摘要）だけ。金融機関、口座、カテゴリ、サブカテゴリがMFで空なら、スクリプトが「不明」や「未分類」を入れる。名前は200文字まで。

`transactions`の項目のうち、間違えやすいもの:

| 項目 | 内容 |
|---|---|
| `id` | 明細の内容から計算するUUID v5。小文字で書く。作り方は[DBの説明](schema.md)の`transactions`にある |
| `type` | 支出は`expense`、収入は`income` |
| `amount` | 向きは符号ではなく`type`で表すので、支出も正の数にする |
| `is_excluded` | 集計から除く明細なら`true` |

## 明細と判断を分ける理由

明細はMFから約半年前までしか取れないが、イベントはそれより古い明細にも付けたい。判断だけを`transaction_id`で指定できれば、明細を送り直さずに直せる。明細ごとの新しい判断も、`annotations`に項目を足すだけで済む。

| `annotations`の書き方 | 意味 |
|---|---|
| その明細の行がない | まだ判定していない |
| `event`に名前がある | そのイベントの明細。本人が確定したかは`is_event_confirmed`で示す |
| `event`が`null`で、`is_event_confirmed`が`true` | 「どのイベントでもない」と本人が決めた |

`event`が`null`で`is_event_confirmed`が`false`の行は、行がないのと同じ。

本人が確定した判断は、次の送信で行が抜けたり未確定に戻ったりしても、サーバーは変えずに知らせる。

## 拒否するもの

1つでも当てはまれば、全体を受け取らない。

- 知らない項目、足りない項目、形式の違い
- `from`が`to`より後の期間（`range`と`analyses`）
- `range`か`analyses`の`to`が、書き出した日（日本時間）より後
- 日付が`range`の外にある明細
- `events`にないイベント名
- 同じ明細、イベント、判断、月次集計、分析期間の重複
- 2000年より前の日付、日時、月
- NULなどDBに保存できない文字

## 項目を足すとき

1. サーバーを先に更新し、新しい項目を「なくてもよい」として受け取れるようにする。
2. その後で、スクリプトから送り始める。

逆にすると、サーバーが知らない項目として拒否し、送信が止まる。
