/**
 * admin.money.* (phase2plan.md 4.8). Reading needs `money.view` (finance, admin, owner); anything that moves or
 * holds money needs `money.manage` (finance and the owner; an admin can only look). Every change is audited in
 * money-service.ts. Payout runs above the owner's limit and manual adjustments need a second person: the approval
 * kinds `payout_run` and `ledger_adjustment` are registered here, and their executors also insist on money.manage.
 */
import { ORPCError } from "@orpc/server";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type {
  CommissionRow,
  MoneyCollectionRow,
  MoneyHoldRow,
  MoneyRefundRow,
  MoneyTax,
  PayoutRow,
  ReconciliationRow,
  UpcomingSellerRow,
} from "@toumun/contracts";
import { getApprovalLimits, registerApprovalKind } from "../../lib/approvals";
import { cashfreeEnabled, cashfreeMode, cashfreePayoutsEnabled } from "../../lib/cashfree";
import { registerExport } from "../../lib/exports";
import { runReconciliation } from "../../lib/reconcile";
import { simulatorAllowed } from "../../lib/settlement";
import type { Db } from "../../db";
import { os, requireStaff, recentSecondStep } from "../../orpc";
import { audit, history } from "./audit";
import {
  codPending,
  codReport,
  commissionEarned,
  getPayout,
  getReconItem,
  getRun,
  journal,
  journalEntry,
  ledgerAccounts,
  ledgerIsBalanced,
  listAdjustments,
  listCollections,
  listHolds,
  listPayouts,
  listReconciliation,
  listRefunds,
  listRuns,
  monthRange,
  overviewFigures,
  payoutItems,
  payoutsOfRun,
  sellerAccounts,
  taxReport,
} from "./money-reports";
import {
  approveRun,
  bankFileCsv,
  cancelRun,
  createHold,
  createRun,
  depositRef,
  executeAdjustmentApproval,
  executeRunApproval,
  failPayout,
  getPayoutSettings,
  loadOrderMoney,
  nextPayoutDate,
  recordCodDeposit,
  recordUtr,
  releaseHold,
  releasePayout,
  requestAdjustment,
  retryPayout,
  reversalPayload,
  sendRun,
  upcomingPayouts,
  type UpcomingSeller,
} from "./money-service";

const VIEW = requireStaff("money.view");
const MANAGE = requireStaff("money.manage");

// Approval kinds -------------------------------------------------------------------------------------------------------

registerApprovalKind("payout_run", {
  label: "Payout run above the limit",
  permission: "money.manage",
  schema: z.object({ runId: z.uuid(), totalPaise: z.number().int().positive(), payoutCount: z.number().int().positive() }),
  execute: (tx, payload, ctx) => executeRunApproval(tx, payload, ctx),
});

registerApprovalKind("ledger_adjustment", {
  label: "Manual money adjustment for a seller",
  permission: "money.manage",
  schema: z.object({
    sellerId: z.uuid(),
    direction: z.enum(["credit", "debit"]),
    amountPaise: z.number().int().positive(),
    reason: z.string().min(3).max(500),
    reversesEntryId: z.uuid().nullable().optional(),
  }),
  execute: (tx, payload, ctx) => executeAdjustmentApproval(tx, payload, ctx),
});

// Helpers ----------------------------------------------------------------------------------------------------------------

const toUpcomingRow = (r: UpcomingSeller): UpcomingSellerRow => ({
  sellerId: r.state.sellerId,
  shopName: r.state.shopName,
  sellerStatus: r.state.sellerStatus,
  owedNowPaise: r.state.owedNowPaise,
  eligiblePaise: r.eligiblePaise,
  eligibleOrders: r.eligible.length,
  inWindowPaise: r.inWindowPaise,
  inWindowOrders: r.inWindowOrders,
  heldPaise: r.heldPaise,
  adjustmentsPaise: r.state.adjustmentsPaise,
  payable: r.payable,
  blockers: r.blockers,
  holdReason: r.state.holdReason,
  account: r.state.account
    ? { method: r.state.account.method, masked: r.state.account.masked, verified: r.state.account.verified, linked: r.state.account.linked }
    : null,
});

async function accountFor(db: Parameters<typeof upcomingPayouts>[0], sellerId: string) {
  const r = await db.execute<{ method: "bank" | "upi"; account_last4: string | null; ifsc: string | null; upi_id: string | null; verified_at: Date | null; ben: string | null }>(sql`
    select method, account_last4, ifsc, upi_id, verified_at, provider_fund_account_id as ben from seller_payout_accounts
    where seller_id = ${sellerId} order by is_primary desc, created_at desc limit 1`);
  const a = r.rows[0];
  if (!a) return null;
  const [name = "", host = ""] = (a.upi_id ?? "").split("@");
  return {
    method: a.method,
    masked: a.method === "upi" ? `${name.slice(0, 3)}••@${host}` : `${a.ifsc ?? ""} · ••${a.account_last4 ?? "????"}`,
    verified: Boolean(a.verified_at),
    linked: Boolean(a.ben),
  };
}

/** What each hold keeps back right now. */
async function withHoldAmounts(db: Parameters<typeof upcomingPayouts>[0], rows: Omit<MoneyHoldRow, "amountPaise">[]): Promise<MoneyHoldRow[]> {
  const active = rows.filter((h) => !h.releasedAt);
  if (!active.length) return rows.map((h) => ({ ...h, amountPaise: 0 }));
  const orderIds = active.flatMap((h) => (h.sellerOrderId ? [h.sellerOrderId] : []));
  const sellerIds = [...new Set(active.filter((h) => !h.sellerOrderId).map((h) => h.sellerId))];
  const [orders, sellers] = await Promise.all([
    orderIds.length ? loadOrderMoney(db, { sellerOrderIds: orderIds }) : Promise.resolve([]),
    Promise.all(sellerIds.map((id) => upcomingPayouts(db, { sellerId: id }))),
  ]);
  const orderNet = new Map(orders.map((o) => [o.sellerOrderId, o.netPaise]));
  const sellerNet = new Map(sellers.flatMap((s) => s.rows.map((r) => [r.state.sellerId, r.eligiblePaise + r.inWindowPaise] as const)));
  return rows.map((h) => ({
    ...h,
    amountPaise: h.releasedAt ? 0 : h.sellerOrderId ? (orderNet.get(h.sellerOrderId) ?? 0) : (sellerNet.get(h.sellerId) ?? 0),
  }));
}

// Procedures -------------------------------------------------------------------------------------------------------------

const overview = os.admin.money.overview.use(VIEW).handler(async ({ context }) => {
  const { db } = context;
  const [figures, upcoming, limits, balanced] = await Promise.all([
    overviewFigures(db),
    upcomingPayouts(db),
    getApprovalLimits(db),
    ledgerIsBalanced(db),
  ]);
  const rows = upcoming.rows;
  return {
    owedToSellersPaise: rows.reduce((t, r) => t + r.state.owedNowPaise, 0),
    eligibleNowPaise: upcoming.plan.totalPaise,
    eligibleSellers: upcoming.plan.payouts.length,
    inReturnWindowPaise: Math.max(0, rows.reduce((t, r) => t + r.inWindowPaise, 0)),
    onHoldPaise: Math.max(0, rows.reduce((t, r) => t + r.heldPaise, 0)),
    heldSellers: rows.filter((r) => r.blockers.includes("seller_hold") || r.blockers.includes("suspended")).length,
    collectedTodayPaise: figures.collectedTodayPaise,
    collected7dPaise: figures.collected7dPaise,
    collectedPrev7dPaise: figures.collectedPrev7dPaise,
    codWithRidersPaise: figures.codWithRidersPaise,
    refunds7dPaise: figures.refunds7dPaise,
    refundsAwaiting: figures.refundsAwaiting,
    commissionMonthPaise: figures.commissionMonthPaise,
    commissionPrevMonthPaise: figures.commissionPrevMonthPaise,
    openReconciliation: figures.openReconciliation,
    pendingApprovals: figures.pendingApprovals,
    nextPayoutDate: nextPayoutDate(upcoming.settings.weekday),
    payoutWeekday: upcoming.settings.weekday,
    minPayoutPaise: upcoming.settings.minPayoutPaise,
    payoutRunLimitPaise: limits.payoutRunLimitPaise,
    openRun: figures.openRun
      ? { id: figures.openRun.id, runNo: figures.openRun.runNo, status: figures.openRun.status, totalPaise: figures.openRun.totalPaise }
      : null,
    lastRun: figures.lastRun
      ? {
          id: figures.lastRun.id,
          runNo: figures.lastRun.runNo,
          status: figures.lastRun.status,
          totalPaise: figures.lastRun.totalPaise,
          completedAt: figures.lastRun.completedAt,
        }
      : null,
    ledgerBalanced: balanced,
    trend: figures.trend,
    providers: { payments: cashfreeEnabled, payouts: cashfreePayoutsEnabled, mode: cashfreeMode, testMode: simulatorAllowed() },
  };
});

const collections = os.admin.money.collections.use(VIEW).handler(async ({ input, context }) => {
  const r = await listCollections(context.db, input);
  return { items: r.items, totals: r.totals, total: r.total, page: r.page, pageSize: r.pageSize };
});

const refunds = os.admin.money.refunds.use(VIEW).handler(async ({ input, context }) => {
  const r = await listRefunds(context.db, input);
  return { items: r.items, totals: r.totals, total: r.total, page: r.page, pageSize: r.pageSize };
});

const upcoming = os.admin.money.upcoming.use(VIEW).handler(async ({ input, context }) => {
  const u = await upcomingPayouts(context.db);
  const q = input.q?.toLowerCase();
  const items = u.rows
    .filter((r) => !q || r.state.shopName.toLowerCase().includes(q))
    .filter((r) => (input.show === "payable" ? r.payable : input.show === "blocked" ? !r.payable && r.eligiblePaise > 0 : true))
    // Sellers with nothing owed and nothing coming are left out.
    .filter((r) => r.state.owedNowPaise > 0 || r.eligiblePaise !== 0 || r.inWindowPaise !== 0 || r.heldPaise !== 0)
    .sort((a, b) => Number(b.payable) - Number(a.payable) || b.eligiblePaise - a.eligiblePaise || a.state.shopName.localeCompare(b.state.shopName))
    .map(toUpcomingRow);
  return {
    items,
    totals: {
      eligiblePaise: u.plan.totalPaise,
      payableSellers: u.plan.payouts.length,
      heldPaise: u.rows.reduce((t, r) => t + r.heldPaise, 0),
      inWindowPaise: u.rows.reduce((t, r) => t + r.inWindowPaise, 0),
      owedNowPaise: u.rows.reduce((t, r) => t + r.state.owedNowPaise, 0),
    },
    cutoffAt: u.cutoff.toISOString(),
    minPayoutPaise: u.settings.minPayoutPaise,
  };
});

const sellerUpcoming = os.admin.money.sellerUpcoming.use(VIEW).handler(async ({ input, context }) => {
  const { db } = context;
  const u = await upcomingPayouts(db, { sellerId: input.sellerId });
  let row = u.rows[0];
  if (!row) {
    // A seller with no money yet: an empty picture rather than "not found".
    const s = await db.execute<{ id: string; name: string; status: string; is_platform_owned: boolean }>(sql`
      select se.id, coalesce((select name from stores where seller_id = se.id and deleted_at is null order by created_at limit 1), se.display_name) as name,
        se.status, se.is_platform_owned from sellers se where se.id = ${input.sellerId}`);
    const x = s.rows[0];
    if (!x || x.is_platform_owned) throw new ORPCError("NOT_FOUND", { message: "Seller not found." });
    row = {
      state: { sellerId: x.id, shopName: x.name, sellerStatus: x.status, approvedAt: null, owedNowPaise: 0, holdId: null, holdReason: null, account: null, adjustmentsPaise: 0 },
      orders: [],
      eligible: [],
      blockers: ["nothing_due"],
      eligiblePaise: 0,
      inWindowPaise: 0,
      inWindowOrders: 0,
      heldPaise: 0,
      payable: false,
    };
    const acct = await accountFor(db, x.id);
    if (acct) row.state.account = { ...acct, beneficiaryId: null, cooldownUntil: null };
  }
  const [settled, holds, adjustments, payouts] = await Promise.all([
    loadOrderMoney(db, { sellerId: input.sellerId, withSettled: true }),
    listHolds(db, { status: "all", sellerId: input.sellerId, page: 1, pageSize: 50 }),
    listAdjustments(db, { sellerId: input.sellerId, page: 1, pageSize: 50 }),
    listPayouts(db, { sellerId: input.sellerId, page: 1, pageSize: 20 }),
  ]);
  // Open orders first (by state), then the last 50 that were paid or are in a payout.
  const open = row.orders;
  const done = settled.filter((o) => o.payoutId).slice(0, 50);
  return {
    seller: toUpcomingRow(row),
    orders: [...open, ...done].map((o) => ({
      sellerOrderId: o.sellerOrderId,
      orderId: o.orderId,
      subOrderNo: o.subOrderNo,
      status: o.status,
      deliveredAt: o.deliveredAt,
      returnBy: o.returnBy,
      grossPaise: o.grossPaise,
      commissionPaise: o.commissionPaise,
      taxesPaise: o.taxesPaise,
      paymentFeePaise: o.paymentFeePaise,
      refundedPaise: o.refundedPaise,
      netPaise: o.netPaise,
      state: o.state,
      payoutId: o.payoutId,
      holdId: o.holdId,
      holdReason: o.holdReason,
    })),
    holds: await withHoldAmounts(db, holds.rows),
    adjustments: adjustments.items,
    payouts: payouts.items,
  };
});

const sellerOptions = os.admin.money.sellerOptions.use(VIEW).handler(async ({ input, context }) => {
  const q = input.q?.trim();
  const r = await context.db.execute<{ id: string; name: string; status: string }>(sql`
    select se.id, coalesce(st.name, se.display_name) as name, se.status from sellers se
    left join lateral (select name from stores where seller_id = se.id and deleted_at is null order by created_at limit 1) st on true
    where not se.is_platform_owned and se.status in ('active', 'suspended')
      ${q ? sql`and coalesce(st.name, se.display_name) ilike ${`%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`}` : sql``}
    order by name limit 20`);
  return r.rows;
});

const runs = os.admin.money.runs.use(VIEW).handler(({ input, context }) => listRuns(context.db, input));

const run = os.admin.money.run.use(VIEW).handler(async ({ input, context }) => {
  const { db } = context;
  const r = await getRun(db, input.id);
  if (!r) throw new ORPCError("NOT_FOUND", { message: "Payout run not found." });
  const [payouts, approval, limits, hist] = await Promise.all([
    payoutsOfRun(db, input.id),
    db.execute<{ id: string; status: string; requested_by: string; requester: string | null; decider: string | null; reason: string; expires_at: Date }>(sql`
      select ar.id, ar.status, ar.requested_by, ru.name as requester, du.name as decider, ar.reason, ar.expires_at
      from payout_runs r join approval_requests ar on ar.id = r.approval_request_id
      left join users ru on ru.id = ar.requested_by left join users du on du.id = ar.decided_by
      where r.id = ${input.id}`),
    getApprovalLimits(db),
    history(db, "payout_run", input.id),
  ]);
  const accounts = await Promise.all(payouts.map((p) => accountFor(db, p.sellerId)));
  const a = approval.rows[0];
  return {
    ...r,
    payouts: payouts.map((p, i) => ({ ...p, account: accounts[i] ?? null })),
    approval: a
      ? {
          id: a.id,
          status: a.status,
          requestedBy: a.requester,
          requestedById: a.requested_by,
          decidedBy: a.decider,
          reason: a.reason,
          expiresAt: new Date(a.expires_at).toISOString(),
        }
      : null,
    limitPaise: limits.payoutRunLimitPaise,
    needsSecondApprover: r.totalPaise > limits.payoutRunLimitPaise,
    history: hist,
  };
});

const payouts = os.admin.money.payouts.use(VIEW).handler(({ input, context }) => listPayouts(context.db, input));

const payout = os.admin.money.payout.use(VIEW).handler(async ({ input, context }) => {
  const { db } = context;
  const p = await getPayout(db, input.id);
  if (!p) throw new ORPCError("NOT_FOUND", { message: "Payout not found." });
  const [items, account, hist] = await Promise.all([payoutItems(db, input.id), accountFor(db, p.sellerId), history(db, "payout", input.id)]);
  return { ...p, account, items, history: hist };
});

const createRunProc = os.admin.money.createRun.use(MANAGE).handler(async ({ input, context }) => {
  const created = await createRun(context.db, context, input);
  const r = created ? await getRun(context.db, created.id) : null;
  if (!r) throw new ORPCError("BAD_REQUEST", { message: "Nothing to pay right now." });
  return r;
});

const approveRunProc = os.admin.money.approveRun.use(MANAGE).use(recentSecondStep).handler(async ({ input, context }) => {
  const res = await approveRun(context.db, context, input.id, input.reason);
  const sent = res.status === "approved" ? await sendRun(context.db, context, input.id) : null;
  const after = await getRun(context.db, input.id);
  return { status: after?.status ?? res.status, approvalId: res.approvalId, sent };
});

const sendRunProc = os.admin.money.sendRun.use(MANAGE).use(recentSecondStep).handler(({ input, context }) => sendRun(context.db, context, input.id));

const cancelRunProc = os.admin.money.cancelRun.use(MANAGE).handler(async ({ input, context }) => {
  await cancelRun(context.db, context, input.id, input.reason);
  return { ok: true as const };
});

const bankFile = os.admin.money.bankFile.use(MANAGE).handler(async ({ input, context }) => {
  const r = await getRun(context.db, input.id);
  if (!r) throw new ORPCError("NOT_FOUND", { message: "Payout run not found." });
  if (r.provider !== "bank_file") throw new ORPCError("BAD_REQUEST", { message: "This run doesn't pay by bank file." });
  if (r.status !== "processing" && r.status !== "failed" && r.status !== "completed")
    throw new ORPCError("CONFLICT", { message: "Approve and send the run first; the bank file lists what is being paid." });
  const file = await bankFileCsv(context.db, input.id);
  await context.db.transaction((tx) =>
    audit(tx, context, { action: "money.payout_run.bank_file", entityType: "payout_run", entityId: input.id, after: { fileName: file.fileName } }),
  );
  return file;
});

const recordUtrProc = os.admin.money.recordUtr.use(MANAGE).handler(async ({ input, context }) => {
  await recordUtr(context.db, context, input.payoutId, input.utr.toUpperCase());
  return (await getPayout(context.db, input.payoutId))!;
});

const failPayoutProc = os.admin.money.failPayout.use(MANAGE).handler(async ({ input, context }) => {
  await failPayout(context.db, context, input.payoutId, input.reason);
  return (await getPayout(context.db, input.payoutId))!;
});

const retryPayoutProc = os.admin.money.retryPayout.use(MANAGE).handler(async ({ input, context }) => {
  await retryPayout(context.db, context, input.payoutId);
  return (await getPayout(context.db, input.payoutId))!;
});

const releasePayoutProc = os.admin.money.releasePayout.use(MANAGE).handler(async ({ input, context }) => {
  await releasePayout(context.db, context, input.payoutId, input.reason);
  return { ok: true as const };
});

const holds = os.admin.money.holds.use(VIEW).handler(async ({ input, context }) => {
  const r = await listHolds(context.db, input);
  return { items: await withHoldAmounts(context.db, r.rows), total: r.total, page: input.page, pageSize: input.pageSize };
});

const holdById = async (db: Db, id: string) => {
  const r = await db.execute<{ status: string }>(sql`select case when released_at is null then 'active' else 'released' end as status from payout_holds where id = ${id}`);
  const all = await listHolds(db, { status: r.rows[0]?.status === "released" ? "released" : "active", page: 1, pageSize: 100 });
  const row = all.rows.find((h) => h.id === id);
  if (!row) throw new ORPCError("NOT_FOUND", { message: "Hold not found." });
  return (await withHoldAmounts(db, [row]))[0]!;
};

const createHoldProc = os.admin.money.createHold.use(MANAGE).handler(async ({ input, context }) => {
  const id = await createHold(context.db, context, input);
  return holdById(context.db, id);
});

const releaseHoldProc = os.admin.money.releaseHold.use(MANAGE).handler(async ({ input, context }) => {
  await releaseHold(context.db, context, input.id, input.note);
  return holdById(context.db, input.id);
});

const adjustments = os.admin.money.adjustments.use(VIEW).handler(({ input, context }) => listAdjustments(context.db, input));

const requestAdjustmentProc = os.admin.money.requestAdjustment.use(MANAGE).handler(({ input, context }) =>
  requestAdjustment(
    context.db,
    context,
    { sellerId: input.sellerId, direction: input.direction, amountPaise: input.amountPaise, reason: input.reason, reversesEntryId: null },
    input.idempotencyKey,
  ),
);

const reverseAdjustmentProc = os.admin.money.reverseAdjustment.use(MANAGE).handler(async ({ input, context }) => {
  const payload = await reversalPayload(context.db, input.entryId, input.reason);
  return requestAdjustment(context.db, context, payload, input.idempotencyKey);
});

const commission = os.admin.money.commission.use(VIEW).handler(async ({ input, context }) => {
  const r = await commissionEarned(context.db, input);
  const { allRows: _all, ...out } = r;
  return out;
});

const ledgerAccountsProc = os.admin.money.ledgerAccounts.use(VIEW).handler(({ context }) => ledgerAccounts(context.db));
const sellerAccountsProc = os.admin.money.sellerAccounts.use(VIEW).handler(({ input, context }) => sellerAccounts(context.db, input));
const journalProc = os.admin.money.journal.use(VIEW).handler(({ input, context }) => journal(context.db, input));
const journalEntryProc = os.admin.money.journalEntry.use(VIEW).handler(async ({ input, context }) => {
  const e = await journalEntry(context.db, input.id);
  if (!e) throw new ORPCError("NOT_FOUND", { message: "Journal entry not found." });
  return e;
});

const reconciliation = os.admin.money.reconciliation.use(VIEW).handler(async ({ input, context }) => {
  const r = await listReconciliation(context.db, input);
  return { ...r, mode: cashfreeEnabled ? ("live" as const) : ("recorded" as const) };
});

const resolveReconciliation = os.admin.money.resolveReconciliation.use(MANAGE).handler(async ({ input, context }) => {
  const { db } = context;
  await db.transaction(async (tx) => {
    const r = await tx.execute<{ status: string }>(sql`select status from reconciliation_items where id = ${input.id} for update`);
    if (!r.rows[0]) throw new ORPCError("NOT_FOUND", { message: "Reconciliation item not found." });
    if (r.rows[0].status !== "open") throw new ORPCError("CONFLICT", { message: "This item has already been closed. Refresh the page." });
    await tx.execute(sql`
      update reconciliation_items set status = ${input.status}, resolved_by = ${context.user.id}, resolved_at = now(), resolution_note = ${input.note}
      where id = ${input.id}`);
    await audit(tx, context, {
      action: `money.reconciliation.${input.status === "resolved" ? "resolve" : "ignore"}`,
      entityType: "reconciliation_item",
      entityId: input.id,
      before: { status: "open" },
      after: { status: input.status },
      reason: input.note,
    });
  });
  return (await getReconItem(db, input.id))!;
});

const runReconciliationProc = os.admin.money.runReconciliation.use(MANAGE).handler(async ({ context }) => {
  const r = await runReconciliation(context.db);
  await context.db.transaction((tx) =>
    audit(tx, context, { action: "money.reconciliation.run", entityType: "reconciliation", entityId: "manual", after: r }),
  );
  return r;
});

const cod = os.admin.money.cod.use(VIEW).handler(({ input, context }) => codReport(context.db, input));
const codPendingProc = os.admin.money.codPending.use(VIEW).handler(({ input, context }) => codPending(context.db, input.riderId));
const recordCodDepositProc = os.admin.money.recordCodDeposit.use(MANAGE).handler(async ({ input, context }) => {
  const d = await recordCodDeposit(context.db, context, input);
  const rider = await context.db.execute<{ name: string | null }>(sql`select name from users where id = ${input.riderId}`);
  return {
    id: d.depositId,
    ref: d.ref,
    riderName: rider.rows[0]?.name ?? "Rider",
    at: new Date().toISOString(),
    orders: d.orders,
    expectedPaise: d.expectedPaise,
    countedPaise: d.countedPaise,
    differencePaise: d.countedPaise - d.expectedPaise,
    recordedBy: null,
  };
});

const tax = os.admin.money.tax.use(VIEW).handler(({ input, context }) => taxReport(context.db, input.month));

export const moneyAdminRouter = {
  money: {
    overview,
    collections,
    refunds,
    upcoming,
    sellerUpcoming,
    sellerOptions,
    runs,
    run,
    payouts,
    payout,
    createRun: createRunProc,
    approveRun: approveRunProc,
    sendRun: sendRunProc,
    cancelRun: cancelRunProc,
    bankFile,
    recordUtr: recordUtrProc,
    failPayout: failPayoutProc,
    retryPayout: retryPayoutProc,
    releasePayout: releasePayoutProc,
    holds,
    createHold: createHoldProc,
    releaseHold: releaseHoldProc,
    adjustments,
    requestAdjustment: requestAdjustmentProc,
    reverseAdjustment: reverseAdjustmentProc,
    commission,
    ledgerAccounts: ledgerAccountsProc,
    sellerAccounts: sellerAccountsProc,
    journal: journalProc,
    journalEntry: journalEntryProc,
    reconciliation,
    resolveReconciliation,
    runReconciliation: runReconciliationProc,
    cod,
    codPending: codPendingProc,
    recordCodDeposit: recordCodDepositProc,
    tax,
  },
};

// Downloads for the CA and the books (admin.exports; built by the worker) ------------------------------------------------

const RangeParams = z.object({ from: z.iso.date().optional(), to: z.iso.date().optional() });
const MonthParams = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional() });
const period = (p: { from?: string; to?: string }) => (p.from || p.to ? `${p.from ?? "…"} – ${p.to ?? "today"}` : null);
const monthPeriod = (p: { month?: string }) => {
  const m = monthRange(p.month);
  return `${m.from} – ${m.to}`;
};
const BIG = 100_000;
const CollParams = RangeParams.extend({ kind: z.enum(["online", "cod"]).optional() });
const CommParams = RangeParams.extend({ by: z.enum(["day", "seller", "category", "order"]).default("day") });
const JournalParams = RangeParams.extend({ account: z.string().max(80).optional() });
const ReconParams = z.object({ status: z.enum(["open", "resolved", "ignored"]).default("open") });
type CodDay = Awaited<ReturnType<typeof codReport>>["days"][number];
type JournalExportRow = { at: string; entry: string; kind: string; ref: string; account: string; shop: string; debit: number; credit: number; memo: string };

registerExport<z.infer<typeof CollParams>, MoneyCollectionRow>("money_collections", {
  permission: "money.view",
  title: "Money collected",
  description: "Every online payment and cash-on-delivery collection in the period.",
  params: CollParams,
  period,
  columns: [
    { header: "Date", type: "datetime", value: (r) => r.at },
    { header: "Order", type: "text", value: (r) => r.orderNo },
    { header: "Customer", type: "text", value: (r) => r.customerName },
    { header: "Type", type: "text", value: (r) => (r.kind === "cod" ? "Cash on delivery" : "Online") },
    { header: "Method", type: "text", value: (r) => r.method ?? (r.kind === "cod" ? "Cash" : "") },
    { header: "Reference", type: "text", value: (r) => r.providerRef ?? "" },
    { header: "Rider", type: "text", value: (r) => r.riderName ?? "" },
    { header: "Amount", type: "money", total: true, value: (r) => r.amountPaise },
  ],
  rows: async (db, p) => (await listCollections(db, { ...p, page: 1, pageSize: BIG })).items,
});

registerExport<z.infer<typeof RangeParams>, MoneyRefundRow>("money_refunds", {
  permission: "money.view",
  title: "Refunds",
  description: "Every refund to customers in the period, with its status.",
  params: RangeParams,
  period,
  columns: [
    { header: "Date", type: "datetime", value: (r) => r.createdAt },
    { header: "Order", type: "text", value: (r) => r.subOrderNo },
    { header: "Shop", type: "text", value: (r) => r.shopName },
    { header: "Customer", type: "text", value: (r) => r.customerName },
    { header: "Reason", type: "text", width: 30, value: (r) => r.reason },
    { header: "Status", type: "text", value: (r) => r.status.replaceAll("_", " ") },
    { header: "Cashfree refund", type: "text", value: (r) => r.providerRefundId ?? "" },
    { header: "Amount", type: "money", total: true, value: (r) => r.amountPaise },
  ],
  rows: async (db, p) => (await listRefunds(db, { ...p, page: 1, pageSize: BIG })).items,
});

registerExport<z.infer<typeof RangeParams>, PayoutRow>("money_payouts", {
  permission: "money.view",
  title: "Seller payouts",
  description: "Every payout to sellers made in the period, with the bank reference.",
  params: RangeParams,
  period,
  columns: [
    { header: "Created", type: "datetime", value: (r) => r.createdAt },
    { header: "Run", type: "text", value: (r) => r.runNo ?? "" },
    { header: "Shop", type: "text", value: (r) => r.shopName },
    { header: "Orders", type: "integer", total: true, value: (r) => r.orderCount },
    { header: "Sales", type: "money", total: true, value: (r) => r.grossPaise },
    { header: "Commission", type: "money", total: true, value: (r) => r.commissionPaise },
    { header: "Taxes", type: "money", total: true, value: (r) => r.taxesPaise },
    { header: "Payment fee + GST", type: "money", total: true, value: (r) => r.paymentFeePaise },
    { header: "Adjustments", type: "money", total: true, value: (r) => r.adjustmentsPaise },
    { header: "Paid", type: "money", total: true, value: (r) => r.netPaise },
    { header: "Status", type: "text", value: (r) => r.status },
    { header: "Bank reference (UTR)", type: "text", value: (r) => r.utr ?? "" },
  ],
  rows: async (db, p) => (await listPayouts(db, { ...p, page: 1, pageSize: BIG })).items,
});

registerExport<z.infer<typeof CommParams>, CommissionRow>("money_commission", {
  permission: "money.view",
  title: (p) => `Commission earned by ${p.by ?? "day"}`,
  description: "Commission NEIKart kept from sales, with the GST on it, from the ledger.",
  params: CommParams,
  period,
  columns: [
    { header: "Group", type: "text", width: 28, value: (r) => r.label },
    { header: "Orders", type: "integer", total: true, value: (r) => r.orders },
    { header: "Sales", type: "money", total: true, value: (r) => r.grossPaise },
    { header: "Commission", type: "money", total: true, value: (r) => r.commissionPaise },
    { header: "GST on commission", type: "money", total: true, value: (r) => r.gstPaise },
    { header: "Payment fee", type: "money", total: true, value: (r) => r.paymentFeePaise },
    { header: "GST on payment fee", type: "money", total: true, value: (r) => r.paymentFeeGstPaise },
  ],
  rows: async (db, p) => (await commissionEarned(db, { ...p, page: 1, pageSize: BIG })).allRows,
});

registerExport<z.infer<typeof JournalParams>, JournalExportRow>("money_journal", {
  permission: "money.view",
  title: "Ledger journal",
  description: "Every journal line in the period: debits equal credits for each entry.",
  params: JournalParams,
  period,
  columns: [
    { header: "Date", type: "datetime", value: (r) => r.at },
    { header: "Entry", type: "text", value: (r) => r.entry },
    { header: "Kind", type: "text", value: (r) => r.kind },
    { header: "Reference", type: "text", value: (r) => r.ref },
    { header: "Account", type: "text", value: (r) => r.account },
    { header: "Shop", type: "text", value: (r) => r.shop },
    { header: "Debit", type: "money", total: true, value: (r) => r.debit },
    { header: "Credit", type: "money", total: true, value: (r) => r.credit },
    { header: "Memo", type: "text", width: 30, value: (r) => r.memo },
  ],
  rows: async (db, p) =>
    (await journal(db, { ...p, page: 1, pageSize: 20_000 })).items.flatMap((e) =>
      e.lines.map((l) => ({
        at: e.occurredAt,
        entry: e.id.slice(-8),
        kind: e.kind,
        ref: e.refLabel,
        account: l.account,
        shop: l.shopName ?? "",
        debit: l.debitPaise,
        credit: l.creditPaise,
        memo: e.memo ?? "",
      })),
    ),
});

registerExport<z.infer<typeof MonthParams>, MoneyTax["tcs"][number]>("money_tcs", {
  permission: "money.view",
  title: (p) => `TCS for GSTR-8, ${monthRange(p.month).month}`,
  description: "Tax collected at source per seller for the month: supplies, returns, net value and TCS (for GSTR-8).",
  params: MonthParams,
  period: monthPeriod,
  columns: [
    { header: "Shop", type: "text", width: 26, value: (r) => r.shopName },
    { header: "GSTIN", type: "text", value: (r) => r.gstin ?? "Not registered" },
    { header: "Supplies", type: "money", total: true, value: (r) => r.grossPaise },
    { header: "Returns", type: "money", total: true, value: (r) => r.returnsPaise },
    { header: "Net value", type: "money", total: true, value: (r) => r.netPaise },
    { header: "TCS", type: "money", total: true, value: (r) => r.tcsPaise },
  ],
  rows: async (db, p) => (await taxReport(db, p.month)).tcs,
});

registerExport<z.infer<typeof MonthParams>, MoneyTax["tds"][number]>("money_tds", {
  permission: "money.view",
  title: (p) => `TDS (194-O), ${monthRange(p.month).month}`,
  description: "Income-tax deducted at source per seller for the month (section 194-O).",
  params: MonthParams,
  period: monthPeriod,
  columns: [
    { header: "Shop", type: "text", width: 26, value: (r) => r.shopName },
    { header: "PAN (last 4)", type: "text", value: (r) => (r.panLast4 ? `••••${r.panLast4}` : "") },
    { header: "Exempt", type: "text", value: (r) => (r.exempt ? "Yes" : "No") },
    { header: "Sales", type: "money", total: true, value: (r) => r.grossPaise },
    { header: "TDS", type: "money", total: true, value: (r) => r.tdsPaise },
  ],
  rows: async (db, p) => (await taxReport(db, p.month)).tds,
});

registerExport<z.infer<typeof MonthParams>, MoneyTax["commissionInvoices"][number]>("money_commission_invoices", {
  permission: "money.view",
  title: (p) => `Commission invoices, ${monthRange(p.month).month}`,
  description: "The invoice NEIKart issues each seller for the month: commission and the payment fee on online orders, each with 18% GST.",
  params: MonthParams,
  period: monthPeriod,
  columns: [
    { header: "Invoice", type: "text", value: (r) => r.invoiceNo },
    { header: "Shop", type: "text", width: 26, value: (r) => r.shopName },
    { header: "GSTIN", type: "text", value: (r) => r.gstin ?? "Not registered" },
    { header: "Orders", type: "integer", total: true, value: (r) => r.orders },
    { header: "Commission", type: "money", total: true, value: (r) => r.commissionPaise },
    { header: "GST on commission (18%)", type: "money", total: true, value: (r) => r.gstPaise },
    { header: "Payment fee", type: "money", total: true, value: (r) => r.paymentFeePaise },
    { header: "GST on payment fee (18%)", type: "money", total: true, value: (r) => r.gstOnPaymentFeePaise },
    { header: "Total", type: "money", total: true, value: (r) => r.totalPaise },
  ],
  rows: async (db, p) => (await taxReport(db, p.month)).commissionInvoices,
});

registerExport<z.infer<typeof RangeParams>, CodDay>("money_cod", {
  permission: "money.view",
  title: "COD cash by rider and day",
  description: "Cash collected by each rider per day, what was handed in and what is still with them.",
  params: RangeParams,
  period,
  columns: [
    { header: "Date", type: "date", value: (r) => r.date },
    { header: "Rider", type: "text", value: (r) => r.riderName },
    { header: "Orders", type: "integer", total: true, value: (r) => r.orders },
    { header: "Collected", type: "money", total: true, value: (r) => r.collectedPaise },
    { header: "Handed in", type: "money", total: true, value: (r) => r.depositedPaise },
    { header: "Still with rider", type: "money", total: true, value: (r) => r.outstandingPaise },
  ],
  rows: async (db, p) => (await codReport(db, p)).days,
});

registerExport<z.infer<typeof ReconParams>, ReconciliationRow>("money_reconciliation", {
  permission: "money.view",
  title: "Reconciliation differences",
  description: "Differences found between Cashfree and our records, and how each was settled.",
  params: ReconParams,
  columns: [
    { header: "Found", type: "datetime", value: (r) => r.detectedAt },
    { header: "Source", type: "text", value: (r) => r.source },
    { header: "Kind", type: "text", value: (r) => r.kind.replaceAll("_", " ") },
    { header: "Reference", type: "text", value: (r) => r.providerRef },
    { header: "Order", type: "text", value: (r) => r.orderNo ?? "" },
    { header: "What we found", type: "text", width: 40, value: (r) => r.summary },
    { header: "Expected", type: "money", value: (r) => r.expectedPaise },
    { header: "Actual", type: "money", value: (r) => r.actualPaise },
    { header: "Status", type: "text", value: (r) => r.status },
    { header: "Note", type: "text", width: 30, value: (r) => r.resolutionNote ?? "" },
  ],
  rows: async (db, p) => (await listReconciliation(db, { status: p.status, page: 1, pageSize: BIG })).items,
});

/** For the worker's payout-day job (re-exported so worker.ts imports one module). */
export { getPayoutSettings, depositRef };
