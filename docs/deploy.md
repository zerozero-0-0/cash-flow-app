# サーバーへの配置と運用

Docker（Composeを含む）が動くサーバーと、Cloudflareで管理しているドメインが必要。

## 1. Cloudflare

Zero Trustの管理画面で、次の順に設定する。先にAccessを作るのは、認証のない状態でサイトを公開しないため。

1. **Service Token**を作る。Client IDとClient Secretを控える。Secretは作成時にしか表示されない。
2. **Accessアプリ（サイト全体）**: `kakei.example.com`。ポリシーは「Allow」で、自分のメールアドレスだけを許可する。
3. **Accessアプリ（受信口）**: `kakei.example.com`、パス`api/ingest`。ポリシーは「Service Auth」で、1のトークンだけを許可する。「Allow」にするとログイン画面へ転送され、Museから送れない。
4. 受信口のアプリに、1つのヘッダーでトークンを受け取る設定を足す。管理画面には項目がないため、APIを使う。

   ```bash
   # 「Access: Apps and Policies Write」の権限を持つAPIトークンを使う
   URL="https://api.cloudflare.com/client/v4/accounts/$ACCOUNT_ID/access/apps/$INGEST_APP_ID"
   # PUTで既存の設定を消さないよう、取得した内容に1項目だけ足して送る
   curl -s "$URL" -H "Authorization: Bearer $CF_API_TOKEN" \
     | jq '.result + {read_service_tokens_from_header: "Authorization"}' > app.json
   curl -s -X PUT "$URL" -H "Authorization: Bearer $CF_API_TOKEN" \
     -H "Content-Type: application/json" --data @app.json | jq '.success, .errors'
   ```

5. **Tunnel**を作り、トークンを控える。公開するホスト名は`kakei.example.com`、転送先は`http://app:8787`。

Service Tokenの有効期限は、期間を指定しなければ1年。切れると受信が止まるため、期限前に管理画面で更新する。更新してもClient IDとSecretは変わらない。

## 2. サーバー

```bash
git clone https://github.com/zerozero-0-0/cash-flow-app.git
cd cash-flow-app
cp .env.production.example .env
chmod 600 .env
```

`.env`に値を入れて起動する。`BACKUP_DIR`は、本体とは別のディスクに作っておく。

```bash
docker compose up -d --build
docker compose ps
```

`app`と`backup`が`healthy`になれば動いている。ブラウザで開き、Cloudflareのログインの後に「まだデータを受信していません」と出ることを確かめる。

## 3. Museのコネクタ

ヘッダー名は`Authorization`、値は次の1行。Museのチャットには貼らず、Secure Vaultの登録画面に直接入れる。先頭に`Bearer`は付けない。

```json
{"cf-access-client-id": "<Client ID>", "cf-access-client-secret": "<Client Secret>"}
```

送るJSONの形式は[受け渡しJSONの仕様](ingest-contract.md)を参照。

## 運用

| すること | コマンド |
|---|---|
| 更新 | `git pull && docker compose up -d --build` |
| ログ | `docker compose logs --tail 100 app` |
| 保留の一覧 | `docker compose exec app node src/server/cli.ts held` |
| 保留を取り込む | `docker compose exec app node src/server/cli.ts approve <id>` |
| 保留を破棄する | `docker compose exec app node src/server/cli.ts dismiss <id>` |
| 集計用の表を作り直す | `docker compose exec app node src/server/cli.ts rebuild` |
| 今すぐバックアップ | `docker compose exec backup sh /backup.sh once` |

PostgreSQLのメジャーバージョンは、イメージの番号を変えるだけでは上がらない。バックアップを取り、新しいボリュームに復元する。

## バックアップ

毎日1回、`BACKUP_DIR`に`cashflow-日付.dump`を作る。30日分と、各月1日の分を残す。Museは184日より古い明細を取り直せないため、このデータベースが唯一の長期の記録になる。

- 暗号化していない。保存先のディスクの扱いに注意する。
- 同じ家の中だけだと災害や盗難で両方失うため、別の場所にも写すのが望ましい。
- 26時間以上取れていないと、`docker compose ps`で`backup`が`unhealthy`になる。通知はまだない。

### 復元

今のデータを、バックアップの内容で置き換える。先に「今すぐバックアップ」で現状を残すこと。その日のファイルは上書きされるため、同じ日のものから戻すときは別名で写しておく。

```bash
docker compose stop app
docker compose exec backup pg_restore --clean --if-exists --single-transaction \
  --dbname=cashflow /backups/cashflow-2026-12-20.dump
docker compose up -d
```

`up`で足りないマイグレーションが適用される。
