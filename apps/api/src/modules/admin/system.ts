import { sql } from "drizzle-orm";
import type { SystemFailure, SystemHealth, SystemProblem, SystemProvider } from "@toumun/contracts";
import type { Db, Tx } from "../../db";
import { env } from "../../env";
import { cashfreeEnabled, cashfreePayoutsEnabled } from "../../lib/cashfree";
import { notFound, conflict, os, requireStaff } from "../../orpc";
import { audit, iso, isoOrNull } from "./audit";

/**
 * Admin → System (phase2plan.md 4.17). Reads are cheap aggregate queries (no message bodies, no personal data);
 * retry and discard need `system.view` (admin and super admin only) and a reason, and are audited.
 *
 * Failures come from three places: pg-boss jobs (the worker's scheduled sweeps), file exports, and messages
 * (notifications) a provider refused. pg-boss is read and changed with the same SQL its own `retry` uses, so the
 * API needs no second pg-boss instance; when the worker has never run against this database the pgboss schema is
 * missing and the page says so.
 */

const STARTED_AT = Date.now();
/** A scheduled job sent or finished this recently → the worker is alive (every job runs every minute). */
const WORKER_ALIVE_MINUTES = 3;
const SLOW_DB_MS = 500;
const BACKLOG = 50;
const BACKUP_MAX_HOURS = 26;

type Exec = Db | Tx;

/** Error text from a job or export, without emails, phone-like numbers or long ids, cut to one line. */
export function scrubError(raw: unknown): string | null {
  if (raw == null) return null;
  const text = typeof raw === "string" ? raw : JSON.stringify(raw);
  const plain = text
    .split("\n")[0]!
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "[email]")
    .replace(/\+?\d[\d\s-]{8,}\d/g, "[number]")
    .trim();
  return plain ? plain.slice(0, 200) : null;
}

async function pgbossInstalled(db: Exec): Promise<boolean> {
  const r = await db.execute<{ ok: boolean }>(
    sql`select to_regclass('pgboss.job') is not null and to_regclass('pgboss.queue') is not null and to_regclass('pgboss.schedule') is not null as ok`,
  );
  return Boolean(r.rows[0]?.ok);
}

async function workerState(db: Exec) {
  if (!(await pgbossInstalled(db)))
    return {
      installed: false,
      running: false,
      lastSeenAt: null,
      queues: [] as SystemHealth["worker"]["queues"],
    };
  const [queues, seen] = await Promise.all([
    db.execute<{
      name: string;
      cron: string | null;
      waiting: number;
      active: number;
      failed: number;
      last_completed: Date | null;
      last_failed: Date | null;
    }>(sql`
      select q.name, (select s.cron from pgboss.schedule s where s.name = q.name order by s.key limit 1) as cron,
        count(j.id) filter (where j.state in ('created', 'retry'))::int as waiting,
        count(j.id) filter (where j.state = 'active')::int as active,
        count(j.id) filter (where j.state = 'failed')::int as failed,
        max(j.completed_on) filter (where j.state = 'completed') as last_completed,
        max(coalesce(j.completed_on, j.started_on, j.created_on)) filter (where j.state = 'failed') as last_failed
      from pgboss.queue q
      left join pgboss.job j on j.name = q.name and (
        j.state in ('created', 'retry', 'active')
        or (j.state = 'completed' and j.completed_on > now() - interval '1 day')
        or (j.state = 'failed' and coalesce(j.completed_on, j.created_on) > now() - interval '7 days'))
      where q.name not like '\\_\\_%'
      group by q.name order by q.name`),
    db.execute<{ at: Date | null }>(sql`
      select greatest(
        (select max(sent_on) from pgboss.schedule),
        (select max(completed_on) from pgboss.job where state = 'completed' and completed_on > now() - interval '1 day')) as at`),
  ]);
  const lastSeen = seen.rows[0]?.at ?? null;
  return {
    installed: true,
    running:
      lastSeen != null && Date.now() - new Date(lastSeen).getTime() < WORKER_ALIVE_MINUTES * 60_000,
    lastSeenAt: isoOrNull(lastSeen),
    queues: queues.rows.map((x) => ({
      name: x.name,
      cron: x.cron,
      waiting: x.waiting,
      active: x.active,
      failed: x.failed,
      lastCompletedAt: isoOrNull(x.last_completed),
      lastFailedAt: isoOrNull(x.last_failed),
    })),
  };
}

const FAILED_EXPORTS = sql`status = 'failed' and finished_at > now() - interval '7 days'`;
const FAILED_MESSAGES = sql`status = 'failed' and created_at > now() - interval '7 days' and (meta is null or meta->>'discardedAt' is null)`;

const health = os.admin.system.health
  .use(requireStaff("system.view"))
  .handler(async ({ context }) => {
    const { db } = context;
    const t0 = performance.now();
    await db.execute(sql`select 1`);
    const dbLatencyMs = Math.round(performance.now() - t0);

    const [
      size,
      worker,
      failedExports,
      failedMessages,
      backupSetting,
      hooks,
      hookProviders,
      channels,
    ] = await Promise.all([
      db
        .execute<{ bytes: string }>(sql`select pg_database_size(current_database())::text as bytes`)
        .catch(() => ({ rows: [] })),
      workerState(db),
      db.execute<{ n: number }>(
        sql`select count(*)::int as n from exports where ${FAILED_EXPORTS}`,
      ),
      db.execute<{ n: number }>(
        sql`select count(*)::int as n from notifications where ${FAILED_MESSAGES}`,
      ),
      db.execute<{ value: { lastAt?: string; location?: string } }>(
        sql`select value from settings where key = 'backup'`,
      ),
      db.execute<{
        received: number;
        bad: number;
        stuck: number;
        last_at: Date | null;
        last_bad: Date | null;
      }>(sql`
      select
        count(*) filter (where created_at > now() - interval '24 hours')::int as received,
        count(*) filter (where created_at > now() - interval '24 hours' and not signature_ok)::int as bad,
        count(*) filter (where signature_ok and processed_at is null and created_at < now() - interval '10 minutes'
          and created_at > now() - interval '7 days')::int as stuck,
        max(created_at) as last_at,
        max(created_at) filter (where not signature_ok) as last_bad
      from payment_webhook_events`),
      db.execute<{ provider: string; received: number; last_at: Date }>(sql`
      select provider, count(*) filter (where created_at > now() - interval '24 hours')::int as received, max(created_at) as last_at
      from payment_webhook_events group by provider order by provider`),
      db.execute<{
        channel: string;
        sent: number;
        failed: number;
        last_ok: Date | null;
        last_fail: Date | null;
      }>(sql`
      select channel,
        count(*) filter (where status = 'sent' and created_at > now() - interval '24 hours')::int as sent,
        count(*) filter (where (status = 'failed' or delivery_status = 'failed') and created_at > now() - interval '24 hours')::int as failed,
        max(created_at) filter (where status = 'sent' and coalesce(delivery_status, '') <> 'failed') as last_ok,
        max(created_at) filter (where status = 'failed' or delivery_status = 'failed') as last_fail
      from notifications where channel in ('sms', 'email', 'whatsapp', 'push') and created_at > now() - interval '30 days'
      group by channel`),
    ]);

    const failedJobs = worker.queues.reduce((n, q) => n + q.failed, 0);
    const saved = backupSetting.rows[0]?.value;
    const savedAt =
      saved?.lastAt && !Number.isNaN(Date.parse(saved.lastAt))
        ? new Date(saved.lastAt).toISOString()
        : null;
    const backup: SystemHealth["backup"] = savedAt
      ? {
          lastAt: savedAt,
          source: "setting",
          location: typeof saved?.location === "string" ? saved.location.slice(0, 120) : null,
        }
      : env.BACKUP_LAST_AT
        ? { lastAt: new Date(env.BACKUP_LAST_AT).toISOString(), source: "env", location: null }
        : { lastAt: null, source: "none", location: null };

    const ch = Object.fromEntries(channels.rows.map((c) => [c.channel, c]));
    const usage = (c: string) => ({
      sent24h: ch[c]?.sent ?? 0,
      failed24h: ch[c]?.failed ?? 0,
      lastSuccessAt: isoOrNull(ch[c]?.last_ok ?? null),
      lastFailureAt: isoOrNull(ch[c]?.last_fail ?? null),
    });
    const none = { sent24h: null, failed24h: null, lastSuccessAt: null, lastFailureAt: null };
    const providers: SystemProvider[] = [
      {
        id: "payments",
        configured: cashfreeEnabled,
        ...none,
        lastSuccessAt: isoOrNull(hooks.rows[0]?.last_at ?? null),
      },
      { id: "payouts", configured: cashfreePayoutsEnabled, ...none },
      { id: "sms", configured: Boolean(env.MSG91_AUTH_KEY), ...usage("sms") },
      { id: "email", configured: Boolean(env.SMTP_URL), ...usage("email") },
      {
        id: "whatsapp",
        configured: Boolean(
          env.WHATSAPP_ENABLED && env.WHATSAPP_PHONE_ID && env.WHATSAPP_ACCESS_TOKEN,
        ),
        ...usage("whatsapp"),
      },
      // Expo push works without a token; the token only raises limits. Browser push needs the VAPID pair.
      { id: "push", configured: true, ...usage("push") },
      { id: "storage", configured: env.STORAGE_DRIVER === "s3", ...none },
      { id: "errors", configured: Boolean(env.SENTRY_DSN), ...none },
      { id: "heartbeat", configured: Boolean(env.BETTER_STACK_HEARTBEAT_URL), ...none },
    ];

    const h = hooks.rows[0];
    const problems: SystemProblem[] = [];
    if (dbLatencyMs > SLOW_DB_MS) problems.push("database_slow");
    if (!worker.installed) problems.push("worker_unknown");
    else if (!worker.running) problems.push("worker_down");
    if (worker.queues.some((q) => q.waiting > BACKLOG)) problems.push("queue_backlog");
    if (failedJobs) problems.push("failed_jobs");
    if (failedExports.rows[0]?.n) problems.push("failed_exports");
    if (failedMessages.rows[0]?.n) problems.push("failed_messages");
    if (h?.bad) problems.push("webhook_signature");
    if (h?.stuck) problems.push("webhook_stuck");
    if (!backup.lastAt) problems.push("backup_unknown");
    else if (Date.now() - Date.parse(backup.lastAt) > BACKUP_MAX_HOURS * 3_600_000)
      problems.push("backup_old");

    return {
      checkedAt: new Date().toISOString(),
      status: problems.length ? "attention" : "ok",
      problems,
      api: {
        dbLatencyMs,
        uptimeSeconds: Math.round((Date.now() - STARTED_AT) / 1000),
        environment: env.NODE_ENV,
        nodeVersion: process.version,
        release: env.RELEASE_VERSION ?? null,
        dbBytes: size.rows[0] ? Number(size.rows[0].bytes) : null,
      },
      worker,
      failures: {
        jobs: failedJobs,
        exports: failedExports.rows[0]?.n ?? 0,
        notifications: failedMessages.rows[0]?.n ?? 0,
      },
      backup,
      webhooks: {
        received24h: h?.received ?? 0,
        badSignature24h: h?.bad ?? 0,
        stuck: h?.stuck ?? 0,
        lastReceivedAt: isoOrNull(h?.last_at ?? null),
        lastBadSignatureAt: isoOrNull(h?.last_bad ?? null),
        byProvider: hookProviders.rows.map((p) => ({
          provider: p.provider,
          received24h: p.received,
          lastAt: iso(p.last_at),
        })),
      },
      providers,
      links: {
        sentry: env.SENTRY_DASHBOARD_URL ?? null,
        grafana: env.GRAFANA_DASHBOARD_URL ?? null,
        betterStack: env.BETTER_STACK_STATUS_URL ?? null,
        backup: env.BACKUP_DASHBOARD_URL ?? null,
      },
    };
  });

const failures = os.admin.system.failures
  .use(requireStaff("system.view"))
  .handler(async ({ input, context }) => {
    const { db } = context;
    const want = (s: SystemFailure["source"]) => !input.source || input.source === s;
    const items: SystemFailure[] = [];
    if (want("job") && (await pgbossInstalled(db))) {
      const r = await db.execute<{
        id: string;
        name: string;
        output: unknown;
        retry_count: number;
        at: Date;
      }>(sql`
      select id, name, output, retry_count, coalesce(completed_on, started_on, created_on) as at from pgboss.job
      where state = 'failed' and coalesce(completed_on, created_on) > now() - interval '7 days'
      order by at desc limit ${input.limit}`);
      for (const x of r.rows) {
        const out = x.output as { message?: unknown } | null;
        items.push({
          source: "job",
          id: x.id,
          ref: x.name,
          title: x.name,
          error: scrubError(out && typeof out === "object" && "message" in out ? out.message : out),
          failedAt: iso(x.at),
          attempts: x.retry_count + 1,
        });
      }
    }
    if (want("export")) {
      const r = await db.execute<{
        id: string;
        kind: string;
        title: string;
        error: string | null;
        attempts: number;
        at: Date;
      }>(sql`
      select id, kind, title, error, attempts, finished_at as at from exports where ${FAILED_EXPORTS}
      order by finished_at desc limit ${input.limit}`);
      for (const x of r.rows)
        items.push({
          source: "export",
          id: x.id,
          ref: x.kind,
          title: x.title,
          error: scrubError(x.error),
          failedAt: iso(x.at),
          attempts: x.attempts,
        });
    }
    if (want("notification")) {
      const r = await db.execute<{
        id: string;
        channel: string;
        template_code: string;
        at: Date;
      }>(sql`
      select id, channel, template_code, created_at as at from notifications where ${FAILED_MESSAGES}
      order by created_at desc limit ${input.limit}`);
      for (const x of r.rows)
        items.push({
          source: "notification",
          id: x.id,
          ref: `${x.channel} · ${x.template_code}`,
          title: x.template_code,
          error: null,
          failedAt: iso(x.at),
          attempts: null,
        });
    }
    items.sort((a, b) => b.failedAt.localeCompare(a.failedAt));
    return { items: items.slice(0, input.limit) };
  });

type Act = "retry" | "discard";

/** Changes one failed item; throws NOT_FOUND when it doesn't exist and CONFLICT when it is no longer failed. */
async function act(
  tx: Tx,
  source: SystemFailure["source"],
  id: string,
  what: Act,
): Promise<{ ref: string }> {
  if (source === "job") {
    if (!(await pgbossInstalled(tx))) throw notFound("Job");
    const found = await tx.execute<{ name: string; state: string }>(
      sql`select name, state::text as state from pgboss.job where id = ${id}`,
    );
    const j = found.rows[0];
    if (!j) throw notFound("Job");
    if (j.state !== "failed")
      throw conflict("This job isn't failed any more. Refresh to see where it is now.");
    // The same change pg-boss's own retry makes (plans.js retryJobs); discard = cancelled, kept for the record.
    if (what === "retry")
      await tx.execute(sql`
        update pgboss.job set state = 'retry', retry_limit = retry_limit + 1, completed_on = null,
          start_after = greatest(start_after, now()), keep_until = greatest(keep_until, now() + interval '14 days')
        where name = ${j.name} and id = ${id} and state = 'failed'`);
    else
      await tx.execute(
        sql`update pgboss.job set state = 'cancelled', completed_on = now() where name = ${j.name} and id = ${id} and state = 'failed'`,
      );
    return { ref: j.name };
  }
  if (source === "export") {
    const found = await tx.execute<{ kind: string; status: string }>(
      sql`select kind, status from exports where id = ${id} for update`,
    );
    const e = found.rows[0];
    if (!e) throw notFound("Download");
    if (e.status !== "failed")
      throw conflict("This download isn't failed any more. Refresh to see where it is now.");
    if (what === "retry") {
      await tx.execute(sql`
        update exports set status = 'queued', error = null, attempts = 0, started_at = null, finished_at = null where id = ${id}`);
      await tx.execute(sql`select pg_notify('exports_queued', ${id})`);
    } else
      await tx.execute(
        sql`update exports set status = 'expired', storage_key = null where id = ${id}`,
      );
    return { ref: e.kind };
  }
  const found = await tx.execute<{
    channel: string;
    template_code: string;
    status: string;
    discarded: boolean;
  }>(sql`
    select channel, template_code, status, coalesce(meta->>'discardedAt', '') <> '' as discarded from notifications where id = ${id} for update`);
  const n = found.rows[0];
  if (!n) throw notFound("Message");
  if (n.status !== "failed" || n.discarded)
    throw conflict("This message isn't failed any more. Refresh to see where it is now.");
  if (what === "retry")
    await tx.execute(
      sql`update notifications set status = 'queued', send_after = now() where id = ${id}`,
    );
  else
    await tx.execute(sql`
      update notifications set meta = coalesce(meta, '{}'::jsonb) || jsonb_build_object('discardedAt', now()) where id = ${id}`);
  return { ref: `${n.channel} · ${n.template_code}` };
}

const change = (what: Act) =>
  os.admin.system[what].use(requireStaff("system.view")).handler(async ({ input, context }) => {
    await context.db.transaction(async (tx) => {
      const { ref } = await act(tx, input.source, input.id, what);
      await audit(tx, context, {
        action: `system.${input.source}_${what}`,
        entityType: `system_${input.source}`,
        entityId: input.id,
        before: { status: "failed", ref },
        after: { status: what === "retry" ? "queued" : "discarded", ref },
        reason: input.reason,
      });
    });
    return { ok: true as const };
  });

export const systemAdminRouter = {
  system: { health, failures, retry: change("retry"), discard: change("discard") },
};
