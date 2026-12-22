#!/bin/sh
# 起動時と、その後は1日1回バックアップを取る。once を付けると1回だけ取る
set -eu
umask 077
cd /backups

KEEP_DAYS=30

# 新しい30日分と、それより古い各月の最初の1個を残す
prune() {
  # shellcheck disable=SC2012
  ls | grep '^cashflow-[0-9]*-[0-9]*\.dump$' | sort | awk -v keep="$KEEP_DAYS" '
    { file[NR] = $0; day[NR] = substr($0, 10, 8); month = substr($0, 10, 6) }
    !(month in seen) { seen[month] = 1; is_first[NR] = 1 }
    day[NR] != day[NR - 1] { days++ }
    { rank[NR] = days }
    END { for (i = 1; i <= NR; i++) if (days - rank[i] >= keep && !is_first[i]) print file[i] }
  ' | while read -r file; do rm -- "$file"; done
}

# if の条件の中では set -e が効かないため、&& でつなぐ
backup() {
  # 時刻を入れ、前のバックアップを上書きしない
  file="cashflow-$(date +%Y%m%d-%H%M%S).dump"
  tmp="$file.$$.tmp"
  if pg_dump --format=custom --file="$tmp" &&
    # 目次だけでなく全体を読み、途中で切れていないか確かめる
    pg_restore --file=/dev/null "$tmp" &&
    mv "$tmp" "$file" &&
    count=$(psql -qtAX -c "select count(*) from ingestions"); then
    echo "バックアップを取りました（$file、受信 $count 件）"
  else
    rm -f "$tmp"
    return 1
  fi
  # データを失って空で起動し直したときに、古いバックアップまで消さない
  if [ "$count" -gt 0 ]; then prune; fi
}

if [ "${1:-}" = once ]; then
  backup
  exit
fi

# 前回、途中で止められた分
rm -f cashflow-*.tmp
while true; do
  if backup; then
    sleep 86400
  else
    echo "バックアップに失敗しました。10分後にやり直します" >&2
    sleep 600
  fi
done
