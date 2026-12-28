import { randomUUID } from "node:crypto";
import { PgBoss } from "pg-boss";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SystemFailure, SystemHealth } from "@toumun/contracts";
import { scrubError } from "../src/modules/admin/system";
import { expectError, newPhone, ok, q, rpc, signIn } from "./helpers";

/** Admin → System (phase2plan.md 4.17): health, failed jobs / downloads / messages, retry and discard. */

const OWNER_PHONE = "+919800000300";
const QUEUE = "system-test.fails";

async function staff(role: string) {
  const phone = newPhone();
  const token = await signIn(phone);
  const [u] = await q<{ id: string }>(`update users set role = $1, name = $2 where phone_number = $3 returning id`, [role, `Test ${role}`, phone]);
  return { token, id: u!.id };
}

let owner: string;
let ownerId: string;
let admin: Awaited<ReturnType<typeof staff>>;
let support: Awaited<ReturnType<typeof staff>>;
let finance: Awaited<ReturnType<typeof staff>>;
let catalog: Awaited<ReturnType<typeof staff>>;
let boss: PgBoss;

/** A pg-boss job that failed for good (no retries left), the way a worker sweep fails. */
async function failedJob(message: string): Promise<string> {
  const id = await boss.send(QUEUE, { n: 1 }, { retryLimit: 0 });
  const [job] = await boss.fetch(QUEUE);
  expect(job?.id).toBe(id);
  await boss.fail(QUEUE, id!, { message });
  return id!;
}

async function failedExport(): Promise<string> {
  const [r] = await q<{ id: string }>(
    `insert into exports (kind, format, params, status, title, error, attempts, requested_by, finished_at)
     values ('audit_log', 'csv', '{}', 'failed', 'Audit log', 'Storage was not reachable', 3, $1, now()) returning id`,
    [admin.id],
  );
  return r!.id;
}

async function failedMessage(): Promise<string> {
  const [r] = await q<{ id: string }>(
    `insert into notifications (user_id, channel, template_code, title, body, status)
     values ($1, 'sms', 'order.placed', 'Order TB-1 placed', 'Private body with an address', 'failed') returning id`,
    [ownerId],
  );
  return r!.id;
}

const auditFor = (id: string) =>
  q<{ action: string; reason: string | null; actor_id: string; after: { status: string } }>(
    `select action, reason, actor_id, after from audit_logs where entity_id = $1 order by seq`,
    [id],
  );

beforeAll(async () => {
  owner = await signIn(OWNER_PHONE);
  ownerId = (await ok<{ id: string }>("account.me", {}, owner)).id;
  [admin, support, finance, catalog] = [await staff("admin"), await staff("support"), await staff("finance"), await staff("catalog")];
  boss = new PgBoss({ connectionString: process.env.DATABASE_URL!, schema: "pgboss", supervise: false, schedule: false });
  boss.on("error", () => {});
  await boss.start();
  await boss.createQueue(QUEUE, { retryLimit: 0 });
});

afterAll(async () => {
  await boss?.stop({ graceful: false, timeout: 2_000 });
  await q(`delete from settings where key = 'backup'`);
});

describe("who may see and act on System", () => {
  it("only admin and super admin (system.view) can read health and failures", async () => {
    for (const who of [support, finance, catalog]) {
      expectError(await rpc("admin.system.health", {}, who.token), "FORBIDDEN");
      expectError(await rpc("admin.system.failures", {}, who.token), "FORBIDDEN");
    }
    expect((await rpc("admin.system.health", {}, admin.token)).status).toBe(200);
    expect((await rpc("admin.system.health", {}, owner)).status).toBe(200);
    expectError(await rpc("admin.system.health", {}), "UNAUTHORIZED");
  });

  it("support can't retry or discard, even with a reason", async () => {
    const id = await failedExport();
    expectError(await rpc("admin.system.retry", { source: "export", id, reason: "try again" }, support.token), "FORBIDDEN");
    expectError(await rpc("admin.system.discard", { source: "export", id, reason: "not needed" }, finance.token), "FORBIDDEN");
    expect((await q<{ status: string }>(`select status from exports where id = $1`, [id]))[0]!.status).toBe("failed");
  });
});

describe("health", () => {
  it("reports the API, the worker's queues and the providers without message bodies", async () => {
    const h = await ok<SystemHealth>("admin.system.health", {}, admin.token);
    expect(h.api.dbLatencyMs).toBeGreaterThanOrEqual(0);
    expect(h.api.uptimeSeconds).toBeGreaterThanOrEqual(0);
    expect(h.api.environment).toBe("test");
    expect(h.worker.installed).toBe(true);
    expect(h.worker.queues.map((x) => x.name)).toContain(QUEUE);
    expect(h.worker.queues.some((x) => x.name.startsWith("__"))).toBe(false);
    expect(h.providers.map((p) => p.id)).toEqual(["payments", "payouts", "sms", "email", "whatsapp", "push", "storage", "errors", "heartbeat"]);
    // No Cashfree keys in tests → the simulator, and the page says "Not set up".
    expect(h.providers.find((p) => p.id === "payments")!.configured).toBe(false);
    expect(JSON.stringify(h)).not.toContain("Private body");
  });

  it("is honest about backups: none reported → a problem; a fresh one → fine; a stale one → a problem", async () => {
    await q(`delete from settings where key = 'backup'`);
    let h = await ok<SystemHealth>("admin.system.health", {}, admin.token);
    expect(h.backup).toEqual({ lastAt: null, source: "none", location: null });
    expect(h.problems).toContain("backup_unknown");
    expect(h.status).toBe("attention");

    const fresh = new Date(Date.now() - 3_600_000).toISOString();
    await q(`insert into settings (key, value) values ('backup', $1::jsonb)`, [JSON.stringify({ lastAt: fresh, location: "Mumbai bucket" })]);
    h = await ok<SystemHealth>("admin.system.health", {}, admin.token);
    expect(h.backup).toEqual({ lastAt: fresh, source: "setting", location: "Mumbai bucket" });
    expect(h.problems).not.toContain("backup_unknown");
    expect(h.problems).not.toContain("backup_old");

    await q(`update settings set value = $1::jsonb where key = 'backup'`, [JSON.stringify({ lastAt: new Date(Date.now() - 3 * 86_400_000).toISOString() })]);
    h = await ok<SystemHealth>("admin.system.health", {}, admin.token);
    expect(h.problems).toContain("backup_old");
  });

  it("counts payment webhooks, refused signatures and stuck ones", async () => {
    const before = await ok<SystemHealth>("admin.system.health", {}, admin.token);
    await q(
      `insert into payment_webhook_events (provider, provider_event_id, event_type, payload, signature_ok, processed_at, created_at) values
       ('cashfree', $1, 'PAYMENT_SUCCESS_WEBHOOK', '{}', true, now(), now()),
       ('cashfree', $2, 'PAYMENT_SUCCESS_WEBHOOK', '{}', false, null, now()),
       ('cashfree', $3, 'REFUND_STATUS_WEBHOOK', '{}', true, null, now() - interval '20 minutes')`,
      [`t-${randomUUID()}`, `t-${randomUUID()}`, `t-${randomUUID()}`],
    );
    const h = await ok<SystemHealth>("admin.system.health", {}, admin.token);
    expect(h.webhooks.received24h - before.webhooks.received24h).toBe(3);
    expect(h.webhooks.badSignature24h - before.webhooks.badSignature24h).toBe(1);
    expect(h.webhooks.stuck - before.webhooks.stuck).toBe(1);
    expect(h.webhooks.lastReceivedAt).not.toBeNull();
    expect(h.problems).toEqual(expect.arrayContaining(["webhook_signature", "webhook_stuck"]));
    expect(h.webhooks.byProvider.find((p) => p.provider === "cashfree")?.received24h).toBeGreaterThanOrEqual(3);
  });
});

describe("failed jobs: retry and discard, with a reason, audited", () => {
  it("lists a failed pg-boss job with its error scrubbed of emails and phone numbers", async () => {
    const id = await failedJob("SMTP refused owner@example.com at +91 98000 00101");
    const { items } = await ok<{ items: SystemFailure[] }>("admin.system.failures", { source: "job" }, admin.token);
    const f = items.find((x) => x.id === id)!;
    expect(f).toMatchObject({ source: "job", ref: QUEUE, attempts: 1 });
    expect(f.error).toBe("SMTP refused [email] at [number]");
    const h = await ok<SystemHealth>("admin.system.health", {}, admin.token);
    expect(h.worker.queues.find((x) => x.name === QUEUE)!.failed).toBeGreaterThanOrEqual(1);
    expect(h.problems).toContain("failed_jobs");
  });

  it("retry puts the job back in the queue exactly once; a second retry is refused", async () => {
    const id = await failedJob("boom");
    expectError(await rpc("admin.system.retry", { source: "job", id, reason: "x" }, admin.token), "BAD_REQUEST");
    await ok("admin.system.retry", { source: "job", id, reason: "Provider was down, back now" }, admin.token);
    const [j] = await q<{ state: string; retry_limit: number }>(`select state::text as state, retry_limit from pgboss.job where id = $1`, [id]);
    expect(j).toEqual({ state: "retry", retry_limit: 1 });
    // pg-boss can run it again.
    const [again] = await boss.fetch(QUEUE);
    expect(again?.id).toBe(id);
    await boss.complete(QUEUE, id);
    expectError(await rpc("admin.system.retry", { source: "job", id, reason: "again please" }, admin.token), "CONFLICT");
    const log = await auditFor(id);
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ action: "system.job_retry", reason: "Provider was down, back now", actor_id: admin.id, after: { status: "queued" } });
  });

  it("discard cancels the job, keeps it for the record and takes it off the list", async () => {
    const id = await failedJob("bad data");
    await ok("admin.system.discard", { source: "job", id, reason: "Old test job, not needed" }, owner);
    const [j] = await q<{ state: string }>(`select state::text as state from pgboss.job where id = $1`, [id]);
    expect(j!.state).toBe("cancelled");
    const { items } = await ok<{ items: SystemFailure[] }>("admin.system.failures", {}, admin.token);
    expect(items.some((x) => x.id === id)).toBe(false);
    expect((await auditFor(id))[0]).toMatchObject({ action: "system.job_discard", reason: "Old test job, not needed", actor_id: ownerId });
  });

  it("refuses unknown ids and bad input", async () => {
    expectError(await rpc("admin.system.retry", { source: "job", id: randomUUID(), reason: "try again" }, admin.token), "NOT_FOUND");
    expectError(await rpc("admin.system.retry", { source: "export", id: randomUUID(), reason: "try again" }, admin.token), "NOT_FOUND");
    expectError(await rpc("admin.system.discard", { source: "notification", id: randomUUID(), reason: "try again" }, admin.token), "NOT_FOUND");
    expectError(await rpc("admin.system.retry", { source: "disk", id: randomUUID(), reason: "try again" }, admin.token), "BAD_REQUEST");
    expectError(await rpc("admin.system.retry", { source: "job", id: "not-a-uuid", reason: "try again" }, admin.token), "BAD_REQUEST");
    expectError(await rpc("admin.system.discard", { source: "job", id: randomUUID() }, admin.token), "BAD_REQUEST");
    expectError(await rpc("admin.system.failures", { limit: 1000 }, admin.token), "BAD_REQUEST");
  });
});

describe("failed downloads and messages", () => {
  it("a failed download is queued again on retry (worker picks it up) and expires on discard", async () => {
    const a = await failedExport();
    const b = await failedExport();
    const { items } = await ok<{ items: SystemFailure[] }>("admin.system.failures", { source: "export" }, admin.token);
    expect(items.find((x) => x.id === a)).toMatchObject({ source: "export", ref: "audit_log", title: "Audit log", error: "Storage was not reachable", attempts: 3 });
    await ok("admin.system.retry", { source: "export", id: a, reason: "Storage is back" }, admin.token);
    expect((await q(`select status, error, attempts from exports where id = $1`, [a]))[0]).toEqual({ status: "queued", error: null, attempts: 0 });
    await ok("admin.system.discard", { source: "export", id: b, reason: "Asked again already" }, admin.token);
    expect((await q<{ status: string }>(`select status from exports where id = $1`, [b]))[0]!.status).toBe("expired");
    expectError(await rpc("admin.system.discard", { source: "export", id: b, reason: "twice" }, admin.token), "CONFLICT");
    expect((await auditFor(a)).map((x) => x.action)).toEqual(["system.export_retry"]);
    expect((await auditFor(b)).map((x) => x.action)).toEqual(["system.export_discard"]);
  });

  it("a failed message shows its kind and channel only (never the body), and can be sent again or discarded", async () => {
    const a = await failedMessage();
    const b = await failedMessage();
    const { items } = await ok<{ items: SystemFailure[] }>("admin.system.failures", { source: "notification" }, admin.token);
    expect(items.find((x) => x.id === a)).toMatchObject({ source: "notification", ref: "sms · order.placed", title: "order.placed", error: null });
    expect(JSON.stringify(items)).not.toContain("Private body");
    expect(JSON.stringify(items)).not.toContain("TB-1");

    const before = (await ok<SystemHealth>("admin.system.health", {}, admin.token)).failures.notifications;
    await ok("admin.system.retry", { source: "notification", id: a, reason: "MSG91 recovered" }, admin.token);
    const [n] = await q<{ status: string; due: boolean }>(`select status, send_after <= now() as due from notifications where id = $1`, [a]);
    expect(n).toEqual({ status: "queued", due: true });
    await ok("admin.system.discard", { source: "notification", id: b, reason: "Customer already called" }, admin.token);
    const [d] = await q<{ status: string; discarded: boolean }>(`select status, meta ? 'discardedAt' as discarded from notifications where id = $1`, [b]);
    expect(d).toEqual({ status: "failed", discarded: true });
    expectError(await rpc("admin.system.retry", { source: "notification", id: b, reason: "changed my mind" }, admin.token), "CONFLICT");
    const after = (await ok<SystemHealth>("admin.system.health", {}, admin.token)).failures.notifications;
    expect(before - after).toBe(2);
    expect((await auditFor(b))[0]).toMatchObject({ action: "system.notification_discard", reason: "Customer already called" });
  });
});

describe("scrubError", () => {
  it("keeps one line, hides emails and phone-like numbers, and caps the length", () => {
    expect(scrubError(null)).toBeNull();
    expect(scrubError("a@b.co failed\nstack line")).toBe("[email] failed");
    expect(scrubError("call 9800000101 now")).toBe("call [number] now");
    expect(scrubError("x".repeat(500))!.length).toBe(200);
    expect(scrubError({ code: 1 })).toBe('{"code":1}');
  });
});
