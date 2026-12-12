#!/bin/sh
# Postgres backups in S3-compatible storage (Cloudflare R2).
#   loop            backup now, then every night at BACKUP_TIME_UTC (default container command)
#   once            one backup, then prune copies older than BACKUP_KEEP_DAYS (default 7)
#   list            list stored backups
#   latest          print the key of the newest backup
#   fetch <key|latest>   write one backup to stdout (used by restore.sh)
#   check           exit 0 if the last backup succeeded less than 26 hours ago (container health check)
# Logs go to stderr so that "fetch" can use stdout for the dump.
set -eu

PREFIX="${BACKUP_PREFIX:-db/}"
KEEP_DAYS="${BACKUP_KEEP_DAYS:-7}"
STAMP_FILE=/tmp/last-backup-ok

log() { echo "$(date -u +%FT%TZ) backup: $*" >&2; }

if [ "${1:-loop}" = check ]; then
  [ -f "$STAMP_FILE" ] && [ $(( $(date +%s) - $(cat "$STAMP_FILE") )) -lt 93600 ]
  exit
fi

: "${BACKUP_S3_ENDPOINT:?}" "${BACKUP_S3_BUCKET:?}" "${BACKUP_S3_ACCESS_KEY_ID:?}" "${BACKUP_S3_SECRET_ACCESS_KEY:?}"
export AWS_ACCESS_KEY_ID="$BACKUP_S3_ACCESS_KEY_ID" AWS_SECRET_ACCESS_KEY="$BACKUP_S3_SECRET_ACCESS_KEY"
export AWS_DEFAULT_REGION="${BACKUP_S3_REGION:-auto}"
# Newer AWS CLI versions add checksum headers that R2 and MinIO do not expect.
export AWS_REQUEST_CHECKSUM_CALCULATION=when_required AWS_RESPONSE_CHECKSUM_VALIDATION=when_required
aws_s3() { aws --endpoint-url "$BACKUP_S3_ENDPOINT" "$@"; }

# Names are saathi-<UTC time>.dump, so they sort by age and the age needs no date parsing from the API.
stored_keys() {
  aws_s3 s3api list-objects-v2 --bucket "$BACKUP_S3_BUCKET" --prefix "$PREFIX" --query 'Contents[].Key' --output text \
    | tr '\t' '\n' | grep -E "^${PREFIX}saathi-[0-9]{8}T[0-9]{6}Z\.dump$" | sort || true
}

prune() {
  cutoff=$(date -u -d "@$(( $(date +%s) - KEEP_DAYS * 86400 ))" +%Y%m%dT%H%M%SZ)
  stored_keys | while read -r key; do
    stamp=${key##*/saathi-}; stamp=${stamp%.dump}
    if [ "$(expr "$stamp" '<' "$cutoff")" = 1 ]; then
      aws_s3 s3 rm --only-show-errors "s3://$BACKUP_S3_BUCKET/$key"
      log "deleted $key (older than $KEEP_DAYS days)"
    fi
  done
}

backup_once() {
  name="saathi-$(date -u +%Y%m%dT%H%M%SZ).dump"
  file="/tmp/$name"
  trap 'rm -f "$file"' EXIT
  pg_dump -h postgres -U saathi -d saathi -Fc --no-owner --no-acl -f "$file"
  pg_restore -l "$file" > /dev/null # a truncated or corrupt dump fails here, before it replaces anything
  aws_s3 s3 cp --only-show-errors "$file" "s3://$BACKUP_S3_BUCKET/$PREFIX$name"
  log "uploaded $PREFIX$name ($(wc -c < "$file") bytes)"
  prune # only after the upload succeeded, so a failing upload never shrinks the stored set
  date +%s > "$STAMP_FILE"
}

# A failed backup retries twice, ten minutes apart; the health check turns unhealthy if none succeeds.
backup_with_retries() {
  for attempt in 1 2 3; do
    # A child shell, because "set -e" is ignored inside a command that is tested by "if".
    if sh "$0" once; then return 0; fi
    log "BACKUP FAILED (attempt $attempt of 3)"
    [ "$attempt" -lt 3 ] && sleep 600
  done
  return 1
}

case "${1:-loop}" in
  once) backup_once ;;
  list) aws_s3 s3 ls "s3://$BACKUP_S3_BUCKET/$PREFIX" ;;
  latest)
    key=$(stored_keys | tail -n 1)
    [ -n "$key" ] || { log "no backups found"; exit 1; }
    echo "$key"
    ;;
  fetch)
    key="${2:?usage: fetch <key|latest>}"
    if [ "$key" = latest ]; then key=$(sh "$0" latest); fi
    log "fetching $key"
    aws_s3 s3 cp --only-show-errors "s3://$BACKUP_S3_BUCKET/$key" -
    ;;
  loop)
    backup_with_retries || true
    while true; do
      now=$(date +%s)
      next=$(date -u -d "$(date -u +%F) ${BACKUP_TIME_UTC:-20:30}:00" +%s)
      [ "$next" -gt "$now" ] || next=$((next + 86400))
      sleep $((next - now))
      backup_with_retries || true
    done
    ;;
  *) echo "usage: backup.sh loop|once|list|latest|fetch <key|latest>|check" >&2; exit 2 ;;
esac
