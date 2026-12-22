# 受け渡しJSONの仕様（schema_version 1）

Museが週1回、`POST /api/ingest`に`application/json`で送る。型の定義は[`src/shared/payload.ts`](../src/shared/payload.ts)が正。

```json
{
  "schema_version": 1,
  "export_id": "2026-12-20-weekly",
  "exported_at": "2026-12-20T21:00:00+09:00",
  "script_sha256": "（送信スクリプトのSHA-256。16進64文字）",
  "range": { "from": "2026-12-01", "to": "2026-12-20" },
  "month_checks": [
    { "month": "2026-12", "count": 1, "expense_total": 1800, "income_total": 0 }
  ],
  "transactions": [
    {
      "date": "2026-12-16",
      "institution_name": "あおぞらカード",
      "account_name": "あおぞらカード",
      "description": "架空シネマ",
      "amount": 1800,
      "type": "expense",
      "category": "趣味・娯楽",
      "subcategory": "映画・音楽・ゲーム"
    }
  ],
  "label_definitions": [
    { "name": "旅行", "parent": null },
    { "name": "京都旅行", "parent": "旅行" }
  ],
  "labels": [
    {
      "date": "2026-12-16",
      "institution_name": "あおぞらカード",
      "account_name": "あおぞらカード",
      "description": "架空シネマ",
      "amount": 1800,
      "type": "expense",
      "seq": 1,
      "excluded": false,
      "extra_labels": [{ "name": "京都旅行", "status": "confirmed" }]
    }
  ],
  "monthly_summary": [
    { "month": "2026-11", "type": "expense", "category": "食費", "amount": 42000 }
  ],
  "analysis": { "from": "2026-12-14", "to": "2026-12-20", "markdown": "映画の支出がありました。" }
}
```

## 項目

すべて必須。知らない項目があると拒否する。金額は円の整数、日付は日本時間。

| 項目 | 内容 |
|---|---|
| `export_id` | 書き出し1回ごとに一意。再送するときは同じ値にする |
| `exported_at` | 書き出した日時。時差を付ける |
| `range` | 明細を取得した期間（両端を含む）。通常は3か月前の1日から当日まで、初回は184日分 |
| `month_checks` | `range`に含まれる全部の月の件数と合計。明細が0件の月も入れる。**コネクタの出力から直接計算する** |
| `transactions` | `range`内の全明細。コネクタの出力順のまま |
| `label_definitions` | ラベル一覧の全件。`parent`も一覧に含める |
| `labels` | ラベル台帳の全件。`range`より古い明細の分も毎回送る |
| `monthly_summary` | MEのカテゴリ別月次集計。通常は直近24か月 |
| `analysis` | 分析文。なければ`null` |

### 上限と文字

超えると全体を拒否する。

| 対象 | 上限 |
|---|---|
| `range` | 24か月。`to`は書き出した日まで |
| 明細 | 20,000件 |
| ラベル台帳 | 50,000件。1明細に50ラベルまで |
| ラベル定義 | 2,000件 |
| 月次集計 | 5,000行。書き出した月から36か月前まで |
| 分析文 | 50,000字 |
| そのほかの文字列 | 500字 |

- 金融機関、口座、摘要、カテゴリ、サブカテゴリは、空文字か`null`でもよい。金融機関と口座は「不明」、カテゴリとサブカテゴリは「未分類」とみなす。
- NUL文字と、片割れのサロゲートは使えない。
- ラベル名は全角・半角の違いを区別しない。

## 明細の特定

MEの明細には固有のIDがない。`labels`では、日付・金融機関・口座・摘要・金額・種別の6項目と`seq`で明細を指定する。`seq`は、6項目がすべて同じ明細が`transactions`の中で何番目かを表し、1から始まる。比較の前に、各項目をNFKCで正規化し、連続する空白を半角1つにまとめ、前後の空白を除く。

## ラベル

| `status` | 意味 |
|---|---|
| `auto` | Museが自動で付けた |
| `confirmed` | 利用者が確認した |
| `needs_review` | 曖昧なので確認してほしい |
| `removed` | 確認済みのラベルを利用者が外した |

- 親ラベルは付けなくてよい。「京都旅行」が付いた明細は「旅行」にも集計される。
- 二重計上などで集計から外す明細は`excluded`を`true`にする。ラベルがなければ`extra_labels`は空配列にする。
- 確定済みのラベルや除外を取り消すには、行を消すのではなく`removed`や`excluded: false`を送る。行がないだけなら、サーバーは取り消しとみなさず警告する。
- 明細の日付や摘要が変わったら、台帳の行を新しい内容に書き換える。元の明細がもう存在しない指定も、同じ方法で取り消せる。

## 応答

| HTTP | `status` | 意味 | Museがすること |
|---|---|---|---|
| 200 | `accepted` | 取り込んだ | `warnings`があれば利用者に伝える |
| 202 | `held` | 保留した。前回のデータを表示し続ける | `holds`を利用者に伝える。再送しない |
| 422 | `rejected` | 拒否した | `errors`を直し、同じ`export_id`で送り直す |
| 400 / 413 | なし | UTF-8でない / 10MBを超えた | 直して送り直す |
| 401 / 403 | なし | 認証に失敗した | 利用者に伝える |
| 5xx、応答なし | なし | サーバー側の問題 | 時間をおいて、同じ内容をそのまま再送する |

同じ`export_id`で同じ内容を再送しても二重には登録されず、`duplicate`が`true`になる。
