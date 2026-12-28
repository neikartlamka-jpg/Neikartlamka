import { oc } from "@orpc/contract";
import { z } from "zod";
import { Uuid } from "./common";

/**
 * System health (phase2plan.md 4.17, /system): the API and its database, the background worker and its queues,
 * failed jobs (retry or discard, with a reason, audited), the last backup, payment webhooks, SMS / email / push
 * providers, and links out to Sentry, Grafana and Better Stack. Reading needs `system.view`; so do retry and
 * discard (only admin and super admin have it), which also need a reason. Never returns message bodies or
 * personal data. Spread into adminContract (admin.ts).
 */

const When = z.string().nullable();

export const SYSTEM_FAILURE_SOURCES = ["job", "export", "notification"] as const;
export type SystemFailureSource = (typeof SYSTEM_FAILURE_SOURCES)[number];

export const SYSTEM_PROVIDER_IDS = [
  "payments",
  "payouts",
  "sms",
  "email",
  "whatsapp",
  "push",
  "storage",
  "errors",
  "heartbeat",
] as const;
export type SystemProviderId = (typeof SYSTEM_PROVIDER_IDS)[number];

/** Something that needs a look, as a code the page turns into a sentence. */
export const SYSTEM_PROBLEMS = [
  "database_slow",
  "worker_down",
  "worker_unknown",
  "queue_backlog",
  "failed_jobs",
  "failed_exports",
  "failed_messages",
  "webhook_signature",
  "webhook_stuck",
  "backup_old",
  "backup_unknown",
] as const;
export type SystemProblem = (typeof SYSTEM_PROBLEMS)[number];

export const SystemQueue = z.object({
  /** The worker's job name, e.g. "notifications.send". */
  name: z.string(),
  /** How often it runs, as written in the schedule (cron), or null when it isn't scheduled. */
  cron: z.string().nullable(),
  /** Jobs created or waiting to retry, not started yet. */
  waiting: z.number().int(),
  active: z.number().int(),
  /** Failed in the last 7 days and not retried or discarded. */
  failed: z.number().int(),
  lastCompletedAt: When,
  lastFailedAt: When,
});
export type SystemQueue = z.infer<typeof SystemQueue>;

export const SystemProvider = z.object({
  id: z.enum(SYSTEM_PROVIDER_IDS),
  /** Keys and settings are present (live), else the local fallback is used. */
  configured: z.boolean(),
  /** Messages handed to it in the last 24 hours (sms, email, whatsapp, push only). */
  sent24h: z.number().int().nullable(),
  failed24h: z.number().int().nullable(),
  lastSuccessAt: When,
  lastFailureAt: When,
});
export type SystemProvider = z.infer<typeof SystemProvider>;

export const SystemHealth = z.object({
  checkedAt: z.string(),
  status: z.enum(["ok", "attention"]),
  problems: z.array(z.enum(SYSTEM_PROBLEMS)),
  api: z.object({
    /** Round trip of `select 1`, in milliseconds. */
    dbLatencyMs: z.number().int(),
    /** Seconds since this API process started. */
    uptimeSeconds: z.number().int(),
    environment: z.string(),
    nodeVersion: z.string(),
    /** The release being run (RELEASE_VERSION), null when not set. */
    release: z.string().nullable(),
    /** Database size in bytes. */
    dbBytes: z.number().int().nullable(),
  }),
  worker: z.object({
    /** pg-boss tables exist (the worker has started at least once against this database). */
    installed: z.boolean(),
    /** A scheduled job was sent or finished in the last 3 minutes. */
    running: z.boolean(),
    lastSeenAt: When,
    queues: z.array(SystemQueue),
  }),
  failures: z.object({
    jobs: z.number().int(),
    exports: z.number().int(),
    notifications: z.number().int(),
  }),
  backup: z.object({
    /** From the `backup` setting a backup script writes, or BACKUP_LAST_AT. Null → nothing reports here yet. */
    lastAt: When,
    /** "setting", "env" or "none". */
    source: z.enum(["setting", "env", "none"]),
    /** Where the copy is kept, as the backup script reported it (no secrets). */
    location: z.string().nullable(),
  }),
  webhooks: z.object({
    received24h: z.number().int(),
    /** Signature didn't check out (refused) in the last 24 hours. */
    badSignature24h: z.number().int(),
    /** Accepted but still not processed after 10 minutes. */
    stuck: z.number().int(),
    lastReceivedAt: When,
    lastBadSignatureAt: When,
    byProvider: z.array(
      z.object({ provider: z.string(), received24h: z.number().int(), lastAt: When }),
    ),
  }),
  providers: z.array(SystemProvider),
  /** Outside dashboards; null when the address isn't set (the link is hidden). */
  links: z.object({
    sentry: z.string().nullable(),
    grafana: z.string().nullable(),
    betterStack: z.string().nullable(),
    backup: z.string().nullable(),
  }),
});
export type SystemHealth = z.infer<typeof SystemHealth>;

export const SystemFailure = z.object({
  source: z.enum(SYSTEM_FAILURE_SOURCES),
  id: Uuid,
  /** Job name, export kind, or "channel · message kind". */
  ref: z.string(),
  /** Plain description: the export title, or the message kind. Never a message body. */
  title: z.string(),
  /** Plain-English error when one was recorded (no personal data). */
  error: z.string().nullable(),
  failedAt: z.string(),
  attempts: z.number().int().nullable(),
});
export type SystemFailure = z.infer<typeof SystemFailure>;

const FailureRef = z
  .object({
    source: z.enum(SYSTEM_FAILURE_SOURCES),
    id: Uuid,
    /** Why: stored in the audit log. */
    reason: z.string().trim().min(3).max(500),
  })
  .strict();

export const adminSystemContract = {
  system: {
    health: oc.input(z.object({}).strict()).output(SystemHealth),
    failures: oc
      .input(
        z
          .object({
            source: z.enum(SYSTEM_FAILURE_SOURCES).optional(),
            limit: z.number().int().min(1).max(100).default(50),
          })
          .strict(),
      )
      .output(z.object({ items: z.array(SystemFailure) })),
    /** Runs a failed job, export or message again. */
    retry: oc.input(FailureRef).output(z.object({ ok: z.literal(true) })),
    /** Gives up on it: it leaves the list and the reason is kept in the audit log. */
    discard: oc.input(FailureRef).output(z.object({ ok: z.literal(true) })),
  },
};
