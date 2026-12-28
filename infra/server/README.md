# Server and Cloudflare hardening

phase3plan.md section 8. The server is one Ubuntu 24.04 VPS in Mumbai (Hostinger) running everything through Kamal;
Cloudflare sits in front of every public name.

## Server: `harden.sh`

Run once as root, after the deploy user can log in with an SSH key (it refuses to switch off password and root
logins otherwise), and again after installing Tailscale (it then closes public SSH):

```sh
DEPLOY_USER=deploy bash infra/server/harden.sh
```

| Area | Setting |
| --- | --- |
| SSH | keys only, no root, only `DEPLOY_USER`, 3 tries; only over Tailscale once `tailscale0` exists |
| Firewall | ufw default deny in; 80/443 only from Cloudflare's ranges. Docker-published ports skip ufw, so `cloudflare-only.sh` puts the same allow-list in the `DOCKER-USER` chain (at boot and weekly) |
| Updates | unattended security updates, reboot at 03:15 IST when a kernel update needs one |
| Clock | chrony on NIC's `samay1.nic.in` / `samay2.nic.in` (CERT-In asks for NIC or NPL time), Indian pool as fallback; server clock in UTC |
| Logs | journald persistent, up to 400 days / 40 GB (CERT-In: 180 days in India; plan: a year); Docker containers log to journald; auditd records root commands and changes to SSH, users and sudo |
| Docker | `no-new-privileges` and `live-restore` by default; every container also runs read-only, with no capabilities, as a non-root user (the `options:` in each Kamal file, tested) |
| Kernel | reverse-path filtering, no redirects or source routing, SYN cookies, restricted kernel pointers and dmesg, no unprivileged BPF |
| Disk | Open item: get Hostinger's written confirmation that VPS storage is encrypted at rest (or move to a plan where it is). Seller papers and photos are in R2 (encrypted at rest by Cloudflare); backups are encrypted before they leave the server (infra/backup) |

Checks after running: `ufw status verbose`, `iptables -S DOCKER-USER`, `chronyc sources`, `journalctl --disk-usage`,
`sshd -T | grep -E 'permitrootlogin|passwordauthentication'`.

Alternative to the IP allow-list: a Cloudflare Tunnel (`cloudflared` as a Kamal accessory) with no ports published
at all. Either satisfies the plan; the allow-list needs no extra process.

## Cloudflare (client's account; set in the dashboard, recorded here)

Settings live in the client's Cloudflare account, so they are applied there by the account owner; this list is the
record of what must be set, and is re-checked before launch and after any Cloudflare change.

| Where | Setting |
| --- | --- |
| SSL/TLS → Overview | **Full (strict)** |
| SSL/TLS → Origin server | Origin certificate on the server (kamal-proxy), **Authenticated Origin Pulls** on |
| SSL/TLS → Edge certificates | Always use HTTPS; minimum TLS 1.2; HSTS is sent by our apps (2 years, preload) |
| Security → WAF → Managed rules | Cloudflare Managed Ruleset + OWASP Core Ruleset on (paranoia 1, block at score ≥ 40 after a week in log mode) |
| Security → WAF → Rate limiting | `/api/auth/*`: 30 requests / minute / IP → managed challenge. `/rpc/checkout*`: 60 / minute / IP. `/webhooks/*`: Cashfree, MSG91 and Meta IP ranges only, if they publish them |
| Security → WAF → Custom rules | Block `/adminowner*` on the shop and seller hosts (admin lives on its own host) |
| Security → Bots | Bot Fight Mode on (not on `api.` if it challenges the apps; test with the apps first) |
| Turnstile | One widget for the shop, seller and admin hosts; keys in `TURNSTILE_SITE_KEY` / `TURNSTILE_SECRET_KEY`. Used on sign-in codes, seller registration, contact forms |
| Zero Trust → Access | Applications for `admin.<domain>` and `staging.<domain>`: allow only the client's staff e-mails (one-time PIN or Google), session 12 h. Free up to 50 users |
| DNS | Every public name proxied (orange cloud); no DNS record points at the server unproxied; CAA record allowing only the certificate authorities in use |
| Notifications | DDoS attack alerts, WAF spike alerts (Security Events), SSL expiry, to the alert e-mail list |
| R2 | Buckets `neikart-media` (public via custom domain), `neikart-kyc` (private), `neikart-audit` (bucket lock 400 days), `neikart-backups` (bucket lock, infra/backup) |
