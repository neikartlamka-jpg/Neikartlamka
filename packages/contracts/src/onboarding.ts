import { oc } from "@orpc/contract";
import { z } from "zod";
import { Paise, Uuid } from "./common";
import { StepUpCode } from "./account-security";
import { BUSINESS_TYPES, KYC_DOC_TYPES } from "./constants";

export type KycDocType = (typeof KYC_DOC_TYPES)[number];

const HHMM = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use a time like 09:00");
const DayHours = z
  .tuple([HHMM, HHMM])
  .refine(([open, close]) => open < close, { message: "Closing time must be after opening time" })
  .nullable();
export const OpeningHours = z.object({
  mon: DayHours,
  tue: DayHours,
  wed: DayHours,
  thu: DayHours,
  fri: DayHours,
  sat: DayHours,
  sun: DayHours,
});
export type OpeningHours = z.infer<typeof OpeningHours>;

const Phone = z.string().regex(/^\+91[6-9]\d{9}$/, "Enter a 10-digit mobile number");
const Pan = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{5}\d{4}[A-Z]$/, "PAN looks like ABCDE1234F");
const Gstin = z
  .string()
  .trim()
  .toUpperCase()
  .regex(
    /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/,
    "GSTIN has 15 characters, like 14ABCDE1234F1Z5",
  );

export const BusinessInput = z
  .object({
    legalName: z.string().trim().min(2).max(120),
    displayName: z.string().trim().min(2).max(60),
    businessType: z.enum(BUSINESS_TYPES),
    /** Sent once over TLS; only the last four characters are kept. Omit to keep the PAN already saved. */
    pan: Pan.optional(),
    panHolderName: z.string().trim().min(2).max(120),
    gstin: Gstin.optional(),
    gstEnrolmentNo: z.string().trim().min(6).max(30).optional(),
    /**
     * The seller ticked "I agree to the seller terms and the privacy policy". Recorded server-side in
     * `consents` (purpose `seller_terms`) with the notice version; needed until the current version is on file.
     */
    acceptTerms: z.boolean().optional(),
    channel: z.enum(["web", "app"]).default("web"),
  })
  .strict();

/** Seller application status names as the client listed them (phase1plan.md 8.1). */
export const SELLER_STATUS_LABEL = {
  none: "Not started",
  draft: "Pending",
  kyc_pending: "Under review",
  needs_changes: "Corrections needed",
  active: "Approved",
  rejected: "Rejected",
  suspended: "Suspended",
} as const;

export const ShopInput = z
  .object({
    name: z.string().trim().min(2).max(60),
    tagline: z.string().trim().max(120).optional(),
    /** The owner's full name. */
    ownerName: z.string().trim().min(2).max(60),
    phone: Phone,
    contactEmail: z
      .string()
      .trim()
      .toLowerCase()
      .email("Enter an email address like name@example.com")
      .max(254),
    line1: z.string().trim().min(3).max(120),
    localityId: Uuid,
    deliveryRadiusM: z.number().int().min(500).max(50_000),
    prepMinutes: z.number().int().min(5).max(240),
    /** Where the shop delivers, as in Shop settings. Omit to keep the current area (radius for a new shop). */
    deliveryMode: z.enum(["radius", "pincodes", "zones"]).optional(),
    deliveryPincodes: z
      .array(
        z
          .string()
          .trim()
          .regex(/^[1-9]\d{5}$/, "Pincodes have 6 digits"),
      )
      .max(50)
      .optional(),
    deliveryLocalities: z.array(z.string().trim().min(2).max(80)).max(100).optional(),
  })
  .strict()
  .refine((v) => v.deliveryMode !== "pincodes" || (v.deliveryPincodes?.length ?? 0) > 0, {
    message: "Add at least one pincode you deliver to",
    path: ["deliveryPincodes"],
  })
  .refine((v) => v.deliveryMode !== "zones" || (v.deliveryLocalities?.length ?? 0) > 0, {
    message: "Choose at least one locality you deliver to",
    path: ["deliveryLocalities"],
  });

export const PayoutInput = z.discriminatedUnion("method", [
  z
    .object({
      method: z.literal("bank"),
      holderName: z.string().trim().min(2).max(120),
      accountNumber: z.string().regex(/^\d{9,18}$/, "Account numbers have 9 to 18 digits"),
      ifsc: z
        .string()
        .trim()
        .toUpperCase()
        .regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, "IFSC looks like SBIN0001234"),
      /** Needed once the shop is live (account.stepUpStart purpose "payout"). */
      stepUpCode: StepUpCode.optional(),
    })
    .strict(),
  z
    .object({
      method: z.literal("upi"),
      holderName: z.string().trim().min(2).max(120),
      upiId: z
        .string()
        .trim()
        .toLowerCase()
        .regex(/^[a-z0-9._-]{2,64}@[a-z]{2,32}$/, "UPI IDs look like name@bank"),
      stepUpCode: StepUpCode.optional(),
    })
    .strict(),
]);

export const OnboardingState = z.object({
  status: z.enum([
    "none",
    "draft",
    "kyc_pending",
    "needs_changes",
    "active",
    "suspended",
    "rejected",
  ]),
  reviewNote: z.string().nullable(),
  business: z
    .object({
      legalName: z.string(),
      displayName: z.string(),
      businessType: z.enum(BUSINESS_TYPES),
      panLast4: z.string().nullable(),
      panHolderName: z.string().nullable(),
      gstin: z.string().nullable(),
      gstEnrolmentNo: z.string().nullable(),
    })
    .nullable(),
  shop: z
    .object({
      name: z.string(),
      tagline: z.string().nullable(),
      ownerName: z.string(),
      phone: z.string(),
      contactEmail: z.string().nullable(),
      line1: z.string(),
      localityId: Uuid.nullable(),
      locality: z.string(),
      pincode: z.string(),
      district: z.string(),
      state: z.string(),
      deliveryRadiusM: z.number().int(),
      deliveryMode: z.enum(["radius", "pincodes", "zones"]).default("radius"),
      deliveryPincodes: z.array(z.string()).default([]),
      deliveryLocalities: z.array(z.string()).default([]),
      prepMinutes: z.number().int(),
    })
    .nullable(),
  payout: z
    .object({
      method: z.enum(["bank", "upi"]),
      holderName: z.string(),
      accountLast4: z.string().nullable(),
      ifsc: z.string().nullable(),
      upiId: z.string().nullable(),
      /**
       * NEIKart staff typed this account in when they registered the shop for its owner. The owner checks it on the
       * summary before sending the application (their own "Send for review" is the confirmation), or replaces it.
       */
      addedByStaff: z.boolean().default(false),
    })
    .nullable(),
  docs: z.array(
    z.object({
      docType: z.enum(KYC_DOC_TYPES),
      status: z.enum(["pending", "approved", "rejected"]),
      rejectReason: z.string().nullable(),
      uploadedAt: z.string(),
    }),
  ),
  /** True once the current seller terms and privacy notice are accepted and on file. */
  termsAccepted: z.boolean(),
  /** Plain-language list of what is still needed before the shop can be sent for review. */
  missing: z.array(z.string()),
  /**
   * The platform's own store (phase2plan.md 4.18): staff run it from the admin panel, so the seller website and
   * app show "managed from the admin panel" instead of the shop.
   */
  platformStore: z.boolean().default(false),
});
export type OnboardingState = z.infer<typeof OnboardingState>;

/** How a shop says where it delivers (phase1plan.md, onboarding step 4). */
export const DELIVERY_MODES = ["radius", "pincodes", "zones"] as const;
export type DeliveryMode = (typeof DELIVERY_MODES)[number];

export const ShopSettings = z.object({
  name: z.string(),
  slug: z.string(),
  tagline: z.string().nullable(),
  story: z.string().nullable(),
  phone: z.string(),
  address: z.string(),
  isOpen: z.boolean(),
  prepMinutes: z.number().int(),
  deliveryRadiusM: z.number().int(),
  /** radius: within deliveryRadiusM of the shop; pincodes: only these pincodes; zones: only these localities. */
  deliveryMode: z.enum(DELIVERY_MODES).default("radius"),
  deliveryPincodes: z.array(z.string()).default([]),
  deliveryLocalities: z.array(z.string()).default([]),
  /** Read-only: the charge customers pay from this shop, set by the admin (shop exception, zone or platform rule). */
  deliveryFeePaise: Paise,
  freeDeliveryAbovePaise: Paise.nullable(),
  /** True when admin zone rules are live, so customers in some delivery zones pay a different charge. */
  deliveryFeeVariesByZone: z.boolean().default(false),
  minOrderPaise: Paise,
  openingHours: OpeningHours,
});
export type ShopSettings = z.infer<typeof ShopSettings>;

/**
 * What a shop may change itself. The delivery charge and the free-delivery threshold are missing on
 * purpose: the client wants delivery charges set by the admin only (phase1plan.md section 9.7).
 */
export const ShopSettingsInput = z
  .object({
    tagline: z.string().trim().max(120).nullable(),
    story: z.string().trim().max(1200).nullable(),
    phone: Phone,
    prepMinutes: z.number().int().min(5).max(240),
    deliveryRadiusM: z.number().int().min(500).max(50_000),
    minOrderPaise: Paise.max(1_000_000),
    openingHours: OpeningHours,
    /** Omit to keep the current delivery area. */
    deliveryMode: z.enum(DELIVERY_MODES).optional(),
    deliveryPincodes: z
      .array(
        z
          .string()
          .trim()
          .regex(/^[1-9]\d{5}$/, "Pincodes have 6 digits"),
      )
      .max(50)
      .optional(),
    deliveryLocalities: z.array(z.string().trim().min(2).max(80)).max(100).optional(),
  })
  .strict()
  .refine((v) => v.deliveryMode !== "pincodes" || (v.deliveryPincodes?.length ?? 0) > 0, {
    message: "Add at least one pincode you deliver to",
    path: ["deliveryPincodes"],
  })
  .refine((v) => v.deliveryMode !== "zones" || (v.deliveryLocalities?.length ?? 0) > 0, {
    message: "Choose at least one locality you deliver to",
    path: ["deliveryLocalities"],
  });

const Empty = z.object({}).strict();

/** Opening a shop: any signed-in person can start, staff review before it goes live. */
export const onboardingContract = {
  state: oc.input(Empty).output(OnboardingState),
  saveBusiness: oc.input(BusinessInput).output(OnboardingState),
  saveShop: oc.input(ShopInput).output(OnboardingState),
  savePayout: oc.input(PayoutInput).output(OnboardingState),
  submit: oc.input(Empty).output(OnboardingState),
  settings: oc.input(Empty).output(ShopSettings),
  updateSettings: oc.input(ShopSettingsInput).output(ShopSettings),
};
