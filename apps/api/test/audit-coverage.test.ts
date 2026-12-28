import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { rateClassOf } from "../src/lib/rate-limit";
import { ok } from "./helpers";
import { procedurePaths } from "./procedures";
import { isAdminOnly } from "./samples";
import { describeGroup, newCtx, results, type Ctx, type Group } from "./audit-coverage/framework";

/**
 * Phase 2 exit criterion (phase2plan.md): "Every admin action is permission-checked on the server and written to the
 * audit log". The permission half is test/admin.test.ts (every admin procedure refused for a customer, a seller and
 * a rider) and admin-foundation.test.ts (the role matrix). This file is the audit half: every admin procedure is
 * classified here on purpose, and every mutation is called for real as a superadmin and must leave at least one
 * audit row carrying the caller's id. A new admin procedure fails "every admin procedure is classified" until it is
 * added to READS, PERSONAL, a group's steps (audit-coverage/*.ts) or a group's needsFlow.
 */

const ADMIN = procedurePaths().filter(isAdminOnly);

/** Reads: they change nothing (some still log that someone looked, e.g. verifyChain). Checked against the API's own read/write naming too. */
const READS = new Set([
  "admin.me",
  "admin.smsSafety.get",
  "admin.globalSearch",
  "admin.savedViews.list",
  "admin.notes.list",
  "admin.approvals.list",
  "admin.audit.list",
  "admin.audit.verifyChain",
  "admin.exports.kinds",
  "admin.exports.list",
  "admin.marketingProducts",
  "admin.marketingLookups",
  "admin.coupons",
  "admin.coupon",
  "admin.offers",
  "admin.offer",
  "admin.ads",
  "admin.banners",
  "admin.homepage",
  "admin.collections",
  "admin.collection",
  "admin.pages",
  "admin.page",
  "admin.pageVersion",
  "admin.helpArticles",
  "admin.overview",
  "admin.search",
  "admin.expressAtRisk",
  "admin.sellers",
  "admin.seller",
  "admin.products",
  "admin.product",
  "admin.promotions",
  "admin.orders",
  "admin.order",
  "admin.customers",
  "admin.riders",
  "admin.settings",
  "admin.refunds",
  "admin.returns",
  "admin.supportTickets",
  "admin.supportTicket",
  "admin.reviewReports",
  "admin.riderOptions",
  "admin.onTimeReport",
  "admin.sales",
  "admin.signInStats",
  "admin.deliveryFeeRules",
  "admin.webPushKey",
  "admin.dashboard.summary",
  "admin.reports.run",
  "admin.notifications.templates",
  "admin.notifications.preview",
  "admin.notifications.broadcasts",
  "admin.notifications.broadcastAudience",
  "admin.notifications.log",
  "admin.saleAlerts.get",
  "admin.platform.get",
  "admin.flags.list",
  "admin.system.health",
  "admin.system.failures",
  "admin.customer.detail",
  "admin.dataRequests.list",
  "admin.dataRequests.get",
  "admin.care.queue",
  "admin.care.list",
  "admin.care.detail",
  "admin.care.disputableOrders",
  "admin.reviewModeration.flagged",
  "admin.reviewModeration.keywords",
  "admin.ownStore.summary",
  "admin.ownStore.categories",
  "admin.ownStore.products",
  "admin.ownStore.product",
  "admin.ownStore.packingQueue",
  "admin.ownStore.packingSlip",
  "admin.ownStore.sales",
  "admin.inventory.lowStockSummary",
  "admin.inventory.locations",
  "admin.inventory.stock",
  "admin.inventory.variantOptions",
  "admin.inventory.suppliers",
  "admin.inventory.supplier",
  "admin.inventory.receipts",
  "admin.inventory.receipt",
  "admin.inventory.adjustments",
  "admin.inventory.transfers",
  "admin.inventory.transfer",
  "admin.inventory.history",
  "admin.inventory.counts",
  "admin.inventory.count",
  "admin.inventory.sellerStock",
  "admin.commission.rules",
  "admin.commission.calculate",
  "admin.staff.list",
  "admin.staff.directory",
  "admin.staff.detail",
  "admin.orderActions.refundOptions",
  "admin.orderActions.cancellations",
  "admin.delivery.pincodes",
  "admin.delivery.zones",
  "admin.delivery.localities",
  "admin.delivery.expressSettings",
  "admin.delivery.feePreview",
  "admin.delivery.riders",
  "admin.delivery.rider",
  "admin.delivery.board",
  "admin.delivery.live",
  "admin.delivery.runningLate",
  "admin.delivery.onTimeToday",
  "admin.delivery.couriers",
  "admin.delivery.shipments",
  "admin.money.overview",
  "admin.money.collections",
  "admin.money.refunds",
  "admin.money.upcoming",
  "admin.money.sellerUpcoming",
  "admin.money.sellerOptions",
  "admin.money.runs",
  "admin.money.run",
  "admin.money.payouts",
  "admin.money.payout",
  "admin.money.holds",
  "admin.money.adjustments",
  "admin.money.commission",
  "admin.money.ledgerAccounts",
  "admin.money.sellerAccounts",
  "admin.money.journal",
  "admin.money.journalEntry",
  "admin.money.reconciliation",
  "admin.money.cod",
  "admin.money.codPending",
  "admin.money.tax",
  "admin.security.status",
  "admin.catalog.queueSummary",
  "admin.catalog.categories",
  "admin.catalog.attributes",
  "admin.catalog.brands",
  "admin.catalog.prohibited",
  "admin.catalog.products",
  "admin.catalog.reviewQueue",
  "admin.catalog.review",
  "admin.catalog.stores",
  "admin.catalog.productForm",
  "admin.sellerAdmin.queueSummary",
  "admin.sellerAdmin.queue",
  "admin.sellerAdmin.review",
  "admin.sellerAdmin.profile",
  "catalogAdmin.brands",
  "catalogAdmin.featured",
  "catalogAdmin.findProducts",
  // A bulk decision's progress (the decisions themselves are audited one by one, see sellers-catalog.ts).
  "admin.catalog.bulkStatus",
  // Signs a short-lived preview link for the draft homepage; stores nothing.
  "admin.homepagePreviewLink",
]);

/**
 * A staff member's own panel preferences and browser: nobody else's data or the shop's behaviour changes, so they
 * are not admin actions on the platform and are deliberately not audited.
 */
const PERSONAL: Record<string, string> = {
  "admin.savedViews.save": "the caller's own saved filter (saved_views.user_id = caller)",
  "admin.savedViews.remove": "deletes one of the caller's own saved filters only",
  "admin.webPushSubscribe": "registers the caller's own browser for push alerts",
  "admin.webPushUnsubscribe": "removes the caller's own browser from push alerts",
  // Step 1 of adding the caller's own passkey: checks the password and a code, then stores only a 5-minute challenge.
  // The add itself (passkeyAddFinish) is audited and verified in audit-coverage/settings-staff.ts.
  "admin.security.passkeyAddStart": "starts adding a passkey to the caller's own account (stores only a challenge)",
};

/** One file per area in test/audit-coverage/; AUDIT_GROUP=<name> runs just that one while working on it. */
const GROUP_FILES = ["core-marketing", "settings-staff", "customers-care", "orders-delivery", "money", "sellers-catalog", "own-store-inventory"];
const only = process.env.AUDIT_GROUP;
const groups: Group[] = await Promise.all(
  GROUP_FILES.filter((f) => !only || f === only).map(async (f) => ((await import(`./audit-coverage/${f}.ts`)) as { group: Group }).group),
);

let ctx: Ctx;
beforeAll(async () => {
  ctx = await newCtx();
});

describe("classification", () => {
  it("every admin procedure is classified: read, personal, a verified mutation or a dedicated flow", () => {
    expect(ADMIN.length).toBeGreaterThan(300);
    const stepped = new Set(groups.flatMap((g) => g.steps.map((s) => s.path)));
    const flows = new Set(groups.flatMap((g) => Object.keys(g.needsFlow ?? {})));
    const unclassified = ADMIN.filter((p) => !READS.has(p) && !(p in PERSONAL) && !stepped.has(p) && !flows.has(p));
    if (only) return; // one group alone can't cover the rest
    expect(unclassified, "Classify these: add to READS (changes nothing) or give each a step in audit-coverage/<area>.ts").toEqual([]);
  });

  it("nothing is classified twice, and nothing classified is missing from the router", () => {
    const stepped = new Set(groups.flatMap((g) => g.steps.map((s) => s.path)));
    const flows = new Set(groups.flatMap((g) => Object.keys(g.needsFlow ?? {})));
    const all = new Set(ADMIN);
    for (const p of [...READS, ...Object.keys(PERSONAL), ...stepped, ...flows]) expect(all.has(p), `${p} is not an admin procedure any more`).toBe(true);
    for (const p of READS) {
      expect(p in PERSONAL || stepped.has(p) || flows.has(p), `${p} is a read and something else`).toBe(false);
      // The API's own naming rule (lib/rate-limit.ts) must agree it is a read.
      expect(rateClassOf(p), `${p} is named like a change: is it really a read?`).toBe("read");
    }
    for (const p of flows) expect(stepped.has(p), `${p} is both verified directly and parked as a flow`).toBe(false);
  });
});

for (const g of groups) describeGroup(g, () => ctx);

describe("the chain", () => {
  it("is intact after every mutation above", async () => {
    const res = await ok<{ ok: boolean; brokenAt: number | null; problem: string | null; checked: number }>("admin.audit.verifyChain", {}, ctx.owner.token);
    expect(res).toMatchObject({ ok: true, brokenAt: null, problem: null });
  });
});

describe("coverage", () => {
  it("every mutation was verified above, or is parked in a dedicated flow", () => {
    const mutations = ADMIN.filter((p) => !READS.has(p) && !(p in PERSONAL));
    const missing = mutations.filter((p) => !results.verified.has(p) && !results.flows.has(p));
    if (only) return;
    expect(missing, "These mutations never reached a passing audit check").toEqual([]);
  });
});

afterAll(() => {
  const mutations = ADMIN.length - READS.size - Object.keys(PERSONAL).length;
  console.info(
    `audit coverage: ${ADMIN.length} admin procedures, ${READS.size} reads, ${Object.keys(PERSONAL).length} personal, ${mutations} mutations: ${results.verified.size} verified directly, ${results.flows.size} via dedicated flows`,
  );
});
