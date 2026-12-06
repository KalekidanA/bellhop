#!/usr/bin/env sh
# Daily database backup: pg_dump (custom format, compressed) → S3-compatible storage (Cloudflare R2,
# Backblaze B2, AWS S3…) or a local folder. Run it daily (Railway cron service, GitHub Action, or crontab).
#
#   DIRECT_DATABASE_URL  (or DATABASE_URL) — use the direct, non-pooled URL
#   BACKUP_S3_BUCKET     optional; without it the dump stays in BACKUP_DIR
#   BACKUP_S3_ENDPOINT   optional, for non-AWS storage (e.g. https://<account>.r2.cloudflarestorage.com)
#   AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY / AWS_DEFAULT_REGION (R2: "auto")
#   BACKUP_PREFIX        default "ostel"     BACKUP_DIR default "./backups"     BACKUP_KEEP_DAYS default 30
#
# Needs pg_dump (same major version as the server, 16) and, for uploads, the aws CLI.
# Restore test (do it monthly, into a scratch database — never over production):
#   createdb ostel_restore && pg_restore --no-owner --dbname=ostel_restore <file>.dump
#   psql ostel_restore -c 'select count(*) from "Workspace"'
set -eu

URL="${DIRECT_DATABASE_URL:-${DATABASE_URL:?set DIRECT_DATABASE_URL or DATABASE_URL}}"
PREFIX="${BACKUP_PREFIX:-ostel}"
DIR="${BACKUP_DIR:-./backups}"
KEEP="${BACKUP_KEEP_DAYS:-30}"
STAMP="$(date -u +%Y-%m-%dT%H%M%SZ)"
FILE="$DIR/$PREFIX-$STAMP.dump"

mkdir -p "$DIR"
pg_dump --format=custom --compress=6 --no-owner --no-privileges --file="$FILE" "$URL"
# A dump that can't be listed is broken: fail loudly instead of uploading it.
pg_restore --list "$FILE" > /dev/null
SIZE="$(wc -c < "$FILE" | tr -d ' ')"
echo "{\"event\":\"backup.dumped\",\"file\":\"$FILE\",\"bytes\":$SIZE}"

if [ -n "${BACKUP_S3_BUCKET:-}" ]; then
  ENDPOINT=""
  [ -n "${BACKUP_S3_ENDPOINT:-}" ] && ENDPOINT="--endpoint-url $BACKUP_S3_ENDPOINT"
  # shellcheck disable=SC2086
  aws s3 cp $ENDPOINT "$FILE" "s3://$BACKUP_S3_BUCKET/$PREFIX/$(basename "$FILE")" --only-show-errors
  echo "{\"event\":\"backup.uploaded\",\"bucket\":\"$BACKUP_S3_BUCKET\",\"key\":\"$PREFIX/$(basename "$FILE")\"}"
  rm -f "$FILE"
  # Prune remote dumps older than KEEP days (or set a lifecycle rule on the bucket instead).
  CUTOFF="$(date -u -d "-$KEEP days" +%Y-%m-%d 2>/dev/null || date -u -v-"$KEEP"d +%Y-%m-%d)"
  # shellcheck disable=SC2086
  aws s3 ls $ENDPOINT "s3://$BACKUP_S3_BUCKET/$PREFIX/" | awk '{print $4}' | while read -r key; do
    day="$(echo "$key" | sed -n "s/^$PREFIX-\([0-9-]*\)T.*/\1/p")"
    if [ -n "$day" ] && [ "$day" \< "$CUTOFF" ]; then
      # shellcheck disable=SC2086
      aws s3 rm $ENDPOINT "s3://$BACKUP_S3_BUCKET/$PREFIX/$key" --only-show-errors
    fi
  done
else
  find "$DIR" -name "$PREFIX-*.dump" -mtime +"$KEEP" -delete
fi
