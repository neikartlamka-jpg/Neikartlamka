#!/usr/bin/env bash
# Encrypted off-site database backup (phase3plan.md section 8 "Backups"; runbook infra/runbooks/restore-from-backup.md).
#
# Runs on the server from neikart-backup.timer (02:30 India time, daily). It:
#   1. dumps the database from the postgres accessory (pg_dump custom format, zstd-compressed),
#   2. encrypts it ON THE SERVER with age to the client's public key(s); the matching private key is kept offline by
#      the client, so the server, Cloudflare and we cannot read a backup,
#   3. uploads it to the R2 bucket (bucket lock keeps each object for 35 days; monthly copies for 13 months),
#   4. pings a heartbeat URL (optional) so a missed or failed backup raises an alert.
#
# Configuration: /etc/neikart/backup.env (root:root, mode 600), see backup.env.example. Needs docker, age, rclone.
set -Eeuo pipefail
umask 077

ENV_FILE="${NEIKART_BACKUP_ENV:-/etc/neikart/backup.env}"
# shellcheck source=/dev/null
[[ -f "$ENV_FILE" ]] && source "$ENV_FILE"

: "${PG_CONTAINER:=neikart-api-postgres}"
: "${PG_USER:=neikart}"
: "${PG_DB:=neikart}"
: "${AGE_RECIPIENTS_FILE:=/etc/neikart/backup-recipients.txt}"
: "${R2_REMOTE:=r2}"
: "${R2_BUCKET:?set R2_BUCKET in $ENV_FILE}"
: "${MIN_BYTES:=100000}"
: "${WORK_DIR:=/var/tmp}"
HEARTBEAT_URL="${HEARTBEAT_URL:-}"

ping_heartbeat() { # $1 = "" (ok) or "/fail"
  [[ -n "$HEARTBEAT_URL" ]] && curl -fsS -m 10 --retry 3 -o /dev/null "${HEARTBEAT_URL}$1" || true
}
trap 'echo "backup FAILED at line $LINENO" >&2; ping_heartbeat /fail' ERR

[[ -s "$AGE_RECIPIENTS_FILE" ]] || { echo "no age recipients in $AGE_RECIPIENTS_FILE" >&2; exit 1; }
grep -q '^age1' "$AGE_RECIPIENTS_FILE" || { echo "$AGE_RECIPIENTS_FILE holds no age public key (age1...)" >&2; exit 1; }

stamp="$(TZ=Asia/Kolkata date +%Y-%m-%dT%H%M%S)"
name="neikart-${PG_DB}-${stamp}.dump.age"
tmp="$(mktemp -d "${WORK_DIR}/neikart-backup.XXXXXX")"
trap 'rm -rf "$tmp"' EXIT

started=$SECONDS
# pipefail: a failing pg_dump fails the whole pipeline, so a half-written dump is never uploaded.
docker exec "$PG_CONTAINER" pg_dump -U "$PG_USER" -d "$PG_DB" --format=custom --compress=zstd:6 --no-password \
  | age --encrypt --recipients-file "$AGE_RECIPIENTS_FILE" > "$tmp/$name"

bytes="$(wc -c < "$tmp/$name" | tr -d ' ')"
(( bytes >= MIN_BYTES )) || { echo "backup is only $bytes bytes (expected at least $MIN_BYTES)" >&2; false; }
( cd "$tmp" && sha256sum "$name" > "$name.sha256" )

rclone copyto --s3-no-check-bucket "$tmp/$name" "$R2_REMOTE:$R2_BUCKET/db/daily/$name"
rclone copyto --s3-no-check-bucket "$tmp/$name.sha256" "$R2_REMOTE:$R2_BUCKET/db/daily/$name.sha256"
if [[ "$(TZ=Asia/Kolkata date +%d)" == "01" ]]; then
  rclone copyto --s3-no-check-bucket "$tmp/$name" "$R2_REMOTE:$R2_BUCKET/db/monthly/$name"
  rclone copyto --s3-no-check-bucket "$tmp/$name.sha256" "$R2_REMOTE:$R2_BUCKET/db/monthly/$name.sha256"
fi

echo "backup ok: $name, $bytes bytes, $(( SECONDS - started ))s"
ping_heartbeat ""
