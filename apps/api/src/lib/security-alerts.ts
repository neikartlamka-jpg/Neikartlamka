import { sql } from "drizzle-orm";
import type { Db } from "../db";
import { env } from "../env";
import { alertStaff } from "./admin-alerts";
import { todaySmsSpendPaise } from "./sms-budget";
import { smsSafety } from "./sms-safety";
import { sharedValkey, valkeyShortStore, type ShortStore } from "./valkey";

/**
 * Security alerts (phase3plan.md section 13). Two kinds of signal:
 *
 *  - Events nothing else stores (wrong staff passwords and codes, webhooks with a bad signature, database row-security
 *    refusals) are counted here with `noteSignal`. The moment a count reaches its
 *    threshold inside its window, staff are alerted.
 *  - Things already in the database (SMS spend, payment mismatches, refunds per shop, payout-account changes, staff
 *    signing in from a new device, large exports) are checked by the worker every 15 minutes (`checkSecuritySignals`).
 *
 * SMS spikes per number range and the spent daily SMS cap are alerted by sms-budget.ts as each SMS goes out; this
 * file adds the early warning at 80% of the cap.
 *
 * Every alert goes to each admin's bell and the alert e-mail list (admin-alerts.ts), and is logged as one
 * "[security-alert]" line for the log shipper. The same alert is sent at most once per its quiet period. Alerts
 * carry no personal data: shops and staff are named, customers never.
 * What to do about each alert: infra/runbooks/ (named in each message). Errors on the website (5xx, slow pages)
 * and Cloudflare WAF spikes are alerted by Sentry and Cloudflare themselves (infra/runbooks/site-down.md).
 */

const MIN = 60_000;
const HOUR = 60 * MIN;

export const SIGNALS = {
  /** Wrong staff passwords or second-step codes, from anywhere (each address and account is also locked out). */
  staff_login_failed: { windowMs: 15 * MIN, threshold: 10 },
  /** Webhooks (Cashfree, MSG91, WhatsApp) whose signature didn't check out: a forged call or a rotated secret. */
  webhook_bad_signature: { windowMs: HOUR, threshold: 3 },
  /** The database's row security refused a query: a code path tried to read another shop's rows. Never normal. */
  rls_denied: { windowMs: HOUR, threshold: 1 },
} as const;
export type SignalKind = keyof typeof SIGNALS;

let store: ShortStore = valkeyShortStore(sharedValkey(env.VALKEY_URL), `tb:${env.NODE_ENV}:secsig:`);
type Sink = (db: Db, a: SecurityAlert) => Promise<void>;
// Under test, alerts are only logged unless a test catches them: many test files fail sign-ins on purpose, and
// real alert rows in every admin's bell would upset the files that count notifications.
let sink: Sink | null = env.NODE_ENV === "test" ? async () => undefined : null;

/** Test helper: empty counters and markers, and optionally catch alerts instead of sending them. */
export async function resetSecurityAlertsForTests(opts: { store?: ShortStore; sink?: Sink | null } = {}) {
  if (opts.store) store = opts.store;
  if (opts.sink !== undefined) sink = opts.sink;
  await store.reset();
}

export interface SecurityAlert {
  /** Stable id of this alert, e.g. "otp_range:+9170000"; the same id is sent once per `quietMs`. */
  id: string;
  title: string;
  body: string;
  /** Admin page to open. */
  href: string;
  runbook: string;
  quietMs: number;
}

/** Sends one security alert unless the same one went out within its quiet period. Never throws. */
export async function raiseSecurityAlert(db: Db, a: SecurityAlert): Promise<boolean> {
  try {
    if (!(await store.setIfAbsent(`sent:${a.id}`, "1", a.quietMs))) return false;
    console.warn("[security-alert]", JSON.stringify({ id: a.id, title: a.title }));
    if (sink) await sink(db, a);
    else
      await alertStaff(db, {
        templateCode: "admin.security_alert",
        title: a.title,
        body: `${a.body}\n\nWhat to do: infra/runbooks/${a.runbook}.md`,
        href: a.href,
      });
    return true;
  } catch (e) {
    console.error("[security-alert] not sent", a.id, e instanceof Error ? e.message : e);
    return false;
  }
}

const ALERT_FOR: Record<SignalKind, (key: string, n: number) => Omit<SecurityAlert, "id" | "quietMs">> = {
  staff_login_failed: (_key, n) => ({
    title: `${n} failed staff sign-ins in 15 minutes`,
    body: "Someone is guessing staff passwords or codes. Each address and account is locked out after 5 tries; check the audit log for who was targeted.",
    href: "/audit",
    runbook: "compromised-staff",
  }),
  webhook_bad_signature: (key, n) => ({
    title: `${n} ${key} webhooks with a bad signature`,
    body: `Calls claiming to be from ${key} failed the signature check. Either someone is forging them, or the webhook secret was changed at ${key} but not here.`,
    href: "/system",
    runbook: "payment-mismatch",
  }),
  rls_denied: () => ({
    title: "The database refused a query across shops",
    body: "Row security stopped a request from reading or changing another shop's data. No data left, but the code path is wrong. Check Sentry for the request.",
    href: "/system",
    runbook: "data-breach",
  }),
};

/**
 * Counts one event. Fire and forget: never slows or fails the request that noted it. `key` splits the count
 * (a number range, a provider); it must not be personal data.
 */
export function noteSignal(db: Db, kind: SignalKind, key = "all", now = Date.now()): void {
  void (async () => {
    const s = SIGNALS[kind];
    const slot = Math.floor(now / s.windowMs);
    const n = await store.incr(`c:${kind}:${key}:${slot}`, s.windowMs);
    if (n === s.threshold)
      await raiseSecurityAlert(db, { id: `${kind}:${key}`, quietMs: s.windowMs, ...ALERT_FOR[kind](key, n) });
  })().catch((e) => console.warn("[security-alert] signal not counted:", e instanceof Error ? e.message : e));
}

/** True when a database error (anywhere in the cause chain) is a row-security or permission refusal. */
export function isPermissionDenied(err: unknown): boolean {
  for (let e = err, depth = 0; e && depth < 6; depth++) {
    if (typeof e === "object" && (e as { code?: unknown }).code === "42501") return true;
    e = (e as { cause?: unknown }).cause;
  }
  return false;
}

/* ---------------------------------------------------------------------------------------------------------------- */

export const CHECKS = {
  smsSpendShare: 0.8,
  refundMin: 5,
  refundShare: 0.2,
  exportsPerHour: 5,
  exportRows: 10_000,
} as const;

/**
 * The 15-minute check over what the database already holds. Each alert is sent once per its quiet period, so
 * running this more often only costs queries. Returns the ids raised (for tests).
 */
export async function checkSecuritySignals(db: Db, now = new Date()): Promise<string[]> {
  if (!(await store.setIfAbsent("run", now.toISOString(), 14 * MIN))) return [];
  const raised: string[] = [];
  const raise = async (a: SecurityAlert) => {
    if (await raiseSecurityAlert(db, a)) raised.push(a.id);
  };

  // SMS spend against the daily cap.
  const spent = await todaySmsSpendPaise(now.getTime());
  const cap = Math.round(env.SMS_DAILY_CAP_RUPEES * 100);
  if (cap > 0 && spent >= cap * CHECKS.smsSpendShare) {
    const safety = await smsSafety(db);
    await raise({
      id: `sms_spend:${now.toISOString().slice(0, 10)}`,
      title: `SMS spend is at ${Math.round((spent / cap) * 100)}% of today's limit`,
      body: `₹${Math.round(spent / 100)} of ₹${Math.round(cap / 100)}. Past the limit only sign-in, security and delivery codes go out.${safety.paused.signIn ? " Sign-in codes by SMS are paused." : ""}`,
      href: "/marketing/notifications#sms-safety",
      runbook: "sms-pumping",
      quietMs: 12 * HOUR,
    });
  }

  // Payment mismatches found by reconciliation in the last hour.
  const recon = await db.execute<{ n: number }>(sql`
    select count(*)::int as n from reconciliation_items where status = 'open' and detected_at > ${now}::timestamptz - interval '1 hour'`);
  const mismatches = recon.rows[0]?.n ?? 0;
  if (mismatches > 0)
    await raise({
      id: `recon:${Math.floor(now.getTime() / HOUR)}`,
      title: `${mismatches} new payment mismatch${mismatches === 1 ? "" : "es"}`,
      body: "Reconciliation found money that doesn't match between Cashfree and our books. Resolve each one before the next payout run.",
      href: "/money/reconciliation",
      runbook: "payment-mismatch",
      quietMs: HOUR,
    });

  // Shops refunding an unusual share of their orders this week.
  const refunds = await db.execute<{ seller_id: string; name: string; refunds: number; orders: number }>(sql`
    with r as (
      select so.seller_id, count(*)::int as refunds from refunds f join seller_orders so on so.id = f.seller_order_id
      where f.created_at > ${now}::timestamptz - interval '7 days' group by so.seller_id),
    o as (
      select seller_id, count(*)::int as orders from seller_orders
      where created_at > ${now}::timestamptz - interval '7 days' group by seller_id)
    select r.seller_id, s.display_name as name, r.refunds, coalesce(o.orders, 0) as orders
    from r join sellers s on s.id = r.seller_id left join o on o.seller_id = r.seller_id
    where r.refunds >= ${CHECKS.refundMin} and r.refunds >= ${CHECKS.refundShare}::numeric * greatest(coalesce(o.orders, 0), 1)`);
  for (const s of refunds.rows)
    await raise({
      id: `refund_rate:${s.seller_id}`,
      title: `${s.name}: ${s.refunds} refunds on ${s.orders} orders this week`,
      body: "A high refund share can mean refund fraud (by staff or the shop) or a shop that isn't delivering. Look at who approved the refunds.",
      href: `/sellers/${s.seller_id}`,
      runbook: "payment-mismatch",
      quietMs: 24 * HOUR,
    });

  // Payout account changed on a live shop (the 48-hour cooldown marks it): the classic takeover step.
  const payouts = await db.execute<{ id: string; seller_id: string; name: string }>(sql`
    select pa.id, pa.seller_id, s.display_name as name from seller_payout_accounts pa join sellers s on s.id = pa.seller_id
    where pa.cooldown_until is not null and pa.created_at > ${now}::timestamptz - interval '1 hour'`);
  for (const p of payouts.rows)
    await raise({
      id: `payout_account:${p.id}`,
      title: `${p.name} changed its payout account`,
      body: "Payouts to the new account wait 48 hours. Call the shop owner on the number you already have (not one from the change) to confirm it was them.",
      href: `/sellers/${p.seller_id}`,
      runbook: "account-takeover",
      quietMs: 7 * 24 * HOUR,
    });

  // Staff signing in from a device they haven't used before (their first device is not an alert).
  const devices = await db.execute<{ user_id: string; device_hash: string; name: string; label: string | null }>(sql`
    select d.user_id, d.device_hash, coalesce(u.name, 'A staff member') as name, d.label from known_devices d join users u on u.id = d.user_id
    where d.created_at > ${now}::timestamptz - interval '1 hour'
      and (',' || u.role || ',' like '%,admin,%' or ',' || u.role || ',' like '%,superadmin,%' or ',' || u.role || ',' like '%,staff,%')
      and exists (select 1 from known_devices o where o.user_id = d.user_id and o.device_hash <> d.device_hash and o.created_at < d.created_at)`);
  for (const d of devices.rows)
    await raise({
      id: `staff_device:${d.user_id}:${d.device_hash.slice(0, 16)}`,
      title: `${d.name} signed in to the admin panel from a new device`,
      body: `${d.label ?? "Unknown device"}. If they don't recognise it, sign them out everywhere and reset their authenticator.`,
      href: "/staff",
      runbook: "compromised-staff",
      quietMs: 7 * 24 * HOUR,
    });

  // Bulk exports: many in an hour by one person, or one very large file.
  const exportsBy = await db.execute<{ requested_by: string; name: string; n: number; rows: number }>(sql`
    select e.requested_by, coalesce(u.name, 'Someone') as name, count(*)::int as n, coalesce(max(e.row_count), 0)::int as rows
    from exports e left join users u on u.id = e.requested_by
    where e.created_at > ${now}::timestamptz - interval '1 hour' group by e.requested_by, u.name
    having count(*) >= ${CHECKS.exportsPerHour} or max(e.row_count) >= ${CHECKS.exportRows}`);
  for (const e of exportsBy.rows)
    await raise({
      id: `exports:${e.requested_by}:${Math.floor(now.getTime() / HOUR)}`,
      title: `${e.name} exported ${e.n} file${e.n === 1 ? "" : "s"} in an hour${e.rows >= CHECKS.exportRows ? ` (up to ${e.rows.toLocaleString("en-IN")} rows)` : ""}`,
      body: "Large or repeated exports are how data leaves. Check the exports under Reports; if it wasn't expected, sign them out and follow the runbook.",
      href: "/reports",
      runbook: "data-breach",
      quietMs: HOUR,
    });

  return raised;
}
