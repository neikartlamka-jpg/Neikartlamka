import { randomBytes, randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { app } from "../src/app";
import { db } from "../src/db";
import { env } from "../src/env";
import { istDay, useSmsBudgetStoreForTests } from "../src/lib/sms-budget";
import { memoryShortStore } from "../src/lib/valkey";
import {
  CHECKS,
  checkSecuritySignals,
  isPermissionDenied,
  noteSignal,
  raiseSecurityAlert,
  resetSecurityAlertsForTests,
  SIGNALS,
  type SecurityAlert,
} from "../src/lib/security-alerts";
import { newCustomer, newPhone, place, q, shop, signIn } from "./helpers";

let caught: SecurityAlert[] = [];
const settle = () => new Promise((r) => setTimeout(r, 60));

beforeEach(async () => {
  caught = [];
  await resetSecurityAlertsForTests({ store: memoryShortStore(), sink: async (_db, a) => void caught.push(a) });
});

afterAll(async () => {
  await resetSecurityAlertsForTests({ sink: async () => undefined });
});

describe("security alerts: counted signals", () => {
  it("alerts once when wrong staff sign-ins reach the threshold, not again in the same window", async () => {
    const { threshold } = SIGNALS.staff_login_failed;
    for (let i = 0; i < threshold - 1; i++) noteSignal(db, "staff_login_failed");
    await settle();
    expect(caught).toEqual([]);
    noteSignal(db, "staff_login_failed");
    await settle();
    expect(caught.map((a) => a.id)).toEqual(["staff_login_failed:all"]);
    expect(caught[0]!.runbook).toBe("compromised-staff");
    for (let i = 0; i < 5; i++) noteSignal(db, "staff_login_failed");
    await settle();
    expect(caught).toHaveLength(1);
  });

  it("counts a wrong admin password from the real sign-in route", async () => {
    for (let i = 0; i < SIGNALS.staff_login_failed.threshold; i++)
      await app.request("/admin/auth/sign-in", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "http://localhost:3002", "x-forwarded-for": `10.91.${i}.1` },
        body: JSON.stringify({ email: `nobody${i}@neikart.test`, password: "wrong-password-123" }),
      });
    await settle();
    expect(caught.map((a) => a.id)).toContain("staff_login_failed:all");
  });

  it("alerts on forged Cashfree webhooks, per provider, and puts no secret or body in the alert", async () => {
    const post = () =>
      app.request("/webhooks/cashfree", {
        method: "POST",
        headers: { "content-type": "application/json", "x-webhook-timestamp": String(Date.now()), "x-webhook-signature": randomBytes(32).toString("base64") },
        body: JSON.stringify({ type: "PAYMENT_SUCCESS_WEBHOOK", data: {} }),
      });
    for (let i = 0; i < SIGNALS.webhook_bad_signature.threshold; i++) expect((await post()).status).toBe(401);
    await settle();
    const a = caught.find((x) => x.id === "webhook_bad_signature:Cashfree");
    expect(a?.title).toBe("3 Cashfree webhooks with a bad signature");
    expect(JSON.stringify(a)).not.toContain(env.CASHFREE_WEBHOOK_SECRET!);
  });

  it("recognises a row-security refusal anywhere in the error's causes, and alerts on the first one", async () => {
    const pg = Object.assign(new Error('new row violates row-level security policy for table "products"'), { code: "42501" });
    expect(isPermissionDenied(new Error("Failed query", { cause: pg }))).toBe(true);
    expect(isPermissionDenied(new Error("outer", { cause: new Error("Failed query", { cause: pg }) }))).toBe(true);
    expect(isPermissionDenied(Object.assign(new Error("dup"), { code: "23505" }))).toBe(false);
    expect(isPermissionDenied(null)).toBe(false);

    // A real refusal from the database: the seller connection role may not write audit anchors.
    const real = await db
      .transaction(async (tx) => {
        await tx.execute(sql`set local role app_rw`);
        await tx.execute(sql`delete from audit_anchors where seq = -1`);
      })
      .then(() => null, (e: unknown) => e);
    expect(isPermissionDenied(real)).toBe(true);

    noteSignal(db, "rls_denied");
    await settle();
    expect(caught.map((a) => a.id)).toEqual(["rls_denied:all"]);
  });

  it("sends the same alert once per quiet period", async () => {
    const a = { id: `test:${randomUUID()}`, title: "t", body: "b", href: "/", runbook: "site-down", quietMs: 60_000 };
    expect(await raiseSecurityAlert(db, a)).toBe(true);
    expect(await raiseSecurityAlert(db, a)).toBe(false);
    expect(caught).toHaveLength(1);
  });
});

describe("security alerts: the 15-minute check", () => {
  it("alerts on a live shop's payout-account change, staff on a new device, bulk exports, mismatches and SMS spend", async () => {
    const s = await shop(101);
    const [acct] = await q<{ id: string }>(
      `insert into seller_payout_accounts (seller_id, method, holder_name, upi_id, is_primary, cooldown_until)
       values ($1, 'upi', 'Test Holder', 'alert-test@upi', false, now() + interval '48 hours') returning id`,
      [s.sellerId],
    );

    const phone = newPhone();
    await signIn(phone);
    const [staff] = await q<{ id: string }>(`update users set role = 'admin', name = 'Alert Test Admin' where phone_number = $1 returning id`, [phone]);
    await q(`insert into known_devices (user_id, device_hash, label, created_at) values ($1, $2, 'Chrome on Mac', now() - interval '30 days')`, [staff!.id, `old-${randomUUID()}`]);
    const newHash = `new-${randomUUID()}`;
    await q(`insert into known_devices (user_id, device_hash, label) values ($1, $2, 'Firefox on Windows')`, [staff!.id, newHash]);
    for (let i = 0; i < CHECKS.exportsPerHour; i++)
      await q(`insert into exports (kind, format, title, requested_by, status) values ('orders', 'csv', 'Orders', $1, 'done')`, [staff!.id]);

    await q(
      `insert into reconciliation_items (source, kind, provider_ref, expected_paise, actual_paise, status)
       values ('cashfree_pg', 'amount_mismatch', $1, 10000, 9000, 'open')`,
      [`alert-test-${randomUUID()}`],
    );

    const sms = memoryShortStore();
    useSmsBudgetStoreForTests(sms);
    const cap = Math.round(env.SMS_DAILY_CAP_RUPEES * 100);
    await sms.set(`spend:${istDay()}`, String(Math.ceil(cap * 0.85)), 60_000);

    const now = new Date();
    const ids = await checkSecuritySignals(db, now);
    expect(ids).toContain(`payout_account:${acct!.id}`);
    expect(ids).toContain(`staff_device:${staff!.id}:${newHash.slice(0, 16)}`);
    expect(ids).toContain(`exports:${staff!.id}:${Math.floor(now.getTime() / 3_600_000)}`);
    expect(ids.some((id) => id.startsWith("recon:"))).toBe(true);
    expect(ids).toContain(`sms_spend:${now.toISOString().slice(0, 10)}`);

    const device = caught.find((a) => a.id.startsWith(`staff_device:${staff!.id}`))!;
    expect(device.title).toBe("Alert Test Admin signed in to the admin panel from a new device");
    expect(caught.find((a) => a.id === `sms_spend:${now.toISOString().slice(0, 10)}`)!.title).toBe("SMS spend is at 85% of today's limit");
    // No customer phone numbers or emails in any alert.
    expect(JSON.stringify(caught)).not.toMatch(/\+91\d{10}|@example\.com/);

    // Runs at most every 15 minutes, and repeats nothing within the quiet periods.
    expect(await checkSecuritySignals(db, now)).toEqual([]);
    await resetSecurityAlertsForTests({ sink: async (_db, a) => void caught.push(a) });
    useSmsBudgetStoreForTests(sms);
    await q(`delete from reconciliation_items where provider_ref like 'alert-test-%'`);
    await q(`delete from seller_payout_accounts where id = $1`, [acct!.id]);
  });

  it("alerts on a shop refunding a large share of its orders this week", async () => {
    const s = await shop(102);
    const v = s.variants.find((x) => x.available > 0)!;
    const placed = await place(await newCustomer(), [{ variantId: v.id, qty: 1 }], "online");
    const [order] = await q<{ id: string; payment_id: string }>(
      `select so.id, p.id as payment_id from seller_orders so join payments p on p.order_id = so.order_id where so.id = $1`,
      [placed.sellerOrderIds[0]],
    );
    expect(order?.payment_id).toBeTruthy();
    const [{ n }] = (await q<{ n: number }>(`select count(*)::int as n from seller_orders where seller_id = $1 and created_at > now() - interval '7 days'`, [s.sellerId])) as [{ n: number }];
    const needed = Math.max(CHECKS.refundMin, Math.ceil(CHECKS.refundShare * n));
    for (let i = 0; i < needed; i++)
      await q(
        `insert into refunds (payment_id, seller_order_id, amount_paise, method, reason, status) values ($1, $2, 100, 'source', 'alert test', 'processed')`,
        [order!.payment_id, order!.id],
      );
    const ids = await checkSecuritySignals(db);
    expect(ids).toContain(`refund_rate:${s.sellerId}`);
    await q(`delete from refunds where reason = 'alert test'`);
  });
});
