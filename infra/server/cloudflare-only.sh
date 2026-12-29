#!/usr/bin/env bash
# Lets only Cloudflare reach the Docker-published web ports (kamal-proxy on 80/443). Docker's port publishing skips
# ufw, so the rule goes into the DOCKER-USER chain. Run by neikart-cloudflare-only.timer at boot and weekly, since
# Cloudflare's ranges change now and then (https://www.cloudflare.com/ips/). Installed by infra/server/harden.sh.
set -Eeuo pipefail
v4="$(curl -fsS https://www.cloudflare.com/ips-v4)"
v6="$(curl -fsS https://www.cloudflare.com/ips-v6)"
[[ -n "$v4" && -n "$v6" ]] || { echo "could not fetch Cloudflare ranges; keeping the current rules" >&2; exit 1; }

apply() { # $1 = iptables|ip6tables, $2 = ipset family, $3 = ranges
  local tool=$1 fam=$2 set="neikart-cf-$2" tmp="neikart-cf-$2-new"
  ipset create -exist "$set" hash:net family "$fam"
  ipset create -exist "$tmp" hash:net family "$fam"
  ipset flush "$tmp"
  for cidr in $3; do
    [[ "$cidr" =~ ^[0-9a-f:.]+/[0-9]+$ ]] || { echo "unexpected range '$cidr'" >&2; exit 1; }
    ipset add "$tmp" "$cidr"
  done
  ipset swap "$tmp" "$set" && ipset destroy "$tmp"
  $tool -N DOCKER-USER 2>/dev/null || true
  # Rebuild our rule at the top of DOCKER-USER: new connections coming IN to the published 80/443 (DNAT to
  # kamal-proxy) from outside Cloudflare are dropped. Matching on DNAT matters: without it the rule also dropped the
  # containers' own outgoing HTTPS calls (to the API via Cloudflare, Cashfree, MSG91 ...), since those leave from
  # a container address that is not Cloudflare's either.
  while $tool -D DOCKER-USER -p tcp -m multiport --dports 80,443 -m conntrack --ctstate NEW -m set ! --match-set "$set" src -j DROP 2>/dev/null; do :; done
  while $tool -D DOCKER-USER -p tcp -m multiport --dports 80,443 -m conntrack --ctstate NEW -m conntrack --ctstate DNAT -m set ! --match-set "$set" src -j DROP 2>/dev/null; do :; done
  $tool -I DOCKER-USER 1 -p tcp -m multiport --dports 80,443 -m conntrack --ctstate NEW -m conntrack --ctstate DNAT -m set ! --match-set "$set" src -j DROP
}
apply iptables inet "$v4"
apply ip6tables inet6 "$v6"
echo "Cloudflare-only rule applied ($(wc -w <<<"$v4") IPv4 + $(wc -w <<<"$v6") IPv6 ranges)"
