import { oc } from "@orpc/contract";
import { ORDER_STATUSES } from "@toumun/domain";
import { z } from "zod";
import { Paise, Uuid } from "./common";

/**
 * Admin operations added for Phase 1 (phase1plan.md 8.3, 9.6, 9.7, 9.12, 9.13): rider reassignment, the
 * on-time report, the sales feed, sign-in statistics and delivery-fee rules. Spread into adminContract.
 */

const Reason = z.string().trim().min(3).max(500);

// Rider reassignment (8.3: "the admin can reassign") -------------------------------------------

export const AdminRiderOption = z.object({
  id: Uuid,
  name: z.string(),
  phone: z.string().nullable(),
  onDuty: z.boolean(),
  activeJobs: z.number().int(),
});
export type AdminRiderOption = z.infer<typeof AdminRiderOption>;

// On-time report (9.12) -------------------------------------------------------------------------

export const OnTimeRow = z.object({
  id: Uuid,
  name: z.string(),
  /** 1-hour deliveries completed in the period (the ones with a promise to keep). */
  delivered: z.number().int(),
  onTime: z.number().int(),
  late: z.number().int(),
  /** Whole percent, null when nothing was delivered. */
  onTimePercent: z.number().int().nullable(),
  /** Average minutes late across late deliveries, null when none were late. */
  avgLateMinutes: z.number().int().nullable(),
});
export type OnTimeRow = z.infer<typeof OnTimeRow>;

/** Average minutes from placing to each step, for 1-hour orders delivered in the period (null: no data). */
export const OnTimeStageMinutes = z.object({
  accept: z.number().nullable(),
  pack: z.number().nullable(),
  pickUp: z.number().nullable(),
  deliver: z.number().nullable(),
});
export type OnTimeStageMinutes = z.infer<typeof OnTimeStageMinutes>;

export const OnTimeDayRow = OnTimeRow.omit({ id: true, name: true }).extend({ date: z.string() });
export type OnTimeDayRow = z.infer<typeof OnTimeDayRow>;

export const OnTimeReport = z.object({
  days: z.number().int(),
  overall: OnTimeRow.omit({ id: true, name: true }),
  shops: z.array(OnTimeRow),
  riders: z.array(OnTimeRow),
  /** One row per day in the period, oldest first (days with no 1-hour deliveries included). */
  byDay: z.array(OnTimeDayRow).default([]),
  /** Where time goes: each step's average minutes after the order was placed (accept, packed, picked up, delivered). */
  stages: OnTimeStageMinutes.default({ accept: null, pack: null, pickUp: null, deliver: null }),
});
export type OnTimeReport = z.infer<typeof OnTimeReport>;

// Sales feed (9.6: "panel bell and 'Sales' feed") ----------------------------------------------

export const AdminSaleRow = z.object({
  sellerOrderId: Uuid,
  orderId: Uuid,
  orderNo: z.string(),
  subOrderNo: z.string(),
  storeName: z.string(),
  locality: z.string(),
  paymentMethod: z.enum(["online", "cod"]),
  totalPaise: Paise,
  itemCount: z.number().int(),
  status: z.enum(ORDER_STATUSES),
  statusLabel: z.string(),
  express: z.boolean(),
  placedAt: z.string(),
});
export type AdminSaleRow = z.infer<typeof AdminSaleRow>;

// Sign-in statistics (9.13: "OTPs sent / sign-ins by method") ----------------------------------

export const SIGN_IN_METHODS = [
  "phone_otp",
  "google",
  "apple",
  "email",
  "passkey",
  "admin_password",
  "other",
] as const;
export const SIGN_IN_METHOD_LABEL: Record<(typeof SIGN_IN_METHODS)[number], string> = {
  phone_otp: "Phone code",
  google: "Google",
  apple: "Apple",
  email: "Email and password",
  passkey: "Passkey",
  admin_password: "Staff password",
  other: "Other",
};

export const SignInStats = z.object({
  days: z.number().int(),
  otpsSent: z.number().int(),
  otpsSentToday: z.number().int(),
  signIns: z.number().int(),
  byMethod: z.array(z.object({ method: z.string(), label: z.string(), count: z.number().int() })),
  daily: z.array(
    z.object({ date: z.string(), otpsSent: z.number().int(), signIns: z.number().int() }),
  ),
});
export type SignInStats = z.infer<typeof SignInStats>;

// Delivery fee rules (9.7) ----------------------------------------------------------------------

export const DELIVERY_FEE_SCOPES = ["platform", "zone", "store"] as const;
export type DeliveryFeeScope = (typeof DELIVERY_FEE_SCOPES)[number];

export const DeliveryFeeRule = z.object({
  id: Uuid,
  scope: z.enum(DELIVERY_FEE_SCOPES),
  zoneId: Uuid.nullable(),
  zoneName: z.string().nullable(),
  storeId: Uuid.nullable(),
  storeName: z.string().nullable(),
  feePaise: Paise,
  freeAbovePaise: Paise.nullable(),
  /** Optional extra per whole km beyond `includedKm` (shop → customer). Null = flat fee only. */
  perKmPaise: Paise.nullable().default(null),
  includedKm: z.number().int().default(0),
  active: z.boolean(),
  /** When the rule starts to price new orders (orders already placed keep their own charge). */
  validFrom: z.string().default(""),
  updatedAt: z.string(),
});
export type DeliveryFeeRule = z.infer<typeof DeliveryFeeRule>;

export const DeliveryFeeRuleInput = z
  .object({
    /** Absent to add a rule. */
    id: Uuid.optional(),
    scope: z.enum(DELIVERY_FEE_SCOPES),
    zoneId: Uuid.nullable().default(null),
    storeId: Uuid.nullable().default(null),
    feePaise: z.number().int().min(0).max(100_000),
    freeAbovePaise: z.number().int().min(0).max(10_000_000).nullable(),
    /** ₹0–₹100 per km beyond the first `includedKm` km; null for a flat fee. */
    perKmPaise: z.number().int().min(0).max(10_000).nullable().default(null),
    includedKm: z.number().int().min(0).max(50).default(0),
    active: z.boolean().default(true),
    /** Start time (ISO). Absent = now; may be in the future, never more than 5 minutes in the past. */
    validFrom: z.iso.datetime({ offset: true }).optional(),
  })
  .strict();
export type DeliveryFeeRuleInput = z.infer<typeof DeliveryFeeRuleInput>;

export const adminOpsContract = {
  /** Riders the admin can hand a job to, on duty first. */
  riderOptions: oc.input(z.object({}).strict()).output(z.array(AdminRiderOption)),
  /** Give a delivery to another rider (or a first rider). Audited; both riders are told. */
  assignRider: oc
    .input(z.object({ sellerOrderId: Uuid, riderUserId: Uuid, reason: Reason }).strict())
    .output(z.object({ riderName: z.string(), previousRiderName: z.string().nullable() })),
  /** On-time rate of 1-hour deliveries per shop and per rider. */
  onTimeReport: oc
    .input(z.object({ days: z.number().int().min(1).max(365).default(30) }).strict())
    .output(OnTimeReport),
  /** Every order placed, newest first (each shop's part is one row). */
  sales: oc
    .input(
      z
        .object({
          /** ISO time: rows placed before it, for "Show older". */
          before: z.iso.datetime().optional(),
          limit: z.number().int().min(10).max(100).default(50),
        })
        .strict(),
    )
    .output(
      z.object({
        items: z.array(AdminSaleRow),
        today: z.object({ orders: z.number().int(), gmvPaise: Paise }),
        nextBefore: z.string().nullable(),
      }),
    ),
  signInStats: oc
    .input(z.object({ days: z.number().int().min(1).max(90).default(30) }).strict())
    .output(SignInStats),
  deliveryFeeRules: oc.input(z.object({}).strict()).output(
    z.object({
      rules: z.array(DeliveryFeeRule),
      zones: z.array(z.object({ id: Uuid, name: z.string() })),
      stores: z.array(z.object({ id: Uuid, name: z.string() })),
    }),
  ),
  saveDeliveryFeeRule: oc.input(DeliveryFeeRuleInput).output(DeliveryFeeRule),
};
