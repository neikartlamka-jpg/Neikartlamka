/**
 * Seller payouts, holds, manual adjustments and COD hand-ins (phase2plan.md 4.8). The router (money.ts) checks
 * permissions; everything that moves money lives here so the worker (payout-day job, sending) uses the same code.
 *
 * Where the numbers come from: the ledger. What a seller order adds to a payout is the net of its seller-payable
 * lines (the sale entry minus any refund reversal), the same figures `sellerMoney()` shows the seller, so the
 * admin and the seller always see the same amounts. A payout is booked as one balanced entry when the money has
 * actually gone (debit the seller's payable, credit platform cash). Nothing is ever deleted from the ledger: a
 * wrong adjustment is undone by a reversing entry.
 */
import { randomUUID } from "node:crypto";
import { ORPCError } from "@orpc/server";
import { sql } from "drizzle-orm";
import { can } from "@toumun/auth";
import type { PayoutBlocker, PayoutRunStatus, SettlementProviderName } from "@toumun/contracts";
import type { Db, Tx } from "../../db";
import { getApprovalLimits, requestApproval } from "../../lib/approvals";
import { idempotent } from "../../lib/idempotency";
import { postJournal } from "../../lib/journal";
import { bankFileRef, settlementProvider, simulatorAllowed, transferIdFor, type SendResult } from "../../lib/settlement";
import { cashfreePayoutsEnabled } from "../../lib/cashfree";
import { sellerMoney } from "../seller/earnings";
import { audit, tellSeller, type AdminActor } from "./audit";

type Exec = Db | Tx;

// Plain helpers -----------------------------------------------------------------------------------------------------

export const formatRupees = (paise: number) =>
  `₹${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: paise % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;

const iso = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString() : null);

/** India date (YYYY-MM-DD) of an instant. */
export const indiaDate = (d: Date) => new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10);

/** The settings that drive payouts (settings key "payouts", owner-editable). */
export interface PayoutSettings {
  weekday: number;
  minPayoutPaise: number;
  newSellerHoldDays: number;
}
export async function getPayoutSettings(db: Exec): Promise<PayoutSettings> {
  const r = await db.execute<{ value: Partial<PayoutSettings> | null }>(sql`select value from settings where key = 'payouts'`);
  const v = r.rows[0]?.value ?? {};
  const int = (x: unknown, d: number, min: number, max: number) =>
    typeof x === "number" && Number.isSafeInteger(x) && x >= min && x <= max ? x : d;
  return {
    weekday: int(v.weekday, 3, 0, 6),
    minPayoutPaise: int(v.minPayoutPaise, 10_000, 0, 10_000_000),
    newSellerHoldDays: int(v.newSellerHoldDays, 14, 0, 365),
  };
}

/** The next payout day on or after `from` (India dates). */
export function nextPayoutDate(weekday: number, from = new Date()): string {
  const today = new Date(`${indiaDate(from)}T00:00:00Z`);
  const add = (weekday - today.getUTCDay() + 7) % 7;
  return new Date(today.getTime() + add * 86_400_000).toISOString().slice(0, 10);
}

// The plan (pure) ---------------------------------------------------------------------------------------------------

export interface PlanSeller {
  sellerId: string;
  /** Holds, suspension, no or unverified account, new shop: anything but the amount. */
  blockers: PayoutBlocker[];
  /** Orders that may be paid now, with what each adds (ledger net). */
  orders: { sellerOrderId: string; netPaise: number }[];
  /** Manual adjustments not yet paid out (may be negative). */
  adjustmentsPaise: number;
}

export interface PlannedPayout {
  sellerId: string;
  netPaise: number;
  ordersPaise: number;
  adjustmentsPaise: number;
  sellerOrderIds: string[];
}

/**
 * Who gets paid what. A seller is paid the sum of their payable orders plus unpaid adjustments, unless something
 * blocks them or the total is below the minimum (it then waits for the next run). Pure, so the invariants
 * (total = sum of eligible payables minus holds, nothing paid twice, nothing below the minimum) are tested with
 * fast-check.
 */
export function planPayouts(sellers: PlanSeller[], minPayoutPaise: number) {
  const payouts: PlannedPayout[] = [];
  const blocked: { sellerId: string; amountPaise: number; blockers: PayoutBlocker[] }[] = [];
  for (const s of sellers) {
    const ordersPaise = s.orders.reduce((n, o) => n + o.netPaise, 0);
    const amount = ordersPaise + s.adjustmentsPaise;
    const blockers = [...s.blockers];
    if (amount <= 0) blockers.push("nothing_due");
    else if (amount < minPayoutPaise) blockers.push("below_minimum");
    if (blockers.length) blocked.push({ sellerId: s.sellerId, amountPaise: amount, blockers });
    else
      payouts.push({
        sellerId: s.sellerId,
        netPaise: amount,
        ordersPaise,
        adjustmentsPaise: s.adjustmentsPaise,
        sellerOrderIds: s.orders.map((o) => o.sellerOrderId),
      });
  }
  return { payouts, blocked, totalPaise: payouts.reduce((n, p) => n + p.netPaise, 0) };
}

// Loading the state from the database -------------------------------------------------------------------------------

/** After delivery, these mean the parcel is with the customer for good. */
const FINAL = new Set(["delivered", "return_rejected", "refunded"]);
const RETURNING = new Set(["return_requested", "return_approved", "return_picked", "return_received"]);

export interface OrderMoney {
  sellerOrderId: string;
  orderId: string;
  subOrderNo: string;
  sellerId: string;
  status: string;
  deliveredAt: string | null;
  returnBy: string | null;
  grossPaise: number;
  commissionPaise: number;
  taxesPaise: number;
  /** Payment fee + GST on it (docs/adr/017-payment-fee.md), after any refund reversal. */
  paymentFeePaise: number;
  refundedPaise: number;
  netPaise: number;
  payoutId: string | null;
  payoutStatus: string | null;
  holdId: string | null;
  holdReason: string | null;
  refundOpen: boolean;
  state: "eligible" | "return_window" | "on_hold" | "not_delivered" | "in_payout" | "paid";
}

/** Every seller order with money in the ledger (and not yet settled, unless `withSettled`), with its payout state. */
export async function loadOrderMoney(
  db: Exec,
  opts: { sellerId?: string; withSettled?: boolean; cutoff?: Date; sellerOrderIds?: string[] } = {},
): Promise<OrderMoney[]> {
  const cutoff = opts.cutoff ?? new Date();
  const r = await db.execute<{
    id: string;
    order_id: string;
    sub_order_no: string;
    seller_id: string;
    status: string;
    delivered_at: Date | null;
    return_by: Date | null;
    net: string | null;
    commission: string | null;
    taxes: string | null;
    fee: string | null;
    refunded: string | null;
    payout_id: string | null;
    payout_status: string | null;
    hold_id: string | null;
    hold_reason: string | null;
    refund_open: boolean;
  }>(sql`
    with ent as (
      select e.id, e.ref_id as so_id from journal_entries e
      where e.ref_type = 'seller_order' and e.kind in ('capture', 'cod_collect')
      union all
      select e.id, rf.seller_order_id from journal_entries e join refunds rf on rf.id = e.ref_id where e.ref_type = 'refund'
    ), fin as (
      select ent.so_id,
        sum(case when a.code like 'seller_payable:%' then l.credit_paise - l.debit_paise else 0 end) as net,
        sum(case when a.code = 'commission_revenue' then l.credit_paise - l.debit_paise else 0 end) as commission,
        sum(case when a.code in ('gst_output', 'tcs_payable', 'tds_payable') then l.credit_paise - l.debit_paise else 0 end) as taxes,
        sum(case when a.code in ('payment_fee_revenue', 'payment_fee_gst') then l.credit_paise - l.debit_paise else 0 end) as fee,
        sum(case when a.code like 'seller_payable:%' and l.debit_paise > 0 then l.debit_paise else 0 end) as refunded
      from ent join ledger_lines l on l.entry_id = ent.id join ledger_accounts a on a.id = l.account_id
      group by ent.so_id
    )
    select so.id, so.order_id, so.sub_order_no, so.seller_id, so.status, so.delivered_at, so.return_by,
      fin.net, fin.commission, fin.taxes, fin.fee, fin.refunded,
      pi.payout_id, p.status as payout_status, h.id as hold_id, h.reason as hold_reason,
      exists (select 1 from refunds rf where rf.seller_order_id = so.id and rf.status in ('awaiting_approval', 'pending')) as refund_open
    from seller_orders so
    join sellers se on se.id = so.seller_id and not se.is_platform_owned
    join fin on fin.so_id = so.id
    left join payout_items pi on pi.seller_order_id = so.id
    left join payouts p on p.id = pi.payout_id
    left join lateral (
      select id, reason from payout_holds where seller_order_id = so.id and released_at is null order by created_at limit 1
    ) h on true
    where true
      ${opts.sellerId ? sql`and so.seller_id = ${opts.sellerId}` : sql``}
      ${opts.sellerOrderIds ? sql`and so.id in (select (jsonb_array_elements_text(${JSON.stringify(opts.sellerOrderIds)}::jsonb))::uuid)` : sql``}
      ${opts.withSettled ? sql`` : sql`and pi.id is null and fin.net <> 0`}
    order by so.delivered_at desc nulls first, so.created_at desc
    limit 5000`);
  return r.rows.map((x) => {
    const net = Number(x.net ?? 0);
    const commission = Number(x.commission ?? 0);
    const taxes = Number(x.taxes ?? 0);
    const fee = Number(x.fee ?? 0);
    const returnBy = x.return_by ? new Date(x.return_by) : null;
    const state: OrderMoney["state"] =
      x.payout_status === "paid"
        ? "paid"
        : x.payout_id
          ? "in_payout"
          : x.hold_id
            ? "on_hold"
            : RETURNING.has(x.status) || x.refund_open
              ? "return_window"
              : !FINAL.has(x.status)
                ? "not_delivered"
                : returnBy && returnBy > cutoff
                  ? "return_window"
                  : "eligible";
    return {
      sellerOrderId: x.id,
      orderId: x.order_id,
      subOrderNo: x.sub_order_no,
      sellerId: x.seller_id,
      status: x.status,
      deliveredAt: iso(x.delivered_at),
      returnBy: iso(x.return_by),
      grossPaise: Math.max(0, net + commission + taxes + fee),
      commissionPaise: Math.max(0, commission),
      taxesPaise: Math.max(0, taxes),
      paymentFeePaise: Math.max(0, fee),
      refundedPaise: Number(x.refunded ?? 0),
      netPaise: net,
      payoutId: x.payout_id,
      payoutStatus: x.payout_status,
      holdId: x.hold_id,
      holdReason: x.hold_reason,
      refundOpen: x.refund_open,
      state,
    };
  });
}

export interface SellerMoneyState {
  sellerId: string;
  shopName: string;
  sellerStatus: string;
  approvedAt: string | null;
  owedNowPaise: number;
  holdId: string | null;
  holdReason: string | null;
  account: { method: "bank" | "upi"; masked: string; verified: boolean; linked: boolean; beneficiaryId: string | null; cooldownUntil: string | null } | null;
  /** Adjustments posted (plus refunds taken back after an order was paid out) minus those already in a payout. */
  adjustmentsPaise: number;
}

const maskUpi = (upi: string) => {
  const [name = "", host = ""] = upi.split("@");
  return `${name.slice(0, 3)}••@${host}`;
};

/** Every (non own-store) seller that has a payable account, or just one. */
export async function loadSellerStates(db: Exec, sellerId?: string): Promise<SellerMoneyState[]> {
  const r = await db.execute<{
    id: string;
    shop_name: string;
    status: string;
    approved_at: Date | null;
    hold_id: string | null;
    hold_reason: string | null;
    method: "bank" | "upi" | null;
    account_last4: string | null;
    ifsc: string | null;
    upi_id: string | null;
    verified_at: Date | null;
    cooldown_until: Date | null;
    beneficiary: string | null;
    adj: string | null;
    claw: string | null;
    locked_adj: string | null;
  }>(sql`
    select se.id, coalesce(st.name, se.display_name) as shop_name, se.status, se.approved_at,
      h.id as hold_id, h.reason as hold_reason,
      pa.method, pa.account_last4, pa.ifsc, pa.upi_id, pa.verified_at, pa.cooldown_until, pa.provider_fund_account_id as beneficiary,
      (select sum(l.credit_paise - l.debit_paise) from ledger_lines l join journal_entries e on e.id = l.entry_id
        where l.account_id = la.id and e.kind = 'adjustment') as adj,
      -- Refunds booked after an order went into a payout (its payout item holds the old amount): the difference is
      -- taken back from the next payout, like a debit adjustment. No new entry: the refund entry already debited the payable.
      (select sum(x.net - x.paid) from (
        select pi.seller_order_id, sum(pi.net_paise) as paid,
          coalesce((select sum(l.credit_paise - l.debit_paise) from journal_entries e join ledger_lines l on l.entry_id = e.id
            where l.account_id = la.id and (
              (e.ref_type = 'seller_order' and e.kind in ('capture', 'cod_collect') and e.ref_id = pi.seller_order_id)
              or (e.ref_type = 'refund' and e.ref_id in (select rf.id from refunds rf where rf.seller_order_id = pi.seller_order_id)))), 0) as net
        from payout_items pi join payouts p on p.id = pi.payout_id where p.seller_id = se.id group by pi.seller_order_id) x) as claw,
      (select sum(p.adjustments_paise) from payouts p
        where p.seller_id = se.id and (p.status <> 'failed' or exists (select 1 from payout_items pi where pi.payout_id = p.id))) as locked_adj
    from ledger_accounts la
    join sellers se on se.id = la.seller_id and not se.is_platform_owned
    left join lateral (select name from stores where seller_id = se.id and deleted_at is null order by created_at limit 1) st on true
    left join lateral (
      select id, reason from payout_holds where seller_id = se.id and seller_order_id is null and released_at is null order by created_at limit 1
    ) h on true
    left join lateral (
      select method, account_last4, ifsc, upi_id, verified_at, cooldown_until, provider_fund_account_id from seller_payout_accounts
      where seller_id = se.id order by is_primary desc, created_at desc limit 1
    ) pa on true
    where la.code like 'seller_payable:%' ${sellerId ? sql`and se.id = ${sellerId}` : sql``}
    order by shop_name`);
  const owed = await Promise.all(r.rows.map((x) => sellerMoney(db, x.id)));
  return r.rows.map((x, i) => ({
    sellerId: x.id,
    shopName: x.shop_name,
    sellerStatus: x.status,
    approvedAt: iso(x.approved_at),
    owedNowPaise: owed[i]!.owedNowPaise,
    holdId: x.hold_id,
    holdReason: x.hold_reason,
    account: x.method
      ? {
          method: x.method,
          masked: x.method === "upi" ? maskUpi(x.upi_id ?? "") : `${x.ifsc ?? ""} · ••${x.account_last4 ?? "????"}`,
          verified: Boolean(x.verified_at),
          linked: Boolean(x.beneficiary),
          beneficiaryId: x.beneficiary,
          cooldownUntil: x.cooldown_until ? iso(x.cooldown_until) : null,
        }
      : null,
    adjustmentsPaise: Number(x.adj ?? 0) + Number(x.claw ?? 0) - Number(x.locked_adj ?? 0),
  }));
}

export interface UpcomingSeller {
  state: SellerMoneyState;
  orders: OrderMoney[];
  eligible: OrderMoney[];
  blockers: PayoutBlocker[];
  eligiblePaise: number;
  inWindowPaise: number;
  inWindowOrders: number;
  heldPaise: number;
  payable: boolean;
}

/** The whole "Upcoming payouts" picture: per seller, what the next run would pay and what blocks it. */
export async function upcomingPayouts(db: Exec, opts: { sellerId?: string; cutoff?: Date } = {}) {
  const cutoff = opts.cutoff ?? new Date();
  const [settings, states, orders] = await Promise.all([
    getPayoutSettings(db),
    loadSellerStates(db, opts.sellerId),
    loadOrderMoney(db, { sellerId: opts.sellerId, cutoff }),
  ]);
  const bySeller = new Map<string, OrderMoney[]>();
  for (const o of orders) {
    const list = bySeller.get(o.sellerId) ?? [];
    list.push(o);
    bySeller.set(o.sellerId, list);
  }
  const newSince = cutoff.getTime() - settings.newSellerHoldDays * 86_400_000;
  const planInput: PlanSeller[] = [];
  const rows: UpcomingSeller[] = [];
  for (const s of states) {
    const list = bySeller.get(s.sellerId) ?? [];
    const blockers: PayoutBlocker[] = [];
    if (s.holdId) blockers.push("seller_hold");
    if (s.sellerStatus !== "active") blockers.push("suspended");
    if (!s.account) blockers.push("no_account");
    else if (!s.account.verified) blockers.push("unverified_account");
    else if (s.account.cooldownUntil && Date.parse(s.account.cooldownUntil) > cutoff.getTime())
      blockers.push("account_cooldown");
    if (s.approvedAt && Date.parse(s.approvedAt) > newSince) blockers.push("new_seller");
    const eligible = list.filter((o) => o.state === "eligible");
    const inWindow = list.filter((o) => o.state === "return_window" || o.state === "not_delivered");
    planInput.push({
      sellerId: s.sellerId,
      blockers,
      orders: eligible.map((o) => ({ sellerOrderId: o.sellerOrderId, netPaise: o.netPaise })),
      adjustmentsPaise: s.adjustmentsPaise,
    });
    const eligiblePaise = eligible.reduce((n, o) => n + o.netPaise, 0) + s.adjustmentsPaise;
    const orderHeld = list.filter((o) => o.state === "on_hold").reduce((n, o) => n + o.netPaise, 0);
    rows.push({
      state: s,
      orders: list,
      eligible,
      blockers,
      eligiblePaise,
      inWindowPaise: inWindow.reduce((n, o) => n + o.netPaise, 0),
      inWindowOrders: inWindow.length,
      heldPaise: orderHeld + (s.holdId || s.sellerStatus !== "active" ? Math.max(0, eligiblePaise) : 0),
      payable: false,
    });
  }
  const plan = planPayouts(planInput, settings.minPayoutPaise);
  const payable = new Set(plan.payouts.map((p) => p.sellerId));
  const blockedBy = new Map(plan.blocked.map((b) => [b.sellerId, b.blockers]));
  for (const r of rows) {
    r.payable = payable.has(r.state.sellerId);
    r.blockers = blockedBy.get(r.state.sellerId) ?? [];
  }
  return { rows, plan, settings, cutoff };
}

// Payout runs ---------------------------------------------------------------------------------------------------------

const OPEN_RUN = ["draft", "pending_approval", "approved", "processing"] as const;

async function nextRunNo(tx: Tx, at: Date): Promise<string> {
  const day = indiaDate(at).replaceAll("-", "").slice(2);
  const r = await tx.execute<{ n: number }>(sql`select count(*)::int as n from payout_runs where run_no like ${`PR-${day}-%`}`);
  return `PR-${day}-${String((r.rows[0]?.n ?? 0) + 1).padStart(2, "0")}`;
}

export function assertProvider(provider: SettlementProviderName) {
  if (provider === "cashfree_payouts" && !cashfreePayoutsEnabled)
    throw new ORPCError("BAD_REQUEST", {
      message: "Cashfree Payouts isn't connected yet. Use the bank file, or add the Cashfree Payouts keys first.",
    });
  if (provider === "simulator" && !simulatorAllowed())
    throw new ORPCError("BAD_REQUEST", { message: "Test mode is off while live Cashfree Payouts keys are connected." });
}

/**
 * Preview: takes every payable order up to now and locks it into a draft run (one payout per seller), so what is
 * approved is exactly what is paid. One open run at a time. `actor` null: made by the payout-day job.
 */
export async function createRun(
  db: Db,
  actor: AdminActor | null,
  input: { provider: SettlementProviderName; note?: string },
): Promise<{ id: string; runNo: string } | null> {
  assertProvider(input.provider);
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('payout_runs'))`);
    const open = await tx.execute<{ run_no: string }>(sql`
      select run_no from payout_runs where status in ('draft', 'pending_approval', 'approved', 'processing') limit 1`);
    if (open.rows[0])
      throw new ORPCError("CONFLICT", {
        message: `Run ${open.rows[0].run_no} is still open. Finish or cancel it before starting another.`,
      });
    const cutoff = new Date();
    const { plan, rows } = await upcomingPayouts(tx, { cutoff });
    if (!plan.payouts.length) {
      if (!actor) return null;
      throw new ORPCError("BAD_REQUEST", {
        message: "Nothing to pay right now. Orders become payable once delivered and past their return window.",
      });
    }
    const runNo = await nextRunNo(tx, cutoff);
    const run = await tx.execute<{ id: string }>(sql`
      insert into payout_runs (run_no, status, cutoff_at, payout_count, total_paise, provider, note, created_by)
      values (${runNo}, 'draft', ${cutoff}, ${plan.payouts.length}, ${plan.totalPaise}, ${input.provider}, ${input.note?.trim() || null}, ${actor?.user.id ?? null})
      returning id`);
    const runId = run.rows[0]!.id;
    const byId = new Map(rows.map((r) => [r.state.sellerId, r]));
    for (const p of plan.payouts) {
      const orders = byId.get(p.sellerId)!.eligible;
      const fees = orders.reduce((n, o) => ({ c: n.c + o.commissionPaise, t: n.t + o.taxesPaise, f: n.f + o.paymentFeePaise }), { c: 0, t: 0, f: 0 });
      const periodStart = orders.reduce<string | null>((m, o) => (o.deliveredAt && (!m || o.deliveredAt < m) ? o.deliveredAt : m), null);
      const payout = await tx.execute<{ id: string }>(sql`
        insert into payouts (seller_id, period_start, period_end, gross_paise, commission_paise, gst_on_commission_paise, tcs_paise, tds_paise,
          payment_fee_paise, adjustments_paise, net_paise, status, run_id)
        values (${p.sellerId}, ${periodStart ?? cutoff.toISOString()}, ${cutoff}, ${p.ordersPaise + fees.c + fees.t + fees.f}, ${fees.c}, 0, 0, ${fees.t},
          ${fees.f}, ${p.adjustmentsPaise}, ${p.netPaise}, 'scheduled', ${runId})
        returning id`);
      const payoutId = payout.rows[0]!.id;
      // The account checked just now (upcomingPayouts blocks a missing or unverified one): sending pays only this one.
      await tx.execute(sql`
        update payouts set payout_account_id = (
          select id from seller_payout_accounts where seller_id = ${p.sellerId} order by is_primary desc, created_at desc limit 1)
        where id = ${payoutId}`);
      for (const o of orders) {
        await tx.execute(sql`
          insert into payout_items (payout_id, seller_order_id, gross_paise, commission_paise, taxes_paise, payment_fee_paise, net_paise)
          values (${payoutId}, ${o.sellerOrderId}, ${o.grossPaise}, ${o.commissionPaise}, ${o.taxesPaise}, ${o.paymentFeePaise}, ${o.netPaise})`);
      }
      await tx.execute(sql`
        update seller_orders set payout_id = ${payoutId}
        where id in (select seller_order_id from payout_items where payout_id = ${payoutId})`);
    }
    if (actor)
      await audit(tx, actor, {
        action: "money.payout_run.create",
        entityType: "payout_run",
        entityId: runId,
        after: { runNo, provider: input.provider, payouts: plan.payouts.length, totalPaise: plan.totalPaise },
        reason: input.note ?? null,
      });
    return { id: runId, runNo };
  });
}

/** Recomputes a run's totals from its payouts (after a payout is dropped from a draft). */
async function refreshRunTotals(tx: Tx, runId: string) {
  await tx.execute(sql`
    update payout_runs r set payout_count = x.n, total_paise = x.total from (
      select count(*)::int as n, coalesce(sum(net_paise), 0) as total from payouts where run_id = ${runId}) x
    where r.id = ${runId}`);
}

/**
 * A hold placed while a draft (or waiting) run includes that money: take it out of the run. A run waiting for its
 * second approver goes back to draft and its request is cancelled, because what was asked for has changed.
 * Money already approved or being sent can't be held this way.
 */
async function dropFromOpenRun(tx: Tx, actor: AdminActor, sellerId: string, sellerOrderId: string | null) {
  const r = await tx.execute<{ payout_id: string; run_id: string; run_status: PayoutRunStatus; run_no: string; approval_request_id: string | null }>(sql`
    select p.id as payout_id, r.id as run_id, r.status as run_status, r.run_no, r.approval_request_id from payouts p join payout_runs r on r.id = p.run_id
    where p.seller_id = ${sellerId} and p.status = 'scheduled' and r.status in ('draft', 'pending_approval', 'approved', 'processing')
      ${sellerOrderId ? sql`and exists (select 1 from payout_items pi where pi.payout_id = p.id and pi.seller_order_id = ${sellerOrderId})` : sql``}
    for update of p, r`);
  for (const x of r.rows) {
    if (x.run_status === "approved" || x.run_status === "processing")
      throw new ORPCError("CONFLICT", {
        message: `This money is already approved in run ${x.run_no} and is being sent. Hold it after the run, or ask the seller to return it.`,
      });
    const items = sellerOrderId ? sql`and seller_order_id = ${sellerOrderId}` : sql``;
    await tx.execute(sql`update seller_orders set payout_id = null where payout_id = ${x.payout_id} ${sellerOrderId ? sql`and id = ${sellerOrderId}` : sql``}`);
    await tx.execute(sql`delete from payout_items where payout_id = ${x.payout_id} ${items}`);
    // Recompute the payout from what is left (orders + its adjustments); drop it when it no longer pays anything.
    const left = await tx.execute<{ n: number; net: string; gross: string; c: string; t: string; f: string }>(sql`
      select count(*)::int as n, coalesce(sum(net_paise), 0) as net, coalesce(sum(gross_paise), 0) as gross,
        coalesce(sum(commission_paise), 0) as c, coalesce(sum(taxes_paise), 0) as t, coalesce(sum(payment_fee_paise), 0) as f
      from payout_items where payout_id = ${x.payout_id}`);
    const l = left.rows[0]!;
    if (!sellerOrderId || l.n === 0) await tx.execute(sql`delete from payouts where id = ${x.payout_id}`);
    else
      await tx.execute(sql`
        update payouts set gross_paise = ${Number(l.gross)}, commission_paise = ${Number(l.c)}, tds_paise = ${Number(l.t)},
          payment_fee_paise = ${Number(l.f)}, net_paise = ${Number(l.net)} + adjustments_paise where id = ${x.payout_id}`);
    await refreshRunTotals(tx, x.run_id);
    if (x.run_status === "pending_approval") {
      await tx.execute(sql`update payout_runs set status = 'draft', approval_request_id = null where id = ${x.run_id}`);
      if (x.approval_request_id)
        await tx.execute(sql`
          update approval_requests set status = 'cancelled', decision_note = 'The run changed (a hold was placed), so this request was withdrawn.'
          where id = ${x.approval_request_id} and status = 'pending'`);
    }
    await audit(tx, actor, {
      action: "money.payout_run.drop",
      entityType: "payout_run",
      entityId: x.run_id,
      after: { sellerId, sellerOrderId, payoutId: x.payout_id },
      reason: "Held while the run was a draft",
    });
  }
}

/**
 * Approve a draft run. Up to the owner's limit the person approving is enough and it is marked approved (the
 * caller then sends it). Above it, a second person must approve it in the approvals inbox (`payout_run`).
 */
export async function approveRun(db: Db, actor: AdminActor, id: string, reason: string) {
  return db.transaction(async (tx) => {
    const r = await tx.execute<{ status: PayoutRunStatus; total_paise: string; payout_count: number; run_no: string }>(sql`
      select status, total_paise, payout_count, run_no from payout_runs where id = ${id} for update`);
    const run = r.rows[0];
    if (!run) throw new ORPCError("NOT_FOUND", { message: "Payout run not found." });
    if (run.status !== "draft")
      throw new ORPCError("CONFLICT", { message: "Only a draft run can be approved. Refresh the page." });
    const total = Number(run.total_paise);
    if (run.payout_count === 0 || total <= 0)
      throw new ORPCError("BAD_REQUEST", { message: "This run no longer pays anyone. Cancel it and start a new one." });
    const limits = await getApprovalLimits(tx);
    if (total > limits.payoutRunLimitPaise) {
      const req = await requestApproval(tx, {
        kind: "payout_run",
        payload: { runId: id, totalPaise: total, payoutCount: run.payout_count },
        reason,
        requestedBy: actor,
        amountPaise: total,
        summary: `Payout run ${run.run_no}: ${formatRupees(total)} to ${run.payout_count} ${run.payout_count === 1 ? "seller" : "sellers"}`,
        entityType: "payout_run",
        entityId: id,
      });
      await tx.execute(sql`update payout_runs set status = 'pending_approval', approval_request_id = ${req.id} where id = ${id}`);
      await audit(tx, actor, { action: "money.payout_run.submit", entityType: "payout_run", entityId: id, after: { totalPaise: total }, reason });
      return { status: "pending_approval" as const, approvalId: req.id };
    }
    await tx.execute(sql`update payout_runs set status = 'approved', approved_by = ${actor.user.id} where id = ${id}`);
    await audit(tx, actor, {
      action: "money.payout_run.approve",
      entityType: "payout_run",
      entityId: id,
      after: { totalPaise: total, payouts: run.payout_count },
      reason,
    });
    return { status: "approved" as const, approvalId: null };
  });
}

/** The `payout_run` approval: the second person's yes. Runs inside the approval's transaction. */
export async function executeRunApproval(
  tx: Tx,
  payload: { runId: string; totalPaise: number; payoutCount: number },
  ctx: { approver: AdminActor; request: { id: string } },
) {
  if (!can(ctx.approver.adminRole, "money.manage"))
    throw new ORPCError("FORBIDDEN", { message: "Only finance or the owner can approve a payout run." });
  const r = await tx.execute<{ status: PayoutRunStatus; total_paise: string; payout_count: number; approval_request_id: string | null }>(sql`
    select status, total_paise, payout_count, approval_request_id from payout_runs where id = ${payload.runId} for update`);
  const run = r.rows[0];
  if (!run || run.status !== "pending_approval" || run.approval_request_id !== ctx.request.id)
    throw new ORPCError("CONFLICT", { message: "This run is no longer waiting for approval." });
  if (Number(run.total_paise) !== payload.totalPaise || run.payout_count !== payload.payoutCount)
    throw new ORPCError("CONFLICT", { message: "The run changed after it was sent for approval. Ask for it again." });
  await tx.execute(sql`update payout_runs set status = 'approved', approved_by = ${ctx.approver.user.id} where id = ${payload.runId}`);
  await audit(tx, ctx.approver, {
    action: "money.payout_run.approve",
    entityType: "payout_run",
    entityId: payload.runId,
    after: { totalPaise: payload.totalPaise, payouts: payload.payoutCount, approvalId: ctx.request.id },
  });
  return { runId: payload.runId, status: "approved" };
}

type PayoutForSend = {
  id: string;
  seller_id: string;
  shop_name: string;
  net_paise: string;
  status: string;
  provider_ref: string | null;
  beneficiary: string | null;
  account_last4: string | null;
  method: string | null;
  run_no: string;
  provider: SettlementProviderName;
  /** The account checked when the run was made, and the seller's current one (newest primary). */
  pinned_account_id: string | null;
  account_id: string | null;
  account_verified: boolean;
  account_cooling: boolean;
  seller_status: string;
  seller_held: boolean;
};

async function payoutsForSend(db: Exec, where: ReturnType<typeof sql>) {
  const r = await db.execute<PayoutForSend>(sql`
    select p.id, p.seller_id, coalesce(st.name, se.display_name) as shop_name, p.net_paise, p.status, p.provider_ref,
      pa.provider_fund_account_id as beneficiary, pa.account_last4, pa.method, r.run_no, r.provider,
      p.payout_account_id as pinned_account_id, pa.id as account_id, coalesce(pa.verified_at is not null, false) as account_verified,
      coalesce(pa.cooldown_until > now(), false) as account_cooling,
      se.status as seller_status,
      exists (select 1 from payout_holds h where h.seller_id = se.id and h.seller_order_id is null and h.released_at is null) as seller_held
    from payouts p join payout_runs r on r.id = p.run_id join sellers se on se.id = p.seller_id
    left join lateral (select name from stores where seller_id = se.id and deleted_at is null order by created_at limit 1) st on true
    left join lateral (select id, provider_fund_account_id, account_last4, method, verified_at, cooldown_until from seller_payout_accounts where seller_id = se.id order by is_primary desc, created_at desc limit 1) pa on true
    where ${where} order by shop_name`);
  return r.rows;
}

/**
 * Checked again just before money leaves (sendRun, retryPayout), because a run is checked only when it is made: the
 * seller suspended or held since, or their payout account changed or no longer verified. Null: fine to send.
 */
export function payoutProblem(p: Pick<PayoutForSend, "pinned_account_id" | "account_id" | "account_verified" | "seller_status" | "seller_held"> & { account_cooling?: boolean }): string | null {
  if (p.seller_status !== "active") return "Not sent: the seller was suspended after this run was approved. Release it to upcoming.";
  if (p.seller_held) return "Not sent: the seller was put on hold after this run was approved. Release it to upcoming.";
  if (!p.account_id || !p.account_verified)
    return "Not sent: the seller's payout account isn't verified any more. Release it to upcoming once it is checked again.";
  if (p.pinned_account_id !== p.account_id)
    return "Not sent: the seller's payout account changed after this run was made. Release it to upcoming so the next run pays the checked account.";
  if (p.account_cooling)
    return "Not sent: the seller changed their payout account less than 48 hours ago (safety pause). Release it to upcoming.";
  return null;
}

/** Records what the provider said. Paid: UTR, ledger entry, the seller told. Idempotent per payout. */
async function applyResult(db: Db, actor: AdminActor | null, p: PayoutForSend, result: SendResult) {
  await db.transaction(async (tx) => {
    const cur = await tx.execute<{ status: string }>(sql`select status from payouts where id = ${p.id} for update`);
    if (cur.rows[0]?.status === "paid") return;
    if (result.status === "paid") await markPaid(tx, actor, p, result.utr, result.providerRef);
    else if (result.status === "processing")
      await tx.execute(sql`update payouts set status = 'processing', provider_ref = ${result.providerRef} where id = ${p.id}`);
    else {
      await tx.execute(sql`
        update payouts set status = 'failed', provider_ref = coalesce(${result.providerRef}, provider_ref), failure_reason = ${result.reason} where id = ${p.id}`);
      if (actor)
        await audit(tx, actor, { action: "money.payout.failed", entityType: "payout", entityId: p.id, after: { reason: result.reason } });
    }
  });
}

async function markPaid(tx: Tx, actor: AdminActor | null, p: PayoutForSend, utr: string, providerRef: string | null) {
  const net = Number(p.net_paise);
  await tx.execute(sql`
    update payouts set status = 'paid', utr = ${utr}, paid_at = now(), provider_ref = coalesce(${providerRef}, provider_ref), failure_reason = null
    where id = ${p.id}`);
  await postJournal(tx, {
    kind: "payout",
    refType: "payout",
    refId: p.id,
    idempotencyKey: `payout:${p.id}`,
    memo: `Payout ${p.run_no} to ${p.shop_name} (bank ref ${utr})`,
    lines: [
      { account: `seller_payable:${p.seller_id}`, sellerId: p.seller_id, debit: net },
      { account: "platform_cash", credit: net },
    ],
  });
  const to = p.method === "upi" ? "your UPI ID" : `your bank account ending ${p.account_last4 ?? "on file"}`;
  await tellSeller(
    tx,
    p.seller_id,
    `Payout sent: ${formatRupees(net)}`,
    `${formatRupees(net)} is on its way to ${to}. Bank reference ${utr}. See the orders it covers in Payouts.`,
    "/payouts",
    { templateCode: "seller.payout_sent" },
  );
  if (actor)
    await audit(tx, actor, { action: "money.payout.paid", entityType: "payout", entityId: p.id, after: { utr, netPaise: net } });
}

/** Moves the run to completed / processing / failed from its payouts. */
async function settleRunStatus(db: Exec, runId: string) {
  await db.execute(sql`
    update payout_runs r set
      status = case
        when x.processing > 0 or x.scheduled > 0 then 'processing'
        when x.failed > 0 then 'failed'
        else 'completed' end,
      completed_at = case when x.processing = 0 and x.scheduled = 0 then coalesce(r.completed_at, now()) else null end
    from (select count(*) filter (where status = 'processing') as processing, count(*) filter (where status = 'scheduled') as scheduled,
            count(*) filter (where status = 'failed' and exists (select 1 from payout_items pi where pi.payout_id = payouts.id)) as failed
          from payouts where run_id = ${runId}) x
    where r.id = ${runId} and r.status in ('approved', 'processing', 'failed', 'completed')`);
}

/**
 * Sends an approved run: each payout is claimed (scheduled → processing) so two senders never pay it twice, the
 * provider is called outside any transaction, then the result is recorded. Transfers still in progress are
 * checked again; failed ones stay failed until someone retries or releases them.
 */
export async function sendRun(db: Db, actor: AdminActor | null, runId: string) {
  const r = await db.execute<{ status: PayoutRunStatus; provider: SettlementProviderName }>(sql`
    update payout_runs set status = 'processing', started_at = coalesce(started_at, now())
    where id = ${runId} and status in ('approved', 'processing') returning status, provider`);
  const run = r.rows[0];
  if (!run) {
    const exists = await db.execute<{ status: string }>(sql`select status from payout_runs where id = ${runId}`);
    if (!exists.rows[0]) throw new ORPCError("NOT_FOUND", { message: "Payout run not found." });
    throw new ORPCError("CONFLICT", { message: "This run isn't approved yet, or it has finished. Refresh the page." });
  }
  const provider = settlementProvider(run.provider);
  const counts = { paid: 0, processing: 0, failed: 0 };
  // Claim the scheduled ones.
  const claimed = await db.execute<{ id: string }>(sql`
    update payouts set status = 'processing' where run_id = ${runId} and status = 'scheduled' returning id`);
  const claimedIds = new Set(claimed.rows.map((x) => x.id));
  const all = await payoutsForSend(db, sql`p.run_id = ${runId} and p.status = 'processing'`);
  for (const p of all) {
    let result: SendResult | null;
    const problem = claimedIds.has(p.id) ? payoutProblem(p) : null;
    if (problem) {
      // Needs attention: failed with the reason (staff fix it, then retry or release). Nothing was sent.
      result = { status: "failed", providerRef: null, reason: problem };
    } else if (claimedIds.has(p.id)) {
      result = await provider.send({
        payoutId: p.id,
        runNo: p.run_no,
        amountPaise: Number(p.net_paise),
        shopName: p.shop_name,
        beneficiaryId: p.beneficiary,
      });
    } else {
      result = p.provider_ref ? await provider.check(p.provider_ref) : null;
    }
    if (result) await applyResult(db, actor, p, result);
    const s = result?.status ?? "processing";
    counts[s]++;
  }
  await settleRunStatus(db, runId);
  if (actor)
    await db.transaction((tx) =>
      audit(tx, actor, { action: "money.payout_run.send", entityType: "payout_run", entityId: runId, after: counts }),
    );
  return counts;
}

/** Worker: sends approved runs and checks transfers still in progress. */
export async function sendApprovedRuns(db: Db) {
  const r = await db.execute<{ id: string }>(sql`
    select id from payout_runs where status = 'approved'
      or (status = 'processing' and provider = 'cashfree_payouts' and started_at < now() - interval '5 minutes')
    order by created_at limit 5`);
  let sent = 0;
  for (const run of r.rows) {
    const c = await sendRun(db, null, run.id);
    sent += c.paid;
  }
  return sent;
}

/**
 * Worker (every few minutes): on the payout day, after 10:00 India time, prepares this week's run as a draft for
 * finance to approve, once. Nothing is sent without a person approving it.
 */
export async function preparePayoutDayRun(db: Db, now = new Date()) {
  const settings = await getPayoutSettings(db);
  const ist = new Date(now.getTime() + 330 * 60_000);
  if (ist.getUTCDay() !== settings.weekday || ist.getUTCHours() < 10) return null;
  const today = indiaDate(now);
  const already = await db.execute(sql`
    select 1 from payout_runs where (created_at at time zone 'Asia/Kolkata')::date = ${today}::date limit 1`);
  if (already.rows[0]) return null;
  const provider: SettlementProviderName = cashfreePayoutsEnabled ? "cashfree_payouts" : simulatorAllowed() ? "simulator" : "bank_file";
  try {
    const run = await createRun(db, null, { provider, note: "Prepared automatically on payout day." });
    if (run) await notifyFinance(db, run);
    return run;
  } catch (e) {
    if (e instanceof ORPCError && e.code === "CONFLICT") return null;
    throw e;
  }
}

async function notifyFinance(db: Db, run: { id: string; runNo: string }) {
  await db.execute(sql`
    insert into notifications (user_id, channel, template_code, title, body, href, status)
    select u.id, 'inapp', 'admin.payout_run_ready', ${`Payout run ${run.runNo} is ready`},
      'This week''s payouts are prepared. Check the list and approve it to send the money.', ${`/money/payouts/runs/${run.id}`}, 'sent'
    from users u where not u.banned and (u.role like '%finance%' or u.role like '%superadmin%')`);
}

/** Draft or waiting runs only: the orders go back to upcoming; a waiting approval request is withdrawn. */
export async function cancelRun(db: Db, actor: AdminActor, id: string, reason: string) {
  await db.transaction(async (tx) => {
    const r = await tx.execute<{ status: PayoutRunStatus; approval_request_id: string | null }>(sql`
      select status, approval_request_id from payout_runs where id = ${id} for update`);
    const run = r.rows[0];
    if (!run) throw new ORPCError("NOT_FOUND", { message: "Payout run not found." });
    if (run.status !== "draft" && run.status !== "pending_approval")
      throw new ORPCError("CONFLICT", { message: "Only a run that hasn't been approved can be cancelled." });
    await tx.execute(sql`update seller_orders set payout_id = null where payout_id in (select id from payouts where run_id = ${id})`);
    // Nothing was paid and no ledger entry exists yet, so the draft's payouts themselves are removed.
    await tx.execute(sql`delete from payouts where run_id = ${id}`);
    await tx.execute(sql`update payout_runs set status = 'cancelled', completed_at = now(), payout_count = 0, total_paise = 0 where id = ${id}`);
    if (run.approval_request_id)
      await tx.execute(sql`
        update approval_requests set status = 'cancelled', decision_note = ${`Run cancelled: ${reason}`} where id = ${run.approval_request_id} and status = 'pending'`);
    await audit(tx, actor, { action: "money.payout_run.cancel", entityType: "payout_run", entityId: id, reason });
  });
}

async function loadPayoutForAction(tx: Tx, payoutId: string) {
  const rows = await payoutsForSend(tx, sql`p.id = ${payoutId}`);
  const p = rows[0];
  if (!p) throw new ORPCError("NOT_FOUND", { message: "Payout not found." });
  await tx.execute(sql`select 1 from payouts where id = ${payoutId} for update`);
  const cur = await tx.execute<{ status: string }>(sql`select status from payouts where id = ${payoutId}`);
  return { ...p, status: cur.rows[0]!.status };
}

/** Bank-file payouts: the bank's reference typed in once it has paid. Also closes a Cashfree transfer by hand. */
export async function recordUtr(db: Db, actor: AdminActor, payoutId: string, utr: string) {
  await db.transaction(async (tx) => {
    const p = await loadPayoutForAction(tx, payoutId);
    if (p.status !== "processing" && p.status !== "failed")
      throw new ORPCError("CONFLICT", {
        message: p.status === "paid" ? "This payout is already marked paid." : "Send the run first, then record the bank reference.",
      });
    const dup = await tx.execute(sql`select 1 from payouts where utr = ${utr} and id <> ${payoutId} limit 1`);
    if (dup.rows[0]) throw new ORPCError("CONFLICT", { message: "That bank reference is already used on another payout." });
    await markPaid(tx, actor, p, utr, null);
  });
  const run = await db.execute<{ run_id: string }>(sql`select run_id from payouts where id = ${payoutId}`);
  if (run.rows[0]?.run_id) await settleRunStatus(db, run.rows[0].run_id);
}

/**
 * A Cashfree transfer is marked failed, or released to a later run (which pays under a new transfer id), only when
 * Cashfree itself says it failed, was rejected or reversed (or never existed); otherwise the original could still
 * complete and the seller would be paid twice. Paid at Cashfree: recorded as paid instead. Bank-file and test-mode
 * payouts have nobody to ask: staff's note (required) is the record. Returns what Cashfree said, or null.
 */
async function assertNotPaidAtProvider(db: Db, actor: AdminActor, payoutId: string): Promise<string | null> {
  const p = (await payoutsForSend(db, sql`p.id = ${payoutId}`))[0];
  if (!p) throw new ORPCError("NOT_FOUND", { message: "Payout not found." });
  if (p.provider !== "cashfree_payouts" || p.status === "paid") return null;
  const res = await settlementProvider("cashfree_payouts").check(p.provider_ref ?? transferIdFor(p.id));
  if (!res)
    throw new ORPCError("CONFLICT", { message: "Couldn't confirm this transfer with Cashfree. Try again in a few minutes." });
  if (res.status === "paid") {
    await applyResult(db, actor, p, res);
    const run = await db.execute<{ run_id: string }>(sql`select run_id from payouts where id = ${payoutId}`);
    if (run.rows[0]?.run_id) await settleRunStatus(db, run.rows[0].run_id);
    throw new ORPCError("CONFLICT", { message: `Cashfree says this payout was paid (bank reference ${res.utr}). It is now marked paid.` });
  }
  if (res.status === "processing")
    throw new ORPCError("CONFLICT", { message: "Cashfree is still sending this payout. Wait for its result before marking it failed." });
  return res.reason;
}

/** The bank returned a bank-file payment, or a transfer must be treated as failed (Cashfree: only once Cashfree says so). */
export async function failPayout(db: Db, actor: AdminActor, payoutId: string, reason: string) {
  const provider = await assertNotPaidAtProvider(db, actor, payoutId);
  await db.transaction(async (tx) => {
    const p = await loadPayoutForAction(tx, payoutId);
    if (p.status !== "processing")
      throw new ORPCError("CONFLICT", { message: "Only a payout being sent can be marked failed." });
    const why = provider ? `${reason} · ${provider}` : reason;
    await tx.execute(sql`update payouts set status = 'failed', failure_reason = ${why} where id = ${payoutId}`);
    await audit(tx, actor, { action: "money.payout.failed", entityType: "payout", entityId: payoutId, after: { provider }, reason });
  });
  const run = await db.execute<{ run_id: string }>(sql`select run_id from payouts where id = ${payoutId}`);
  if (run.rows[0]?.run_id) await settleRunStatus(db, run.rows[0].run_id);
}

/** Sends a failed payout again with the run's provider (after the seller fixed their account, say). */
export async function retryPayout(db: Db, actor: AdminActor, payoutId: string) {
  const claimed = await db.execute<{ run_id: string }>(sql`
    update payouts set status = 'processing', failure_reason = null where id = ${payoutId} and status = 'failed'
      and exists (select 1 from payout_items where payout_id = ${payoutId}) returning run_id`);
  const runId = claimed.rows[0]?.run_id;
  if (!runId) throw new ORPCError("CONFLICT", { message: "Only a failed payout that still has its orders can be sent again." });
  const p = (await payoutsForSend(db, sql`p.id = ${payoutId}`))[0]!;
  const problem = payoutProblem(p);
  if (problem) {
    await db.execute(sql`update payouts set status = 'failed', failure_reason = ${problem} where id = ${payoutId} and status = 'processing'`);
    throw new ORPCError("CONFLICT", { message: problem });
  }
  const result = await settlementProvider(p.provider).send({
    payoutId: p.id,
    runNo: p.run_no,
    amountPaise: Number(p.net_paise),
    shopName: p.shop_name,
    beneficiaryId: p.beneficiary,
  });
  await applyResult(db, actor, p, result);
  await db.transaction((tx) => audit(tx, actor, { action: "money.payout.retry", entityType: "payout", entityId: payoutId, after: { result: result.status } }));
  await db.execute(sql`update payout_runs set status = 'processing', completed_at = null where id = ${runId} and status in ('failed', 'completed')`);
  await settleRunStatus(db, runId);
}

/** A failed payout's orders and adjustments go back to upcoming, to be paid in a later run (Cashfree: once it confirms the failure). */
export async function releasePayout(db: Db, actor: AdminActor, payoutId: string, reason: string) {
  await assertNotPaidAtProvider(db, actor, payoutId);
  await db.transaction(async (tx) => {
    const p = await loadPayoutForAction(tx, payoutId);
    if (p.status !== "failed") throw new ORPCError("CONFLICT", { message: "Only a failed payout can go back to upcoming." });
    await tx.execute(sql`update seller_orders set payout_id = null where payout_id = ${payoutId}`);
    await tx.execute(sql`delete from payout_items where payout_id = ${payoutId}`);
    await tx.execute(sql`
      update payouts set failure_reason = concat_ws(' · ', failure_reason, ${`Released back to upcoming: ${reason}`}::text) where id = ${payoutId}`);
    await audit(tx, actor, { action: "money.payout.release", entityType: "payout", entityId: payoutId, reason });
  });
  const run = await db.execute<{ run_id: string }>(sql`select run_id from payouts where id = ${payoutId}`);
  if (run.rows[0]?.run_id) await settleRunStatus(db, run.rows[0].run_id);
}

/** The bank's bulk-upload file for a bank-file run: one line per payout still to be paid. */
export async function bankFileCsv(db: Db, runId: string) {
  const r = await db.execute<{
    id: string;
    run_no: string;
    provider: string;
    shop_name: string;
    holder_name: string | null;
    method: string | null;
    ifsc: string | null;
    account_last4: string | null;
    upi_id: string | null;
    beneficiary: string | null;
    net_paise: string;
    provider_ref: string | null;
    status: string;
  }>(sql`
    select p.id, r.run_no, r.provider, coalesce(st.name, se.display_name) as shop_name, pa.holder_name, pa.method, pa.ifsc, pa.account_last4, pa.upi_id,
      pa.provider_fund_account_id as beneficiary, p.net_paise, p.provider_ref, p.status
    from payouts p join payout_runs r on r.id = p.run_id join sellers se on se.id = p.seller_id
    left join lateral (select name from stores where seller_id = se.id and deleted_at is null order by created_at limit 1) st on true
    left join lateral (select holder_name, method, ifsc, account_last4, upi_id, provider_fund_account_id from seller_payout_accounts where seller_id = se.id order by is_primary desc, created_at desc limit 1) pa on true
    where r.id = ${runId} order by shop_name`);
  if (!r.rows[0]) throw new ORPCError("NOT_FOUND", { message: "Payout run not found." });
  const cell = (v: string | number | null) => {
    const s = String(v ?? "");
    // Spreadsheet formula injection: a leading = + - @ is made text.
    const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
    return /[",\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
  };
  const head = ["Line reference", "Beneficiary code", "Beneficiary name", "Shop", "Mode", "IFSC", "Account (last 4)", "UPI ID", "Amount (INR)", "Remarks"];
  const lines = r.rows
    .filter((x) => x.status === "processing" || x.status === "scheduled")
    .map((x) =>
      [
        x.provider_ref ?? bankFileRef(x.id),
        x.beneficiary ?? "",
        x.holder_name ?? "",
        x.shop_name,
        x.method === "upi" ? "UPI" : "NEFT",
        x.ifsc ?? "",
        x.account_last4 ?? "",
        x.upi_id ?? "",
        (Number(x.net_paise) / 100).toFixed(2),
        `NEIKart payout ${x.run_no}`,
      ]
        .map(cell)
        .join(","),
    );
  return { fileName: `neikart-${r.rows[0].run_no.toLowerCase()}-bank-file.csv`, csv: [head.join(","), ...lines].join("\r\n") + "\r\n" };
}

// Holds ---------------------------------------------------------------------------------------------------------------

export async function createHold(db: Db, actor: AdminActor, input: { sellerId: string; sellerOrderId?: string; reason: string }) {
  return db.transaction(async (tx) => {
    const s = await tx.execute<{ is_platform_owned: boolean }>(sql`select is_platform_owned from sellers where id = ${input.sellerId}`);
    if (!s.rows[0]) throw new ORPCError("NOT_FOUND", { message: "Seller not found." });
    if (s.rows[0].is_platform_owned) throw new ORPCError("BAD_REQUEST", { message: "The own store isn't paid out, so it can't be held." });
    if (input.sellerOrderId) {
      const o = await tx.execute(sql`select 1 from seller_orders where id = ${input.sellerOrderId} and seller_id = ${input.sellerId}`);
      if (!o.rows[0]) throw new ORPCError("NOT_FOUND", { message: "That order isn't this seller's." });
      const paid = await tx.execute(sql`
        select 1 from payout_items pi join payouts p on p.id = pi.payout_id where pi.seller_order_id = ${input.sellerOrderId} and p.status = 'paid'`);
      if (paid.rows[0]) throw new ORPCError("CONFLICT", { message: "This order has already been paid out." });
    }
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`hold:${input.sellerId}`}))`);
    const dup = await tx.execute(sql`
      select 1 from payout_holds where seller_id = ${input.sellerId} and released_at is null
        and ${input.sellerOrderId ? sql`seller_order_id = ${input.sellerOrderId}` : sql`seller_order_id is null`}`);
    if (dup.rows[0])
      throw new ORPCError("CONFLICT", {
        message: input.sellerOrderId ? "This order is already on hold." : "This seller is already on hold.",
      });
    await dropFromOpenRun(tx, actor, input.sellerId, input.sellerOrderId ?? null);
    const r = await tx.execute<{ id: string }>(sql`
      insert into payout_holds (seller_id, seller_order_id, reason, created_by)
      values (${input.sellerId}, ${input.sellerOrderId ?? null}, ${input.reason}, ${actor.user.id}) returning id`);
    const id = r.rows[0]!.id;
    await audit(tx, actor, {
      action: "money.hold.create",
      entityType: "payout_hold",
      entityId: id,
      after: { sellerId: input.sellerId, sellerOrderId: input.sellerOrderId ?? null },
      reason: input.reason,
    });
    return id;
  });
}

export async function releaseHold(db: Db, actor: AdminActor, id: string, note: string) {
  await db.transaction(async (tx) => {
    const r = await tx.execute<{ seller_id: string }>(sql`
      update payout_holds set released_at = now(), released_by = ${actor.user.id}, release_note = ${note}
      where id = ${id} and released_at is null returning seller_id`);
    if (!r.rows[0]) {
      const exists = await tx.execute(sql`select 1 from payout_holds where id = ${id}`);
      if (!exists.rows[0]) throw new ORPCError("NOT_FOUND", { message: "Hold not found." });
      throw new ORPCError("CONFLICT", { message: "This hold has already been released." });
    }
    await audit(tx, actor, { action: "money.hold.release", entityType: "payout_hold", entityId: id, reason: note });
  });
}

// Manual adjustments --------------------------------------------------------------------------------------------------

export interface AdjustmentPayload {
  sellerId: string;
  direction: "credit" | "debit";
  amountPaise: number;
  reason: string;
  /** Set when this undoes an earlier adjustment entry. */
  reversesEntryId?: string | null;
}

/**
 * Posts a manual adjustment as a balanced entry. Credit = NEIKart owes the seller more (an expense for us); debit =
 * the seller owes NEIKart (it comes off their next payout). A reversal mirrors the original entry line for line.
 */
export async function postAdjustment(tx: Tx, actor: AdminActor, p: AdjustmentPayload, refId: string): Promise<string> {
  const seller = await tx.execute<{ is_platform_owned: boolean }>(sql`select is_platform_owned from sellers where id = ${p.sellerId}`);
  if (!seller.rows[0]) throw new ORPCError("NOT_FOUND", { message: "Seller not found." });
  const payable = `seller_payable:${p.sellerId}`;
  let posted: boolean;
  if (p.reversesEntryId) {
    const orig = await tx.execute<{ code: string; seller_id: string | null; debit_paise: string; credit_paise: string; kind: string; ref_type: string }>(sql`
      select a.code, a.seller_id, l.debit_paise, l.credit_paise, e.kind, e.ref_type from journal_entries e
      join ledger_lines l on l.entry_id = e.id join ledger_accounts a on a.id = l.account_id where e.id = ${p.reversesEntryId}`);
    if (!orig.rows.length || orig.rows[0]!.kind !== "adjustment" || orig.rows[0]!.ref_type !== "adjustment")
      throw new ORPCError("BAD_REQUEST", { message: "Only a manual adjustment can be reversed here." });
    posted = await postJournal(tx, {
      kind: "adjustment",
      refType: "adjustment_reversal",
      refId: p.reversesEntryId,
      idempotencyKey: `adjustment_reversal:${p.reversesEntryId}`,
      memo: `Reversal: ${p.reason}`,
      lines: orig.rows.map((l) => ({
        account: l.code,
        sellerId: l.seller_id ?? undefined,
        debit: Number(l.credit_paise),
        credit: Number(l.debit_paise),
      })),
    });
    if (!posted) throw new ORPCError("CONFLICT", { message: "This adjustment has already been reversed." });
  } else {
    posted = await postJournal(tx, {
      kind: "adjustment",
      refType: "adjustment",
      refId,
      idempotencyKey: `adjustment:${refId}`,
      memo: p.reason,
      lines:
        p.direction === "credit"
          ? [
              { account: "adjustment_expense", debit: p.amountPaise },
              { account: payable, sellerId: p.sellerId, credit: p.amountPaise },
            ]
          : [
              { account: payable, sellerId: p.sellerId, debit: p.amountPaise },
              { account: "adjustment_revenue", credit: p.amountPaise },
            ],
    });
    if (!posted) throw new ORPCError("CONFLICT", { message: "This adjustment has already been posted." });
  }
  const e = await tx.execute<{ id: string }>(sql`
    select id from journal_entries where idempotency_key = ${p.reversesEntryId ? `adjustment_reversal:${p.reversesEntryId}` : `adjustment:${refId}`}`);
  const entryId = e.rows[0]!.id;
  await audit(tx, actor, {
    action: p.reversesEntryId ? "money.adjustment.reverse" : "money.adjustment.post",
    entityType: "journal_entry",
    entityId: entryId,
    after: { sellerId: p.sellerId, direction: p.direction, amountPaise: p.amountPaise, reversesEntryId: p.reversesEntryId ?? null },
    reason: p.reason,
  });
  await tellSeller(
    tx,
    p.sellerId,
    p.direction === "credit" ? `${formatRupees(p.amountPaise)} added to your earnings` : `${formatRupees(p.amountPaise)} taken off your next payout`,
    `NEIKart made a correction to your account: ${p.reason}`,
    "/payouts",
    { templateCode: "seller.payout_adjustment" },
  );
  return entryId;
}

/**
 * Asks for an adjustment. Above the owner's limit (by default: always) a second person approves it in the inbox
 * (`ledger_adjustment`); otherwise it is posted straight away.
 */
export async function requestAdjustment(db: Db, actor: AdminActor, p: AdjustmentPayload, idempotencyKey?: string) {
  // A double click or a retried request with the same key gives back the first answer instead of posting twice.
  return idempotent(db, { scope: "admin.adjustment", userId: actor.user.id, key: idempotencyKey, request: p }, async (tx) => {
    const s = await tx.execute<{ is_platform_owned: boolean; name: string }>(sql`
      select se.is_platform_owned, coalesce((select name from stores where seller_id = se.id and deleted_at is null order by created_at limit 1), se.display_name) as name
      from sellers se where se.id = ${p.sellerId}`);
    if (!s.rows[0]) throw new ORPCError("NOT_FOUND", { message: "Seller not found." });
    if (s.rows[0].is_platform_owned)
      throw new ORPCError("BAD_REQUEST", { message: "The own store's money isn't paid out, so it can't be adjusted here." });
    const limits = await getApprovalLimits(tx);
    if (p.amountPaise > limits.adjustmentLimitPaise) {
      const req = await requestApproval(tx, {
        kind: "ledger_adjustment",
        payload: { ...p, reversesEntryId: p.reversesEntryId ?? null },
        reason: p.reason,
        requestedBy: actor,
        amountPaise: p.amountPaise,
        summary: `${p.reversesEntryId ? "Reverse adjustment" : p.direction === "credit" ? "Credit" : "Debit"} ${formatRupees(p.amountPaise)} ${p.direction === "credit" ? "to" : "from"} ${s.rows[0].name}`,
        entityType: "seller",
        entityId: p.sellerId,
      });
      return { status: "pending_approval" as const, approvalId: req.id, entryId: null };
    }
    const entryId = await postAdjustment(tx, actor, p, idempotencyKey ?? randomUUID());
    return { status: "posted" as const, approvalId: null, entryId };
  });
}

/** The reversing request for an earlier adjustment: same seller and amount, the opposite way. */
export async function reversalPayload(db: Exec, entryId: string, reason: string): Promise<AdjustmentPayload> {
  const r = await db.execute<{ seller_id: string; debit_paise: string; credit_paise: string; kind: string; ref_type: string }>(sql`
    select a.seller_id, l.debit_paise, l.credit_paise, e.kind, e.ref_type from journal_entries e
    join ledger_lines l on l.entry_id = e.id join ledger_accounts a on a.id = l.account_id and a.code like 'seller_payable:%'
    where e.id = ${entryId}`);
  const x = r.rows[0];
  if (!x) throw new ORPCError("NOT_FOUND", { message: "Adjustment not found." });
  if (x.kind !== "adjustment" || x.ref_type !== "adjustment")
    throw new ORPCError("BAD_REQUEST", { message: "Only a manual adjustment can be reversed here." });
  const done = await db.execute(sql`select 1 from journal_entries where idempotency_key = ${`adjustment_reversal:${entryId}`}`);
  if (done.rows[0]) throw new ORPCError("CONFLICT", { message: "This adjustment has already been reversed." });
  const waiting = await db.execute(sql`
    select 1 from approval_requests where kind = 'ledger_adjustment' and status = 'pending' and payload->>'reversesEntryId' = ${entryId}`);
  if (waiting.rows[0]) throw new ORPCError("CONFLICT", { message: "A reversal of this adjustment is already waiting for approval." });
  const credit = Number(x.credit_paise);
  return {
    sellerId: x.seller_id,
    // The original credited the seller → the reversal debits them, and the other way round.
    direction: credit > 0 ? "debit" : "credit",
    amountPaise: credit > 0 ? credit : Number(x.debit_paise),
    reason,
    reversesEntryId: entryId,
  };
}

/** The `ledger_adjustment` approval: posts it with the approver as actor. */
export async function executeAdjustmentApproval(tx: Tx, payload: AdjustmentPayload, ctx: { approver: AdminActor; request: { id: string } }) {
  if (!can(ctx.approver.adminRole, "money.manage"))
    throw new ORPCError("FORBIDDEN", { message: "Only finance or the owner can approve a money adjustment." });
  const entryId = await postAdjustment(tx, ctx.approver, payload, ctx.request.id);
  return { entryId };
}

// COD hand-in -----------------------------------------------------------------------------------------------------------

export const depositRef = (id: string) => `D-${id.replaceAll("-", "").slice(-8).toUpperCase()}`;

/**
 * A rider hands in cash: the chosen collections are marked deposited and one balanced entry moves the money from
 * "cash with riders" to the platform's account. A shortfall or extra is booked to its own account and listed in
 * reconciliation (kind cod_difference) for follow-up.
 */
export async function recordCodDeposit(
  db: Db,
  actor: AdminActor,
  input: { riderId: string; collectionIds: string[]; countedPaise: number; note?: string },
) {
  return db.transaction(async (tx) => {
    const ids = JSON.stringify([...new Set(input.collectionIds)]);
    const rows = await tx.execute<{ id: string; amount_paise: string }>(sql`
      select id, amount_paise from cod_collections
      where id in (select (jsonb_array_elements_text(${ids}::jsonb))::uuid) and rider_user_id = ${input.riderId} and deposited_at is null
      for update`);
    if (rows.rows.length !== new Set(input.collectionIds).size)
      throw new ORPCError("CONFLICT", { message: "Some of this cash was already handed in, or belongs to another rider. Refresh and try again." });
    const expected = rows.rows.reduce((n, r) => n + Number(r.amount_paise), 0);
    const diff = input.countedPaise - expected;
    const depositId = randomUUID();
    const ref = depositRef(depositId);
    await tx.execute(sql`
      update cod_collections set deposited_at = now(), deposit_ref = ${depositId}
      where id in (select (jsonb_array_elements_text(${ids}::jsonb))::uuid)`);
    await postJournal(tx, {
      kind: "cod_collect",
      refType: "cod_deposit",
      refId: depositId,
      idempotencyKey: `cod_deposit:${depositId}`,
      memo: `COD cash handed in (${ref})${input.note ? `: ${input.note}` : ""}`,
      lines: [
        { account: "platform_cash", debit: input.countedPaise },
        { account: "cod_shortage_expense", debit: diff < 0 ? -diff : 0 },
        { account: "cod_receivable", credit: expected },
        { account: "cod_excess_revenue", credit: diff > 0 ? diff : 0 },
      ],
    });
    if (diff !== 0) {
      const rider = await tx.execute<{ name: string | null }>(sql`select name from users where id = ${input.riderId}`);
      await tx.execute(sql`
        insert into reconciliation_items (source, kind, provider_ref, expected_paise, actual_paise, details)
        values ('cod', 'cod_difference', ${ref}, ${expected}, ${input.countedPaise}, ${JSON.stringify({
          summary: `${rider.rows[0]?.name ?? "A rider"} handed in ${formatRupees(input.countedPaise)} against ${formatRupees(expected)} collected (${diff < 0 ? "short" : "over"} by ${formatRupees(Math.abs(diff))}).`,
          riderId: input.riderId,
          depositId,
        })}::jsonb)
        on conflict (source, kind, provider_ref) do nothing`);
    }
    await audit(tx, actor, {
      action: "money.cod.deposit",
      entityType: "cod_deposit",
      entityId: depositId,
      after: { riderId: input.riderId, orders: rows.rows.length, expectedPaise: expected, countedPaise: input.countedPaise },
      reason: input.note ?? null,
    });
    return { depositId, ref, expectedPaise: expected, countedPaise: input.countedPaise, orders: rows.rows.length };
  });
}

export type { PayoutRunStatus };
export { OPEN_RUN };
