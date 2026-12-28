/**
 * Admin copy owned by the "system" module. Keys start with `admin.system.` (or `admin.<page>.` for pages this
 * module owns). See packages/i18n/src/admin.ts for the convention.
 */
export const adminSystem = {
  "admin.system.description":
    "Is everything running? The website's server, background jobs, payments, messages and backups, checked live.",
  "admin.system.help": "system health",
  "admin.system.checkedAt": "Checked at {time}",
  "admin.system.refresh": "Check again",
  "admin.system.refreshing": "Checking…",
  "admin.system.autoRefresh": "Checks again every 30 seconds while this page is open.",

  // Summary
  "admin.system.summary.ok": "Everything is running",
  "admin.system.summary.okBody": "No failed jobs, the worker is awake and payments are arriving.",
  "admin.system.summary.attention":
    "{count, plural, one {# thing needs a look} other {# things need a look}}",
  "admin.system.problem.database_slow":
    "The database is answering slowly. Pages may feel slow until it recovers.",
  "admin.system.problem.worker_down":
    "The background worker hasn't run for a few minutes. Messages, refunds and file downloads are waiting.",
  "admin.system.problem.worker_unknown":
    "The background worker has never started on this server. Messages, refunds and downloads won't go out until it does.",
  "admin.system.problem.queue_backlog": "Jobs are piling up faster than the worker finishes them.",
  "admin.system.problem.failed_jobs": "Some background jobs failed. Retry or discard them below.",
  "admin.system.problem.failed_exports":
    "Some file downloads couldn't be made. Retry or discard them below.",
  "admin.system.problem.failed_messages":
    "Some messages weren't delivered. Retry or discard them below.",
  "admin.system.problem.webhook_signature":
    "Payment updates with a wrong signature were refused. If this keeps happening, check the Cashfree webhook secret.",
  "admin.system.problem.webhook_stuck":
    "Some payment updates arrived but haven't been processed yet.",
  "admin.system.problem.backup_old": "The last database backup is more than a day old.",
  "admin.system.problem.backup_unknown":
    "No backup is reported here yet, so we can't confirm your data is backed up.",
  "admin.system.problem.see": "See details",

  // Headline tiles
  "admin.system.kpi.database": "Database",
  "admin.system.kpi.databaseValue": "{ms} ms",
  "admin.system.kpi.databaseHint": "Answer time",
  "admin.system.kpi.worker": "Worker",
  "admin.system.kpi.workerRunning": "Running",
  "admin.system.kpi.workerStopped": "Stopped",
  "admin.system.kpi.workerNever": "Not started",
  "admin.system.kpi.workerSeen": "Last seen {when}",
  "admin.system.kpi.failed": "Failed, last 7 days",
  "admin.system.kpi.failedHint": "Jobs, files, messages",
  "admin.system.kpi.backup": "Last backup",
  "admin.system.kpi.backupNone": "Not reported",
  "admin.system.kpi.backupNoneHint": "See Backups below",

  // Jobs
  "admin.system.jobs.title": "Background jobs",
  "admin.system.jobs.intro":
    "The worker runs these sweeps on its own, most of them every minute. A job that keeps failing shows up under Failed below.",
  "admin.system.jobs.empty": "No background jobs yet",
  "admin.system.jobs.emptyBody":
    "The worker creates its jobs the first time it starts. Start it with `pnpm --filter @toumun/api worker`.",
  "admin.system.jobs.col.job": "Job",
  "admin.system.jobs.col.runs": "Runs",
  "admin.system.jobs.col.waiting": "Waiting",
  "admin.system.jobs.col.running": "Running",
  "admin.system.jobs.col.failed": "Failed (7 days)",
  "admin.system.jobs.col.last": "Last finished",
  "admin.system.jobs.everyMinute": "Every minute",
  "admin.system.jobs.onDemand": "When needed",
  "admin.system.jobs.never": "Not in the last day",
  "admin.system.jobs.name.orders.expire-unpaid": "Cancel unpaid online orders",
  "admin.system.jobs.name.orders.cancel-unaccepted": "Cancel orders shops didn't accept",
  "admin.system.jobs.name.refunds.send": "Send refunds to Cashfree",
  "admin.system.jobs.name.delivery.report-late": "Mark late deliveries",
  "admin.system.jobs.name.delivery.express-alerts": "1-hour delivery alerts",
  "admin.system.jobs.name.notifications.send": "Send messages (SMS, email, push)",
  "admin.system.jobs.name.alerts.stock-and-price": "Back-in-stock and price-drop alerts",
  "admin.system.jobs.name.alerts.low-stock": "Low-stock alerts to shops",
  "admin.system.jobs.name.exports.build": "Make file downloads",
  "admin.system.jobs.name.approvals.expire": "Expire old approval requests",

  // Failures
  "admin.system.failures.title": "Failed in the last 7 days",
  "admin.system.failures.intro":
    "Retry runs it again. Discard takes it off this list; the reason you give is kept in the audit log.",
  "admin.system.failures.empty": "Nothing has failed",
  "admin.system.failures.emptyBody":
    "When a job, a download or a message fails, it appears here with a retry button.",
  "admin.system.failures.source.job": "Job",
  "admin.system.failures.source.export": "Download",
  "admin.system.failures.source.notification": "Message",
  "admin.system.failures.attempts": "{count, plural, one {# try} other {# tries}}",
  "admin.system.failures.noError": "No error was recorded.",
  "admin.system.failures.retry": "Retry",
  "admin.system.failures.discard": "Discard",
  "admin.system.failures.retryTitle": "Run this again?",
  "admin.system.failures.retryBody":
    "{what} goes back in the queue and the worker tries it within a minute.",
  "admin.system.failures.discardTitle": "Discard this failure?",
  "admin.system.failures.discardBody":
    "{what} won't be tried again and leaves this list. The reason is kept in the audit log.",
  "admin.system.failures.reasonHint":
    "For example: provider was down, fixed now. At least 3 characters.",
  "admin.system.failures.retried": "Queued again",
  "admin.system.failures.discarded": "Discarded",
  "admin.system.failures.more": "Showing the latest {count}.",

  // Webhooks
  "admin.system.webhooks.title": "Payment updates (webhooks)",
  "admin.system.webhooks.intro": "Cashfree tells us about payments, refunds and payouts here.",
  "admin.system.webhooks.received": "Received, last 24 hours",
  "admin.system.webhooks.refused": "Refused (wrong signature)",
  "admin.system.webhooks.stuck": "Not processed after 10 minutes",
  "admin.system.webhooks.last": "Last received",
  "admin.system.webhooks.lastRefused": "Last refused",
  "admin.system.webhooks.never": "Never",
  "admin.system.webhooks.byProvider": "{provider}: {count} in 24 hours, last {when}",

  // Providers
  "admin.system.providers.title": "Connected services",
  "admin.system.providers.intro":
    "Live means the keys are set. Without them the server uses a safe stand-in and nothing reaches customers.",
  "admin.system.providers.live": "Live",
  "admin.system.providers.fallback": "Not set up",
  "admin.system.providers.usage": "{sent} sent, {failed} failed in 24 hours",
  "admin.system.providers.lastOk": "Last worked {when}",
  "admin.system.providers.lastFail": "Last failed {when}",
  "admin.system.provider.payments": "Payments (Cashfree)",
  "admin.system.provider.payments.fallback": "Payment simulator in use",
  "admin.system.provider.payouts": "Seller payouts (Cashfree Payouts)",
  "admin.system.provider.payouts.fallback": "Bank accounts checked by hand",
  "admin.system.provider.sms": "SMS (MSG91)",
  "admin.system.provider.sms.fallback": "SMS written to the server log only",
  "admin.system.provider.email": "Email",
  "admin.system.provider.email.fallback": "Email written to the server log only",
  "admin.system.provider.whatsapp": "WhatsApp",
  "admin.system.provider.whatsapp.fallback": "Off until the WhatsApp Business account is approved",
  "admin.system.provider.push": "App and browser push",
  "admin.system.provider.push.fallback": "Off",
  "admin.system.provider.storage": "File storage",
  "admin.system.provider.storage.fallback": "Files kept on this server's disk",
  "admin.system.provider.errors": "Error tracking (Sentry)",
  "admin.system.provider.errors.fallback": "Errors written to the server log only",
  "admin.system.provider.heartbeat": "Uptime heartbeat (Better Stack)",
  "admin.system.provider.heartbeat.fallback": "Off: nobody is told if the worker stops",

  // Backup
  "admin.system.backup.title": "Backups",
  "admin.system.backup.last": "Last backup finished {when}",
  "admin.system.backup.where": "Kept at: {location}",
  "admin.system.backup.fromEnv": "Reported by the server setting BACKUP_LAST_AT.",
  "admin.system.backup.none":
    "No backup system reports here yet. Your hosting provider may still be taking backups; check with them until a backup job writes its time here.",
  "admin.system.backup.how":
    'A backup job reports by saving the setting "backup" with the time it finished, or the server can set BACKUP_LAST_AT.',
  "admin.system.backup.open": "Open backups",

  // API
  "admin.system.api.title": "Website server",
  "admin.system.api.environment": "Environment",
  "admin.system.api.release": "Release",
  "admin.system.api.releaseNone": "Not set",
  "admin.system.api.uptime": "Running for",
  "admin.system.api.node": "Node.js",
  "admin.system.api.dbSize": "Database size",
  "admin.system.api.dbLatency": "Database answer time",
  "admin.system.uptime.minutes": "{count, plural, one {# minute} other {# minutes}}",
  "admin.system.uptime.hours": "{hours} h {minutes} min",
  "admin.system.uptime.days": "{days} d {hours} h",

  // Links
  "admin.system.links.title": "Outside dashboards",
  "admin.system.links.sentry": "Sentry: errors",
  "admin.system.links.grafana": "Grafana: charts",
  "admin.system.links.betterStack": "Better Stack: uptime",
  "admin.system.links.none":
    "No dashboard links yet. Set SENTRY_DASHBOARD_URL, GRAFANA_DASHBOARD_URL or BETTER_STACK_STATUS_URL on the server to show them here.",
} as const;
