#!/bin/sh
# Stop-gap nightly database dump ON the server, until the encrypted off-site backup (backup.sh: age + R2) is set up
# with the client's key. Covers mistakes and bad data, not the loss of the server. Runs as the deploy user (no root):
#
#   scp infra/backup/local-dump.sh deploy@SERVER:~/local-dump.sh
#   ssh deploy@SERVER 'chmod 700 ~/local-dump.sh && (crontab -l 2>/dev/null | grep -v local-dump; echo "0 21 * * * ~/local-dump.sh") | crontab -'
#
# 21:00 UTC = 02:30 IST. Keeps 7 days in ~/backups (only the deploy user can read them).
set -eu
umask 077
dir="$HOME/backups"
mkdir -p "$dir"
f="$dir/neikart-$(date -u +%Y%m%dT%H%MZ).dump"
docker exec neikart-api-postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > "$f.part"
# A dump that pg_restore can't list is broken: keep the old ones and fail loudly.
docker exec -i neikart-api-postgres pg_restore --list < "$f.part" > /dev/null
mv "$f.part" "$f"
find "$dir" -name 'neikart-*.dump' -mtime +7 -delete
find "$dir" -name '*.part' -mtime +1 -delete
echo "backup ok: $f ($(du -h "$f" | cut -f1))"
