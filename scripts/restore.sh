#!/bin/sh
# バックアップを新しいデータベースに戻してから、今のものと入れ替える
set -eu

file="/backups/${1:?使い方: restore.sh <バックアップのファイル名>}"
old="cashflow_before_$(date +%Y%m%d_%H%M%S)"
sql() { psql -qtAX -v ON_ERROR_STOP=1 "$@"; }

[ -f "$file" ] || { echo "$file がありません" >&2; exit 1; }

# 前回失敗したときの作りかけ
dropdb --if-exists cashflow_restored
createdb cashflow_restored
pg_restore --exit-on-error --single-transaction --dbname=cashflow_restored "$file"
count=$(sql -d cashflow_restored -c "select count(*) from ingestions")

sql -d postgres --single-transaction \
  -c "alter database cashflow rename to $old" \
  -c "alter database cashflow_restored rename to cashflow"
echo "受信 $count 件に戻しました。入れ替える前のデータは $old に残っています"
