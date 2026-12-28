import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import fc from "fast-check";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type {
  AdjustmentRow,
  MoneyOverview,
  PayoutDetail,
  PayoutRow,
  PayoutRunDetail,
  PayoutRunRow,
  ReconciliationRow,
  UpcomingSellerRow,
} from "@toumun/contracts";
import { db } from "../src/db";
import {
  compareWithProvider,
  eventsFromWebhook,
  runReconciliation,
  type OurPayment,
  type OurRefund,
} from "../src/lib/reconcile";
import { sellerMoney } from "../src/modules/seller/earnings";
import { allocate, ledgerIsBalanced } from "../src/modules/admin/money-reports";
import { planPayouts, type PlanSeller } from "../src/modules/admin/money-service";
import { journalForOrder } from "../src/modules/orders/service";
import { bankFileRef } from "../src/lib/settlement";
import {
  expectBooksAndStockConsistent,
  expectError,
  newCustomer,
  newPhone,
  ok,
  place,
  q,
  RIDER_PHONE,
  rpc,
  shop,
  signIn,
  type Shop,
} from "./helpers";

const OWNER_PHONE = "+919800000300";
const FIXTURES = new URL("./fixtures/cashfree/", import.meta.url);
const fixture = (name: string) =>
  JSON.parse(readFileSync(new URL(name, FIXTURES), "utf8")) as unknown;

/** A fresh staff member with exactly these roles. */
async function staff(role: string) {
  const phone = newPhone();
  const token = await signIn(phone);
  const [u] = await q<{ id: string }>(
    `update users set role = $1, name = $2 where phone_number = $3 returning id`,
    [role, `Money ${role}`, phone],
  );
  return { token, id: u!.id };
}

/**
 * A paid online order for `s`, delivered and past its return window (or still inside it with `inWindow`).
 * Returns the seller order id and what it adds to the seller's payout (its ledger net).
 */
async function deliveredOrder(s: Shop, opts: { inWindow?: boolean } = {}) {
  const v = await inStock(s);
  const c = await newCustomer();
  const o = await place(c, [{ variantId: v.id, qty: 1 }], "online");
  await ok("checkout.simulatePayment", { orderId: o.orderId, outcome: "success" }, c.token);
  const so = o.sellerOrderIds[0]!;
  await q(
    `update inventory i set on_hand = i.on_hand - oi.qty, reserved = i.reserved - oi.qty
       from order_items oi where oi.seller_order_id = $1 and i.variant_id = oi.variant_id`,
    [so],
  );
  await q(
    `update seller_orders set status = 'delivered', delivered_at = now() - interval '9 days',
       return_by = now() ${opts.inWindow ? "+" : "-"} interval '2 days' where id = $1`,
    [so],
  );
  const [row] = await q<{ net: string }>(
    `select sum(l.credit_paise - l.debit_paise) as net from ledger_lines l join ledger_accounts a on a.id = l.account_id
     join journal_entries e on e.id = l.entry_id where a.code = $2 and e.ref_type = 'seller_order' and e.ref_id = $1`,
    [so, `seller_payable:${s.sellerId}`],
  );
  return { sellerOrderId: so, orderId: o.orderId, netPaise: Number(row!.net) };
}

/**
 * A sellable variant of `s` with stock right now (the dearest, so one order clears the minimum payout).
 * The test database is reused between runs, so stock is topped up when it runs low.
 */
async function inStock(s: Shop) {
  const [v] = await q<{ id: string }>(
    `select v.id from product_variants v join products p on p.id = v.product_id join inventory i on i.variant_id = v.id
     where p.store_id = $1 and p.status = 'active' and v.is_active order by v.price_paise desc, v.sku limit 1`,
    [s.storeId],
  );
  await q(
    `update inventory set on_hand = on_hand + 20 where variant_id = $1 and on_hand - reserved < 5`,
    [v!.id],
  );
  return v!;
}

/** The seller's payable account balance (the ledger itself; unlike "owed now" it never clamps at zero). */
async function payable(sellerId: string) {
  const [r] = await q<{ b: string }>(
    `select coalesce((select balance_paise from ledger_accounts where code = $1), 0) as b`,
    [`seller_payable:${sellerId}`],
  );
  return Number(r!.b);
}

async function setLimits(
  v: Partial<{ payoutRunLimitPaise: number; adjustmentLimitPaise: number }>,
) {
  await q(
    `insert into settings (key, value) values ('approvals', $1::jsonb)
     on conflict (key) do update set value = settings.value || excluded.value`,
    [JSON.stringify(v)],
  );
}

/** Cancels or finishes any run left open, so each test starts clean (one open run at a time). */
async function closeOpenRuns(token: string) {
  const open = await q<{ id: string; status: string }>(
    `select id, status from payout_runs where status in ('draft','pending_approval','approved','processing')`,
  );
  for (const r of open) {
    if (r.status === "draft" || r.status === "pending_approval")
      await ok("admin.money.cancelRun", { id: r.id, reason: "Test clean-up" }, token);
    else await q(`update payout_runs set status = 'cancelled' where id = $1`, [r.id]);
  }
}

let owner: string;
let finance: Awaited<ReturnType<typeof staff>>;
let finance2: Awaited<ReturnType<typeof staff>>;
let admin: Awaited<ReturnType<typeof staff>>;
let support: Awaited<ReturnType<typeof staff>>;
let catalog: Awaited<ReturnType<typeof staff>>;
let a: Shop;
let b: Shop;

beforeAll(async () => {
  owner = await signIn(OWNER_PHONE);
  [finance, finance2, admin, support, catalog] = [
    await staff("finance"),
    await staff("finance"),
    await staff("admin"),
    await staff("support"),
    await staff("catalog"),
  ];
  [a, b] = await Promise.all([shop(106), shop(107)]);
  await setLimits({ payoutRunLimitPaise: 5_000_000, adjustmentLimitPaise: 0 });
  await closeOpenRuns(finance.token);
});

afterAll(async () => {
  await closeOpenRuns(finance.token);
  expect(await ledgerIsBalanced(db)).toBe(true);
  await expectBooksAndStockConsistent();
});

// --------------------------------------------------------------------------------------------------------------------
describe("permissions (phase2plan.md 3: finance runs payouts, admin only views)", () => {
  const VIEW: [string, unknown][] = [
    ["admin.money.overview", {}],
    ["admin.money.collections", {}],
    ["admin.money.refunds", {}],
    ["admin.money.upcoming", {}],
    ["admin.money.runs", {}],
    ["admin.money.payouts", {}],
    ["admin.money.holds", {}],
    ["admin.money.adjustments", {}],
    ["admin.money.commission", {}],
    ["admin.money.ledgerAccounts", {}],
    ["admin.money.sellerAccounts", {}],
    ["admin.money.journal", {}],
    ["admin.money.reconciliation", {}],
    ["admin.money.cod", {}],
    ["admin.money.tax", {}],
    ["admin.money.sellerOptions", {}],
  ];
  const ZERO = "00000000-0000-7000-8000-000000000000";
  const MANAGE: [string, unknown][] = [
    ["admin.money.createRun", { provider: "bank_file" }],
    ["admin.money.approveRun", { id: ZERO, reason: "Weekly run" }],
    ["admin.money.sendRun", { id: ZERO }],
    ["admin.money.cancelRun", { id: ZERO, reason: "Not needed" }],
    ["admin.money.bankFile", { id: ZERO }],
    ["admin.money.recordUtr", { payoutId: ZERO, utr: "UTR123456" }],
    ["admin.money.failPayout", { payoutId: ZERO, reason: "Bank returned it" }],
    ["admin.money.retryPayout", { payoutId: ZERO }],
    ["admin.money.releasePayout", { payoutId: ZERO, reason: "Wrong account" }],
    ["admin.money.createHold", { sellerId: ZERO, reason: "Fraud check" }],
    ["admin.money.releaseHold", { id: ZERO, note: "Checked" }],
    [
      "admin.money.requestAdjustment",
      { idempotencyKey: randomUUID(), sellerId: ZERO, direction: "credit", amountPaise: 10_000, reason: "Goodwill" },
    ],
    ["admin.money.reverseAdjustment", { idempotencyKey: randomUUID(), entryId: ZERO, reason: "Typo" }],
    ["admin.money.resolveReconciliation", { id: ZERO, status: "resolved", note: "Matched" }],
    ["admin.money.recordCodDeposit", { riderId: ZERO, collectionIds: [ZERO], countedPaise: 100 }],
  ];

  it.each(VIEW)(
    "%s: finance, admin and owner may look; support and catalogue may not",
    async (path, input) => {
      for (const [who, token] of [
        ["finance", finance.token],
        ["admin", admin.token],
        ["owner", owner],
      ] as const) {
        const r = await rpc(path, input, token);
        expect(r.status, `${who} → ${path}: ${r.message}`).toBe(200);
      }
      for (const [who, token] of [
        ["support", support.token],
        ["catalog", catalog.token],
      ] as const) {
        const r = await rpc(path, input, token);
        expect({ who, code: r.code }).toEqual({ who, code: "FORBIDDEN" });
      }
    },
  );

  it.each(MANAGE)("%s: only finance and the owner may act", async (path, input) => {
    for (const [who, token] of [
      ["admin", admin.token],
      ["support", support.token],
      ["catalog", catalog.token],
    ] as const) {
      const r = await rpc(path, input, token);
      expect({ who, code: r.code }).toEqual({ who, code: "FORBIDDEN" });
    }
    for (const [who, token] of [
      ["finance", finance.token],
      ["owner", owner],
    ] as const) {
      const r = await rpc(path, input, token);
      // Allowed through the permission check (it may still refuse the made-up ids).
      expect({ who, forbidden: r.code === "FORBIDDEN" }, `${who} → ${path}: ${r.message}`).toEqual({
        who,
        forbidden: false,
      });
    }
    await closeOpenRuns(finance.token);
  });

  it("a customer can't open money at all", async () => {
    const c = await newCustomer();
    expectError(await rpc("admin.money.overview", {}, c.token), "FORBIDDEN");
  });

  it("validates input: adjustments need a reason and a sane amount", async () => {
    expectError(
      await rpc(
        "admin.money.requestAdjustment",
        { idempotencyKey: randomUUID(), sellerId: a.sellerId, direction: "credit", amountPaise: 10_000, reason: "x" },
        finance.token,
      ),
      "BAD_REQUEST",
    );
    expectError(
      await rpc(
        "admin.money.requestAdjustment",
        { idempotencyKey: randomUUID(), sellerId: a.sellerId, direction: "credit", amountPaise: 50, reason: "Too small" },
        finance.token,
      ),
      "BAD_REQUEST",
    );
    expectError(
      await rpc(
        "admin.money.requestAdjustment",
        { idempotencyKey: randomUUID(), sellerId: a.sellerId, direction: "up", amountPaise: 10_000, reason: "Bad way" },
        finance.token,
      ),
      "BAD_REQUEST",
    );
    expectError(
      await rpc("admin.money.recordUtr", { payoutId: a.sellerId, utr: "12 34" }, finance.token),
      "BAD_REQUEST",
    );
  });
});

// --------------------------------------------------------------------------------------------------------------------
describe("upcoming payouts and the payout run", () => {
  // A failed test must not leave a lowered limit or an open run behind for the next one.
  afterEach(async () => {
    await setLimits({ payoutRunLimitPaise: 5_000_000 });
    await closeOpenRuns(finance.token);
  });

  it("counts only delivered orders past their return window, and agrees with the seller's own numbers", async () => {
    const before = await ok<{ items: UpcomingSellerRow[] }>(
      "admin.money.upcoming",
      {},
      finance.token,
    );
    const was = before.items.find((r) => r.sellerId === a.sellerId);
    const due = await deliveredOrder(a);
    const later = await deliveredOrder(a, { inWindow: true });
    const after = await ok<{ items: UpcomingSellerRow[] }>(
      "admin.money.upcoming",
      {},
      finance.token,
    );
    const row = after.items.find((r) => r.sellerId === a.sellerId)!;
    expect(row.eligiblePaise - (was?.eligiblePaise ?? 0)).toBe(due.netPaise);
    expect(row.inWindowPaise - (was?.inWindowPaise ?? 0)).toBe(later.netPaise);
    // The seller panel and the admin show the same "owed now".
    expect(row.owedNowPaise).toBe((await sellerMoney(db, a.sellerId)).owedNowPaise);
    // Drill-down: every order with its state.
    const detail = await ok<{
      orders: { sellerOrderId: string; state: string; netPaise: number }[];
    }>("admin.money.sellerUpcoming", { sellerId: a.sellerId }, admin.token);
    expect(detail.orders.find((o) => o.sellerOrderId === due.sellerOrderId)?.state).toBe(
      "eligible",
    );
    expect(detail.orders.find((o) => o.sellerOrderId === later.sellerOrderId)?.state).toBe(
      "return_window",
    );
  });

  it("run total = every eligible payable minus holds; a small run is approved by one person and paid in test mode", async () => {
    await deliveredOrder(a);
    const heldOrder = await deliveredOrder(b);
    const hold = await ok<{ id: string; amountPaise: number }>(
      "admin.money.createHold",
      {
        sellerId: b.sellerId,
        sellerOrderId: heldOrder.sellerOrderId,
        reason: "Customer complaint being checked",
      },
      finance.token,
    );
    expect(hold.amountPaise).toBe(heldOrder.netPaise);
    // Duplicate hold refused.
    expectError(
      await rpc(
        "admin.money.createHold",
        { sellerId: b.sellerId, sellerOrderId: heldOrder.sellerOrderId, reason: "Again" },
        finance.token,
      ),
      "CONFLICT",
    );

    const up = await ok<{ items: UpcomingSellerRow[]; totals: { eligiblePaise: number } }>(
      "admin.money.upcoming",
      { show: "payable" },
      finance.token,
    );
    const expected = up.items.filter((r) => r.payable).reduce((t, r) => t + r.eligiblePaise, 0);
    expect(up.totals.eligiblePaise).toBe(expected);
    const payBefore = await payable(a.sellerId);
    const aRow = up.items.find((r) => r.sellerId === a.sellerId)!;

    const run = await ok<PayoutRunRow>(
      "admin.money.createRun",
      { provider: "simulator", note: "Test run" },
      finance.token,
    );
    expect(run.status).toBe("draft");
    expect(run.totalPaise).toBe(expected);
    // One open run at a time.
    expectError(
      await rpc("admin.money.createRun", { provider: "simulator" }, finance.token),
      "CONFLICT",
    );
    // The held order is not in it.
    const detail = await ok<PayoutRunDetail>("admin.money.run", { id: run.id }, admin.token);
    const items = await q<{ seller_order_id: string }>(
      `select pi.seller_order_id from payout_items pi join payouts p on p.id = pi.payout_id where p.run_id = $1`,
      [run.id],
    );
    expect(items.map((i) => i.seller_order_id)).not.toContain(heldOrder.sellerOrderId);
    expect(detail.payouts.reduce((t, p) => t + p.netPaise, 0)).toBe(run.totalPaise);
    expect(detail.needsSecondApprover).toBe(run.totalPaise > 5_000_000);

    if (run.totalPaise > 5_000_000) await setLimits({ payoutRunLimitPaise: run.totalPaise });
    const res = await ok<{ status: string; sent: { paid: number } | null }>(
      "admin.money.approveRun",
      { id: run.id, reason: "Weekly payouts" },
      finance.token,
    );
    expect(res.status).toBe("completed");
    expect(res.sent?.paid).toBe(detail.payouts.length);
    await setLimits({ payoutRunLimitPaise: 5_000_000 });

    const paid = await ok<PayoutRunDetail>("admin.money.run", { id: run.id }, finance.token);
    expect(paid.payouts.every((p) => p.status === "paid" && p.utr?.startsWith("SIM"))).toBe(true);
    // Ledger: one payout entry per payout, the seller's payable down by exactly what was paid.
    const aPayout = paid.payouts.find((p) => p.sellerId === a.sellerId)!;
    expect(aPayout.netPaise).toBe(aRow.eligiblePaise);
    expect(await payable(a.sellerId)).toBe(payBefore - aPayout.netPaise);
    const entries = await q(`select 1 from journal_entries where kind = 'payout' and ref_id = $1`, [
      aPayout.id,
    ]);
    expect(entries.length).toBe(1);
    // The seller was told.
    const told = await q(
      `select 1 from notifications n join sellers s on s.owner_user_id = n.user_id where s.id = $1 and n.title like 'Payout sent%'`,
      [a.sellerId],
    );
    expect(told.length).toBeGreaterThan(0);
    // Audit trail.
    const audits = await q<{ action: string }>(
      `select action from audit_logs where entity_type = 'payout_run' and entity_id = $1 order by created_at`,
      [run.id],
    );
    expect(audits.map((x) => x.action)).toEqual(
      expect.arrayContaining([
        "money.payout_run.create",
        "money.payout_run.approve",
        "money.payout_run.send",
      ]),
    );
    expect(await ledgerIsBalanced(db)).toBe(true);
    // Paid orders never come back.
    const again = await ok<{ items: UpcomingSellerRow[] }>(
      "admin.money.upcoming",
      {},
      finance.token,
    );
    expect(again.items.find((r) => r.sellerId === a.sellerId)?.eligiblePaise ?? 0).toBe(0);

    // Released hold: the order is payable again.
    await ok("admin.money.releaseHold", { id: hold.id, note: "Complaint closed" }, finance.token);
    const afterRelease = await ok<{ items: UpcomingSellerRow[] }>(
      "admin.money.upcoming",
      {},
      finance.token,
    );
    expect(
      afterRelease.items.find((r) => r.sellerId === b.sellerId)!.eligiblePaise,
    ).toBeGreaterThanOrEqual(heldOrder.netPaise);
    expectError(
      await rpc("admin.money.releaseHold", { id: hold.id, note: "Twice" }, finance.token),
      "CONFLICT",
    );
  });

  it("above the limit a second person approves; the requester can't, and an admin can't", async () => {
    await deliveredOrder(a);
    await setLimits({ payoutRunLimitPaise: 100 });
    const run = await ok<PayoutRunRow>(
      "admin.money.createRun",
      { provider: "simulator" },
      finance.token,
    );
    const res = await ok<{ status: string; approvalId: string }>(
      "admin.money.approveRun",
      { id: run.id, reason: "Weekly payouts" },
      finance.token,
    );
    expect(res.status).toBe("pending_approval");
    // Not sendable yet.
    expectError(await rpc("admin.money.sendRun", { id: run.id }, finance.token), "CONFLICT");
    // The requester can't approve their own request.
    const own = await rpc(
      "admin.approvals.decide",
      { id: res.approvalId, decision: "approve", note: "Looks right" },
      finance.token,
    );
    expectError(own, "FORBIDDEN");
    // An admin may decide other approvals but not a payout run (money.manage).
    const adm = await rpc(
      "admin.approvals.decide",
      { id: res.approvalId, decision: "approve", note: "Looks right" },
      admin.token,
    );
    expectError(adm, "FORBIDDEN");
    expect(
      (await q<{ status: string }>(`select status from payout_runs where id = $1`, [run.id]))[0]!
        .status,
    ).toBe("pending_approval");
    // A second finance person approves; the worker (or Send now) sends it.
    await ok(
      "admin.approvals.decide",
      { id: res.approvalId, decision: "approve", note: "Checked the list" },
      finance2.token,
    );
    expect(
      (
        await q<{ status: string; approved_by: string }>(
          `select status, approved_by from payout_runs where id = $1`,
          [run.id],
        )
      )[0],
    ).toEqual({
      status: "approved",
      approved_by: finance2.id,
    });
    const sent = await ok<{ paid: number }>("admin.money.sendRun", { id: run.id }, finance.token);
    expect(sent.paid).toBeGreaterThan(0);
    await setLimits({ payoutRunLimitPaise: 5_000_000 });
    expect(await ledgerIsBalanced(db)).toBe(true);
  });

  it("a hold on a seller in a run waiting for approval takes them out and withdraws the request", async () => {
    await deliveredOrder(a);
    await deliveredOrder(b);
    await setLimits({ payoutRunLimitPaise: 100 });
    const run = await ok<PayoutRunRow>(
      "admin.money.createRun",
      { provider: "simulator" },
      finance.token,
    );
    const before = await ok<PayoutRunDetail>("admin.money.run", { id: run.id }, finance.token);
    expect(before.payouts.some((p) => p.sellerId === b.sellerId)).toBe(true);
    const res = await ok<{ approvalId: string }>(
      "admin.money.approveRun",
      { id: run.id, reason: "Weekly" },
      finance.token,
    );
    const hold = await ok<{ id: string }>(
      "admin.money.createHold",
      { sellerId: b.sellerId, reason: "Bank details being checked" },
      finance.token,
    );
    const after = await ok<PayoutRunDetail>("admin.money.run", { id: run.id }, finance.token);
    expect(after.status).toBe("draft");
    expect(after.payouts.some((p) => p.sellerId === b.sellerId)).toBe(false);
    expect(after.totalPaise).toBe(after.payouts.reduce((t, p) => t + p.netPaise, 0));
    expect(
      (
        await q<{ status: string }>(`select status from approval_requests where id = $1`, [
          res.approvalId,
        ])
      )[0]!.status,
    ).toBe("cancelled");
    // The held seller is blocked in upcoming.
    const up = await ok<{ items: UpcomingSellerRow[] }>("admin.money.upcoming", {}, finance.token);
    expect(up.items.find((r) => r.sellerId === b.sellerId)!.blockers).toContain("seller_hold");
    await ok("admin.money.cancelRun", { id: run.id, reason: "Redo next week" }, finance.token);
    const orders = await q(
      `select 1 from seller_orders where payout_id in (select id from payouts where run_id = $1)`,
      [run.id],
    );
    expect(orders.length).toBe(0);
    await ok("admin.money.releaseHold", { id: hold.id, note: "Bank details fine" }, finance.token);
    await setLimits({ payoutRunLimitPaise: 5_000_000 });
  });

  it("bank file: the run waits for each bank reference; a reference is used once", async () => {
    await deliveredOrder(a);
    const run = await ok<PayoutRunRow>(
      "admin.money.createRun",
      { provider: "bank_file" },
      finance.token,
    );
    expectError(await rpc("admin.money.bankFile", { id: run.id }, finance.token), "CONFLICT");
    const res = await ok<{ status: string }>(
      "admin.money.approveRun",
      { id: run.id, reason: "Weekly" },
      finance.token,
    );
    expect(res.status).toBe("processing");
    const file = await ok<{ fileName: string; csv: string }>(
      "admin.money.bankFile",
      { id: run.id },
      finance.token,
    );
    expect(file.fileName).toMatch(/^neikart-pr-\d{6}-\d{2}-bank-file\.csv$/);
    const lines = file.csv.trim().split("\r\n");
    expect(lines[0]).toContain("Amount (INR)");
    expect(lines.length - 1).toBe(run.payoutCount);
    // Never a full account number in the file.
    expect(file.csv).not.toMatch(/\d{9,}/);
    // Even a payout id that ends in twelve digits gives a line reference without a long digit run.
    expect(bankFileRef("01a2adcb-0000-7000-8000-123456789012")).toBe("BF-123456-789012");
    const detail = await ok<PayoutRunDetail>("admin.money.run", { id: run.id }, finance.token);
    const [first, second] = detail.payouts;
    const paid = await ok<PayoutRow>(
      "admin.money.recordUtr",
      { payoutId: first!.id, utr: `HDFC${Date.now()}`.slice(0, 20) },
      finance.token,
    );
    expect(paid.status).toBe("paid");
    expectError(
      await rpc(
        "admin.money.recordUtr",
        { payoutId: first!.id, utr: "SBIN00000001" },
        finance.token,
      ),
      "CONFLICT",
    );
    if (second)
      expectError(
        await rpc("admin.money.recordUtr", { payoutId: second.id, utr: paid.utr! }, finance.token),
        "CONFLICT",
      );
    // A returned payment: failed, then released back to upcoming.
    if (second) {
      await ok(
        "admin.money.failPayout",
        { payoutId: second.id, reason: "Account closed" },
        finance.token,
      );
      await ok(
        "admin.money.releasePayout",
        { payoutId: second.id, reason: "Pay next week" },
        finance.token,
      );
      const back = await q(`select 1 from payout_items where payout_id = $1`, [second.id]);
      expect(back.length).toBe(0);
    }
    for (const p of detail.payouts.slice(2))
      await ok(
        "admin.money.recordUtr",
        { payoutId: p.id, utr: `UTR${p.id.replaceAll("-", "").slice(0, 16)}` },
        finance.token,
      );
    const done = await ok<PayoutRunDetail>("admin.money.run", { id: run.id }, finance.token);
    expect(["completed"]).toContain(done.status);
    const one = await ok<PayoutDetail>("admin.money.payout", { id: first!.id }, admin.token);
    expect(one.items.length).toBe(first!.orderCount);
    expect(one.items.reduce((t, i) => t + i.netPaise, 0) + one.adjustmentsPaise).toBe(one.netPaise);
    expect(await ledgerIsBalanced(db)).toBe(true);
  });

  it("a suspended seller is not paid", async () => {
    await deliveredOrder(b);
    await q(`update sellers set status = 'suspended' where id = $1`, [b.sellerId]);
    try {
      const up = await ok<{ items: UpcomingSellerRow[] }>(
        "admin.money.upcoming",
        {},
        finance.token,
      );
      const row = up.items.find((r) => r.sellerId === b.sellerId)!;
      expect(row.payable).toBe(false);
      expect(row.blockers).toContain("suspended");
    } finally {
      await q(`update sellers set status = 'active' where id = $1`, [b.sellerId]);
    }
  });
});

// --------------------------------------------------------------------------------------------------------------------
describe("manual adjustments", () => {
  it("a double click or a retry with the same key asks once; the same key with other details is refused", async () => {
    const key = randomUUID();
    const body = { idempotencyKey: key, sellerId: a.sellerId, direction: "debit", amountPaise: 1_234, reason: "Double click check" };
    const one = await ok<{ status: string; approvalId: string }>("admin.money.requestAdjustment", body, finance.token);
    const two = await ok<{ status: string; approvalId: string }>("admin.money.requestAdjustment", body, finance.token);
    expect(two).toEqual(one);
    const [n] = await q<{ n: number }>(
      `select count(*)::int as n from approval_requests where kind = 'ledger_adjustment' and reason = 'Double click check'`,
    );
    expect(n!.n).toBe(1);
    expectError(
      await rpc("admin.money.requestAdjustment", { ...body, amountPaise: 9_999 }, finance.token),
      "CONFLICT",
    );
    expectError(await rpc("admin.money.requestAdjustment", { ...body, idempotencyKey: undefined }, finance.token), "BAD_REQUEST");
    await ok("admin.approvals.decide", { id: one.approvalId, decision: "reject", note: "Test only" }, owner);
  });

  it("always need a second person; post a balanced entry; reverse with a reversing entry, never a delete", async () => {
    const before = await payable(a.sellerId);
    const req = await ok<{ status: string; approvalId: string }>(
      "admin.money.requestAdjustment",
      {
        idempotencyKey: randomUUID(),
        sellerId: a.sellerId,
        direction: "credit",
        amountPaise: 25_000,
        reason: "Packaging refund agreed on call",
      },
      finance.token,
    );
    expect(req.status).toBe("pending_approval");
    const list = await ok<{ pending: { approvalId: string }[] }>(
      "admin.money.adjustments",
      { sellerId: a.sellerId },
      admin.token,
    );
    expect(list.pending.map((p) => p.approvalId)).toContain(req.approvalId);
    expectError(
      await rpc(
        "admin.approvals.decide",
        { id: req.approvalId, decision: "approve", note: "ok fine" },
        finance.token,
      ),
      "FORBIDDEN",
    );
    await ok(
      "admin.approvals.decide",
      { id: req.approvalId, decision: "approve", note: "Agreed with the seller" },
      owner,
    );
    expect(await payable(a.sellerId)).toBe(before + 25_000);
    const adj = await ok<{ items: AdjustmentRow[] }>(
      "admin.money.adjustments",
      { sellerId: a.sellerId },
      finance.token,
    );
    const entry = adj.items.find((x) => x.reason === "Packaging refund agreed on call")!;
    expect(entry).toMatchObject({
      direction: "credit",
      amountPaise: 25_000,
      reversedByEntryId: null,
    });
    expect(entry.approvedBy).toBeTruthy();
    // It shows in what the next run pays.
    const up = await ok<{ items: UpcomingSellerRow[] }>("admin.money.upcoming", {}, finance.token);
    expect(
      up.items.find((r) => r.sellerId === a.sellerId)!.adjustmentsPaise,
    ).toBeGreaterThanOrEqual(25_000);

    const rev = await ok<{ status: string; approvalId: string }>(
      "admin.money.reverseAdjustment",
      { idempotencyKey: randomUUID(), entryId: entry.entryId, reason: "Wrong shop" },
      finance.token,
    );
    expect(rev.status).toBe("pending_approval");
    expectError(
      await rpc(
        "admin.money.reverseAdjustment",
        { idempotencyKey: randomUUID(), entryId: entry.entryId, reason: "Wrong shop again" },
        finance.token,
      ),
      "CONFLICT",
    );
    await ok(
      "admin.approvals.decide",
      { id: rev.approvalId, decision: "approve", note: "Yes, wrong shop" },
      finance2.token,
    );
    expect(await payable(a.sellerId)).toBe(before);
    const after = await ok<{ items: AdjustmentRow[] }>(
      "admin.money.adjustments",
      { sellerId: a.sellerId },
      finance.token,
    );
    const orig = after.items.find((x) => x.entryId === entry.entryId)!;
    expect(orig.reversedByEntryId).toBeTruthy();
    expect(after.items.find((x) => x.reversesEntryId === entry.entryId)?.direction).toBe("debit");
    // The original entry is still there.
    expect((await q(`select 1 from journal_entries where id = $1`, [entry.entryId])).length).toBe(
      1,
    );
    expectError(
      await rpc(
        "admin.money.reverseAdjustment",
        { idempotencyKey: randomUUID(), entryId: entry.entryId, reason: "Third time" },
        finance.token,
      ),
      "CONFLICT",
    );
    // Only adjustments can be reversed here.
    const [sale] = await q<{ id: string }>(
      `select id from journal_entries where kind = 'capture' limit 1`,
    );
    expectError(
      await rpc(
        "admin.money.reverseAdjustment",
        { idempotencyKey: randomUUID(), entryId: sale!.id, reason: "Not allowed" },
        finance.token,
      ),
      "BAD_REQUEST",
    );
    expect(await ledgerIsBalanced(db)).toBe(true);
  });

  it("an admin can't approve an adjustment even with approvals.decide", async () => {
    const req = await ok<{ approvalId: string }>(
      "admin.money.requestAdjustment",
      {
        idempotencyKey: randomUUID(),
        sellerId: a.sellerId,
        direction: "debit",
        amountPaise: 5_000,
        reason: "Damaged stock charge",
      },
      finance.token,
    );
    expectError(
      await rpc(
        "admin.approvals.decide",
        { id: req.approvalId, decision: "approve", note: "Fine by me" },
        admin.token,
      ),
      "FORBIDDEN",
    );
    await ok(
      "admin.approvals.decide",
      { id: req.approvalId, decision: "reject", note: "Not agreed with seller" },
      finance2.token,
    );
  });
});

// --------------------------------------------------------------------------------------------------------------------
describe("COD cash hand-in", () => {
  it("moves cash from riders to the platform; a shortfall is booked and listed for follow-up", async () => {
    const riderToken = await signIn(RIDER_PHONE);
    void riderToken;
    const [rider] = await q<{ id: string }>(`select id from users where phone_number = $1`, [
      RIDER_PHONE,
    ]);
    const ids: string[] = [];
    let expected = 0;
    for (let i = 0; i < 2; i++) {
      const v = await inStock(a);
      const c = await newCustomer();
      const o = await place(c, [{ variantId: v.id, qty: 1 }], "cod");
      const so = o.sellerOrderIds[0]!;
      await q(
        `update inventory i set on_hand = i.on_hand - oi.qty, reserved = i.reserved - oi.qty from order_items oi where oi.seller_order_id = $1 and i.variant_id = oi.variant_id`,
        [so],
      );
      await q(`update seller_orders set status = 'delivered', delivered_at = now() where id = $1`, [
        so,
      ]);
      const [col] = await q<{ id: string; amount_paise: string }>(
        `insert into cod_collections (seller_order_id, rider_user_id, amount_paise) select id, $2, cod_amount_paise from seller_orders where id = $1 returning id, amount_paise`,
        [so, rider!.id],
      );
      await db.transaction((tx) => journalForOrder(tx, o.orderId, "cod_collect", so));
      ids.push(col!.id);
      expected += Number(col!.amount_paise);
    }
    const pending = await ok<{ id: string }[]>(
      "admin.money.codPending",
      { riderId: rider!.id },
      admin.token,
    );
    expect(pending.map((p) => p.id)).toEqual(expect.arrayContaining(ids));
    const dep = await ok<{ ref: string; differencePaise: number; expectedPaise: number }>(
      "admin.money.recordCodDeposit",
      {
        riderId: rider!.id,
        collectionIds: ids,
        countedPaise: expected - 1_000,
        note: "Short by ten rupees",
      },
      finance.token,
    );
    expect(dep).toMatchObject({ expectedPaise: expected, differencePaise: -1_000 });
    expect(dep.ref).toMatch(/^D-[0-9A-F]{8}$/);
    // Can't hand the same cash in twice.
    expectError(
      await rpc(
        "admin.money.recordCodDeposit",
        { riderId: rider!.id, collectionIds: ids, countedPaise: expected },
        finance.token,
      ),
      "CONFLICT",
    );
    const recon = await ok<{ items: ReconciliationRow[] }>(
      "admin.money.reconciliation",
      { status: "open", source: "cod" },
      finance.token,
    );
    const item = recon.items.find((r) => r.providerRef === dep.ref)!;
    expect(item).toMatchObject({
      kind: "cod_difference",
      expectedPaise: expected,
      actualPaise: expected - 1_000,
    });
    const resolved = await ok<ReconciliationRow>(
      "admin.money.resolveReconciliation",
      { id: item.id, status: "resolved", note: "Rider paid it back" },
      finance.token,
    );
    expect(resolved).toMatchObject({ status: "resolved", resolutionNote: "Rider paid it back" });
    expectError(
      await rpc(
        "admin.money.resolveReconciliation",
        { id: item.id, status: "ignored", note: "Again" },
        finance.token,
      ),
      "CONFLICT",
    );
    const report = await ok<{ deposits: { ref: string; differencePaise: number }[] }>(
      "admin.money.cod",
      {},
      admin.token,
    );
    expect(report.deposits.find((d) => d.ref === dep.ref)?.differencePaise).toBe(-1_000);
    expect(await ledgerIsBalanced(db)).toBe(true);
  });
});

// --------------------------------------------------------------------------------------------------------------------
describe("reconciliation with recorded Cashfree payloads", () => {
  const ours: OurPayment[] = [
    {
      id: "p1",
      orderId: "o1",
      orderNo: "NK-1",
      providerOrderId: "NK1_ord",
      providerPaymentId: "5114910001",
      amountPaise: 49_900,
      status: "captured",
      capturedAt: null,
    },
    {
      id: "p2",
      orderId: "o2",
      orderNo: "NK-2",
      providerOrderId: "NK2_ord",
      providerPaymentId: null,
      amountPaise: 12_000,
      status: "created",
      capturedAt: null,
    },
    {
      id: "p3",
      orderId: "o3",
      orderNo: "NK-3",
      providerOrderId: "NK3_ord",
      providerPaymentId: "5114910003",
      amountPaise: 30_000,
      status: "captured",
      capturedAt: null,
    },
    {
      id: "p4",
      orderId: "o4",
      orderNo: "NK-4",
      providerOrderId: "NK4_ord",
      providerPaymentId: "5114910004",
      amountPaise: 20_000,
      status: "captured",
      capturedAt: null,
    },
  ];
  const refunds: OurRefund[] = [
    {
      id: "r1",
      providerRefundId: "rf_9001",
      orderId: "o1",
      amountPaise: 10_000,
      status: "processed",
    },
    { id: "r2", providerRefundId: "9002", orderId: "o3", amountPaise: 5_000, status: "processed" },
  ];
  const events = () =>
    (fixture("events.json") as { id: string; payload: unknown }[]).flatMap((e) =>
      eventsFromWebhook(e.payload, e.id),
    );

  it("finds each kind of difference, once, whatever order the webhooks arrived in", () => {
    const diffs = compareWithProvider({ events: events(), payments: ours, refunds, live: false });
    const kinds = diffs.map((d) => `${d.kind}:${d.providerRef}`).sort();
    expect(kinds).toEqual(
      [
        "amount_mismatch:5114910003", // Cashfree took ₹310, the order was ₹300
        "duplicate:NK4_ord", // paid twice
        "missing_in_system:5114910002", // paid at Cashfree, still "created" here
        "refund_without_record:7001", // a refund we never made
        "settlement_mismatch:880001", // bank got less than payments − charges
        "status_mismatch:9002", // our refund says sent, Cashfree cancelled it
      ].sort(),
    );
    // Reversed arrival order and every event twice: same answer.
    const shuffled = [...events()].reverse().flatMap((e) => [e, e]);
    const again = compareWithProvider({ events: shuffled, payments: ours, refunds, live: false });
    expect(again.map((d) => `${d.kind}:${d.providerRef}`).sort()).toEqual(kinds);
  });

  it("a failure that arrives after the success doesn't undo the success (latest by Cashfree's time, not arrival)", () => {
    const base = events().filter((e) => e.type === "payment" && e.paymentId === "5114910001");
    expect(base.length).toBeGreaterThan(1);
    const diffs = compareWithProvider({
      events: base,
      payments: ours.slice(0, 1),
      refunds: [],
      live: false,
    });
    expect(diffs).toEqual([]);
  });

  it("stores differences, keeps staff decisions, and closes ones that went away", async () => {
    // Our side: a Cashfree payment still "created" for an order that Cashfree says was paid.
    const c = await newCustomer();
    const o = await place(c, [{ variantId: (await inStock(a)).id, qty: 1 }], "online");
    const providerOrderId = `rec_${o.orderNo}`;
    await q(
      `update payments set provider = 'cashfree', provider_order_id = $2 where order_id = $1`,
      [o.orderId, providerOrderId],
    );
    const [pay] = await q<{ amount_paise: string }>(
      `select amount_paise from payments where order_id = $1`,
      [o.orderId],
    );
    const payload = {
      type: "PAYMENT_SUCCESS_WEBHOOK",
      event_time: new Date().toISOString(),
      data: {
        order: { order_id: providerOrderId },
        payment: {
          cf_payment_id: 7_770_001,
          payment_status: "SUCCESS",
          payment_amount: Number(pay!.amount_paise) / 100,
        },
      },
    };
    await q(
      `insert into payment_webhook_events (provider, provider_event_id, event_type, payload, signature_ok, processed_at) values ('cashfree', $1, 'PAYMENT_SUCCESS_WEBHOOK', $2::jsonb, true, now())`,
      [`test:${providerOrderId}`, JSON.stringify(payload)],
    );
    const first = await ok<{ found: number }>("admin.money.runReconciliation", {}, finance.token);
    expect(first.found).toBeGreaterThanOrEqual(1);
    const list = await ok<{ items: ReconciliationRow[]; mode: string; lastRunAt: string }>(
      "admin.money.reconciliation",
      { status: "open", source: "cashfree_pg" },
      admin.token,
    );
    expect(list.mode).toBe("recorded");
    expect(list.lastRunAt).toBeTruthy();
    const item = list.items.find((i) => i.providerRef === "7770001")!;
    expect(item).toMatchObject({ kind: "missing_in_system", orderId: o.orderId });
    // Running again doesn't duplicate it.
    await runReconciliation(db);
    expect(
      (await q(`select 1 from reconciliation_items where provider_ref = '7770001'`)).length,
    ).toBe(1);
    // Ignored by staff: stays ignored on the next run.
    await ok(
      "admin.money.resolveReconciliation",
      { id: item.id, status: "ignored", note: "Test payment in sandbox" },
      finance.token,
    );
    await runReconciliation(db);
    expect(
      (
        await q<{ status: string }>(`select status from reconciliation_items where id = $1`, [
          item.id,
        ])
      )[0]!.status,
    ).toBe("ignored");
    const audit = await q(
      `select 1 from audit_logs where entity_type = 'reconciliation_item' and entity_id = $1`,
      [item.id],
    );
    expect(audit.length).toBe(1);
    await q(`delete from payment_webhook_events where provider_event_id = $1`, [
      `test:${providerOrderId}`,
    ]);
  });
});

// --------------------------------------------------------------------------------------------------------------------
describe("reports agree with the ledger", () => {
  it("commission earned totals equal the commission account's credits for the period", async () => {
    for (const by of ["day", "seller", "category", "order"] as const) {
      const r = await ok<{
        rows: { commissionPaise: number }[];
        totals: { commissionPaise: number };
        ledger: { periodPaise: number };
        total: number;
      }>("admin.money.commission", { by, pageSize: 100 }, finance.token);
      expect(r.totals.commissionPaise, by).toBe(r.ledger.periodPaise);
      if (r.total <= 100)
        expect(
          r.rows.reduce((t, x) => t + x.commissionPaise, 0),
          by,
        ).toBe(r.totals.commissionPaise);
    }
  });

  it("ledger accounts: debits equal credits and the books are balanced", async () => {
    const r = await ok<{
      debitsPaise: number;
      creditsPaise: number;
      balanced: boolean;
      accounts: { code: string }[];
    }>("admin.money.ledgerAccounts", {}, admin.token);
    expect(r.debitsPaise).toBe(r.creditsPaise);
    expect(r.balanced).toBe(true);
    expect(r.accounts.map((x) => x.code)).toEqual(
      expect.arrayContaining([
        "platform_cash",
        "gateway_clearing",
        "cod_receivable",
        "seller_payable",
        "commission_revenue",
        "gst_output",
        "tcs_payable",
        "tds_payable",
      ]),
    );
    const j = await ok<{
      items: { amountPaise: number; lines: { debitPaise: number; creditPaise: number }[] }[];
    }>("admin.money.journal", { account: "seller_payable" }, admin.token);
    for (const e of j.items)
      expect(e.lines.reduce((t, l) => t + l.debitPaise - l.creditPaise, 0)).toBe(0);
    const one = await ok<{ id: string; idempotencyKey: string }>(
      "admin.money.journalEntry",
      { id: (j.items[0] as unknown as { id: string }).id },
      admin.token,
    );
    expect(one.idempotencyKey).toBeTruthy();
  });

  it("tax report: TCS and TDS per seller add up to the month's ledger lines; commission invoices are numbered stably", async () => {
    const r = await ok<{
      month: string;
      tcs: { tcsPaise: number }[];
      totals: { tcsPaise: number };
      commissionInvoices: { invoiceNo: string }[];
    }>("admin.money.tax", {}, finance.token);
    expect(r.tcs.reduce((t, x) => t + x.tcsPaise, 0)).toBe(r.totals.tcsPaise);
    for (const inv of r.commissionInvoices) expect(inv.invoiceNo.length).toBeLessThanOrEqual(16);
    const again = await ok<{ commissionInvoices: { invoiceNo: string }[] }>(
      "admin.money.tax",
      { month: r.month },
      finance.token,
    );
    expect(again.commissionInvoices.map((x) => x.invoiceNo)).toEqual(
      r.commissionInvoices.map((x) => x.invoiceNo),
    );
    expectError(await rpc("admin.money.tax", { month: "2026-13" }, finance.token), "BAD_REQUEST");
  });

  it("overview figures are consistent", async () => {
    const o = await ok<MoneyOverview>("admin.money.overview", {}, admin.token);
    expect(o.ledgerBalanced).toBe(true);
    expect(o.trend.length).toBe(14);
    expect(o.payoutRunLimitPaise).toBe(5_000_000);
    expect(o.providers).toMatchObject({ payouts: false, testMode: true });
  });

  it("money exports are registered for finance", async () => {
    const kinds = await ok<{ kind: string }[]>("admin.exports.kinds", {}, finance.token);
    expect(kinds.map((k) => k.kind)).toEqual(
      expect.arrayContaining([
        "money_collections",
        "money_refunds",
        "money_payouts",
        "money_commission",
        "money_journal",
        "money_tcs",
        "money_tds",
        "money_commission_invoices",
        "money_cod",
        "money_reconciliation",
      ]),
    );
  });
});

// --------------------------------------------------------------------------------------------------------------------
describe("properties (fast-check)", () => {
  const sellerArb = fc.record({
    sellerId: fc.uuid(),
    blockers: fc.subarray([
      "seller_hold",
      "suspended",
      "no_account",
      "unverified_account",
      "new_seller",
    ] as const),
    orders: fc.array(
      fc.record({ sellerOrderId: fc.uuid(), netPaise: fc.integer({ min: 0, max: 5_000_000 }) }),
      { maxLength: 12 },
    ),
    adjustmentsPaise: fc.integer({ min: -200_000, max: 200_000 }),
  });

  it("planPayouts: total = sum of eligible payables of unblocked sellers; nothing under the minimum; each order once", () => {
    fc.assert(
      fc.property(
        fc.array(sellerArb, { maxLength: 25 }),
        fc.integer({ min: 0, max: 100_000 }),
        (sellers, min) => {
          const plan = planPayouts(sellers as PlanSeller[], min);
          const expected = sellers
            .filter((s) => s.blockers.length === 0)
            .map((s) => s.orders.reduce((t, o) => t + o.netPaise, 0) + s.adjustmentsPaise)
            .filter((amt) => amt > 0 && amt >= min)
            .reduce((t, x) => t + x, 0);
          expect(plan.totalPaise).toBe(expected);
          expect(plan.payouts.every((p) => p.netPaise >= Math.max(1, min))).toBe(true);
          expect(plan.payouts.length + plan.blocked.length).toBe(sellers.length);
          const ids = plan.payouts.flatMap((p) => p.sellerOrderIds);
          expect(new Set(ids).size).toBe(ids.length);
          // A blocked seller is never paid.
          const blocked = new Set(sellers.filter((s) => s.blockers.length).map((s) => s.sellerId));
          expect(plan.payouts.some((p) => blocked.has(p.sellerId))).toBe(false);
        },
      ),
      { numRuns: 400 },
    );
  });

  it("allocate: whole paise that always add up to the total", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -10_000_000, max: 10_000_000 }),
        fc.array(fc.integer({ min: 0, max: 1_000_000 }), { minLength: 1, maxLength: 20 }),
        (total, w) => {
          const parts = allocate(total, w);
          expect(parts.reduce((t, x) => t + x, 0)).toBe(total);
          expect(parts.every(Number.isInteger)).toBe(true);
        },
      ),
      { numRuns: 500 },
    );
  });

  it("the ledger stays balanced after every money action, in any order", async () => {
    const action = fc.oneof(
      fc.record({
        t: fc.constant("credit" as const),
        amount: fc.integer({ min: 100, max: 500_000 }),
      }),
      fc.record({
        t: fc.constant("debit" as const),
        amount: fc.integer({ min: 100, max: 50_000 }),
      }),
      fc.record({ t: fc.constant("order" as const) }),
      fc.record({ t: fc.constant("hold" as const) }),
      fc.record({ t: fc.constant("run" as const) }),
    );
    await fc.assert(
      fc.asyncProperty(fc.array(action, { minLength: 1, maxLength: 4 }), async (actions) => {
        const holds: string[] = [];
        for (const x of actions) {
          if (x.t === "credit" || x.t === "debit") {
            const r = await ok<{ approvalId: string }>(
              "admin.money.requestAdjustment",
              {
                idempotencyKey: randomUUID(),
                sellerId: b.sellerId,
                direction: x.t,
                amountPaise: x.amount,
                reason: "Property test",
              },
              finance.token,
            );
            await ok(
              "admin.approvals.decide",
              { id: r.approvalId, decision: "approve", note: "Property test" },
              finance2.token,
            );
          } else if (x.t === "order") await deliveredOrder(b);
          else if (x.t === "hold") {
            const h = await rpc<{ id: string }>(
              "admin.money.createHold",
              { sellerId: b.sellerId, reason: "Property test" },
              finance.token,
            );
            if (h.status === 200) holds.push(h.body.id);
          } else {
            const up = await ok<{ totals: { eligiblePaise: number }; items: UpcomingSellerRow[] }>(
              "admin.money.upcoming",
              {},
              finance.token,
            );
            const r = await rpc<PayoutRunRow>(
              "admin.money.createRun",
              { provider: "simulator" },
              finance.token,
            );
            if (r.status === 200) {
              // Run total = eligible payables minus holds (holds already left out of "eligible").
              expect(r.body.totalPaise).toBe(up.totals.eligiblePaise);
              expect(r.body.totalPaise).toBe(
                up.items.filter((i) => i.payable).reduce((t, i) => t + i.eligiblePaise, 0),
              );
              await setLimits({ payoutRunLimitPaise: Math.max(r.body.totalPaise, 100) });
              await ok(
                "admin.money.approveRun",
                { id: r.body.id, reason: "Property test" },
                finance.token,
              );
              await setLimits({ payoutRunLimitPaise: 5_000_000 });
            } else expect(r.code).toBe("BAD_REQUEST");
          }
          expect(await ledgerIsBalanced(db)).toBe(true);
        }
        for (const id of holds)
          await ok("admin.money.releaseHold", { id, note: "Property test done" }, finance.token);
        await closeOpenRuns(finance.token);
      }),
      { numRuns: 6 },
    );
  });
});
