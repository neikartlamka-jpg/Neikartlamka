# Site down, slow or erroring

**Signs:** uptime check (Better Stack) alert; Sentry error spike; worker heartbeat missed (the worker pings
`BETTER_STACK_HEARTBEAT_URL` every minute while it and the database are healthy); customers or shops calling; Cloudflare 52x error pages.

## First 5 minutes: where is it broken?

| Check | Command / place | If it fails |
| --- | --- | --- |
| Cloudflare itself | cloudflarestatus.com | Wait; nothing to do on our side |
| The API answers | `curl -s https://api.<domain>/up` → `{"ok":true}` | API container (step 2) |
| Websites | open the shop, seller and admin sites | That site's container (step 2) |
| Server reachable | `ssh deploy@<server>` over Tailscale | Hostinger hPanel → VPS → status / console |
| Disk | `df -h /` (and `journalctl --disk-usage`) | Step 4 |
| Database | `kamal accessory logs postgres -c infra/kamal/deploy.yml` | Step 5 |

## Fix

1. **Recent deploy?** Roll back first, investigate after: `kamal rollback <previous version> -c infra/kamal/deploy.yml`
   (versions: `kamal app containers -c …`). Same for the web configs.
2. **A container stopped or keeps restarting:** `kamal app logs -c infra/kamal/deploy.yml [--roles worker]`; the
   last lines usually say why (a missing secret, the database refusing logins, out of memory). `kamal app boot`
   restarts it.
3. **Errors but up:** Sentry → Issues, newest first. A third party down (Cashfree, MSG91) shows there by name:
   the site keeps working without it (checkout falls back, codes are retried), tell customers on the status page.
4. **Disk full:** `docker system prune -f` (old images), `journalctl --vacuum-size=20G`. Then find out what grew.
5. **Database:** too many connections (`sorry, too many clients`) → restart the API (`kamal app boot`); slow queries
   → statement timeouts stop runaway queries after 15 s (API) / 120 s (worker); corruption or lost volume →
   [restore-from-backup.md](restore-from-backup.md).
6. **Attack traffic** (Cloudflare → Security → Events shows a spike): turn on "I'm Under Attack" mode for the
   zone, or add a rate-limit rule for the path being hit. The origin only accepts Cloudflare, so the server can't
   be hit around it.

## Afterwards

Post an all-clear on the status page. In the write-up, note how long it was down (from the uptime check), and what
would have caught it sooner.
