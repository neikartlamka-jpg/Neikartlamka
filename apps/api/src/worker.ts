import { PgBoss } from "pg-boss";
import { db } from "./db";
import { env } from "./env";
import {
  cancelUnacceptedOrders,
  expireUnpaidOrders,
  reportLateDeliveries,
  sendExpressAlerts,
  sendPendingRefunds,
  sendStockAlerts,
} from "./jobs";
import { sql } from "drizzle-orm";
import { integrationSummary } from "./lib/integrations";
import { sendLowStockAlerts } from "./lib/low-stock";
import { sendQueuedNotifications } from "./lib/notify";
import { reportError } from "./lib/sentry";
import { expireApprovals } from "./lib/approvals";
import { buildQueuedExports, expireExports } from "./lib/exports";
import { runBroadcasts, sendSaleDigests } from "./lib/broadcasts";
import { reconcileHourly } from "./lib/reconcile";
import { purgeIdempotencyKeys } from "./lib/housekeeping";
import { anchorAuditChain } from "./lib/audit-anchor";
import { checkSecuritySignals } from "./lib/security-alerts";
import { preparePayoutDayRun, sendApprovedRuns } from "./modules/admin/money-service";
// Loads every module, so the export and approval kinds they register exist in this process too.
import "./router";

/** Background jobs, run as their own process next to the API (`pnpm --filter @toumun/api worker`). */
const JOBS: Record<string, () => Promise<unknown>> = {
  "orders.expire-unpaid": () => expireUnpaidOrders(db),
  "orders.cancel-unaccepted": () => cancelUnacceptedOrders(db),
  "refunds.send": () => sendPendingRefunds(db),
  "delivery.report-late": () => reportLateDeliveries(db),
  "delivery.express-alerts": () => sendExpressAlerts(db),
  "notifications.send": () => sendQueuedNotifications(db),
  "alerts.stock-and-price": () => sendStockAlerts(db),
  "alerts.low-stock": () => sendLowStockAlerts(db),
  "exports.build": async () => ({ built: await buildQueuedExports(db), expired: await expireExports(db) }),
  "approvals.expire": () => expireApprovals(db),
  // Broadcasts due now (rate limited per run) and the hourly sale digest email (Notifications, phase2plan.md 4.13).
  "notifications.broadcasts-and-digest": async () => ({
    broadcast: await runBroadcasts(db),
    digests: await sendSaleDigests(db),
  }),
  // Money (phase2plan.md 4.8): the payout-day draft run, sending approved runs, and the hourly Cashfree reconciliation.
  "money.payouts": async () => ({ prepared: (await preparePayoutDayRun(db)) ? 1 : 0, paid: await sendApprovedRuns(db) }),
  "money.reconcile": async () => (await reconcileHourly(db))?.found ?? 0,
  // Old "already done" keys (24 h for requests, 7 days for the system's own markers).
  "housekeeping.idempotency-keys": () => purgeIdempotencyKeys(db),
  // The audit chain head to write-once storage, hourly (lib/audit-anchor.ts).
  "audit.anchor": async () => ((await anchorAuditChain(db)) ? 1 : 0),
  // Security alerts over what the database holds, every 15 minutes (lib/security-alerts.ts).
  "security.alerts": async () => (await checkSecuritySignals(db)).length,
};

const boss = new PgBoss({ connectionString: env.DATABASE_URL, schema: "pgboss" });
boss.on("error", (e) => console.error("pg-boss", e));
await boss.start();
for (const [name, run] of Object.entries(JOBS)) {
  await boss.createQueue(name);
  await boss.schedule(name, "* * * * *", null, { tz: "Asia/Kolkata" });
  await boss.work(name, async () => {
    let result: unknown;
    try {
      result = await run();
    } catch (e) {
      reportError(e, { tags: { kind: "job", job: name } });
      throw e;
    }
    if (result && (typeof result === "number" ? result > 0 : Object.values(result).some((v) => v)))
      console.info(name, result);
  });
}
console.info(`Worker running: ${Object.keys(JOBS).join(", ")}`);

/**
 * Exports start within a second or two: admin.exports.create sends NOTIFY exports_queued and we build straight away
 * (the minute sweep above catches anything missed while this connection was down).
 */
async function listenForExports() {
  let building = false;
  let again = false;
  const run = async () => {
    if (building) {
      again = true;
      return;
    }
    building = true;
    try {
      do {
        again = false;
        await buildQueuedExports(db);
      } while (again);
    } catch (e) {
      reportError(e, { tags: { kind: "job", job: "exports.listen" } });
    } finally {
      building = false;
    }
  };
  try {
    const client = await db.$client.connect();
    client.on("notification", () => void run());
    client.on("error", (e) => {
      console.error("exports listener", e.message);
      client.release(true);
      setTimeout(() => void listenForExports(), 5_000);
    });
    await client.query("LISTEN exports_queued");
  } catch (e) {
    console.error("exports listener", e instanceof Error ? e.message : e);
    setTimeout(() => void listenForExports(), 5_000);
  }
}
void listenForExports();
console.info(integrationSummary());

/**
 * Better Stack heartbeat: a ping every minute while the worker and its database are healthy. If pings stop,
 * Better Stack raises the alarm. A failed database check skips the ping (and logs why) rather than lying.
 */
const heartbeatUrl = env.BETTER_STACK_HEARTBEAT_URL;
async function ping(url: string) {
  try {
    await db.execute(sql`select 1`);
    await fetch(url, { method: "GET", signal: AbortSignal.timeout(10_000) });
  } catch (e) {
    console.error("heartbeat", e instanceof Error ? e.message : e);
  }
}
if (heartbeatUrl) void ping(heartbeatUrl);
const heartbeat = heartbeatUrl ? setInterval(() => void ping(heartbeatUrl), 60_000) : null;

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, async () => {
    if (heartbeat) clearInterval(heartbeat);
    await boss.stop({ graceful: true, timeout: 10_000 });
    process.exit(0);
  });
}
