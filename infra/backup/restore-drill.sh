#!/usr/bin/env bash
# Monthly restore drill (phase3plan.md section 8, "restore-tested monthly"; runbook infra/runbooks/restore-from-backup.md).
#
# Run by the person who holds the backup private key, on their own computer (never leave the key on the server):
#
#   AGE_IDENTITY=~/neikart-backup-key.txt R2_BUCKET=neikart-backups infra/backup/restore-drill.sh            # latest
#   AGE_IDENTITY=... R2_BUCKET=... infra/backup/restore-drill.sh neikart-neikart-2027-01-01T023000.dump.age   # one file
#   AGE_IDENTITY=... infra/backup/restore-drill.sh --file ./downloaded.dump.age                              # local file
#
# It downloads the backup, checks its checksum, decrypts it, restores it into a throwaway PostGIS container (nothing
# touches production), runs sanity checks and prints a summary to paste into infra/runbooks/restore-drills.md.
# For a real restore, follow the runbook: same steps, restoring into the production accessory instead.
set -Eeuo pipefail
umask 077

: "${AGE_IDENTITY:?set AGE_IDENTITY to the backup private key file}"
: "${R2_REMOTE:=r2}"
: "${PG_IMAGE:=postgis/postgis:18-3.6}"
: "${DRILL_DB:=neikart}"
# The production database owner (POSTGRES_USER in deploy.yml): default privileges in the dump name it.
: "${DB_OWNER:=neikart}"
CONTAINER="neikart-restore-drill-$$"

tmp="$(mktemp -d)"
# sha256sum on Linux, shasum on a Mac.
sha256() { if command -v sha256sum >/dev/null; then sha256sum "$@"; else shasum -a 256 "$@"; fi; }
cleanup() { docker rm -f "$CONTAINER" >/dev/null 2>&1 || true; rm -rf "$tmp"; }
trap cleanup EXIT

t0=$SECONDS
if [[ "${1:-}" == "--file" ]]; then
  src="${2:?--file needs a path}"
  name="$(basename "$src")"
  cp "$src" "$tmp/$name"
  [[ -f "$src.sha256" ]] && cp "$src.sha256" "$tmp/$name.sha256"
else
  : "${R2_BUCKET:?set R2_BUCKET}"
  name="${1:-$(rclone lsf "$R2_REMOTE:$R2_BUCKET/db/daily/" --include '*.dump.age' | sort | tail -n 1)}"
  [[ -n "$name" ]] || { echo "no backups found in $R2_BUCKET/db/daily/" >&2; exit 1; }
  rclone copyto "$R2_REMOTE:$R2_BUCKET/db/daily/$name" "$tmp/$name"
  rclone copyto "$R2_REMOTE:$R2_BUCKET/db/daily/$name.sha256" "$tmp/$name.sha256"
fi
if [[ -f "$tmp/$name.sha256" ]]; then
  ( cd "$tmp" && sha256 -c "$name.sha256" >/dev/null ) || { echo "checksum does not match: $name" >&2; exit 1; }
  checksum="matches"
else
  checksum="no checksum file"
fi
t_download=$(( SECONDS - t0 ))

docker run -d --name "$CONTAINER" -e POSTGRES_PASSWORD=drill-only -e POSTGRES_DB="$DRILL_DB" "$PG_IMAGE" >/dev/null
for _ in $(seq 1 60); do
  docker exec "$CONTAINER" pg_isready -U postgres -d "$DRILL_DB" >/dev/null 2>&1 && break
  sleep 1
done
psql_drill() { docker exec -i "$CONTAINER" psql -v ON_ERROR_STOP=1 -U postgres -d "$DRILL_DB" -Atq "$@"; }
# The owner and the roles the row-security policies name (migration 0022), so grants and policies restore as they are.
psql_drill -c "DO \$\$ DECLARE r text; BEGIN FOREACH r IN ARRAY ARRAY['$DB_OWNER','app_rw','worker','readonly_analytics'] LOOP
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('CREATE ROLE %I NOLOGIN', r); END IF; END LOOP; END \$\$;"

t1=$SECONDS
age --decrypt --identity "$AGE_IDENTITY" "$tmp/$name" \
  | docker exec -i "$CONTAINER" pg_restore -U postgres -d "$DRILL_DB" --no-owner --exit-on-error
t_restore=$(( SECONDS - t1 ))

count() { psql_drill -c "select count(*) from $1"; }
newest_order="$(psql_drill -c "select coalesce(max(created_at)::text, 'none') from orders")"
chain="$(psql_drill -c "select case when (select max(seq) from audit_logs) is not distinct from (select seq from audit_chain_head limit 1) then 'head matches last row' else 'HEAD DOES NOT MATCH' end")"
rls="$(psql_drill -c "select count(*) from pg_policies")"

cat <<SUMMARY

### Restore drill $(date +%Y-%m-%d)

| Check | Result |
| --- | --- |
| Backup file | \`$name\` |
| Checksum | $checksum |
| Download + check | ${t_download}s |
| Decrypt + restore | ${t_restore}s |
| Users / orders / audit rows | $(count users) / $(count orders) / $(count audit_logs) |
| Newest order (data loss window if restored now) | $newest_order |
| Audit chain head | $chain |
| Row-security policies restored | $rls |

SUMMARY
[[ "$chain" == "head matches last row" ]] || { echo "audit chain head mismatch: investigate before trusting this backup" >&2; exit 1; }
echo "restore drill passed"
