# Runbooks

What to do when something goes wrong. Each one is written to be followed by the person on call at 2 a.m.: the first
steps come first, and every step names the screen or command to use.

| Runbook | Use it when |
| --- | --- |
| [sms-pumping.md](sms-pumping.md) | SMS spend or sign-in codes shoot up; alert "SMS codes …" or "SMS spend is at …" |
| [account-takeover.md](account-takeover.md) | A customer or shop says someone else got into their account; payout account changed unexpectedly |
| [compromised-staff.md](compromised-staff.md) | Failed staff sign-ins spike; a staff member signs in from a device they don't know; a staff laptop or phone is lost |
| [leaked-secret.md](leaked-secret.md) | A password, API key or token was pasted, committed, shown on screen or may be known to someone who left |
| [payment-mismatch.md](payment-mismatch.md) | Reconciliation finds a mismatch; forged webhooks; a shop's refund rate jumps |
| [data-breach.md](data-breach.md) | Personal data may have reached someone who shouldn't have it. Starts the 6-hour CERT-In and DPDP clocks |
| [malicious-dependency.md](malicious-dependency.md) | A package we use is reported compromised, or CI flags one |
| [site-down.md](site-down.md) | The site, app or admin panel is down, slow or showing errors |
| [restore-from-backup.md](restore-from-backup.md) | The database is lost or damaged; also the monthly restore drill ([log](restore-drills.md)) |
| [audit-anchors.md](audit-anchors.md) | Admin → Audit log → "Check the log is intact" reports a problem; setting up the write-once bucket |
| [tabletop-data-breach.md](tabletop-data-breach.md) | The practice run of a data breach with the client (once before launch, then yearly) |

## Everyone, every incident

1. **Write down the time you noticed.** The legal clocks run from when we became aware, not when it started.
2. Open a private incident note (time, what you saw, what you did). Keep adding to it; never delete from it.
3. Do the first steps in the runbook. Then call the incident lead (below) even if it seems fixed.
4. Never paste customer data, passwords or keys into chat groups or tickets. Refer to orders and accounts by number.
5. Afterwards: a short write-up (what happened, impact, cause, what changes), within 5 working days.

## Contacts (fill in before launch; keep a printed copy with the client)

| Role | Name | Phone |
| --- | --- | --- |
| Incident lead (client) | | |
| Technical lead (us) | | |
| Grievance officer / privacy contact | | |
| Cashfree merchant support | dashboard → Help | |
| MSG91 support | | |
| Hosting (Hostinger) | hPanel → Support | |
| CERT-In | incident@cert-in.org.in | 1800-11-4949 |

Alerts reach staff as a bell notification in the admin panel and an e-mail to the alert list (Notifications → Alerts).
They come from `apps/api/src/lib/security-alerts.ts` and `apps/api/src/lib/sms-budget.ts`; each names its runbook.
Website errors and slowness are alerted by Sentry and the uptime check, and attack traffic by Cloudflare.
