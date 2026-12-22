#!/bin/sh
# 本番用の構成を、仮の値と使い捨てのボリュームで起動して確かめる（cloudflaredは除く）。
# イメージの名前が本番と同じため、本番のサーバーでは実行しない
set -eu
cd "$(dirname "$0")/.."

BACKUP_DIR=$(mktemp -d)
export BACKUP_DIR
export POSTGRES_PASSWORD=smoke TUNNEL_TOKEN=unused
export ACCESS_TEAM_DOMAIN=example.cloudflareaccess.com ACCESS_SITE_AUD=site
export ACCESS_ALLOWED_EMAIL=me@example.com ACCESS_INGEST_AUD=ingest ACCESS_INGEST_CLIENT_ID=muse

compose() { docker compose --project-name cash-flow-smoke --env-file /dev/null "$@"; }
finish() {
  code=$?
  [ "$code" = 0 ] || compose logs --tail 50
  compose down --volumes --timeout 5 >/dev/null 2>&1
  # Linuxではコンテナのrootが作ったファイルを消せないことがある
  rm -rf "$BACKUP_DIR" 2>/dev/null || true
  exit "$code"
}
trap finish EXIT

fail() {
  echo "$1" >&2
  exit 1
}
in_backup() { compose exec -T backup "$@"; }
sql() { in_backup psql -qtAX -v ON_ERROR_STOP=1 -c "$1"; }
add_ingestion() {
  sql "insert into ingestions (body, body_sha256, status, result) values ('{', repeat('0', 64), 'rejected', '{}')"
}

compose up --build --detach --wait --wait-timeout 90 app backup

echo "ログインなしで読めないこと"
# wgetは4xxで失敗するため、応答の1行目から番号を取る
status() {
  compose exec -T app wget -S -q -O /dev/null "http://127.0.0.1:8787$1" 2>&1 |
    awk '/HTTP\//{print $2; exit}'
}
[ "$(status /healthz)" = 200 ] || fail "/healthz が200を返しません"
[ "$(status /)" = 401 ] || fail "/ が401を返しません"
[ "$(status /api/months)" = 401 ] || fail "/api/months が401を返しません"

echo "空のデータベースでは、古いバックアップを消さないこと"
in_backup sh -c '
  cd /backups
  for month in 01 02 03; do
    for day in $(seq -w 1 28); do touch "cashflow-2020$month$day-000000.dump"; done
  done
'
old_count() { in_backup sh -c 'ls /backups | grep -c "^cashflow-2020"'; }
in_backup /backup.sh once
[ "$(old_count)" = 84 ] || fail "空のデータベースで、古いバックアップが消えました"

echo "データがあれば、30日分と各月の最初の1個だけを残すこと"
add_ingestion
in_backup /backup.sh once
# 今日を含む30日分（2020年は29日分）と、1月と2月の最初の1個
[ "$(old_count)" = 31 ] || fail "残ったバックアップが $(old_count) 個でした"

echo "バックアップの時点に戻せること"
latest=$(in_backup sh -c 'ls /backups | sort | tail -n 1')
add_ingestion
if in_backup /restore.sh "$latest"; then fail "appが動いたまま、入れ替えてしまいました"; fi
[ "$(sql 'select count(*) from ingestions')" = 2 ] || fail "入れ替えに失敗した後、件数が変わりました"
compose stop app
in_backup /restore.sh "$latest"
[ "$(sql 'select count(*) from ingestions')" = 1 ] || fail "戻した後の件数が違います"
compose up --detach --wait --wait-timeout 60 app

echo "問題ありません"
