import { oc } from "@orpc/contract";
import { z } from "zod";
import { Paise, Uuid } from "./common";

/**
 * Commission rules (phase2plan.md 4.7). Priority: platform default → category (inherits down the tree) → seller →
 * seller + category → time-boxed promotion; each rule has percent, fixed fee, min, max and valid from/to. Overlapping
 * active rules for the same scope, category and seller are refused by the database (commission_rules_no_overlap).
 * Every change is a request that a second staff member approves (approval kind `commission_change`), and applies
 * only to orders placed after its start time: each order keeps the commission worked out when it was placed.
 * Reading needs commission.view (finance, admin, owner); proposing needs commission.manage (admin, owner).
 */

export const COMMISSION_RULE_SCOPES = ["platform", "category", "seller", "seller_category", "promotion"] as const;
export type CommissionRuleScope = (typeof COMMISSION_RULE_SCOPES)[number];
export const COMMISSION_RULE_STATUSES = ["active", "pending_approval", "retired"] as const;

const Reason = z.string().trim().min(3).max(500);
/** Basis points: 1250 = 12.5%. The database allows up to 50%. */
const Bps = z.number().int().min(0).max(5000);
const CategoryPath = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^[a-z0-9_]+(\.[a-z0-9_]+)*$/, "Pick a category from the list.");

export const CommissionRuleRow = z.object({
  id: Uuid,
  scope: z.enum(COMMISSION_RULE_SCOPES),
  categoryPath: z.string().nullable(),
  /** "Grocery › Rice" for the category path, or null. */
  categoryName: z.string().nullable(),
  sellerId: Uuid.nullable(),
  sellerName: z.string().nullable(),
  percentBps: z.number().int(),
  fixedPaise: Paise,
  minPaise: Paise.nullable(),
  maxPaise: Paise.nullable(),
  priority: z.number().int(),
  validFrom: z.string(),
  validTo: z.string().nullable(),
  note: z.string().nullable(),
  status: z.enum(COMMISSION_RULE_STATUSES),
  /** Active and inside its dates now: prices new orders. */
  live: z.boolean(),
  /** Active but starting later. */
  scheduled: z.boolean(),
  createdBy: z.string().nullable(),
  approvedBy: z.string().nullable(),
  approvedAt: z.string().nullable(),
  retiredAt: z.string().nullable(),
  createdAt: z.string(),
  /** The pending approval request for this rule (a new rule, or ending this one), if any. */
  pendingApprovalId: Uuid.nullable(),
  /** What the pending request does: "add" (this pending rule), "replace" (a pending rule replacing an active one), "end". */
  pendingAction: z.enum(["add", "replace", "end"]).nullable(),
  /** For a pending replacement: the active rule it replaces. */
  replacesId: Uuid.nullable(),
  /** True when the pending request was made by the caller (they can withdraw it, not approve it). */
  pendingMine: z.boolean(),
});
export type CommissionRuleRow = z.infer<typeof CommissionRuleRow>;

export const CommissionCategoryOption = z.object({
  path: z.string(),
  name: z.string(),
  depth: z.number().int(),
  gstRateBps: z.number().int(),
});
export type CommissionCategoryOption = z.infer<typeof CommissionCategoryOption>;

export const CommissionSellerOption = z.object({
  id: Uuid,
  name: z.string(),
  status: z.string(),
  ownStore: z.boolean(),
});
export type CommissionSellerOption = z.infer<typeof CommissionSellerOption>;

export const CommissionRuleInput = z
  .object({
    scope: z.enum(COMMISSION_RULE_SCOPES),
    categoryPath: CategoryPath.nullable().default(null),
    sellerId: Uuid.nullable().default(null),
    percentBps: Bps,
    fixedPaise: z.number().int().min(0).max(10_000_000).default(0),
    minPaise: z.number().int().min(0).max(10_000_000).nullable().default(null),
    maxPaise: z.number().int().min(0).max(10_000_000).nullable().default(null),
    /** Breaks ties between two rules of the same kind; higher wins. */
    priority: z.number().int().min(-100).max(100).default(0),
    /** When it starts pricing new orders. Omit = as soon as it is approved. */
    validFrom: z.iso.datetime({ offset: true }).nullable().default(null),
    /** When it stops. Required for a promotion. */
    validTo: z.iso.datetime({ offset: true }).nullable().default(null),
    /** Shown in the rule list ("Festive offer for handloom"). */
    note: z.string().trim().max(200).nullable().default(null),
  })
  .strict();
export type CommissionRuleInput = z.infer<typeof CommissionRuleInput>;

export const CommissionCalcResult = z.object({
  saleValuePaise: Paise,
  /** The rule that applies (most specific, then priority), or null when none matches. */
  rule: z
    .object({
      id: Uuid,
      scope: z.enum(COMMISSION_RULE_SCOPES),
      label: z.string(),
      percentBps: z.number().int(),
      fixedPaise: Paise,
      minPaise: Paise.nullable(),
      maxPaise: Paise.nullable(),
    })
    .nullable(),
  /** The shop is NEIKart's own store: no commission is charged (phase2plan.md 4.18). */
  ownStore: z.boolean(),
  commissionPaise: Paise,
  gstOnCommissionPaise: Paise,
  tcsPaise: Paise,
  tdsPaise: Paise,
  /** For an online order (docs/adr/017-payment-fee.md): the payment fee the shop pays and its GST, at today's setting. */
  paymentMethod: z.enum(["online", "cod"]).default("online"),
  paymentFeePaise: Paise.default(0),
  gstOnPaymentFeePaise: Paise.default(0),
  paymentFeeBps: z.number().int().default(0),
  sellerGetsPaise: Paise,
  /** The GST rate of the item used for TCS (the category's default). */
  gstRateBps: z.number().int(),
  seller: z
    .object({ id: Uuid, name: z.string(), gstRegistered: z.boolean(), hasPan: z.boolean(), tdsExempt: z.boolean() })
    .nullable(),
  categoryName: z.string(),
  at: z.string(),
});
export type CommissionCalcResult = z.infer<typeof CommissionCalcResult>;

export const adminCommissionContract = {
  commission: {
    /** Every rule (newest first within each kind) and the pickers for the form. commission.view. */
    rules: oc
      .input(
        z
          .object({
            status: z.enum(["current", "pending", "retired", "all"]).default("current"),
            scope: z.enum(COMMISSION_RULE_SCOPES).optional(),
            sellerId: Uuid.optional(),
          })
          .strict(),
      )
      .output(
        z.object({
          items: z.array(CommissionRuleRow),
          counts: z.object({ current: z.number().int(), pending: z.number().int(), retired: z.number().int() }),
          categories: z.array(CommissionCategoryOption),
          sellers: z.array(CommissionSellerOption),
          canManage: z.boolean(),
        }),
      ),
    /**
     * Asks for a new rule, or a replacement for `replacesId` (which then ends when the new one starts). Creates a
     * pending rule and an approval request; nothing changes until someone else approves it. commission.manage.
     */
    propose: oc
      .input(z.object({ rule: CommissionRuleInput, replacesId: Uuid.optional(), reason: Reason }).strict())
      .output(z.object({ ruleId: Uuid, approvalId: Uuid, expiresAt: z.string() })),
    /** Asks to end an active rule at `endAt` (default: when approved). commission.manage. */
    end: oc
      .input(
        z
          .object({ id: Uuid, endAt: z.iso.datetime({ offset: true }).nullable().default(null), reason: Reason })
          .strict(),
      )
      .output(z.object({ approvalId: Uuid, expiresAt: z.string() })),
    /** The person who asked takes back their pending request (the pending rule is dropped). commission.manage. */
    withdraw: oc
      .input(z.object({ approvalId: Uuid }).strict())
      .output(z.object({ ok: z.literal(true) })),
    /**
     * The live calculator: what a sale of this value in this category by this shop pays, with the same domain
     * functions as checkout. `at` (default now) shows the effect of scheduled rules. commission.view.
     */
    calculate: oc
      .input(
        z
          .object({
            saleValuePaise: z.number().int().min(100).max(100_000_000),
            categoryPath: CategoryPath,
            sellerId: Uuid.nullable().default(null),
            at: z.iso.datetime({ offset: true }).nullable().default(null),
            /** How the customer pays: the payment fee applies to online orders only. */
            paymentMethod: z.enum(["online", "cod"]).default("online"),
          })
          .strict(),
      )
      .output(CommissionCalcResult),
  },
};
