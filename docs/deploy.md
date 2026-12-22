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
   APP=$(mktemp)
   # PUTで既存の設定を消さないよう、取得した内容に1項目だけ足して送る
   curl -fsS "$URL" -H "Authorization: Bearer $CF_API_TOKEN" \
     | jq -e 'select(.success) | .result + {read_service_tokens_from_header: "Authorization"}' > "$APP" \
     && curl -fsS -X PUT "$URL" -H "Authorization: Bearer $CF_API_TOKEN" \
       -H "Content-Type: application/json" --data @"$APP" | jq '.success, .errors'
   rm "$APP"
   # ヘッダーの設定が入り、ポリシー（Service Authは non_identity と表示されるはず）が残ったことを確かめる
   curl -fsS "$URL" -H "Authorization: Bearer $CF_API_TOKEN" \
     | jq '.result | {domain, read_service_tokens_from_header, policies: [.policies[]?.decision]}'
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

`BACKUP_DIR`は、本体とは別のディスクに作っておく。**マウントする場所そのものではなく、その下に作ったフォルダを指定する**（例: `/mnt/backup/cash-flow`）。マウントする場所を指定すると、ディスクが外れていても空のフォルダが残り、気づかないまま本体のディスクに書いてしまう。

`.env`に値を入れて起動する。

```bash
docker compose up -d --build
docker compose ps -a
```

`app`と`backup`が`healthy`になれば動いている（`migrate`は終了していてよい）。ブラウザで開き、Cloudflareのログインの後に「まだデータを受信していません」と出ることを確かめる。

サーバーの再起動後も自動で戻るよう、Dockerの自動起動を有効にする。保存先のディスクより先にDockerが起動すると`backup`が止まったままになるため、順序も指定する。名前は`systemd-escape --path --suffix=mount /mnt/backup`で調べる。

```bash
sudo systemctl enable docker
sudo systemctl edit docker
```

開いた画面に書く。`Requires`や`RequiresMountsFor`は使わない。ディスクが壊れたときに、Dockerごとサイトが止まるため。

```ini
[Unit]
After=mnt-backup.mount
```

## 3. Museのコネクタ

ヘッダー名は`Authorization`、値は次の1行。Museのチャットには貼らず、Secure Vaultの登録画面に直接入れる。先頭に`Bearer`は付けない。

```json
{"cf-access-client-id": "<Client ID>", "cf-access-client-secret": "<Client Secret>"}
```

送るJSONの形式は[受け渡しJSONの仕様](ingest-contract.md)を参照。

## 運用

| すること | コマンド |
|---|---|
| ログ | `docker compose logs --tail 100 app` |
| 保留の一覧 | `docker compose exec app node src/server/cli.ts held` |
| 保留を取り込む | `docker compose exec app node src/server/cli.ts approve <id>` |
| 保留を破棄する | `docker compose exec app node src/server/cli.ts dismiss <id>` |
| 集計用の表を作り直す | `docker compose exec app node src/server/cli.ts rebuild` |
| 今すぐバックアップ | `docker compose exec backup /backup.sh once` |

### 更新

```bash
docker compose exec backup /backup.sh once
git pull
docker compose build --pull
docker compose pull postgres cloudflared
docker compose up -d
```

マイグレーションに失敗すると、`app`は起動せずサイトが止まる。`docker compose logs migrate`で原因を確かめ、前の版に戻す。

```bash
git switch --detach <前のコミット>
docker compose up -d --build
```

失敗したマイグレーションは取り消されるため、データはそのまま使える。更新が成功した後に戻す場合や、データがおかしい場合だけ、続けて「復元」を行う。次に更新するときは、先に`git switch main`で戻る。

PostgreSQLのメジャーバージョンは、イメージの番号を変えるだけでは上がらない。バックアップを取り、新しいボリュームに復元する。

## バックアップ

起動時と、その後は1日1回、`BACKUP_DIR`に`cashflow-日付-時刻.dump`を作る。新しい30日分と、それより古い各月の最初の1個を残す。受信が0件のデータベースでは、古いバックアップを消さない。

Museは184日より古い明細を取り直せないため、このデータベースが唯一の長期の記録になる。

- 暗号化していない。保存先のディスクの扱いに注意する。
- 同じ家の中だけだと災害や盗難で両方失うため、別の場所にも写すのが望ましい。
- **通知はまだない。** ときどき`docker compose ps -a`で`backup`を見る。26時間以上取れていないと`unhealthy`になる。保存先のディスクが外れていると`exited`になり、つなぎ直しても自動では戻らないため、`docker compose up -d`で起動する。

### 復元

新しいデータベースに戻してから入れ替えるため、失敗しても今のデータは残る。

```bash
docker compose exec backup ls /backups
docker compose stop app
docker compose exec backup /restore.sh cashflow-20261220-030000.dump
docker compose up -d
```

古い版のバックアップでも、最後の`up`で足りないマイグレーションが適用される。サーバーを作り直したときも、「2. サーバー」のとおりに起動してから、同じ手順で戻す。

入れ替える前のデータは`cashflow_before_日時`という名前で残る。問題がないことを確かめたら消す。

```bash
docker compose exec backup dropdb <表示された名前>
```
