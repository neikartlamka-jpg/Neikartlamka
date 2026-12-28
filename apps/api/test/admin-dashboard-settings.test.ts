import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DashboardSummary, FeatureFlagRow, PlatformConfig, PlatformSettingsView } from "@toumun/contracts";
import { flagBucket } from "@toumun/domain";
import { db } from "../src/db";
import { getApprovalLimits } from "../src/lib/approvals";
import { clearPlatformConfigCache, reportProblemRecipients } from "../src/lib/platform-config";
import { getPayoutSettings } from "./../src/modules/admin/money-service";
import { expectBooksAndStockConsistent, expectError, newCustomer, newPhone, ok, place, q, rpc, shop, signIn } from "./helpers";

/**
 * Dashboard (4.1), Settings with feature flags and app versions (4.15) and the public platform.config the website
 * and apps read.
 */

const OWNER_PHONE = "+919800000300";

async function staff(role: string) {
  const phone = newPhone();
  const token = await signIn(phone);
  const [u] = await q<{ id: string }>(`update users set role = $1, name = $2 where phone_number = $3 returning id`, [role, `Test ${role}`, phone]);
  return { token, id: u!.id };
}

let owner: string;
let ownerId: string;
let support: Awaited<ReturnType<typeof staff>>;
let finance: Awaited<ReturnType<typeof staff>>;
let catalog: Awaited<ReturnType<typeof staff>>;
let admin: Awaited<ReturnType<typeof staff>>;
let savedSettings: { key: string; value: unknown }[] = [];

const lastAudit = async (action: string) =>
  (await q<{ actor_id: string; before: unknown; after: unknown; reason: string | null; entity_id: string }>(
    `select actor_id, before, after, reason, entity_id from audit_logs where action = $1 order by seq desc limit 1`,
    [action],
  ))[0];

beforeAll(async () => {
  owner = await signIn(OWNER_PHONE);
  ownerId = (await ok<{ id: string }>("account.me", {}, owner)).id;
  [support, finance, catalog, admin] = [await staff("support"), await staff("finance"), await staff("catalog"), await staff("admin")];
  savedSettings = await q(`select key, value from settings where key in ('platform', 'payouts', 'approvals', 'money', 'orders', 'app')`);
});

afterAll(async () => {
  // Leave the shared settings rows as they were for the other test files.
  await q(`delete from settings where key in ('platform', 'payouts', 'approvals', 'money', 'orders', 'app')`);
  for (const s of savedSettings) await q(`insert into settings (key, value) values ($1, $2::jsonb)`, [s.key, JSON.stringify(s.value)]);
  await q(`delete from feature_flags where key like 'test_%'`);
  clearPlatformConfigCache();
  await expectBooksAndStockConsistent();
});

// Dashboard -------------------------------------------------------------------------------------------------------

describe("admin.dashboard.summary", () => {
  it("every staff role may open it; customers and guests may not", async () => {
    for (const who of [owner, support.token, finance.token, catalog.token, admin.token])
      expect((await rpc("admin.dashboard.summary", {}, who)).status).toBe(200);
    expectError(await rpc("admin.dashboard.summary", {}, (await newCustomer()).token), "FORBIDDEN");
    expectError(await rpc("admin.dashboard.summary", {}), "UNAUTHORIZED");
  });

  it("each role sees its own work: support never gets sales totals, catalogue never gets orders", async () => {
    const s = await ok<DashboardSummary>("admin.dashboard.summary", {}, support.token);
    expect(s.focus).toBe("support");
    expect(s.today).toBeNull();
    expect(s.trend).toEqual([]);
    expect(s.support).not.toBeNull();
    expect(s.finance).toBeNull();
    expect(s.catalog).toBeNull();
    expect(s.exceptions.map((e) => e.key).sort()).toEqual(
      ["disputesPastSla", "failedDeliveries", "grievancesNearDeadline", "pastSellerSla", "returnsWaiting"].sort(),
    );

    const f = await ok<DashboardSummary>("admin.dashboard.summary", {}, finance.token);
    expect(f.focus).toBe("finance");
    expect(f.today).not.toBeNull();
    expect(f.finance).not.toBeNull();
    expect(f.catalog).toBeNull();
    expect(f.exceptions.map((e) => e.key)).toContain("reconciliation");
    expect(f.exceptions.map((e) => e.key)).not.toContain("kycWaiting");

    const c = await ok<DashboardSummary>("admin.dashboard.summary", {}, catalog.token);
    expect(c.focus).toBe("catalog");
    expect(c.today).toBeNull();
    expect(c.feed).toEqual([]);
    expect(c.runningLate).toEqual([]);
    expect(c.onTime).toBeNull();
    expect(c.catalog).not.toBeNull();
    expect(c.exceptions.map((e) => e.key)).toEqual(["lowStockBestsellers"]);

    const o = await ok<DashboardSummary>("admin.dashboard.summary", {}, owner);
    expect(o.focus).toBe("owner");
    expect(o.exceptions).toHaveLength(9);
    expect(o.support && o.finance && o.catalog).toBeTruthy();
    expect(o.trend).toHaveLength(30);
  });

  it("queue counts match the tables", async () => {
    const o = await ok<DashboardSummary>("admin.dashboard.summary", {}, owner);
    const count = (k: string) => o.exceptions.find((e) => e.key === k)!.count;
    const [x] = await q<Record<string, number>>(`select
      (select count(*)::int from sellers where status = 'kyc_pending') as kyc,
      (select count(*)::int from seller_orders where status = 'delivery_failed') as failed,
      (select count(*)::int from returns where status = 'requested') as returns,
      (select count(*)::int from reconciliation_items where status = 'open') as recon,
      (select count(*)::int from payouts where status = 'failed') as payouts`);
    expect(count("kycWaiting")).toBe(x!.kyc);
    expect(count("failedDeliveries")).toBe(x!.failed);
    expect(count("returnsWaiting")).toBe(x!.returns);
    expect(count("reconciliation")).toBe(x!.recon);
    expect(count("failedPayouts")).toBe(x!.payouts);
    for (const e of o.exceptions) expect(e.href.startsWith("/")).toBe(true);
  });

  it("a grievance close to its 48-hour deadline joins the queue; one far from it doesn't", async () => {
    const before = (await ok<DashboardSummary>("admin.dashboard.summary", {}, owner)).exceptions.find((e) => e.key === "grievancesNearDeadline")!.count;
    const c = await newCustomer();
    const n = Date.now();
    await q(
      `insert into support_tickets (ticket_no, user_id, kind, subject, acknowledge_by, resolve_by) values
        ($1, $3, 'grievance', 'Near', now() + interval '2 hours', now() + interval '20 days'),
        ($2, $3, 'grievance', 'Far', now() + interval '40 hours', now() + interval '20 days')`,
      [`TK-T${n}A`, `TK-T${n}B`, c.userId],
    );
    const after = (await ok<DashboardSummary>("admin.dashboard.summary", {}, owner)).exceptions.find((e) => e.key === "grievancesNearDeadline")!.count;
    expect(after).toBe(before + 1);
  });

  it("today's numbers count a real customer's order and leave out staff test accounts", async () => {
    const s = await shop(105);
    const v = [...s.variants].sort((a, b) => b.available - a.available)[0]!;
    const t0 = (await ok<DashboardSummary>("admin.dashboard.summary", {}, owner)).today!;

    const tester = await newCustomer();
    await q(`update users set is_test_user = true where id = $1`, [tester.userId]);
    await place(tester, [{ variantId: v.id, qty: 1 }], "cod");
    const t1 = (await ok<DashboardSummary>("admin.dashboard.summary", {}, owner)).today!;
    expect(t1.orders).toBe(t0.orders);
    expect(t1.gmvPaise).toBe(t0.gmvPaise);
    // A test account isn't a new customer either.
    expect(t1.newCustomers).toBe(t0.newCustomers);

    const real = await newCustomer();
    const p = await place(real, [{ variantId: v.id, qty: 1 }], "cod");
    const t2 = (await ok<DashboardSummary>("admin.dashboard.summary", {}, owner)).today!;
    expect(t2.orders).toBe(t0.orders + 1);
    // Sales are the shops' parts of the order (an order-level COD fee isn't a shop sale).
    const [sum] = await q<{ total: string }>(`select sum(total_paise) as total from seller_orders where order_id = $1`, [p.orderId]);
    expect(t2.gmvPaise).toBe(t0.gmvPaise + Number(sum!.total));
    expect(t2.newCustomers).toBe(t0.newCustomers + 1);
    expect(t2.aovPaise).toBe(Math.round(t2.gmvPaise / t2.orders));
    // Revenue = commission (marketplace shop) + own-store sales: matches the order's own commission.
    const [so] = await q<{ commission_paise: string }>(`select sum(commission_paise) as commission_paise from seller_orders where order_id = $1`, [p.orderId]);
    expect(t2.revenuePaise - t1.revenuePaise).toBe(Number(so!.commission_paise));

    const feed = (await ok<DashboardSummary>("admin.dashboard.summary", {}, owner)).feed;
    expect(feed[0]?.orderId).toBe(p.orderId);
    expect(feed[0]?.shops).toContain(s.name);
  });
});

// Settings ----------------------------------------------------------------------------------------------------------

const business = {
  legalName: "NEIKart Retail Private Limited",
  tradeName: "NEIKart",
  gstin: "14ABCDE1234F1Z5",
  address: "Tedim Road, Churachandpur, Manipur 795128",
  supportPhone: "+91 98000 00000",
  supportEmail: "help@neikart.example",
  grievanceOfficer: "L. Thangboi",
  grievanceEmail: "grievance@neikart.example",
  grievancePhone: "+91 98000 00001",
  reportProblemEmails: ["Desk@NEIKart.example", "desk@neikart.example", "owner@neikart.example"],
};

describe("admin.platform (Settings): super admin only, audited with before and after", () => {
  it("only the owner (settings.manage) may read or change settings", async () => {
    for (const who of [support.token, finance.token, catalog.token, admin.token]) {
      expectError(await rpc("admin.platform.get", {}, who), "FORBIDDEN");
      expectError(await rpc("admin.platform.saveBusiness", business, who), "FORBIDDEN");
      expectError(await rpc("admin.flags.list", {}, who), "FORBIDDEN");
    }
    const g = await ok<PlatformSettingsView>("admin.platform.get", {}, owner);
    expect(g.orders.unpaidCancelMinutes).toBe(15);
    expect(g.localities.length).toBeGreaterThan(0);
  });

  it("business details: saved, merged into the platform row, de-duplicated recipients, audited", async () => {
    const out = await ok<typeof business>("admin.platform.saveBusiness", business, owner);
    expect(out.reportProblemEmails).toEqual(["desk@neikart.example", "owner@neikart.example"]);
    const [row] = await q<{ value: Record<string, unknown> }>(`select value from settings where key = 'platform'`);
    expect(row!.value.legalName).toBe(business.legalName);
    // The older business form (admin.settings / updatePlatform) still reads the same row.
    const legacy = await ok<{ platform: { legalName: string; supportEmail: string } }>("admin.settings", {}, owner);
    expect(legacy.platform.legalName).toBe(business.legalName);
    const a = await lastAudit("settings.business");
    expect(a?.actor_id).toBe(ownerId);
    expect(a?.after).toBeTruthy();
    expect(a?.before).toBeTruthy();
    // "Report a problem" emails go to the saved list.
    expect(await reportProblemRecipients(db, "fallback@example.com")).toEqual(["desk@neikart.example", "owner@neikart.example"]);
  });

  it("refuses a bad GSTIN, a bad email and an empty legal name", async () => {
    expectError(await rpc("admin.platform.saveBusiness", { ...business, gstin: "12345" }, owner), "BAD_REQUEST");
    expectError(await rpc("admin.platform.saveBusiness", { ...business, supportEmail: "nope" }, owner), "BAD_REQUEST");
    expectError(await rpc("admin.platform.saveBusiness", { ...business, legalName: "" }, owner), "BAD_REQUEST");
    expectError(await rpc("admin.platform.saveBusiness", { ...business, extra: 1 }, owner), "BAD_REQUEST");
  });

  it("money: payout day, minimum, hold and approval limits land where payouts and approvals read them", async () => {
    const input = {
      gatewayFeePolicy: "seller",
      paymentFeeBps: 200,
      payoutWeekday: 1,
      minPayoutPaise: 50_000,
      newSellerHoldDays: 7,
      refundSelfLimitPaise: 300_000,
      payoutRunLimitPaise: 6_000_000,
      adjustmentLimitPaise: 0,
      approvalExpiryHours: 48,
    };
    await q(`update approval_requests set status = 'cancelled' where kind = 'approval_limits_change' and status = 'pending'`);
    const was = await getApprovalLimits(db);
    // Raising a second-approver limit loosens the two-person rule, so it needs a reason and a second person.
    expectError(await rpc("admin.platform.saveMoney", input, owner), "BAD_REQUEST");
    const saved = await ok<{ approvalLimitsPending: { approvalId: string } | null }>(
      "admin.platform.saveMoney",
      { ...input, paymentFeeReason: "Busier season" },
      owner,
    );
    expect(await getPayoutSettings(db)).toEqual({ weekday: 1, minPayoutPaise: 50_000, newSellerHoldDays: 7 });
    const l = await getApprovalLimits(db);
    expect(l.refundSelfLimitPaise).toBe(Math.min(was.refundSelfLimitPaise, 300_000));
    expect(l.expiryHours).toBe(48);
    await ok("admin.approvals.decide", { id: saved.approvalLimitsPending!.approvalId, decision: "approve", note: "" }, finance.token);
    expect((await getApprovalLimits(db)).refundSelfLimitPaise).toBe(300_000);
    const a = await lastAudit("settings.money");
    expect((a?.after as { payoutWeekday: number }).payoutWeekday).toBe(1);
    expectError(await rpc("admin.platform.saveMoney", { ...input, payoutWeekday: 7 }, owner), "BAD_REQUEST");
    expectError(await rpc("admin.platform.saveMoney", { ...input, payoutRunLimitPaise: 100, minPayoutPaise: 50_000 }, owner), "BAD_REQUEST");
  });

  it("orders: the shop's accept time applies to the next normal order, and other keys in the row are kept", async () => {
    await q(`insert into settings (key, value) values ('orders', '{"deliveryOtp": true}') on conflict (key) do update set value = settings.value || '{"deliveryOtp": true}'`);
    await ok("admin.platform.saveOrders", { sellerAcceptMinutes: 45, lateDeliveryOffer: "" }, owner);
    const [row] = await q<{ value: Record<string, unknown> }>(`select value from settings where key = 'orders'`);
    expect(row!.value).toMatchObject({ sellerAcceptMinutes: 45, deliveryOtp: true });
    expect((await lastAudit("settings.orders"))?.entity_id).toBe("orders");

    const s = await shop(106);
    const v = [...s.variants].sort((a, b) => b.available - a.available)[0]!;
    const p = await place(await newCustomer(), [{ variantId: v.id, qty: 1 }], "cod");
    const rows = await q<{ mins: number; express: boolean }>(
      `select extract(epoch from (accept_by - created_at)) / 60 as mins, promised_by is not null as express from seller_orders where order_id = $1`,
      [p.orderId],
    );
    for (const r of rows.filter((x) => !x.express)) expect(Math.round(Number(r.mins))).toBe(45);
    expectError(await rpc("admin.platform.saveOrders", { sellerAcceptMinutes: 5, lateDeliveryOffer: "" }, owner), "BAD_REQUEST");
  });
});

// Apps, maintenance and platform.config -------------------------------------------------------------------------

const apps = (min: string, on = false, message = "") => ({
  customer: { ios: { minVersion: "", storeUrl: "" }, android: { minVersion: min, storeUrl: "https://play.google.com/store/apps/details?id=in.neikart" } },
  seller: { ios: { minVersion: "", storeUrl: "" }, android: { minVersion: "", storeUrl: "" } },
  maintenance: { on, message },
});

describe("app versions and maintenance", () => {
  it("an app below the minimum version must update; at or above it doesn't; the web never does", async () => {
    await ok("admin.platform.saveApps", apps("2.1.0"), owner);
    const cfg = (version: string, platform: "android" | "ios" = "android") =>
      ok<PlatformConfig>("platform.config", { app: "customer", platform, version });
    expect((await cfg("2.0.9")).update).toEqual({ required: true, minVersion: "2.1.0", storeUrl: "https://play.google.com/store/apps/details?id=in.neikart" });
    expect((await cfg("2.1.0")).update.required).toBe(false);
    expect((await cfg("2.10.0")).update.required).toBe(false);
    expect((await cfg("1.0.0", "ios")).update.required).toBe(false);
    expect((await ok<PlatformConfig>("platform.config", { app: "seller", platform: "android", version: "0.1.0" })).update.required).toBe(false);
    expect((await ok<PlatformConfig>("platform.config", { app: "web", platform: "web" })).update.required).toBe(false);
    const a = await lastAudit("settings.apps");
    expect((a?.after as { customer: { android: { minVersion: string } } }).customer.android.minVersion).toBe("2.1.0");
  });

  it("maintenance: the message is shown only while on, and needs a message to switch on", async () => {
    expectError(await rpc("admin.platform.saveApps", apps("", true, ""), owner), "BAD_REQUEST");
    expectError(await rpc("admin.platform.saveApps", apps("1.x"), owner), "BAD_REQUEST");
    await ok("admin.platform.saveApps", apps("", true, "Payments may be slow tonight."), owner);
    expect((await ok<PlatformConfig>("platform.config", { app: "web", platform: "web" })).maintenance).toEqual({ on: true, message: "Payments may be slow tonight." });
    await ok("admin.platform.saveApps", apps("", false, "Payments may be slow tonight."), owner);
    expect((await ok<PlatformConfig>("platform.config", { app: "web", platform: "web" })).maintenance).toEqual({ on: false, message: "" });
  });

  it("platform.config refuses odd input", async () => {
    expectError(await rpc("platform.config", { app: "customer", platform: "windows" }), "BAD_REQUEST");
    expectError(await rpc("platform.config", { app: "customer", platform: "ios", version: "1.0; drop" }), "BAD_REQUEST");
  });
});

// Feature flags ---------------------------------------------------------------------------------------------------

const flag = (over: Record<string, unknown> = {}) => ({
  key: "test_new_checkout",
  description: "The new one-page checkout",
  enabled: true,
  roles: [],
  localities: [],
  platforms: [],
  minAppVersion: "",
  percentage: null,
  ...over,
});

const flagsFor = async (input: Record<string, unknown>, token?: string) =>
  (await ok<PlatformConfig>("platform.config", { app: "customer", platform: "android", version: "1.5.0", ...input }, token)).flags;

describe("feature flags", () => {
  it("create, refuse a duplicate, update, remove with a reason: every step audited", async () => {
    const made = await ok<FeatureFlagRow>("admin.flags.save", { isNew: true, flag: flag({ enabled: false }) }, owner);
    expect(made).toMatchObject({ key: "test_new_checkout", enabled: false, minAppVersion: null, percentage: null });
    expect((await lastAudit("flag.create"))?.entity_id).toBe("test_new_checkout");
    expectError(await rpc("admin.flags.save", { isNew: true, flag: flag() }, owner), "CONFLICT");
    expectError(await rpc("admin.flags.save", { isNew: false, flag: flag({ key: "test_missing" }) }, owner), "NOT_FOUND");
    expectError(await rpc("admin.flags.save", { isNew: true, flag: flag({ key: "Bad Key" }) }, owner), "BAD_REQUEST");
    expectError(await rpc("admin.flags.save", { isNew: true, flag: flag({ key: "test_pct", percentage: 101 }) }, owner), "BAD_REQUEST");
    expectError(await rpc("admin.flags.save", { isNew: true, flag: flag({ key: "test_role", roles: ["hacker"] }) }, owner), "BAD_REQUEST");

    await ok("admin.flags.save", { flag: flag({ enabled: true }) }, owner);
    const upd = await lastAudit("flag.update");
    expect((upd?.before as { enabled: boolean }).enabled).toBe(false);
    expect((upd?.after as { enabled: boolean }).enabled).toBe(true);
    expect((await flagsFor({})).test_new_checkout).toBe(true);

    expectError(await rpc("admin.flags.remove", { key: "test_new_checkout", reason: "" }, owner), "BAD_REQUEST");
    await ok("admin.flags.remove", { key: "test_new_checkout", reason: "Launched for everyone" }, owner);
    expect((await lastAudit("flag.delete"))?.reason).toBe("Launched for everyone");
    expect((await flagsFor({})).test_new_checkout).toBeUndefined();
    expectError(await rpc("admin.flags.remove", { key: "test_new_checkout", reason: "Again" }, owner), "NOT_FOUND");
  });

  it("role: a signed-in seller gets a seller-only flag; a guest and a customer don't", async () => {
    await ok("admin.flags.save", { isNew: true, flag: flag({ key: "test_sellers", roles: ["seller"] }) }, owner);
    const s = await shop(107);
    expect((await flagsFor({}, s.token)).test_sellers).toBe(true);
    expect((await flagsFor({}, (await newCustomer()).token)).test_sellers).toBe(false);
    expect((await flagsFor({})).test_sellers).toBe(false);
  });

  it("locality and app version", async () => {
    await ok("admin.flags.save", { isNew: true, flag: flag({ key: "test_lamka", localities: ["New Lamka"], minAppVersion: "1.4.0", platforms: ["android", "ios"] }) }, owner);
    expect((await flagsFor({ locality: "New Lamka" })).test_lamka).toBe(true);
    expect((await flagsFor({ locality: "Tuibuong" })).test_lamka).toBe(false);
    expect((await flagsFor({ locality: "New Lamka", version: "1.3.9" })).test_lamka).toBe(false);
    expect((await ok<PlatformConfig>("platform.config", { app: "web", platform: "web", locality: "New Lamka" })).flags.test_lamka).toBe(false);
  });

  it("percentage: the same device always gets the same answer, matching the shared bucket function", async () => {
    await ok("admin.flags.save", { isNew: true, flag: flag({ key: "test_half", percentage: 50 }) }, owner);
    let on = 0;
    for (let i = 0; i < 40; i++) {
      const deviceId = `device-${i}`;
      const got = (await flagsFor({ deviceId })).test_half;
      expect(got).toBe(flagBucket("test_half", deviceId) < 50);
      expect((await flagsFor({ deviceId })).test_half).toBe(got);
      if (got) on++;
    }
    expect(on).toBeGreaterThan(5);
    expect(on).toBeLessThan(35);
    // A guest without any id can't be bucketed: off below 100%.
    expect((await flagsFor({})).test_half).toBe(false);
  });
});
