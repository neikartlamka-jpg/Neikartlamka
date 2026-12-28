import { oc } from "@orpc/contract";
import { z } from "zod";
import { Paise, Uuid } from "./common";
import { KYC_DOC_TYPES } from "./constants";
import { BusinessInput, PayoutInput, ShopInput } from "./onboarding";

/**
 * Sellers module of the admin panel (phase2plan.md 4.2): the approval queue (split view with documents and a
 * checklist), templated "request changes" reasons, suspend / reactivate with typed confirmation (hides listings,
 * holds payouts), the seller's full profile (performance, money, holds), a read-only "view as seller" and
 * "Register a seller" on a shopkeeper's behalf. Spread into adminContract as `admin.sellerAdmin.*`.
 * Permissions: reading = sellers.view, deciding / registering / suspending = sellers.review.
 */

// Status names as the client listed them (phase2plan.md 4.2) ------------------------------------------------------

/** draft = Pending (application not finished or not sent), kyc_pending = Under review, needs_changes = Corrections needed. */
export const SELLER_STATUS_NAMES = {
  draft: "Pending",
  kyc_pending: "Under review",
  needs_changes: "Corrections needed",
  active: "Approved",
  rejected: "Rejected",
  suspended: "Suspended",
} as const;

// Checklist and templated reasons ---------------------------------------------------------------------------------

/** What a reviewer confirms before approving (phase2plan.md 4.2). */
export const SELLER_CHECKS = ["pan_name", "gstin", "bank", "shop_photo", "location"] as const;
export type SellerCheck = (typeof SELLER_CHECKS)[number];

/**
 * Reasons a reviewer picks for "Request changes" or "Reject". `text` is what the seller reads (in the app, by
 * email and SMS); `doc` marks that uploaded paper as rejected so the seller's form asks for a new one.
 */
export const SELLER_CHANGE_REASONS = {
  pan_unclear: { label: "PAN card photo is unclear", text: "Your PAN card photo is unclear. Upload a sharp photo where every letter can be read.", doc: "pan" },
  pan_name_mismatch: { label: "Name doesn't match the PAN", text: "The name on your PAN card doesn't match the business or owner name. Correct the name or upload the right PAN.", doc: "pan" },
  gst_invalid: { label: "GSTIN not valid", text: "Your GSTIN couldn't be verified. Check the 15 characters, or give your GST enrolment number instead.", doc: "gst_certificate" },
  bank_mismatch: { label: "Bank account name doesn't match", text: "The name on your bank account doesn't match your business or PAN. Add an account in the same name.", doc: null },
  shop_photo_missing: { label: "Shop photo not real or missing", text: "We need a real photo of your shop front, with the shop name board if you have one.", doc: "shop_photo" },
  owner_photo_unclear: { label: "Owner photo unclear", text: "Your photo is unclear. Upload a clear photo of your face.", doc: "owner_photo" },
  address_proof_unclear: { label: "Address proof unclear", text: "Your address proof is unclear or doesn't show the shop address. Upload a clear copy.", doc: "address_proof" },
  location_wrong: { label: "Shop location looks wrong", text: "The shop location on the map doesn't match the address. Check the locality and address line.", doc: null },
  fssai_missing: { label: "FSSAI licence needed", text: "Shops selling food need an FSSAI registration or licence. Upload it to continue.", doc: "fssai" },
} as const satisfies Record<string, { label: string; text: string; doc: (typeof KYC_DOC_TYPES)[number] | null }>;
export type SellerChangeReason = keyof typeof SELLER_CHANGE_REASONS;
export const SELLER_CHANGE_REASON_CODES = Object.keys(SELLER_CHANGE_REASONS) as [SellerChangeReason, ...SellerChangeReason[]];

const Note = z.string().trim().min(3).max(500);
const Search = z.string().trim().max(80).optional();

// Queue -------------------------------------------------------------------------------------------------------------

export const SellerQueueSummary = z.object({
  /** Applications sent and waiting for a decision (Under review). */
  underReview: z.number().int(),
  /** Sent back to the seller and not yet re-sent (Corrections needed). */
  correctionsNeeded: z.number().int(),
  /** Registered by staff, waiting for the shopkeeper to sign in, accept the terms and send. */
  awaitingSeller: z.number().int(),
  /** Under review for more than 48 hours. */
  overdue: z.number().int(),
  oldestWaitingSince: z.string().nullable(),
});
export type SellerQueueSummary = z.infer<typeof SellerQueueSummary>;

export const SellerQueueRow = z.object({
  id: Uuid,
  storeName: z.string(),
  legalName: z.string(),
  ownerName: z.string(),
  locality: z.string().nullable(),
  status: z.enum(["kyc_pending", "needs_changes", "draft"]),
  submittedAt: z.string(),
  documentCount: z.number().int(),
  registeredByStaff: z.boolean(),
  /** Automatic checks that passed, of SELLER_CHECKS.length. */
  checksPassed: z.number().int(),
});
export type SellerQueueRow = z.infer<typeof SellerQueueRow>;

export const CheckState = z.enum(["pass", "fail", "warn", "manual"]);
export type CheckState = z.infer<typeof CheckState>;

export const SellerCheckResult = z.object({
  key: z.enum(SELLER_CHECKS),
  /** pass/fail = the system could tell; warn = probably fine, look again; manual = only a person can judge. */
  state: CheckState,
  /** One plain sentence: what the system found. */
  detail: z.string(),
});
export type SellerCheckResult = z.infer<typeof SellerCheckResult>;

export const SellerReviewDoc = z.object({
  id: Uuid,
  docType: z.enum(KYC_DOC_TYPES),
  kind: z.enum(["pdf", "image"]),
  status: z.enum(["pending", "approved", "rejected"]),
  rejectReason: z.string().nullable(),
  uploadedAt: z.string(),
});

export const SellerReview = z.object({
  id: Uuid,
  status: z.enum(["draft", "kyc_pending", "needs_changes", "active", "suspended", "rejected"]),
  storeName: z.string(),
  legalName: z.string(),
  displayName: z.string(),
  businessType: z.string(),
  panHolderName: z.string().nullable(),
  panLast4: z.string().nullable(),
  gstin: z.string().nullable(),
  gstEnrolmentNo: z.string().nullable(),
  ownerName: z.string(),
  /** Masked (+91 98•••••123); Reveal is logged. */
  ownerPhoneMasked: z.string().nullable(),
  submittedAt: z.string(),
  reviewNote: z.string().nullable(),
  registeredBy: z.string().nullable(),
  /** The person looking registered this shop for its owner, so someone else has to approve it. */
  registeredByMe: z.boolean().default(false),
  termsAccepted: z.boolean(),
  store: z
    .object({
      address: z.string(),
      locality: z.string(),
      pincode: z.string(),
      district: z.string(),
      lat: z.number(),
      lng: z.number(),
      /** Opens the point on a map (new tab). */
      mapUrl: z.string(),
      inServiceArea: z.boolean(),
    })
    .nullable(),
  payout: z
    .object({
      method: z.enum(["bank", "upi"]),
      holderName: z.string(),
      masked: z.string(),
      ifsc: z.string().nullable(),
      nameAtBank: z.string().nullable(),
      /** verified = penny drop passed; failed = checked and didn't match; pending = not checked yet; not_configured = no Cashfree Payouts keys. */
      verification: z.enum(["verified", "failed", "pending", "not_configured"]),
    })
    .nullable(),
  documents: z.array(SellerReviewDoc),
  checks: z.array(SellerCheckResult),
  /** Decisions open now (empty when nothing can be decided). */
  actions: z.array(z.enum(["approve", "request_changes", "reject"])),
});
export type SellerReview = z.infer<typeof SellerReview>;

export const SellerDecisionInput = z
  .object({
    id: Uuid,
    decision: z.enum(["approve", "request_changes", "reject"]),
    reasons: z.array(z.enum(SELLER_CHANGE_REASON_CODES)).max(SELLER_CHANGE_REASON_CODES.length).default([]),
    /** Anything else to tell the seller (shown after the picked reasons). */
    note: z.string().trim().max(500).optional(),
    /** What the reviewer ticked. Approving needs every check ticked. */
    checklist: z.partialRecord(z.enum(SELLER_CHECKS), z.boolean()).default({}),
  })
  .strict();
export type SellerDecisionInput = z.infer<typeof SellerDecisionInput>;

// Profile --------------------------------------------------------------------------------------------------------

export const SellerProfile = z.object({
  id: Uuid,
  registeredBy: z.string().nullable(),
  /** The person looking registered this shop for its owner, so someone else has to approve it. */
  registeredByMe: z.boolean().default(false),
  termsAccepted: z.boolean(),
  suspendedAt: z.string().nullable(),
  suspendReason: z.string().nullable(),
  metrics: z.object({
    orders: z.number().int(),
    orders30d: z.number().int(),
    /** Share of delivered orders returned, 0–100 (null with no delivered orders). */
    returnRatePct: z.number().nullable(),
    /** Share of orders cancelled (by anyone), 0–100. */
    cancelRatePct: z.number().nullable(),
    /** Average minutes from order to the shop accepting. */
    avgAcceptMinutes: z.number().nullable(),
    /** Average minutes from order to "ready for pickup". */
    avgShipMinutes: z.number().nullable(),
  }),
  money: z.object({
    /** sellerMoney(): payable now (delivered, past holds). */
    owedNowPaise: Paise,
    earningsPaise: Paise,
    /** seller_payable ledger account balance (may include orders not yet delivered). */
    ledgerBalancePaise: z.number().int(),
    /**
     * What came off this shop's sales (orders that count as sales, as snapshotted at checkout): commission and
     * the payment fee, each with its GST, and TCS/TDS. ADR 017.
     */
    deductions: z.object({
      salesPaise: Paise,
      commissionPaise: Paise,
      gstOnCommissionPaise: Paise,
      paymentFeePaise: Paise,
      gstOnPaymentFeePaise: Paise,
      taxesHeldPaise: Paise,
      /** The one rate those orders' fee was charged at; null when it changed over time (then no rate is printed). */
      paymentFeeRateBps: z.number().int().nullable(),
      /** The rate this shop pays on new online orders today (0: NEIKart absorbs it, or the platform's own store). */
      currentPaymentFeeBps: z.number().int(),
    }),
    holds: z.array(
      z.object({
        id: Uuid,
        reason: z.string(),
        subOrderNo: z.string().nullable(),
        createdAt: z.string(),
        createdBy: z.string().nullable(),
      }),
    ),
    payouts: z.array(
      z.object({
        id: Uuid,
        periodEnd: z.string(),
        netPaise: z.number().int(),
        status: z.string(),
        utr: z.string().nullable(),
        paidAt: z.string().nullable(),
      }),
    ),
  }),
  stores: z.array(
    z.object({
      id: Uuid,
      name: z.string(),
      slug: z.string(),
      locality: z.string(),
      isOpen: z.boolean(),
      products: z.number().int(),
    }),
  ),
  products: z.array(
    z.object({
      id: Uuid,
      title: z.string(),
      status: z.string(),
      imageKey: z.string().nullable(),
      pricePaise: Paise.nullable(),
      onHand: z.number().int(),
      hasPendingChanges: z.boolean(),
    }),
  ),
  orders: z.array(
    z.object({
      orderId: Uuid,
      subOrderNo: z.string(),
      status: z.string(),
      totalPaise: Paise,
      placedAt: z.string(),
    }),
  ),
  commission: z
    .object({ percentBps: z.number().int(), fixedPaise: z.number().int(), scope: z.string() })
    .nullable(),
});
export type SellerProfile = z.infer<typeof SellerProfile>;

// View as seller ---------------------------------------------------------------------------------------------------

export const SellerConsoleView = z.object({
  sellerId: Uuid,
  storeName: z.string(),
  status: z.string(),
  isOpen: z.boolean(),
  /** When this read-only view was opened (it is logged). */
  viewedAt: z.string(),
  today: z.object({
    orders: z.number().int(),
    salesPaise: Paise,
    openOrders: z.number().int(),
    lowStock: z.number().int(),
  }),
  owedNowPaise: Paise,
  rating: z.object({ avg: z.number(), count: z.number().int() }),
  openOrders: z.array(
    z.object({
      subOrderNo: z.string(),
      status: z.string(),
      totalPaise: Paise,
      items: z.number().int(),
      placedAt: z.string(),
    }),
  ),
  products: z.array(
    z.object({
      id: Uuid,
      title: z.string(),
      status: z.string(),
      imageKey: z.string().nullable(),
      pricePaise: Paise.nullable(),
      onHand: z.number().int(),
    }),
  ),
  notifications: z.array(z.object({ title: z.string(), body: z.string(), createdAt: z.string() })),
});
export type SellerConsoleView = z.infer<typeof SellerConsoleView>;

// Register a seller --------------------------------------------------------------------------------------------------

const Business = BusinessInput.omit({ acceptTerms: true, channel: true, pan: true }).extend({
  pan: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{5}\d{4}[A-Z]$/, "PAN looks like ABCDE1234F"),
});

export const RegisterSellerInput = z
  .object({
    /** The shopkeeper's 10-digit mobile number. They sign in with it later. */
    ownerPhone: z.string().regex(/^\+91[6-9]\d{9}$/, "Enter a 10-digit mobile number"),
    ownerName: z.string().trim().min(2).max(60),
    business: Business,
    shop: ShopInput,
    payout: PayoutInput,
    /** Why staff filled this in (e.g. "Walked into the office"). Stored in the audit log. */
    note: z.string().trim().max(300).optional(),
  })
  .strict();
export type RegisterSellerInput = z.infer<typeof RegisterSellerInput>;

// Contract ---------------------------------------------------------------------------------------------------------

export const adminSellersContract = {
  sellerAdmin: {
    /** For the dashboard: how many applications wait. sellers.view. */
    queueSummary: oc.input(z.object({}).strict()).output(SellerQueueSummary),
    /** The approval queue (left of the split view), oldest first. */
    queue: oc
      .input(
        z
          .object({ status: z.enum(["kyc_pending", "needs_changes", "draft"]).default("kyc_pending"), q: Search })
          .strict(),
      )
      .output(
        z.object({
          items: z.array(SellerQueueRow),
          counts: z.object({ kyc_pending: z.number().int(), needs_changes: z.number().int(), draft: z.number().int() }),
        }),
      ),
    /** Everything to decide one application (right of the split view): papers, checks, bank verification. */
    review: oc.input(z.object({ id: Uuid }).strict()).output(SellerReview),
    /** Approve · Request changes (templated reasons; the seller is told what to fix) · Reject. sellers.review. */
    decide: oc.input(SellerDecisionInput).output(z.object({ status: z.string() })),
    /** Pauses a live shop: listings hidden, payouts held, seller told. Type the shop's name to confirm. */
    suspend: oc
      .input(z.object({ id: Uuid, reason: Note, confirmName: z.string().trim().min(1).max(120) }).strict())
      .output(z.object({ status: z.string(), holdId: Uuid })),
    /** Puts a suspended shop back live and releases the holds its suspension created. */
    reactivate: oc
      .input(z.object({ id: Uuid, note: Note }).strict())
      .output(z.object({ status: z.string(), releasedHolds: z.number().int() })),
    /** Performance, money and lists for the seller page. */
    profile: oc.input(z.object({ id: Uuid }).strict()).output(SellerProfile),
    /** Read-only view of the seller's console for support. Every open is logged; nothing can be changed from it. */
    viewAsSeller: oc.input(z.object({ id: Uuid }).strict()).output(SellerConsoleView),
    /** Fills in a seller application for a shopkeeper. They sign in with their phone and accept the terms before it can go live. */
    register: oc.input(RegisterSellerInput).output(z.object({ sellerId: Uuid, createdAccount: z.boolean() })),
  },
};
