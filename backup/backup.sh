#!/bin/sh
# Daily PostgreSQL backup. Runs inside the "backup" container.
# Makes one compressed dump per day at BACKUP_TIME (default 02:30, server time zone TZ)
# into ./backups on the host, and deletes dumps older than BACKUP_KEEP_DAYS.
set -eu

BACKUP_TIME="${BACKUP_TIME:-02:30}"
KEEP_DAYS="${BACKUP_KEEP_DAYS:-14}"
export PGHOST=db PGUSER="$POSTGRES_USER" PGPASSWORD="$POSTGRES_PASSWORD" PGDATABASE="$POSTGRES_DB"

backup_now() {
  file="/backups/tracker-$(date +%Y%m%d-%H%M).dump"
  if pg_dump --format=custom --file="$file.tmp"; then
    mv "$file.tmp" "$file"
    echo "$(date) backup written: $file ($(du -h "$file" | cut -f1))"
  else
    rm -f "$file.tmp"
    echo "$(date) BACKUP FAILED" >&2
  fi
  find /backups -name 'tracker-*.dump' -mtime +"$KEEP_DAYS" -delete
}

if [ "${1:-}" = "now" ]; then backup_now; exit 0; fi

echo "$(date) backup service started: daily at $BACKUP_TIME, keeping $KEEP_DAYS days"
last=""
while true; do
  today="$(date +%Y-%m-%d)"
  if [ "$(date +%H:%M)" = "$BACKUP_TIME" ] && [ "$last" != "$today" ]; then
    backup_now
    last="$today"
  fi
  sleep 30
done
