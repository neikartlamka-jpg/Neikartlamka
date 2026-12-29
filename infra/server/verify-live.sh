#!/usr/bin/env bash
# Checks a live NEIKart deployment end to end, from the outside and on the server. Read-only: changes nothing.
#
#   SSH_KEY=~/.ssh/neikart_ed25519 bash infra/server/verify-live.sh
#
# Settings (defaults are production): DOMAIN, SERVER_IP, SSH_USER, SSH_KEY, ADMIN_PATH.
# shellcheck disable=SC2016  # check strings are single-quoted on purpose: check() evals them later
set -uo pipefail
DOMAIN="${DOMAIN:-neikart.in}"
SERVER_IP="${SERVER_IP:-93.127.185.224}"
SSH_USER="${SSH_USER:-deploy}"
SSH_KEY="${SSH_KEY:-$HOME/.ssh/neikart_ed25519}"
ADMIN_PATH="${ADMIN_PATH:-/adminowner}"
pass=0; fail=0
ok()  { printf '  \033[32mPASS\033[0m %s\n' "$1"; pass=$((pass+1)); }
bad() { printf '  \033[31mFAIL\033[0m %s\n' "$1"; fail=$((fail+1)); }
check() { if eval "$2" >/dev/null 2>&1; then ok "$1"; else bad "$1"; fi; }
status() { curl -s -o /dev/null -m 20 -w '%{http_code}' "$@"; }
headers() { curl -s -D - -o /dev/null -m 20 "$1"; }
# One shared SSH connection for every server check: the firewall rate-limits new SSH connections (ufw limit).
MUX="$(mktemp -d)/ssh"
trap 'ssh -o ControlPath="$MUX" -O exit "$SSH_USER@$SERVER_IP" 2>/dev/null; rm -rf "$(dirname "$MUX")"' EXIT
remote() { ssh -i "$SSH_KEY" -o IdentitiesOnly=yes -o ConnectTimeout=15 -o BatchMode=yes \
  -o ControlMaster=auto -o ControlPath="$MUX" -o ControlPersist=120 "$SSH_USER@$SERVER_IP" "$@"; }

echo "== Sites answer over HTTPS (through Cloudflare)"
check "shop        https://$DOMAIN/ -> 200"                     '[ "$(status https://$DOMAIN/)" = 200 ]'
check "www         https://www.$DOMAIN/ -> 200 or redirect"     '[[ "$(status https://www.$DOMAIN/)" =~ ^(200|301|302|307|308)$ ]]'
check "seller      https://seller.$DOMAIN/signin -> 200"        '[ "$(status https://seller.$DOMAIN/signin)" = 200 ]'
check "admin       https://admin.$DOMAIN$ADMIN_PATH/signin -> 200" '[ "$(status https://admin.$DOMAIN$ADMIN_PATH/signin)" = 200 ]'
check "api         https://api.$DOMAIN/up -> 200"               '[ "$(status https://api.$DOMAIN/up)" = 200 ]'
check "api reads   catalog categories -> 200"                   '[ "$(status -X POST -H "content-type: application/json" -d "{\"json\":{}}" https://api.$DOMAIN/rpc/catalog/categories)" = 200 ]'
check "plain http redirects to https"                           '[[ "$(status http://$DOMAIN/)" =~ ^30[178]$ ]]'

echo "== Public files and edge caching"
check "shop serves its logo file"                               '[ "$(status https://$DOMAIN/brand/logo-192.webp)" = 200 ]'
check "seller site serves its logo file"                        '[ "$(status https://seller.$DOMAIN/brand/logo-192.webp)" = 200 ]'
check "admin serves its logo file"                              '[ "$(status https://admin.$DOMAIN$ADMIN_PATH/brand/logo-192.webp)" = 200 ]'
check "security.txt published"                                  '[ "$(status https://$DOMAIN/.well-known/security.txt)" = 200 ]'
check "category photos cached at Cloudflare's edge"             'hdr="$(curl -s -o /dev/null -D - https://api.$DOMAIN/media/categories/fashion/400.webp)"; grep -qiE "^cf-cache-status: (HIT|MISS|EXPIRED|REVALIDATED)" <<<"$hdr"'
check "site scripts cached for a year (immutable)"              'page="$(curl -s https://$DOMAIN/)"; js="$(grep -o "/_next/static/[^\"]*\.js" <<<"$page" | sed -n 1p)"; hdr="$(curl -s -o /dev/null -D - "https://$DOMAIN$js")"; grep -qi "^cache-control:.*immutable" <<<"$hdr"'

echo "== Security headers"
# shellcheck disable=SC2034  # H and A are read inside the check strings
H="$(headers "https://$DOMAIN/")"
# shellcheck disable=SC2034  # read inside the check strings
A="$(headers "https://admin.$DOMAIN$ADMIN_PATH/signin")"
check "served by Cloudflare"                                    'grep -qi "^server: cloudflare" <<<"$H"'
check "HSTS on the shop"                                        'grep -qi "^strict-transport-security:" <<<"$H"'
check "CSP with a nonce on the shop"                            'grep -qi "^content-security-policy:.*nonce-" <<<"$H"'
check "admin cannot be framed (frame-ancestors none)"           'grep -qi "frame-ancestors .none." <<<"$A"'
check "no x-powered-by leak"                                    '! grep -qi "^x-powered-by:" <<<"$H"'
check "admin is not indexed"                                    'grep -qi "^x-robots-tag:.*noindex" <<<"$A" || curl -s https://admin.$DOMAIN$ADMIN_PATH/signin | grep -qi "noindex"'

echo "== The server only answers through Cloudflare"
check "direct https to the IP is blocked"                       '! curl -sk -m 8 -o /dev/null https://$SERVER_IP/'
check "direct http to the IP is blocked"                        '! curl -s -m 8 -o /dev/null http://$SERVER_IP/'
check "Postgres port 5432 closed to the internet"               '! nc -z -G 5 $SERVER_IP 5432'
check "Valkey port 6379 closed to the internet"                 '! nc -z -G 5 $SERVER_IP 6379'
check "root SSH login refused"                                  '! ssh -i "$SSH_KEY" -o IdentitiesOnly=yes -o BatchMode=yes -o ConnectTimeout=10 root@$SERVER_IP true'
check "password SSH login refused"                              '! ssh -o PubkeyAuthentication=no -o PreferredAuthentications=password -o BatchMode=yes -o ConnectTimeout=10 $SSH_USER@$SERVER_IP true'

echo "== On the server"
check "containers can reach the internet over HTTPS (Cashfree, MSG91, push)" 'remote "docker run --rm --network kamal curlimages/curl:8.11.1 -s -m 10 -o /dev/null https://api.$DOMAIN/up"'
check "Next sites reach the API inside the server (neikart-api:4000)" 'remote "docker run --rm --network kamal curlimages/curl:8.11.1 -sf -m 10 -o /dev/null http://neikart-api:4000/up"'
# shellcheck disable=SC2034  # P is read inside the check strings
P="$(remote 'docker ps --format "{{.Names}} {{.Status}}"')"
for c in kamal-proxy neikart-api-postgres neikart-api-valkey neikart-api-clamav; do
  check "container $c running"                                  'grep -q "^$c Up" <<<"$P"'
done
for r in neikart-api-api neikart-api-worker neikart-web-web neikart-seller-web-web neikart-admin-web-web; do
  check "app container $r running"                              'grep -q "^$r-.* Up" <<<"$P"'
done
check "api container is read-only with no capabilities"         'remote "docker inspect --format \"{{.HostConfig.ReadonlyRootfs}} {{.HostConfig.CapDrop}}\" \$(docker ps -qf name=neikart-api-api)" | grep -qi "true \[all\]"'
check "database has the schema (100+ tables)"                   '[ "$(remote "docker exec neikart-api-postgres psql -U neikart -d neikart -Atc \"select count(*) from information_schema.tables where table_schema='"'"'public'"'"'\"")" -gt 100 ]'
check "app logins enabled (app_rw, worker)"                     '[ "$(remote "docker exec neikart-api-postgres psql -U neikart -d neikart -Atc \"select count(*) from pg_roles where rolname in ('"'"'app_rw'"'"','"'"'worker'"'"') and rolcanlogin\"")" = 2 ]'
check "worker has started its jobs"                             'remote "docker logs \$(docker ps -qf name=neikart-api-worker) 2>&1" | grep -q "Worker running"'
check "firewall active"                                         'remote "systemctl is-active ufw"'
check "automatic security updates on"                           'remote "systemctl is-active unattended-upgrades"'
check "clock synced (chrony)"                                   'remote "chronyc tracking" | grep -q "Leap status     : Normal"'
check "disk under 80% full"                                     '[ "$(remote "df --output=pcent / | tail -1 | tr -dc 0-9")" -lt 80 ]'

echo
echo "Passed $pass, failed $fail"
[ "$fail" -eq 0 ]
