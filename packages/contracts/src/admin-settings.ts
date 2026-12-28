import { oc } from "@orpc/contract";
import { z } from "zod";
import { PAYMENT_FEE_MAX_BPS } from "@toumun/domain";
import { Paise } from "./common";

/**
 * Settings (phase2plan.md 4.15, super admin: settings.manage). Each section is one `settings` row (key in brackets)
 * and every save is audited with before and after:
 *   business [platform] · money [payouts + approvals + money] · orders [orders] · apps [app] · feature flags.
 * COD rules (admin.updateCod), delivery charges (admin.saveDeliveryFeeRule) and the one-hour numbers
 * (admin.delivery.saveExpressSettings) keep their own procedures; the Settings page edits them in place.
 */

const Email = z.email().max(254);
const Version = z
  .string()
  .trim()
  .max(20)
  .regex(/^\d+(\.\d+){0,3}$/, "Write the version as numbers and dots, like 1.4.2");
const StoreUrl = z
  .string()
  .trim()
  .max(300)
  .regex(/^https:\/\/\S+$/, "Start with https:// and leave no spaces");
const Opt = <T extends z.ZodType>(t: T) => z.union([t, z.literal("")]);

// Business, grievance officer and support ---------------------------------------------------------------------------

export const BusinessSettings = z
  .object({
    /** On invoices and legal pages. */
    legalName: z.string().trim().min(2).max(120),
    tradeName: z.string().trim().max(80).default(""),
    gstin: Opt(
      z
        .string()
        .trim()
        .toUpperCase()
        .regex(/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, "That doesn't look like a GSTIN (15 letters and digits)"),
    ).default(""),
    address: z.string().trim().min(5).max(200),
    supportPhone: z.string().trim().min(6).max(20),
    /** Shown on the site, used as every email's Reply-To and for "Report a problem". */
    supportEmail: Email,
    grievanceOfficer: z.string().trim().min(2).max(120),
    grievanceEmail: Opt(Email).default(""),
    grievancePhone: z.string().trim().max(20).default(""),
    /** Who receives "Report a problem" emails. Empty → the support email. */
    reportProblemEmails: z.array(Email).max(10).default([]),
  })
  .strict();
export type BusinessSettings = z.infer<typeof BusinessSettings>;

// Money -------------------------------------------------------------------------------------------------------------

export const GATEWAY_FEE_POLICIES = ["platform", "seller"] as const;

export const MoneySettings = z
  .object({
    /**
     * Who bears the payment fee on online orders (docs/adr/017-payment-fee.md): "seller" = the shop pays a fixed
     * rate + 18% GST, taken from its payout; "platform" = NEIKart absorbs it. Cash on delivery never has one.
     */
    gatewayFeePolicy: z.enum(GATEWAY_FEE_POLICIES),
    /** The shop's payment fee rate in basis points (200 = 2.00%), used when gatewayFeePolicy is "seller". */
    paymentFeeBps: z.number().int().min(0).max(PAYMENT_FEE_MAX_BPS),
    /** 0 = Sunday … 6 = Saturday (settings.payouts.weekday). */
    payoutWeekday: z.number().int().min(0).max(6),
    minPayoutPaise: z.number().int().min(0).max(10_000_000),
    /** A new shop's first payout waits this many days after approval. */
    newSellerHoldDays: z.number().int().min(0).max(365),
    /** Above these, a second person must approve (settings.approvals). */
    refundSelfLimitPaise: z.number().int().min(0).max(100_000_000),
    payoutRunLimitPaise: z.number().int().min(0).max(1_000_000_000),
    adjustmentLimitPaise: z.number().int().min(0).max(100_000_000),
    approvalExpiryHours: z.number().int().min(1).max(168),
  })
  .strict();
export type MoneySettings = z.infer<typeof MoneySettings>;

/**
 * What a save sends: the settings, plus why, when the save needs a second person's approval (any payment fee rise or
 * switch to "shops pay", or raising a second-approver limit). One reason covers both requests.
 */
export const MoneySettingsSave = MoneySettings.extend({
  paymentFeeReason: z.string().trim().max(300).default(""),
});
export type MoneySettingsSave = z.input<typeof MoneySettingsSave>;

/** A payment fee rise waiting for approval (approval kind `payment_fee_change`); the old rate applies until then. */
export const PaymentFeePending = z.object({
  approvalId: z.string(),
  gatewayFeePolicy: z.enum(GATEWAY_FEE_POLICIES),
  paymentFeeBps: z.number().int(),
  requestedBy: z.string().nullable(),
  expiresAt: z.string(),
  mine: z.boolean(),
});
export type PaymentFeePending = z.infer<typeof PaymentFeePending>;

/** Raised second-approver limits waiting for approval (kind `approval_limits_change`); the current limits apply until then. */
export const ApprovalLimitsPending = z.object({
  approvalId: z.string(),
  refundSelfLimitPaise: z.number().int(),
  payoutRunLimitPaise: z.number().int(),
  adjustmentLimitPaise: z.number().int(),
  requestedBy: z.string().nullable(),
  expiresAt: z.string(),
  mine: z.boolean(),
});
export type ApprovalLimitsPending = z.infer<typeof ApprovalLimitsPending>;

export const MoneySettingsView = MoneySettings.extend({
  paymentFeePending: PaymentFeePending.nullable().default(null),
  approvalLimitsPending: ApprovalLimitsPending.nullable().default(null),
});
export type MoneySettingsView = z.infer<typeof MoneySettingsView>;

// Orders ------------------------------------------------------------------------------------------------------------

export const OrderSettings = z
  .object({
    /** Minutes a shop has to accept a normal (not 1-hour) order before it's cancelled. */
    sellerAcceptMinutes: z.number().int().min(10).max(240),
    /** What a customer is offered when a 1-hour delivery is late. Empty = not decided yet. */
    lateDeliveryOffer: z.string().trim().max(300).default(""),
  })
  .strict();
export type OrderSettings = z.infer<typeof OrderSettings>;

// Apps: minimum versions and maintenance ------------------------------------------------------------------------------

export const AppPlatformSettings = z
  .object({
    /** Older apps must update before they can be used. Empty = no minimum. */
    minVersion: Opt(Version),
    storeUrl: Opt(StoreUrl),
  })
  .strict();

export const AppSettings = z
  .object({
    customer: z.object({ ios: AppPlatformSettings, android: AppPlatformSettings }).strict(),
    seller: z.object({ ios: AppPlatformSettings, android: AppPlatformSettings }).strict(),
    maintenance: z
      .object({
        /** Show the banner on the website and in the apps. */
        on: z.boolean(),
        message: z.string().trim().max(200),
      })
      .strict(),
  })
  .strict()
  .refine((v) => !v.maintenance.on || v.maintenance.message.length >= 5, {
    message: "Write the message customers will see (at least 5 characters)",
    path: ["maintenance", "message"],
  });
export type AppSettings = z.infer<typeof AppSettings>;

// Feature flags -----------------------------------------------------------------------------------------------------

export const FLAG_ROLES = ["guest", "customer", "seller", "rider", "support", "finance", "catalog", "admin", "superadmin"] as const;

export const FeatureFlagInput = z
  .object({
    key: z
      .string()
      .trim()
      .min(2)
      .max(60)
      .regex(/^[a-z][a-z0-9_]*$/, "Use lower-case letters, digits and _ (like whatsapp_updates)"),
    description: z.string().trim().max(200).default(""),
    enabled: z.boolean(),
    roles: z.array(z.enum(FLAG_ROLES)).max(FLAG_ROLES.length).default([]),
    localities: z.array(z.string().trim().min(2).max(80)).max(50).default([]),
    platforms: z.array(z.enum(["web", "ios", "android"])).max(3).default([]),
    minAppVersion: Opt(Version).default(""),
    /** Empty = everyone who matches. */
    percentage: z.number().int().min(0).max(100).nullable().default(null),
  })
  .strict();
export type FeatureFlagInput = z.infer<typeof FeatureFlagInput>;

export const FeatureFlagRow = z.object({
  key: z.string(),
  description: z.string(),
  enabled: z.boolean(),
  roles: z.array(z.string()),
  localities: z.array(z.string()),
  platforms: z.array(z.string()),
  minAppVersion: z.string().nullable(),
  percentage: z.number().int().nullable(),
  updatedAt: z.string(),
  updatedBy: z.string().nullable(),
});
export type FeatureFlagRow = z.infer<typeof FeatureFlagRow>;

// Everything for the page -----------------------------------------------------------------------------------------

export const PlatformSettingsView = z.object({
  business: BusinessSettings,
  money: MoneySettingsView,
  orders: OrderSettings.extend({
    /** Fixed: an unpaid online order is cancelled after this (the Cashfree link lives 20 minutes). */
    unpaidCancelMinutes: z.number().int(),
  }),
  apps: AppSettings,
  flags: z.array(FeatureFlagRow),
  /** Localities for the flag editor. */
  localities: z.array(z.string()),
  /** Settings key → when and by whom it last changed. */
  changed: z.record(z.string(), z.object({ at: z.string(), by: z.string().nullable() })),
  /** Shown next to money limits. */
  refundLimitDefaultPaise: Paise,
});
export type PlatformSettingsView = z.infer<typeof PlatformSettingsView>;

export const adminSettingsContract = {
  platform: {
    get: oc.input(z.object({}).strict()).output(PlatformSettingsView),
    saveBusiness: oc.input(BusinessSettings).output(BusinessSettings),
    saveMoney: oc.input(MoneySettingsSave).output(MoneySettingsView),
    saveOrders: oc.input(OrderSettings).output(OrderSettings),
    saveApps: oc.input(AppSettings).output(AppSettings),
  },
  flags: {
    list: oc.input(z.object({}).strict()).output(z.array(FeatureFlagRow)),
    save: oc
      .input(z.object({ flag: FeatureFlagInput, isNew: z.boolean().default(false) }).strict())
      .output(FeatureFlagRow),
    remove: oc
      .input(z.object({ key: z.string().trim().min(2).max(60), reason: z.string().trim().min(3).max(300) }).strict())
      .output(z.object({ ok: z.literal(true) })),
  },
};
