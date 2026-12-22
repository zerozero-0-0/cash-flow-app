#!/bin/sh
# 起動時と、その後は1日1回バックアップを取る
set -eu
umask 077

KEEP_DAYS=30

backup() {
  file="/backups/cashflow-$(date +%Y-%m-%d).dump"
  # 途中で失敗したファイルを、使えるバックアップに見せない
  pg_dump --format=custom --file="$file.tmp" &&
    pg_restore --list "$file.tmp" >/dev/null &&
    mv "$file.tmp" "$file" &&
    # 誤りに長く気づかなかったときのため、各月1日の分は残す
    find /backups -name 'cashflow-*.dump' ! -name 'cashflow-*-01.dump' -mtime "+$KEEP_DAYS" -delete
}

if [ "${1:-}" = once ]; then
  backup
  exit
fi

while true; do
  if backup; then
    echo "バックアップを取りました"
    sleep 86400
  else
    echo "バックアップに失敗しました。10分後にやり直します" >&2
    sleep 600
  fi
done
