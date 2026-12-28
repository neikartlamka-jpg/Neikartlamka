import { oc } from "@orpc/contract";
import { z } from "zod";
import { Paise, Uuid } from "./common";

/**
 * Money (phase2plan.md 4.8): what we owe sellers and pay them, holds and manual adjustments, the ledger,
 * reconciliation with Cashfree, COD cash, commission earned and tax reports. Spread into adminContract (admin.ts)
 * as `admin.money.*`. Reading needs `money.view` (finance, admin, owner); anything that moves or holds money needs
 * `money.manage` (finance and the owner). Payout runs above the limit and every manual adjustment need a second
 * person (approval kinds `payout_run` and `ledger_adjustment`).
 */

// Shared ------------------------------------------------------------------------------------------------------------

/** Signed whole paise (adjustments, differences). */
const SignedPaise = z.number().int();
const IsoDate = z.iso.date();
const Reason = z.string().trim().min(3, "Write a short reason (at least 3 characters).").max(500);
const Q = z.string().trim().max(80).optional();
const PageIn = {
  page: z.number().int().min(1).max(1000).default(1),
  pageSize: z.number().int().min(10).max(100).default(25),
};
const PageOut = { total: z.number().int(), page: z.number().int(), pageSize: z.number().int() };

/** The audit trail of one money object (same shape as AdminAuditEntry). */
export const MoneyHistoryEntry = z.object({
  id: Uuid,
  action: z.string(),
  actorName: z.string().nullable(),
  reason: z.string().nullable(),
  createdAt: z.string(),
});

export const PAYOUT_RUN_STATUSES = [
  "draft",
  "pending_approval",
  "approved",
  "processing",
  "completed",
  "failed",
  "cancelled",
] as const;
export type PayoutRunStatus = (typeof PAYOUT_RUN_STATUSES)[number];
export const PAYOUT_STATUSES = ["scheduled", "processing", "paid", "failed", "on_hold"] as const;
export type PayoutStatus = (typeof PAYOUT_STATUSES)[number];
/** How a run sends money: Cashfree Payouts (live or sandbox), a bank upload file, or test mode (no money moves). */
export const SETTLEMENT_PROVIDERS = ["cashfree_payouts", "bank_file", "simulator"] as const;
export type SettlementProviderName = (typeof SETTLEMENT_PROVIDERS)[number];

export const MONEY_RECON_SOURCES = ["cashfree_pg", "cashfree_payouts", "cod", "settlement"] as const;
export const MONEY_RECON_KINDS = [
  "missing_in_system",
  "missing_at_provider",
  "amount_mismatch",
  "status_mismatch",
  "refund_without_record",
  "settlement_mismatch",
  "duplicate",
  "cod_difference",
] as const;
export const MONEY_RECON_STATUSES = ["open", "resolved", "ignored"] as const;
export const JOURNAL_KINDS = ["capture", "cod_collect", "commission", "refund", "payout", "adjustment"] as const;

/** Why a seller can't be paid in the next run (codes; the screen words them). */
export const PAYOUT_BLOCKERS = [
  "seller_hold",
  "suspended",
  "no_account",
  "unverified_account",
  "account_cooldown",
  "below_minimum",
  "new_seller",
  "nothing_due",
] as const;
export type PayoutBlocker = (typeof PAYOUT_BLOCKERS)[number];

/** Where one seller order stands for payouts. */
export const PAYOUT_ORDER_STATES = [
  "eligible",
  "return_window",
  "on_hold",
  "not_delivered",
  "in_payout",
  "paid",
] as const;

const PayoutAccount = z
  .object({
    method: z.enum(["bank", "upi"]),
    /** "HDFC0001234 · ••4321" or "lal••@okaxis": never the full number. */
    masked: z.string(),
    verified: z.boolean(),
    /** Registered with Cashfree Payouts (a beneficiary id exists). */
    linked: z.boolean(),
  })
  .nullable();

// Overview ----------------------------------------------------------------------------------------------------------

export const MoneyOverview = z.object({
  owedToSellersPaise: Paise,
  eligibleNowPaise: Paise,
  eligibleSellers: z.number().int(),
  inReturnWindowPaise: Paise,
  onHoldPaise: Paise,
  heldSellers: z.number().int(),
  collectedTodayPaise: Paise,
  collected7dPaise: Paise,
  collectedPrev7dPaise: Paise,
  codWithRidersPaise: Paise,
  refunds7dPaise: Paise,
  refundsAwaiting: z.number().int(),
  commissionMonthPaise: SignedPaise,
  commissionPrevMonthPaise: SignedPaise,
  openReconciliation: z.number().int(),
  pendingApprovals: z.object({ payoutRuns: z.number().int(), adjustments: z.number().int() }),
  /** India date of the next scheduled payout day. */
  nextPayoutDate: IsoDate,
  payoutWeekday: z.number().int().min(0).max(6),
  minPayoutPaise: Paise,
  payoutRunLimitPaise: Paise,
  openRun: z
    .object({ id: Uuid, runNo: z.string(), status: z.enum(PAYOUT_RUN_STATUSES), totalPaise: Paise })
    .nullable(),
  lastRun: z
    .object({
      id: Uuid,
      runNo: z.string(),
      status: z.enum(PAYOUT_RUN_STATUSES),
      totalPaise: Paise,
      completedAt: z.string().nullable(),
    })
    .nullable(),
  ledgerBalanced: z.boolean(),
  /** Money received per India day, last 14 days, oldest first. */
  trend: z.array(z.object({ date: IsoDate, onlinePaise: Paise, codPaise: Paise })),
  providers: z.object({
    payments: z.boolean(),
    payouts: z.boolean(),
    mode: z.enum(["sandbox", "production"]),
    /** Test mode (no money moves) may be used for a run. */
    testMode: z.boolean(),
  }),
});
export type MoneyOverview = z.infer<typeof MoneyOverview>;

// Collections and refunds ------------------------------------------------------------------------------------------

export const MoneyCollectionRow = z.object({
  id: Uuid,
  kind: z.enum(["online", "cod"]),
  orderId: Uuid,
  orderNo: z.string(),
  customerName: z.string(),
  amountPaise: Paise,
  /** upi, card, netbanking… for online; null for cash. */
  method: z.string().nullable(),
  provider: z.string().nullable(),
  providerRef: z.string().nullable(),
  /** Rider who collected the cash. */
  riderName: z.string().nullable(),
  /** Cash handed in (COD), or settled to the bank (online, when known). */
  deposited: z.boolean(),
  status: z.string(),
  at: z.string(),
});
export type MoneyCollectionRow = z.infer<typeof MoneyCollectionRow>;

export const MoneyRefundRow = z.object({
  id: Uuid,
  orderId: Uuid,
  subOrderNo: z.string(),
  shopName: z.string(),
  customerName: z.string(),
  amountPaise: Paise,
  status: z.enum(["awaiting_approval", "pending", "processed", "failed", "rejected"]),
  method: z.enum(["source", "bank", "upi"]),
  reason: z.string(),
  providerRefundId: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type MoneyRefundRow = z.infer<typeof MoneyRefundRow>;

// Payouts -----------------------------------------------------------------------------------------------------------

export const UpcomingSellerRow = z.object({
  sellerId: Uuid,
  shopName: z.string(),
  sellerStatus: z.string(),
  /** Everything owed for delivered orders and adjustments, paid out or not yet due (same as the seller sees). */
  owedNowPaise: Paise,
  /** What the next run would pay this seller if nothing blocked it (see `payable` and `blockers`). */
  eligiblePaise: SignedPaise,
  eligibleOrders: z.number().int(),
  inWindowPaise: SignedPaise,
  inWindowOrders: z.number().int(),
  heldPaise: SignedPaise,
  adjustmentsPaise: SignedPaise,
  payable: z.boolean(),
  blockers: z.array(z.enum(PAYOUT_BLOCKERS)),
  holdReason: z.string().nullable(),
  account: PayoutAccount,
});
export type UpcomingSellerRow = z.infer<typeof UpcomingSellerRow>;

export const PayoutOrderLine = z.object({
  sellerOrderId: Uuid,
  orderId: Uuid,
  subOrderNo: z.string(),
  status: z.string(),
  deliveredAt: z.string().nullable(),
  returnBy: z.string().nullable(),
  grossPaise: Paise,
  commissionPaise: Paise,
  taxesPaise: Paise,
  /** Payment fee + GST on it the shop paid on online orders (docs/adr/017-payment-fee.md). */
  paymentFeePaise: Paise.default(0),
  refundedPaise: Paise,
  /** What this order adds to the seller's payout, from the ledger. */
  netPaise: SignedPaise,
  state: z.enum(PAYOUT_ORDER_STATES),
  payoutId: Uuid.nullable(),
  holdId: Uuid.nullable(),
  holdReason: z.string().nullable(),
});
export type PayoutOrderLine = z.infer<typeof PayoutOrderLine>;

export const MoneyHoldRow = z.object({
  id: Uuid,
  sellerId: Uuid,
  shopName: z.string(),
  sellerOrderId: Uuid.nullable(),
  orderId: Uuid.nullable(),
  subOrderNo: z.string().nullable(),
  reason: z.string(),
  /** What it holds back right now (estimate from the ledger). */
  amountPaise: SignedPaise,
  createdBy: z.string().nullable(),
  createdAt: z.string(),
  releasedBy: z.string().nullable(),
  releasedAt: z.string().nullable(),
  releaseNote: z.string().nullable(),
});
export type MoneyHoldRow = z.infer<typeof MoneyHoldRow>;

export const PayoutRow = z.object({
  id: Uuid,
  runId: Uuid.nullable(),
  runNo: z.string().nullable(),
  sellerId: Uuid,
  shopName: z.string(),
  orderCount: z.number().int(),
  grossPaise: Paise,
  commissionPaise: Paise,
  taxesPaise: Paise,
  /** Payment fee + GST on it the shop paid on online orders (docs/adr/017-payment-fee.md). */
  paymentFeePaise: Paise.default(0),
  adjustmentsPaise: SignedPaise,
  netPaise: Paise,
  status: z.enum(PAYOUT_STATUSES),
  utr: z.string().nullable(),
  paidAt: z.string().nullable(),
  providerRef: z.string().nullable(),
  failureReason: z.string().nullable(),
  createdAt: z.string(),
});
export type PayoutRow = z.infer<typeof PayoutRow>;

export const PayoutRunRow = z.object({
  id: Uuid,
  runNo: z.string(),
  status: z.enum(PAYOUT_RUN_STATUSES),
  cutoffAt: z.string(),
  payoutCount: z.number().int(),
  totalPaise: Paise,
  provider: z.enum(SETTLEMENT_PROVIDERS),
  paidCount: z.number().int(),
  failedCount: z.number().int(),
  /** Null: made by the payout-day job. */
  createdBy: z.string().nullable(),
  approvedBy: z.string().nullable(),
  createdAt: z.string(),
  startedAt: z.string().nullable(),
  completedAt: z.string().nullable(),
  note: z.string().nullable(),
});
export type PayoutRunRow = z.infer<typeof PayoutRunRow>;

export const PayoutRunDetail = PayoutRunRow.extend({
  payouts: z.array(PayoutRow.extend({ account: PayoutAccount })),
  approval: z
    .object({
      id: Uuid,
      status: z.string(),
      requestedBy: z.string().nullable(),
      requestedById: Uuid,
      decidedBy: z.string().nullable(),
      reason: z.string(),
      expiresAt: z.string(),
    })
    .nullable(),
  /** Above this a second person must approve. */
  limitPaise: Paise,
  needsSecondApprover: z.boolean(),
  history: z.array(MoneyHistoryEntry),
});
export type PayoutRunDetail = z.infer<typeof PayoutRunDetail>;

export const PayoutDetail = PayoutRow.extend({
  account: PayoutAccount,
  provider: z.enum(SETTLEMENT_PROVIDERS).nullable(),
  items: z.array(
    z.object({
      sellerOrderId: Uuid,
      orderId: Uuid,
      subOrderNo: z.string(),
      deliveredAt: z.string().nullable(),
      grossPaise: Paise,
      commissionPaise: Paise,
      taxesPaise: Paise,
      paymentFeePaise: Paise.default(0),
      adjustmentsPaise: SignedPaise,
      netPaise: SignedPaise,
    }),
  ),
  history: z.array(MoneyHistoryEntry),
});
export type PayoutDetail = z.infer<typeof PayoutDetail>;

// Adjustments -------------------------------------------------------------------------------------------------------

export const AdjustmentRow = z.object({
  entryId: Uuid,
  sellerId: Uuid,
  shopName: z.string(),
  direction: z.enum(["credit", "debit"]),
  amountPaise: Paise,
  reason: z.string(),
  requestedBy: z.string().nullable(),
  approvedBy: z.string().nullable(),
  at: z.string(),
  /** This entry reverses another adjustment. */
  reversesEntryId: Uuid.nullable(),
  /** The entry that reversed this one. */
  reversedByEntryId: Uuid.nullable(),
});
export type AdjustmentRow = z.infer<typeof AdjustmentRow>;

export const PendingAdjustment = z.object({
  approvalId: Uuid,
  sellerId: Uuid,
  shopName: z.string(),
  direction: z.enum(["credit", "debit"]),
  amountPaise: Paise,
  reason: z.string(),
  reversesEntryId: Uuid.nullable(),
  requestedBy: z.string().nullable(),
  requestedAt: z.string(),
  expiresAt: z.string(),
});
export type PendingAdjustment = z.infer<typeof PendingAdjustment>;

// Ledger ------------------------------------------------------------------------------------------------------------

export const LedgerAccountRow = z.object({
  /** Account code; seller payables are grouped under "seller_payable". */
  code: z.string(),
  type: z.enum(["asset", "liability", "revenue", "expense"]),
  balancePaise: SignedPaise,
  /** For the seller payables group: how many sellers have an account. */
  accounts: z.number().int(),
});
export type LedgerAccountRow = z.infer<typeof LedgerAccountRow>;

export const JournalLine = z.object({
  account: z.string(),
  sellerId: Uuid.nullable(),
  shopName: z.string().nullable(),
  debitPaise: Paise,
  creditPaise: Paise,
});

export const JournalEntryRow = z.object({
  id: Uuid,
  kind: z.enum(JOURNAL_KINDS),
  refType: z.string(),
  refId: Uuid,
  /** "NK-24001-1", "Payout PR-2612-01"… */
  refLabel: z.string(),
  /** Admin page for the thing this entry is about, if there is one. */
  refHref: z.string().nullable(),
  memo: z.string().nullable(),
  amountPaise: Paise,
  occurredAt: z.string(),
  lines: z.array(JournalLine),
});
export type JournalEntryRow = z.infer<typeof JournalEntryRow>;

// Reconciliation ----------------------------------------------------------------------------------------------------

export const ReconciliationRow = z.object({
  id: Uuid,
  source: z.enum(MONEY_RECON_SOURCES),
  kind: z.enum(MONEY_RECON_KINDS),
  providerRef: z.string(),
  orderId: Uuid.nullable(),
  orderNo: z.string().nullable(),
  payoutId: Uuid.nullable(),
  expectedPaise: SignedPaise.nullable(),
  actualPaise: SignedPaise.nullable(),
  /** One plain sentence from the job. */
  summary: z.string(),
  status: z.enum(MONEY_RECON_STATUSES),
  resolvedBy: z.string().nullable(),
  resolvedAt: z.string().nullable(),
  resolutionNote: z.string().nullable(),
  detectedAt: z.string(),
  lastSeenAt: z.string(),
});
export type ReconciliationRow = z.infer<typeof ReconciliationRow>;

// COD ---------------------------------------------------------------------------------------------------------------

export const CodDayRow = z.object({
  date: IsoDate,
  riderId: Uuid,
  riderName: z.string(),
  orders: z.number().int(),
  collectedPaise: Paise,
  depositedPaise: Paise,
  outstandingPaise: Paise,
});
export const CodDepositRow = z.object({
  id: Uuid,
  ref: z.string(),
  riderName: z.string(),
  at: z.string(),
  orders: z.number().int(),
  expectedPaise: Paise,
  countedPaise: Paise,
  differencePaise: SignedPaise,
  recordedBy: z.string().nullable(),
});
export const CodPendingRow = z.object({
  id: Uuid,
  sellerOrderId: Uuid,
  orderId: Uuid,
  subOrderNo: z.string(),
  amountPaise: Paise,
  collectedAt: z.string(),
});

// Tax ---------------------------------------------------------------------------------------------------------------

export const MoneyTax = z.object({
  month: z.string(),
  from: IsoDate,
  to: IsoDate,
  tcs: z.array(
    z.object({
      sellerId: Uuid,
      shopName: z.string(),
      gstin: z.string().nullable(),
      grossPaise: Paise,
      returnsPaise: Paise,
      netPaise: SignedPaise,
      tcsPaise: SignedPaise,
    }),
  ),
  tds: z.array(
    z.object({
      sellerId: Uuid,
      shopName: z.string(),
      panLast4: z.string().nullable(),
      exempt: z.boolean(),
      grossPaise: Paise,
      tdsPaise: SignedPaise,
    }),
  ),
  commissionInvoices: z.array(
    z.object({
      sellerId: Uuid,
      shopName: z.string(),
      gstin: z.string().nullable(),
      invoiceNo: z.string(),
      orders: z.number().int(),
      commissionPaise: SignedPaise,
      gstPaise: SignedPaise,
      /** The payment fee NEIKart charged the shop on online orders, and the GST on it (same invoice: both are platform services). */
      paymentFeePaise: SignedPaise.default(0),
      gstOnPaymentFeePaise: SignedPaise.default(0),
      totalPaise: SignedPaise,
    }),
  ),
  totals: z.object({
    tcsPaise: SignedPaise,
    tdsPaise: SignedPaise,
    commissionPaise: SignedPaise,
    gstOnCommissionPaise: SignedPaise,
    paymentFeePaise: SignedPaise.default(0),
    gstOnPaymentFeePaise: SignedPaise.default(0),
  }),
  /** Ledger balances today (what is still to be deposited with the government). */
  ledger: z.object({
    tcsPayablePaise: SignedPaise,
    tdsPayablePaise: SignedPaise,
    gstOutputPaise: SignedPaise,
    /** GST on payment fees, kept in its own account (payment_fee_gst). */
    paymentFeeGstPaise: SignedPaise.default(0),
  }),
});
export type MoneyTax = z.infer<typeof MoneyTax>;

// Commission ----------------------------------------------------------------------------------------------------------

export const COMMISSION_GROUPS = ["day", "seller", "category", "order"] as const;
export const CommissionRow = z.object({
  key: z.string(),
  label: z.string(),
  /** Admin page to open (order or seller), when there is one. */
  href: z.string().nullable(),
  orders: z.number().int(),
  grossPaise: SignedPaise,
  commissionPaise: SignedPaise,
  gstPaise: SignedPaise,
  /** Payment fee kept from shops on online orders, and its GST (payment_fee_revenue, payment_fee_gst). */
  paymentFeePaise: SignedPaise.default(0),
  paymentFeeGstPaise: SignedPaise.default(0),
});
export type CommissionRow = z.infer<typeof CommissionRow>;

// Contract ------------------------------------------------------------------------------------------------------------

const Range = { from: IsoDate.optional(), to: IsoDate.optional() };
const Ok = z.object({ ok: z.literal(true) });

export const adminMoneyContract = {
  money: {
    overview: oc.input(z.object({}).strict()).output(MoneyOverview),

    collections: oc
      .input(z.object({ kind: z.enum(["online", "cod"]).optional(), q: Q, ...Range, ...PageIn }).strict())
      .output(
        z.object({
          items: z.array(MoneyCollectionRow),
          totals: z.object({ onlinePaise: Paise, codPaise: Paise, count: z.number().int() }),
          ...PageOut,
        }),
      ),
    refunds: oc
      .input(
        z
          .object({
            status: z.enum(["awaiting_approval", "pending", "processed", "failed", "rejected"]).optional(),
            q: Q,
            ...Range,
            ...PageIn,
          })
          .strict(),
      )
      .output(
        z.object({
          items: z.array(MoneyRefundRow),
          totals: z.object({
            processedPaise: Paise,
            pendingPaise: Paise,
            awaitingPaise: Paise,
            failedPaise: Paise,
            count: z.number().int(),
          }),
          ...PageOut,
        }),
      ),

    upcoming: oc
      .input(z.object({ q: Q, show: z.enum(["payable", "blocked", "all"]).default("all") }).strict())
      .output(
        z.object({
          items: z.array(UpcomingSellerRow),
          totals: z.object({
            eligiblePaise: SignedPaise,
            payableSellers: z.number().int(),
            heldPaise: SignedPaise,
            inWindowPaise: SignedPaise,
            owedNowPaise: Paise,
          }),
          cutoffAt: z.string(),
          minPayoutPaise: Paise,
        }),
      ),
    sellerUpcoming: oc.input(z.object({ sellerId: Uuid }).strict()).output(
      z.object({
        seller: UpcomingSellerRow,
        orders: z.array(PayoutOrderLine),
        holds: z.array(MoneyHoldRow),
        adjustments: z.array(AdjustmentRow),
        payouts: z.array(PayoutRow),
      }),
    ),
    sellerOptions: oc
      .input(z.object({ q: Q }).strict())
      .output(z.array(z.object({ id: Uuid, name: z.string(), status: z.string() }))),

    runs: oc
      .input(z.object({ status: z.enum(PAYOUT_RUN_STATUSES).optional(), ...PageIn }).strict())
      .output(z.object({ items: z.array(PayoutRunRow), ...PageOut })),
    run: oc.input(z.object({ id: Uuid }).strict()).output(PayoutRunDetail),
    payouts: oc
      .input(
        z
          .object({ status: z.enum(PAYOUT_STATUSES).optional(), sellerId: Uuid.optional(), q: Q, ...Range, ...PageIn })
          .strict(),
      )
      .output(z.object({ items: z.array(PayoutRow), totals: z.object({ paidPaise: Paise }), ...PageOut })),
    payout: oc.input(z.object({ id: Uuid }).strict()).output(PayoutDetail),

    /** Preview: picks every payable order up to now, locks it into a draft run. One open run at a time. */
    createRun: oc
      .input(z.object({ provider: z.enum(SETTLEMENT_PROVIDERS), note: z.string().trim().max(300).optional() }).strict())
      .output(PayoutRunRow),
    /** Up to the limit: approved and sent now. Above it: a second person must approve it in the inbox. */
    approveRun: oc
      .input(z.object({ id: Uuid, reason: Reason }).strict())
      .output(
        z.object({
          status: z.enum(PAYOUT_RUN_STATUSES),
          approvalId: Uuid.nullable(),
          sent: z.object({ paid: z.number().int(), processing: z.number().int(), failed: z.number().int() }).nullable(),
        }),
      ),
    /** Sends an approved run (or retries its failed payouts, or checks transfers still in progress). */
    sendRun: oc
      .input(z.object({ id: Uuid }).strict())
      .output(z.object({ paid: z.number().int(), processing: z.number().int(), failed: z.number().int() })),
    cancelRun: oc.input(z.object({ id: Uuid, reason: Reason }).strict()).output(Ok),
    /** The bank upload file for a bank-file run (CSV text). Logged. */
    bankFile: oc
      .input(z.object({ id: Uuid }).strict())
      .output(z.object({ fileName: z.string(), csv: z.string() })),
    /** Bank-file payouts: the bank's reference once the money has gone. Marks it paid and posts the entry. */
    recordUtr: oc
      .input(
        z
          .object({
            payoutId: Uuid,
            utr: z
              .string()
              .trim()
              .regex(/^[A-Za-z0-9]{6,30}$/, "Bank references are 6 to 30 letters and digits."),
          })
          .strict(),
      )
      .output(PayoutRow),
    failPayout: oc.input(z.object({ payoutId: Uuid, reason: Reason }).strict()).output(PayoutRow),
    retryPayout: oc.input(z.object({ payoutId: Uuid }).strict()).output(PayoutRow),
    /** A failed payout's orders go back to upcoming (paid in a later run). */
    releasePayout: oc.input(z.object({ payoutId: Uuid, reason: Reason }).strict()).output(Ok),

    holds: oc
      .input(z.object({ status: z.enum(["active", "released", "all"]).default("active"), q: Q, ...PageIn }).strict())
      .output(z.object({ items: z.array(MoneyHoldRow), ...PageOut })),
    createHold: oc
      .input(z.object({ sellerId: Uuid, sellerOrderId: Uuid.optional(), reason: Reason }).strict())
      .output(MoneyHoldRow),
    releaseHold: oc.input(z.object({ id: Uuid, note: Reason }).strict()).output(MoneyHoldRow),

    adjustments: oc
      .input(z.object({ sellerId: Uuid.optional(), ...PageIn }).strict())
      .output(z.object({ items: z.array(AdjustmentRow), pending: z.array(PendingAdjustment), ...PageOut })),
    requestAdjustment: oc
      .input(
        z
          .object({
            sellerId: Uuid,
            direction: z.enum(["credit", "debit"]),
            amountPaise: z.number().int().min(100, "At least ₹1.").max(10_000_000, "At most ₹1,00,000 at a time."),
            reason: Reason,
            /** A fresh UUID per form; the same key twice (double click, retry) posts once. */
            idempotencyKey: Uuid,
          })
          .strict(),
      )
      .output(
        z.object({
          status: z.enum(["posted", "pending_approval"]),
          approvalId: Uuid.nullable(),
          entryId: Uuid.nullable(),
        }),
      ),
    reverseAdjustment: oc
      .input(z.object({ entryId: Uuid, reason: Reason, idempotencyKey: Uuid }).strict())
      .output(
        z.object({
          status: z.enum(["posted", "pending_approval"]),
          approvalId: Uuid.nullable(),
          entryId: Uuid.nullable(),
        }),
      ),

    commission: oc
      .input(z.object({ by: z.enum(COMMISSION_GROUPS).default("day"), ...Range, ...PageIn }).strict())
      .output(
        z.object({
          rows: z.array(CommissionRow),
          totals: z.object({
            orders: z.number().int(),
            grossPaise: SignedPaise,
            commissionPaise: SignedPaise,
            gstPaise: SignedPaise,
            paymentFeePaise: SignedPaise.default(0),
            paymentFeeGstPaise: SignedPaise.default(0),
            /** Commission ÷ gross, in basis points. */
            rateBps: z.number().int(),
          }),
          /** The ledger account the commission sits in, with its balance and the period's net credits. */
          ledger: z.object({ account: z.literal("commission_revenue"), balancePaise: SignedPaise, periodPaise: SignedPaise }),
          from: IsoDate,
          to: IsoDate,
          ...PageOut,
        }),
      ),

    ledgerAccounts: oc.input(z.object({}).strict()).output(
      z.object({
        accounts: z.array(LedgerAccountRow),
        debitsPaise: Paise,
        creditsPaise: Paise,
        /** Every entry balances, and each account's balance equals the sum of its lines. */
        balanced: z.boolean(),
        entries: z.number().int(),
      }),
    ),
    sellerAccounts: oc
      .input(z.object({ q: Q, ...PageIn }).strict())
      .output(
        z.object({
          items: z.array(z.object({ sellerId: Uuid, shopName: z.string(), balancePaise: SignedPaise })),
          ...PageOut,
        }),
      ),
    journal: oc
      .input(
        z
          .object({
            account: z.string().trim().max(80).optional(),
            kind: z.enum(JOURNAL_KINDS).optional(),
            q: Q,
            ...Range,
            ...PageIn,
          })
          .strict(),
      )
      .output(z.object({ items: z.array(JournalEntryRow), ...PageOut })),
    journalEntry: oc.input(z.object({ id: Uuid }).strict()).output(
      JournalEntryRow.extend({
        idempotencyKey: z.string(),
        /** The entries that reverse this one or that it reverses. */
        related: z.array(z.object({ id: Uuid, kind: z.enum(JOURNAL_KINDS), memo: z.string().nullable(), occurredAt: z.string() })),
      }),
    ),

    reconciliation: oc
      .input(
        z
          .object({
            status: z.enum(MONEY_RECON_STATUSES).default("open"),
            source: z.enum(MONEY_RECON_SOURCES).optional(),
            ...PageIn,
          })
          .strict(),
      )
      .output(
        z.object({
          items: z.array(ReconciliationRow),
          counts: z.record(z.enum(MONEY_RECON_STATUSES), z.number().int()),
          lastRunAt: z.string().nullable(),
          /** live: compared with Cashfree's API; recorded: with the webhook payloads we stored (no keys yet). */
          mode: z.enum(["live", "recorded"]),
          ...PageOut,
        }),
      ),
    resolveReconciliation: oc
      .input(z.object({ id: Uuid, status: z.enum(["resolved", "ignored"]), note: Reason }).strict())
      .output(ReconciliationRow),
    runReconciliation: oc
      .input(z.object({}).strict())
      .output(z.object({ found: z.number().int(), cleared: z.number().int(), checked: z.number().int() })),

    cod: oc.input(z.object({ ...Range }).strict()).output(
      z.object({
        days: z.array(CodDayRow),
        riders: z.array(
          z.object({
            riderId: Uuid,
            riderName: z.string(),
            orders: z.number().int(),
            outstandingPaise: Paise,
            oldestAt: z.string().nullable(),
          }),
        ),
        deposits: z.array(CodDepositRow),
        totals: z.object({
          collectedPaise: Paise,
          depositedPaise: Paise,
          outstandingPaise: Paise,
          differencePaise: SignedPaise,
        }),
        from: IsoDate,
        to: IsoDate,
      }),
    ),
    codPending: oc.input(z.object({ riderId: Uuid }).strict()).output(z.array(CodPendingRow)),
    recordCodDeposit: oc
      .input(
        z
          .object({
            riderId: Uuid,
            collectionIds: z.array(Uuid).min(1).max(500),
            countedPaise: Paise.max(100_000_000),
            note: z.string().trim().max(300).optional(),
          })
          .strict(),
      )
      .output(CodDepositRow),

    tax: oc
      .input(z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Pick a month.").optional() }).strict())
      .output(MoneyTax),
  },
};
