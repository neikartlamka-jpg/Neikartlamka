import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { createdAt, id, paise } from "./_columns";
import { sellerPayoutAccounts, sellers } from "./sellers";
import { payoutRuns } from "./admin";

export const COMMISSION_RULE_STATUSES = ["active", "pending_approval", "retired"] as const;

/**
 * Priority: platform → category (inherits down the tree) → seller → seller + category → time-boxed promotion.
 * Only `active` rules price orders. Two active rules with the same scope, category and seller can't overlap in
 * time: an exclusion constraint (migration 0016) refuses it. A change is a new pending_approval row; approving it
 * ends the old rule at the new rule's valid_from, so past orders keep their rule.
 */
export const commissionRules = pgTable(
  "commission_rules",
  {
    id: id(),
    scope: text("scope", { enum: ["platform", "category", "seller", "seller_category", "promotion"] }).notNull(),
    categoryPath: text("category_path"),
    sellerId: uuid("seller_id").references(() => sellers.id),
    percentBps: integer("percent_bps").notNull(),
    fixedPaise: paise("fixed_paise").notNull().default(0),
    minPaise: paise("min_paise"),
    maxPaise: paise("max_paise"),
    priority: integer("priority").notNull().default(0),
    validFrom: timestamp("valid_from", { withTimezone: true }).notNull().defaultNow(),
    validTo: timestamp("valid_to", { withTimezone: true }),
    note: text("note"),
    status: text("status", { enum: COMMISSION_RULE_STATUSES }).notNull().default("active"),
    createdBy: uuid("created_by"),
    approvedBy: uuid("approved_by"),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    retiredAt: timestamp("retired_at", { withTimezone: true }),
    retiredBy: uuid("retired_by"),
    createdAt: createdAt(),
  },
  (t) => [
    check("commission_bps_ck", sql`${t.percentBps} between 0 and 5000`),
    check("commission_amounts_ck", sql`${t.fixedPaise} >= 0 and (${t.minPaise} is null or ${t.minPaise} >= 0) and (${t.maxPaise} is null or ${t.maxPaise} >= coalesce(${t.minPaise}, 0))`),
    check("commission_valid_ck", sql`${t.validTo} is null or ${t.validTo} > ${t.validFrom}`),
    check(
      "commission_scope_ck",
      sql`(${t.scope} = 'platform' and ${t.categoryPath} is null and ${t.sellerId} is null)
        or (${t.scope} = 'category' and ${t.categoryPath} is not null and ${t.sellerId} is null)
        or (${t.scope} = 'seller' and ${t.sellerId} is not null and ${t.categoryPath} is null)
        or (${t.scope} = 'seller_category' and ${t.sellerId} is not null and ${t.categoryPath} is not null)
        or (${t.scope} = 'promotion' and ${t.validTo} is not null)`,
    ),
    index("commission_rules_status_idx").on(t.status, t.scope),
  ],
);

/**
 * Double-entry ledger. Every rupee movement is a balanced journal entry. journal_entries and ledger_lines are
 * append-only and each entry's debits must equal its credits at commit: both enforced by triggers (migration 0014).
 */
export const ledgerAccounts = pgTable("ledger_accounts", {
  id: id(),
  /** e.g. platform_cash, gateway_clearing, cod_receivable, seller_payable:<sellerId>, commission_revenue */
  code: text("code").notNull().unique(),
  type: text("type", { enum: ["asset", "liability", "revenue", "expense"] }).notNull(),
  sellerId: uuid("seller_id").references(() => sellers.id),
  balancePaise: paise("balance_paise").notNull().default(0),
});

export const journalEntries = pgTable(
  "journal_entries",
  {
    id: id(),
    kind: text("kind", {
      enum: ["capture", "cod_collect", "commission", "refund", "payout", "adjustment"],
    }).notNull(),
    refType: text("ref_type").notNull(),
    refId: uuid("ref_id").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    memo: text("memo"),
    occurredAt: createdAt(),
  },
  (t) => [
    uniqueIndex("journal_idem_uq").on(t.idempotencyKey),
    index("journal_ref_idx").on(t.refType, t.refId),
  ],
);

export const ledgerLines = pgTable(
  "ledger_lines",
  {
    id: id(),
    entryId: uuid("entry_id")
      .notNull()
      .references(() => journalEntries.id),
    accountId: uuid("account_id")
      .notNull()
      .references(() => ledgerAccounts.id),
    debitPaise: paise("debit_paise").notNull().default(0),
    creditPaise: paise("credit_paise").notNull().default(0),
  },
  (t) => [
    index("ledger_lines_account_idx").on(t.accountId),
    // The deferred balance check (migration 0014) sums an entry's lines at commit.
    index("ledger_lines_entry_idx").on(t.entryId),
    check("ledger_one_side_ck", sql`(${t.debitPaise} > 0) <> (${t.creditPaise} > 0)`),
  ],
);

export const payouts = pgTable(
  "payouts",
  {
    id: id(),
    sellerId: uuid("seller_id")
      .notNull()
      .references(() => sellers.id),
    periodStart: timestamp("period_start", { withTimezone: true }).notNull(),
    periodEnd: timestamp("period_end", { withTimezone: true }).notNull(),
    grossPaise: paise("gross_paise").notNull(),
    commissionPaise: paise("commission_paise").notNull(),
    gstOnCommissionPaise: paise("gst_on_commission_paise").notNull(),
    tcsPaise: paise("tcs_paise").notNull(),
    tdsPaise: paise("tds_paise").notNull(),
    /** Payment fee + GST on it taken from the shop's online orders in this payout (docs/adr/017-payment-fee.md). */
    paymentFeePaise: paise("payment_fee_paise").notNull().default(0),
    adjustmentsPaise: paise("adjustments_paise").notNull().default(0),
    netPaise: paise("net_paise").notNull(),
    status: text("status", { enum: ["scheduled", "processing", "paid", "failed", "on_hold"] })
      .notNull()
      .default("scheduled"),
    utr: text("utr"),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    /** The weekly run it belongs to (payout_runs, migration 0016). */
    runId: uuid("run_id").references((): AnyPgColumn => payoutRuns.id),
    /** Cashfree Payouts transfer id (or the bank-file line reference). */
    providerRef: text("provider_ref"),
    failureReason: text("failure_reason"),
    /**
     * The seller's payout account checked (verified) when the run was made. Sending refuses a payout whose seller
     * has a different or unverified account by then (money-service.ts payoutAccountProblem).
     */
    payoutAccountId: uuid("payout_account_id").references(() => sellerPayoutAccounts.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("payouts_seller_idx").on(t.sellerId, t.periodEnd), index("payouts_run_idx").on(t.runId)],
);
