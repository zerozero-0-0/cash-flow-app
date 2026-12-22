#!/bin/sh
# 本番用の構成を、仮の値と使い捨てのボリュームで起動して確かめる（cloudflaredは除く）
set -eu
cd "$(dirname "$0")/.."

BACKUP_DIR=$(mktemp -d)
export BACKUP_DIR
export POSTGRES_PASSWORD=smoke TUNNEL_TOKEN=unused
export ACCESS_TEAM_DOMAIN=example.cloudflareaccess.com ACCESS_SITE_AUD=site
export ACCESS_ALLOWED_EMAIL=me@example.com ACCESS_INGEST_AUD=ingest ACCESS_INGEST_CLIENT_ID=muse

compose() { docker compose --project-name cash-flow-smoke --env-file /dev/null "$@"; }
trap 'compose down --volumes --timeout 2 >/dev/null 2>&1' EXIT

compose up --detach --wait --wait-timeout 90 app backup

# wgetは4xxで失敗するため、応答の1行目から番号を取る
status() { compose exec -T app wget -S -q -O /dev/null "http://127.0.0.1:8787$1" 2>&1 | awk '/HTTP\//{print $2; exit}'; }
expect() {
  actual=$(status "$1")
  if [ "$actual" != "$2" ]; then
    echo "$1 は $2 のはずが $actual でした" >&2
    exit 1
  fi
}
expect /healthz 200
expect / 401
expect /api/months 401

# 取ったバックアップを、別のデータベースに戻せるか
compose exec -T backup sh -c '
  createdb restored
  pg_restore --exit-on-error --dbname=restored /backups/cashflow-*.dump
  psql -qtA -d restored -c "select count(*) from ingestions" >/dev/null
  # 手順書どおりに、今のデータベースを置き換えられるか
  pg_restore --clean --if-exists --single-transaction --dbname=cashflow /backups/cashflow-*.dump
'
echo "問題ありません"
