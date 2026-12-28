import { oc } from "@orpc/contract";
import { MAX_MADE_TO_ORDER_DAYS, ORDER_STATUSES } from "@toumun/domain";
import { z } from "zod";
import { LngLat, Paise, Uuid } from "./common";
import { StaffMe } from "./staff";
import {
  CancelDecisionInput,
  CancelRequest,
  CourierInfo,
  CourierInput,
  ItemCondition,
} from "./order-flow";
import { sellerReturnsContract } from "./returns";
import { sellerDisputesContract } from "./seller-disputes";
import { sellerReviewReportContract } from "./reviews";
import { PRODUCT_CONDITIONS } from "./constants";

export type ProductCondition = (typeof PRODUCT_CONDITIONS)[number];

export const SELLER_TABS = ["new", "preparing", "ready", "history"] as const;
export const SELLER_ACTIONS = ["accept", "reject", "pack", "ready", "cancel"] as const;
export type SellerAction = (typeof SELLER_ACTIONS)[number];

export const SellerHome = z.object({
  seller: z.object({ id: Uuid, displayName: z.string(), status: z.string() }),
  store: z.object({
    id: Uuid,
    name: z.string(),
    slug: z.string(),
    isOpen: z.boolean(),
    prepMinutes: z.number().int(),
    phone: z.string(),
  }),
  counts: z.object({
    new: z.number().int(),
    preparing: z.number().int(),
    ready: z.number().int(),
    outForDelivery: z.number().int(),
  }),
  today: z.object({ orders: z.number().int(), salesPaise: Paise }),
  lowStock: z.number().int(),
  balancePaise: Paise,
  /** The client's dashboard tiles (phase1plan.md, seller dashboard). All-time unless the name says otherwise. */
  totals: z.object({
    salesPaise: Paise,
    pendingOrders: z.number().int(),
    productsListed: z.number().int(),
    availableUnits: z.number().int(),
    earningsPaise: Paise,
    pendingPayoutPaise: Paise,
    completedPayoutPaise: Paise,
  }),
  /** Top products by units sold in the last 30 days. */
  bestSellers: z.array(
    z.object({ productId: Uuid, title: z.string(), units: z.number().int(), salesPaise: Paise }),
  ),
  /** Orders placed per day (India time), oldest first, the last 28 days including today. Excludes cancelled and rejected orders. */
  daily: z.array(z.object({ date: z.string(), orders: z.number().int(), salesPaise: Paise })),
  /** Things waiting on the seller, for the dashboard's "needs your attention" list. */
  attention: z.object({
    outOfStock: z.number().int(),
    awaitingApproval: z.number().int(),
    notApproved: z.number().int(),
    unansweredReviews: z.number().int(),
  }),
  /** Published reviews of this shop's products. */
  rating: z.object({ average: z.number(), count: z.number().int() }),
  /** The signed-in member's role. Money figures are 0 for roles without the "payouts" (earnings) or "reports" (sales) permission. */
  me: StaffMe,
});
export type SellerHome = z.infer<typeof SellerHome>;

export const PackingSlip = z.object({
  orderNo: z.string(),
  subOrderNo: z.string(),
  placedAt: z.string(),
  statusLabel: z.string(),
  paymentMethod: z.enum(["online", "cod"]),
  codAmountPaise: Paise,
  shop: z.object({
    name: z.string(),
    legalName: z.string(),
    address: z.string(),
    phone: z.string().nullable(),
    gstin: z.string().nullable(),
  }),
  deliverTo: z.object({
    name: z.string(),
    phone: z.string(),
    address: z.string(),
    landmark: z.string().nullable(),
  }),
  items: z.array(
    z.object({
      title: z.string(),
      variantLabel: z.string().nullable(),
      sku: z.string(),
      qty: z.number().int(),
      unitPricePaise: Paise,
      lineTotalPaise: Paise,
      condition: ItemCondition.nullable().default(null),
    }),
  ),
  subtotalPaise: Paise,
  discountPaise: Paise,
  deliveryFeePaise: Paise,
  totalPaise: Paise,
  promisedBy: z.string().nullable().default(null),
});
export type PackingSlip = z.infer<typeof PackingSlip>;

export const SellerOrderRow = z.object({
  id: Uuid,
  subOrderNo: z.string(),
  status: z.enum(ORDER_STATUSES),
  statusLabel: z.string(),
  placedAt: z.string(),
  acceptBy: z.string().nullable(),
  paymentMethod: z.enum(["online", "cod"]),
  totalPaise: Paise,
  payablePaise: Paise,
  codAmountPaise: Paise,
  customerName: z.string(),
  locality: z.string(),
  /** For "Chat with the customer on WhatsApp": while the order is active and for 7 days after delivery (phase1plan.md 9.8). */
  customerPhone: z.string().nullable(),
  items: z.array(
    z.object({
      title: z.string(),
      variantLabel: z.string().nullable(),
      sku: z.string(),
      qty: z.number().int(),
      imageKey: z.string().nullable(),
      condition: ItemCondition.nullable().default(null),
    }),
  ),
  actions: z.array(z.enum(SELLER_ACTIONS)),
  rejectReason: z.string().nullable(),
  cancelReason: z.string().nullable(),
  /** 1-hour delivery deadlines (phase1plan.md 9.12); null for ordinary orders. */
  packBy: z.string().nullable().default(null),
  promisedBy: z.string().nullable().default(null),
  /** The customer asked to cancel after packing; the shop approves or rejects while it is pending. */
  cancelRequest: CancelRequest.nullable().default(null),
  courier: CourierInfo.nullable().default(null),
  /** The shop may add courier details (accepted until out for delivery). */
  canSetCourier: z.boolean().default(false),
});
export type SellerOrderRow = z.infer<typeof SellerOrderRow>;

export const SellerVariant = z.object({
  id: Uuid,
  label: z.string(),
  size: z.string().default(""),
  colour: z.string().default(""),
  sku: z.string(),
  pricePaise: Paise,
  mrpPaise: Paise,
  onHand: z.number().int(),
  reserved: z.number().int(),
  isActive: z.boolean(),
});
export const SellerProduct = z.object({
  id: Uuid,
  title: z.string(),
  slug: z.string(),
  status: z.string(),
  category: z.string(),
  imageKey: z.string().nullable(),
  soldCount: z.number().int(),
  variants: z.array(SellerVariant),
});
export type SellerProduct = z.infer<typeof SellerProduct>;

export const PayoutLine = z.object({
  subOrderNo: z.string(),
  status: z.enum(ORDER_STATUSES),
  date: z.string(),
  grossPaise: Paise,
  commissionPaise: Paise,
  taxesPaise: Paise,
  /** Payment fee + GST on it, on an online order (docs/adr/017-payment-fee.md); 0 for cash on delivery. */
  paymentFeePaise: Paise.default(0),
  /** The fee rate fixed on this order when it was placed (0 when NEIKart absorbed it). */
  paymentFeeBps: z.number().int().default(0),
  payablePaise: Paise,
  settled: z.boolean(),
  /** Coupon or promotion discount the shop paid for itself (already taken out of the sale). */
  discountFundedPaise: Paise,
  /** Money refunded to the customer for this order (sent or being sent). */
  refundedPaise: Paise,
  /** What the refund took back from the shop's earnings. */
  refundAdjustmentPaise: Paise,
});
export type PayoutLine = z.infer<typeof PayoutLine>;

/** One payout to the shop's bank, with the money it covered. */
export const PayoutRecord = z.object({
  id: Uuid,
  periodStart: z.string(),
  periodEnd: z.string(),
  grossPaise: Paise,
  commissionPaise: Paise,
  taxesPaise: Paise,
  /** Payment fee + GST on it for the online orders in this payout. */
  paymentFeePaise: Paise.default(0),
  /** Signed: refunds and corrections taken off (negative) or added (positive). */
  adjustmentsPaise: z.number().int(),
  netPaise: Paise,
  status: z.enum(["scheduled", "processing", "paid", "failed", "on_hold"]),
  utr: z.string().nullable(),
  paidAt: z.string().nullable(),
});
export type PayoutRecord = z.infer<typeof PayoutRecord>;

export const PayoutsOverview = z.object({
  balancePaise: Paise,
  upcomingPaise: Paise,
  lines: z.array(PayoutLine),
  history: z.array(PayoutRecord),
  /** The payment fee for orders placed now: shops pay `bps` + GST on online orders, or nothing when NEIKart absorbs it. */
  paymentFee: z.object({ shopPays: z.boolean(), bps: z.number().int() }).default({ shopPays: false, bps: 0 }),
  /** Who the statement is for, printed at the top of it. */
  account: z.object({
    shopName: z.string(),
    legalName: z.string(),
    gstin: z.string().nullable(),
    panLast4: z.string().nullable(),
    address: z.string(),
  }),
});
export type PayoutsOverview = z.infer<typeof PayoutsOverview>;

/** Seller tax invoice for one seller order (numbered per seller per financial year). */
export const SellerInvoice = z.object({
  invoiceNo: z.string(),
  financialYear: z.string(),
  issuedAt: z.string(),
  /** Bill of supply when the shop has no GSTIN. */
  kind: z.enum(["tax_invoice", "bill_of_supply"]),
  orderNo: z.string(),
  subOrderNo: z.string(),
  placedAt: z.string(),
  paymentMethod: z.enum(["online", "cod"]),
  seller: z.object({
    shopName: z.string(),
    legalName: z.string(),
    address: z.string(),
    gstin: z.string().nullable(),
    stateCode: z.string(),
    stateName: z.string(),
  }),
  buyer: z.object({ name: z.string(), address: z.string(), phone: z.string() }),
  placeOfSupply: z.string(),
  items: z.array(
    z.object({
      title: z.string(),
      variantLabel: z.string().nullable(),
      sku: z.string(),
      hsnCode: z.string().nullable(),
      secondHand: z.boolean(),
      /** The second-hand condition, as on the packing slip; null for a new item. */
      condition: ItemCondition.nullable().default(null),
      qty: z.number().int(),
      unitPricePaise: Paise,
      discountPaise: Paise,
      taxablePaise: Paise,
      gstRateBps: z.number().int(),
      cgstPaise: Paise,
      sgstPaise: Paise,
      totalPaise: Paise,
    }),
  ),
  taxablePaise: Paise,
  cgstPaise: Paise,
  sgstPaise: Paise,
  totalPaise: Paise,
});
export type SellerInvoice = z.infer<typeof SellerInvoice>;

const ImageKey = z.string().regex(/^u\/[0-9a-f-]{36}$/, "Upload the photo again");

/**
 * Made to order (phase1plan.md "Made-to-order items show their own time"): the days the seller needs to make the
 * item before it can be delivered. Null for an item in stock. Customers see "Ready in N days, then delivered".
 */
export const MadeToOrderDays = z
  .number()
  .int("Enter whole days")
  .min(1, "At least 1 day")
  .max(MAX_MADE_TO_ORDER_DAYS, `At most ${MAX_MADE_TO_ORDER_DAYS} days`)
  .nullable();

/** What a second-hand listing must say (phase1plan.md 9.11). */
export const SecondHandInput = z
  .object({
    condition: z.enum(PRODUCT_CONDITIONS),
    conditionNote: z
      .string()
      .trim()
      .min(10, "Describe any marks, faults or missing parts")
      .max(1000),
    priceWhenNewPaise: Paise.min(100).nullable(),
    hasBillAndBox: z.boolean(),
    ownershipDeclared: z.literal(true, {
      message: "Confirm that you own this item and may sell it",
    }),
    /** How old it is, in the seller's words ("about 2 years"). Empty if not known. */
    usedAge: z.string().trim().max(60).default(""),
    /** Warranty left ("8 months, brand service centre"). Empty when there is none. */
    warrantyLeft: z.string().trim().max(80).default(""),
    /** Phones only (required there, checked by the server): 15-digit IMEI, kept private from customers. */
    imei: z
      .string()
      .trim()
      .regex(/^(\d{15})?$/, "The IMEI has 15 digits. Dial *#06# on the phone to see it.")
      .default(""),
  })
  .strict();

/** Second-hand phones need an IMEI (phase1plan.md 9.11). Matched on the category or its parent's name. */
export const isPhoneCategory = (name: string, parent = "") =>
  /\b(phones?|mobiles?|smartphones?)\b/i.test(`${name} ${parent}`);

export const SpecInput = z
  .object({
    key: z.string().trim().min(1, "Name the specification").max(40),
    value: z.string().trim().min(1, "Fill in the value").max(200),
  })
  .strict();
export type SpecInput = z.infer<typeof SpecInput>;
const Specs = z
  .array(SpecInput)
  .max(30)
  .refine((rows) => new Set(rows.map((r) => r.key.toLowerCase())).size === rows.length, {
    message: "Each specification can be listed once",
  });

/**
 * Legal Metrology (Packaged Commodities) declarations, stored as products.legal. Shown to customers on the
 * product page. For categories that need them (categories.requires_legal_metrology) the server requires a
 * manufacturer, packer or importer, the net quantity and the consumer care contact; MRP is per variant.
 */
export const LegalInput = z
  .object({
    manufacturer: z.string().trim().max(200).default(""),
    packer: z.string().trim().max(200).default(""),
    importer: z.string().trim().max(200).default(""),
    netQuantity: z.string().trim().max(40).default(""),
    mfgMonthYear: z.string().trim().max(40).default(""),
    bestBefore: z.string().trim().max(60).default(""),
    consumerCare: z.string().trim().max(200).default(""),
  })
  .strict();
export type LegalInput = z.infer<typeof LegalInput>;

/** The seller's own SKU. Empty means we make one. */
const Sku = z
  .string()
  .trim()
  .max(40)
  .regex(/^[A-Za-z0-9._/-]*$/, "Use letters, numbers, dashes, dots or slashes in the SKU")
  .default("");

/** One size/colour of a product. */
export const VariantInput = z
  .object({
    size: z.string().trim().max(40).default(""),
    colour: z.string().trim().max(40).default(""),
    sku: Sku,
    pricePaise: Paise.min(100),
    mrpPaise: Paise.min(100),
    onHand: z.number().int().min(0).max(100_000),
  })
  .strict()
  .refine((v) => v.pricePaise <= v.mrpPaise, {
    message: "Selling price can't be more than MRP",
    path: ["pricePaise"],
  });
export type VariantInput = z.infer<typeof VariantInput>;

/** A photo already on the product (uploaded or demo), or a new upload. */
const AnyImageKey = z
  .string()
  .regex(/^(u\/[0-9a-f-]{36}|demo\/[a-z0-9-]{1,60})$/, "Upload the photo again");

/** The parts of a listing that need approval when changed (phase1plan.md 9.10 rule 3). Price and stock are edited per variant. */
export const ProductDetailsInput = z
  .object({
    id: Uuid,
    title: z.string().trim().min(3).max(120),
    categoryId: Uuid,
    description: z.string().trim().max(4000).default(""),
    /** Brand name; an unknown name creates the brand. Empty means no brand. */
    brand: z.string().trim().max(60).default(""),
    imageKeys: z.array(AnyImageKey).min(1, "Add at least one photo").max(6),
    secondHand: SecondHandInput.optional(),
    /** Omit to keep the current specifications / declarations (older clients). */
    specs: Specs.optional(),
    legal: LegalInput.optional(),
    countryOfOrigin: z.string().trim().min(2).max(60).optional(),
    /** Made-to-order lead time. Applies at once, like price and stock (it only changes the delivery promise). Omit to keep it. */
    madeToOrderDays: MadeToOrderDays.optional(),
    /** Drafts and rejected listings: false keeps it as a draft, true sends it for approval. Ignored for live listings (their changes always wait for approval). */
    submit: z.boolean().default(true),
  })
  .strict()
  .refine((v) => !v.secondHand || v.imageKeys.length >= 3, {
    message: "Add at least 3 photos of the actual item",
    path: ["imageKeys"],
  });
export type ProductDetailsInput = z.infer<typeof ProductDetailsInput>;

export const ProductForEdit = z.object({
  id: Uuid,
  slug: z.string(),
  status: z.string(),
  rejectReason: z.string().nullable(),
  title: z.string(),
  categoryId: Uuid,
  isSecondHand: z.boolean(),
  description: z.string(),
  brand: z.string().default(""),
  imageKeys: z.array(z.string()),
  secondHand: SecondHandInput.omit({ ownershipDeclared: true }).nullable(),
  /** A change to a live listing is waiting for approval; these are the values the seller sent. */
  pendingChanges: z.boolean(),
  /** Only a product that was never ordered can be deleted; others can be hidden. */
  canDelete: z.boolean(),
  specs: z.array(SpecInput).default([]),
  legal: LegalInput.default({
    manufacturer: "",
    packer: "",
    importer: "",
    netQuantity: "",
    mfgMonthYear: "",
    bestBefore: "",
    consumerCare: "",
  }),
  countryOfOrigin: z.string().default("India"),
  madeToOrderDays: MadeToOrderDays.default(null),
  /** The category needs the Legal Metrology declarations. */
  requiresLegalMetrology: z.boolean().default(false),
  /** The category is phones or mobiles (second-hand ones need the IMEI). */
  isPhone: z.boolean().default(false),
  variants: z.array(SellerVariant).default([]),
});
export type ProductForEdit = z.infer<typeof ProductForEdit>;

export const sellerContract = {
  home: oc.input(z.object({}).strict()).output(SellerHome),
  setOpen: oc
    .input(z.object({ isOpen: z.boolean() }).strict())
    .output(z.object({ isOpen: z.boolean() })),
  orders: oc.input(z.object({ tab: z.enum(SELLER_TABS) }).strict()).output(z.array(SellerOrderRow)),
  /** Everything printed on the packing slip that goes inside the parcel (phase1plan.md, seller order screen). */
  packingSlip: oc.input(z.object({ id: Uuid }).strict()).output(PackingSlip),
  orderAction: oc
    .input(
      z
        .object({
          id: Uuid,
          action: z.enum(SELLER_ACTIONS),
          reason: z.string().trim().min(3).max(200).optional(),
        })
        .strict(),
    )
    .output(SellerOrderRow),
  /** Approve (cancels, refunds a paid order) or reject the customer's cancellation request. */
  cancelRequestDecision: oc.input(CancelDecisionInput.extend({ id: Uuid })).output(SellerOrderRow),
  /** Records the courier company and tracking number when the shop ships by courier. */
  setCourier: oc.input(CourierInput.extend({ id: Uuid })).output(SellerOrderRow),
  ...sellerReturnsContract,
  /** Disputes about this shop's orders and this member's own questions to NEIKart (seller-disputes.ts). */
  disputes: sellerDisputesContract,
  products: oc
    .input(
      z
        .object({
          q: z.string().trim().max(80).default(""),
          filter: z.enum(["all", "low", "out", "hidden"]).default("all"),
        })
        .strict(),
    )
    .output(z.array(SellerProduct)),
  updateVariant: oc
    .input(
      z
        .object({
          variantId: Uuid,
          pricePaise: Paise.min(100),
          mrpPaise: Paise.min(100),
          onHand: z.number().int().min(0).max(100_000),
          isActive: z.boolean(),
        })
        .strict()
        .refine((v) => v.pricePaise <= v.mrpPaise, {
          message: "Selling price can't be more than MRP",
          path: ["pricePaise"],
        }),
    )
    .output(SellerVariant),
  setProductVisible: oc
    .input(z.object({ productId: Uuid, visible: z.boolean() }).strict())
    .output(z.object({ status: z.string() })),
  /**
   * Hide or show many products at once (bulk). Only live or hidden products of this shop change; drafts and
   * products waiting for review are skipped. `changed` counts products that moved, `skipped` those left as they were.
   */
  setProductsVisible: oc
    .input(z.object({ productIds: z.array(Uuid).min(1).max(200), visible: z.boolean() }).strict())
    .output(z.object({ changed: z.number().int(), skipped: z.number().int() })),
  categories: oc.input(z.object({}).strict()).output(
    z.array(
      z.object({
        id: Uuid,
        name: z.string(),
        parent: z.string(),
        gstRateBps: z.number().int(),
        isSecondHand: z.boolean(),
        requiresLegalMetrology: z.boolean().default(false),
        isPhone: z.boolean().default(false),
        /** When this shop last listed a product here; null if never. Lists show recent ones first. */
        lastUsedAt: z.string().nullable().default(null),
      }),
    ),
  ),
  createProduct: oc
    .input(
      z
        .object({
          title: z.string().trim().min(3).max(120),
          categoryId: Uuid,
          description: z.string().trim().max(4000).default(""),
          /** Brand name; an unknown name creates the brand. Empty means no brand. */
          brand: z.string().trim().max(60).default(""),
          variantLabel: z.string().trim().max(40).default(""),
          pricePaise: Paise.min(100),
          mrpPaise: Paise.min(100),
          onHand: z.number().int().min(0).max(100_000),
          imageKeys: z.array(ImageKey).min(1, "Add at least one photo").max(6),
          /** Second-hand listings only (phase1plan.md 9.11). The server checks they are present exactly when the category is second-hand. */
          secondHand: SecondHandInput.optional(),
          /** The first variant's colour (variantLabel is its size). */
          colour: z.string().trim().max(40).default(""),
          /** The seller's own SKU for the first variant. Empty means we make one. */
          sku: Sku,
          /** More sizes or colours, after the first (which is variantLabel/price/MRP/stock above). */
          moreVariants: z.array(VariantInput).max(29).default([]),
          specs: Specs.default([]),
          legal: LegalInput.optional(),
          countryOfOrigin: z.string().trim().min(2).max(60).default("India"),
          madeToOrderDays: MadeToOrderDays.default(null),
          /** false saves a draft the seller can finish later; true sends it for approval. */
          submit: z.boolean().default(true),
        })
        .strict()
        .refine((v) => v.pricePaise <= v.mrpPaise, {
          message: "Selling price can't be more than MRP",
          path: ["pricePaise"],
        })
        .refine((v) => !v.secondHand || v.imageKeys.length >= 3, {
          message: "Add at least 3 photos of the actual item",
          path: ["imageKeys"],
        }),
    )
    .output(z.object({ id: Uuid, slug: z.string(), status: z.string() })),
  product: oc.input(z.object({ id: Uuid }).strict()).output(ProductForEdit),
  updateProduct: oc
    .input(ProductDetailsInput)
    .output(z.object({ status: z.string(), pendingChanges: z.boolean() })),
  deleteProduct: oc
    .input(z.object({ id: Uuid }).strict())
    .output(z.object({ deleted: z.boolean() })),
  /** Sends a draft (or a rejected listing) for approval. */
  submitProduct: oc.input(z.object({ id: Uuid }).strict()).output(z.object({ status: z.string() })),
  /** Adds a size/colour (no `variantId`) or edits one: its labels, own SKU, price, MRP and stock. Live at once, like price edits. */
  saveVariant: oc
    .input(
      z.object({ productId: Uuid, variantId: Uuid.optional(), variant: VariantInput }).strict(),
    )
    .output(SellerVariant),
  /** Deletes a variant that was never ordered, otherwise stops selling it. The last variant on sale can't be removed. */
  removeVariant: oc
    .input(z.object({ variantId: Uuid }).strict())
    .output(z.object({ deleted: z.boolean() })),
  payouts: oc.input(z.object({}).strict()).output(PayoutsOverview),
  invoice: oc.input(z.object({ id: Uuid }).strict()).output(SellerInvoice),
};

export const StockRow = z.object({
  variantId: Uuid,
  productTitle: z.string(),
  variantLabel: z.string(),
  sku: z.string(),
  imageKey: z.string().nullable(),
  onHand: z.number().int(),
  reserved: z.number().int(),
  available: z.number().int(),
  lowStockAt: z.number().int(),
});
export type StockRow = z.infer<typeof StockRow>;

export const StockMovement = z.object({
  id: Uuid,
  delta: z.number().int(),
  reason: z.string(),
  onHandAfter: z.number().int().nullable(),
  createdAt: z.string(),
});
export type StockMovement = z.infer<typeof StockMovement>;

export const ShopStore = z.object({
  name: z.string(),
  tagline: z.string().nullable(),
  story: z.string().nullable(),
  whatsappPhone: z.string().nullable(),
  coverImageKey: z.string().nullable(),
  /** Square shop logo, shown on the shop page and on shop cards. */
  logoKey: z.string().nullable().default(null),
  ownerPhotoKey: z.string().nullable(),
});
export type ShopStore = z.infer<typeof ShopStore>;

const Phone91 = z
  .string()
  .regex(/^\+91[6-9]\d{9}$/, "Enter a 10-digit mobile number, e.g. +919800000001");

export const SellerReviewRow = z.object({
  id: Uuid,
  productTitle: z.string(),
  productSlug: z.string(),
  authorName: z.string(),
  rating: z.number().int(),
  body: z.string(),
  sellerReply: z.string().nullable(),
  createdAt: z.string(),
  /** Written against a delivered order item. */
  verified: z.boolean().default(false),
  /** This shop has already reported it; waiting for the moderation team. */
  reported: z.boolean().default(false),
});
export type SellerReviewRow = z.infer<typeof SellerReviewRow>;

export const PROMOTION_STATUSES = ["pending_review", "approved", "rejected", "ended"] as const;

export const PromotionRow = z.object({
  id: Uuid,
  title: z.string(),
  kind: z.enum(["percent", "flat"]),
  value: z.number().int(),
  productCount: z.number().int(),
  startsAt: z.string(),
  endsAt: z.string(),
  status: z.enum(PROMOTION_STATUSES),
  rejectReason: z.string().nullable(),
  /** Sold at the offer price while it ran (cancelled and rejected orders left out). */
  unitsSold: z.number().int().default(0),
  salesPaise: Paise.default(0),
  /** What the offer took off those sales, paid by the shop. */
  discountPaise: Paise.default(0),
});
export type PromotionRow = z.infer<typeof PromotionRow>;

export const SalesReportRow = z.object({
  date: z.string(),
  orders: z.number().int(),
  unitsSold: z.number().int(),
  salesPaise: Paise,
});
export const StockReportRow = z.object({
  productTitle: z.string(),
  sku: z.string(),
  onHand: z.number().int(),
  valuePaise: Paise,
  status: z.enum(["ok", "low", "out"]),
});

/** One product's sales in the report period, with how fast it is selling. */
export const ProductReportRow = z.object({
  productId: Uuid,
  title: z.string(),
  category: z.string(),
  unitsSold: z.number().int(),
  salesPaise: Paise,
  /** Units in stock now (all variants on sale). */
  inStock: z.number().int(),
  /** fast: in the top fifth by units sold (and sold at least 3); slow: in stock but sold at most 1; else steady. */
  movement: z.enum(["fast", "steady", "slow"]),
});
export type ProductReportRow = z.infer<typeof ProductReportRow>;
export const CategoryReportRow = z.object({
  category: z.string(),
  orders: z.number().int(),
  unitsSold: z.number().int(),
  salesPaise: Paise,
});
export type CategoryReportRow = z.infer<typeof CategoryReportRow>;

/** Same shape as RiderActionKey (below): one per stock edit from the seller app. */
const StockEditKey = z
  .string()
  .regex(/^[A-Za-z0-9_-]{16,64}$/)
  .optional();

export const stockContract = {
  list: oc
    .input(z.object({ filter: z.enum(["all", "low", "out"]).default("all") }).strict())
    .output(z.array(StockRow)),
  update: oc
    .input(
      z
        .object({
          variantId: Uuid,
          onHand: z.number().int().min(0).max(100_000),
          /** Optional: the seller app makes one per edit, so an edit queued offline and replayed is applied once. */
          idempotencyKey: StockEditKey,
        })
        .strict(),
    )
    .output(StockRow),
  movements: oc.input(z.object({ variantId: Uuid }).strict()).output(z.array(StockMovement)),
};

export const storeContract = {
  get: oc.input(z.object({}).strict()).output(ShopStore),
  update: oc
    .input(
      z
        .object({
          tagline: z.string().trim().max(120).nullable(),
          story: z.string().trim().max(1200).nullable(),
          whatsappPhone: Phone91.nullable(),
          coverImageKey: ImageKey.nullable(),
          /** Omit to keep the current logo. */
          logoKey: ImageKey.nullable().optional(),
        })
        .strict(),
    )
    .output(ShopStore),
};

export const reviewsContract = {
  list: oc.input(z.object({}).strict()).output(z.array(SellerReviewRow)),
  /** One reply per review: a second reply is refused (CONFLICT), so a published reply is never rewritten. */
  reply: oc
    .input(z.object({ reviewId: Uuid, reply: z.string().trim().min(2).max(1000) }).strict())
    .output(SellerReviewRow),
  ...sellerReviewReportContract,
};

export const promotionsContract = {
  list: oc.input(z.object({}).strict()).output(z.array(PromotionRow)),
  create: oc
    .input(
      z
        .object({
          title: z.string().trim().min(3).max(80),
          kind: z.enum(["percent", "flat"]),
          // percent: basis points, 1000 = 10%, capped at 9000 (90%). flat: paise, capped at ₹5,000.
          value: z.number().int().min(1),
          productIds: z.array(Uuid).min(1).max(50),
          startsAt: z.iso.datetime({ offset: true }),
          endsAt: z.iso.datetime({ offset: true }),
        })
        .strict()
        .refine((v) => (v.kind === "percent" ? v.value <= 9000 : v.value <= 500_000), {
          message: "A percent offer can be at most 90%; a flat offer can be at most ₹5,000.",
          path: ["value"],
        }),
    )
    .output(PromotionRow),
  /**
   * Changes an offer that hasn't been approved yet (waiting for review, or not approved). It goes back for review.
   * An approved offer can only be ended (`pause`) and a new one created.
   */
  update: oc
    .input(
      z
        .object({
          id: Uuid,
          title: z.string().trim().min(3).max(80),
          kind: z.enum(["percent", "flat"]),
          value: z.number().int().min(1),
          productIds: z.array(Uuid).min(1).max(50),
          startsAt: z.iso.datetime({ offset: true }),
          endsAt: z.iso.datetime({ offset: true }),
        })
        .strict()
        .refine((v) => (v.kind === "percent" ? v.value <= 9000 : v.value <= 500_000), {
          message: "A percent offer can be at most 90%; a flat offer can be at most ₹5,000.",
          path: ["value"],
        }),
    )
    .output(PromotionRow),
  /** The products an offer covers, to fill the edit form. */
  products: oc.input(z.object({ id: Uuid }).strict()).output(z.array(Uuid)),
  pause: oc.input(z.object({ id: Uuid }).strict()).output(PromotionRow),
};

export const reportsContract = {
  sales: oc
    .input(z.object({ days: z.number().int().min(1).max(90).default(30) }).strict())
    .output(z.array(SalesReportRow)),
  stock: oc.input(z.object({}).strict()).output(z.array(StockReportRow)),
  /** Sales by product (with fast and slow movers) and by category, for the period. */
  breakdown: oc
    .input(z.object({ days: z.number().int().min(1).max(90).default(30) }).strict())
    .output(
      z.object({ products: z.array(ProductReportRow), categories: z.array(CategoryReportRow) }),
    ),
};

export const RiderJob = z.object({
  sellerOrderId: Uuid,
  subOrderNo: z.string(),
  status: z.enum(ORDER_STATUSES),
  itemCount: z.number().int(),
  codAmountPaise: Paise,
  pickup: z.object({ name: z.string(), phone: z.string(), address: z.string(), point: LngLat }),
  drop: z.object({ name: z.string(), phone: z.string(), address: z.string(), point: LngLat }),
  distanceText: z.string().nullable(),
  /** 1-hour delivery deadline and whole minutes left (negative when late); null for ordinary orders. */
  promisedBy: z.string().nullable().default(null),
  minutesLeft: z.number().int().nullable().default(null),
  /**
   * delivery: shop → customer. return: collect a customer's return and take it to the shop (pickup is the customer).
   * rto: a failed delivery going back to the shop.
   */
  kind: z.enum(["delivery", "return", "rto"]).default("delivery"),
  /** Failed attempts so far on a delivery; a re-attempt is allowed while below MAX_DELIVERY_ATTEMPTS. */
  attempts: z.number().int().default(0),
  /**
   * The rider's own jobs only: whether the next stop is the pickup or the drop. `mine` comes in route order
   * (pickups first, grouped by shop, then nearest next).
   */
  nextStop: z.enum(["pickup", "drop"]).nullable().default(null),
});
export type RiderJob = z.infer<typeof RiderJob>;

/** One cash-on-delivery payment the rider took today (end-of-day summary, R2). */
export const RiderCashRow = z.object({
  sellerOrderId: Uuid,
  subOrderNo: z.string(),
  amountPaise: Paise,
  collectedAt: z.string(),
});
export type RiderCashRow = z.infer<typeof RiderCashRow>;

/**
 * Optional on rider actions: the rider app makes one per action, so an action queued offline and replayed
 * (or retried after a lost answer) is applied only once.
 */
export const RiderActionKey = z
  .string()
  .regex(/^[A-Za-z0-9_-]{16,64}$/)
  .optional();

export const riderContract = {
  jobs: oc.input(z.object({}).strict()).output(
    z.object({
      available: z.array(RiderJob),
      mine: z.array(RiderJob),
      deliveredToday: z.number().int(),
      cashInHandPaise: Paise,
      onDuty: z.boolean(),
      /** False until the rider has accepted the rider terms and privacy notice (asked on the first duty). */
      termsAccepted: z.boolean().default(true),
      /** Approved returns waiting for a rider to collect from the customer. */
      availableReturns: z.array(RiderJob).default([]),
      /**
       * Cash collected today (Asia/Kolkata) and not yet handed over, newest first, with its total: what the rider
       * hands over at the end of the day.
       */
      cashToday: z
        .object({ items: z.array(RiderCashRow), totalPaise: Paise })
        .default({ items: [], totalPaise: 0 }),
    }),
  ),
  setOnDuty: oc
    .input(
      z
        .object({
          onDuty: z.boolean(),
          /** Required on the first duty: records the rider terms consent server-side. */
          acceptTerms: z.boolean().optional(),
          channel: z.enum(["web", "app"]).default("web"),
        })
        .strict(),
    )
    .output(z.object({ onDuty: z.boolean() })),
  /**
   * Take an offered job (phase1plan.md 9.12): offered to every on-duty rider when the shop accepts, first to take
   * it gets it. The rider then goes to the shop and picks it up once it's packed.
   */
  claim: oc
    .input(z.object({ sellerOrderId: Uuid, idempotencyKey: RiderActionKey }).strict())
    .output(z.object({ ok: z.literal(true) })),
  pickup: oc
    .input(z.object({ sellerOrderId: Uuid, idempotencyKey: RiderActionKey }).strict())
    .output(z.object({ ok: z.literal(true) })),
  deliver: oc
    .input(
      z
        .object({
          sellerOrderId: Uuid,
          otp: z.string().regex(/^\d{4}$/, "Enter the 4-digit code"),
          cashCollected: z.boolean().default(false),
          idempotencyKey: RiderActionKey,
        })
        .strict(),
    )
    .output(z.object({ ok: z.literal(true) })),
  fail: oc
    .input(
      z
        .object({
          sellerOrderId: Uuid,
          reason: z.string().trim().min(3).max(200),
          idempotencyKey: RiderActionKey,
        })
        .strict(),
    )
    .output(z.object({ ok: z.literal(true) })),
  /** After a failed attempt: try the customer again (delivery_failed → out_for_delivery). */
  reattempt: oc
    .input(z.object({ sellerOrderId: Uuid, idempotencyKey: RiderActionKey }).strict())
    .output(z.object({ ok: z.literal(true) })),
  /** After a failed attempt: take the parcel back to the shop (delivery_failed → rto_initiated). */
  startRto: oc
    .input(z.object({ sellerOrderId: Uuid, idempotencyKey: RiderActionKey }).strict())
    .output(z.object({ ok: z.literal(true) })),
  /** The parcel is back at the shop (rto_initiated → rto_delivered). */
  finishRto: oc
    .input(z.object({ sellerOrderId: Uuid, idempotencyKey: RiderActionKey }).strict())
    .output(z.object({ ok: z.literal(true) })),
  /** Collected an approved return from the customer (return_approved → return_picked). */
  returnPickup: oc
    .input(z.object({ sellerOrderId: Uuid, idempotencyKey: RiderActionKey }).strict())
    .output(z.object({ ok: z.literal(true) })),
  /** Handed the returned parcel to the shop; the shop then confirms it received it. */
  returnDropped: oc
    .input(z.object({ sellerOrderId: Uuid, idempotencyKey: RiderActionKey }).strict())
    .output(z.object({ ok: z.literal(true) })),
};
