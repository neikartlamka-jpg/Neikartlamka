import { oc } from "@orpc/contract";
import { z } from "zod";
import { Paise, Uuid } from "./common";

/**
 * Marketing (phase2plan.md 4.9): coupons, seller offers (end early), platform special offers and paid
 * advertisements. Spread into adminContract (admin.ts). Every procedure needs `marketing.manage`
 * (catalogue manager, admin, owner) and every change is written to the audit log.
 *
 * Units: percent values are basis points (1000 = 10%), flat values and money are paise, dates are ISO strings.
 */

const When = z.iso.datetime({ offset: true });
/** One line of a thing's change history (same shape as AdminAuditEntry in admin.ts; kept here to avoid a cycle). */
export const MarketingHistoryEntry = z.object({
  id: Uuid,
  action: z.string(),
  actorName: z.string().nullable(),
  reason: z.string().nullable(),
  createdAt: z.string(),
});
const Reason = z.string().trim().min(3).max(500);
const Search = z.string().trim().max(80).optional();
const CategoryPath = z
  .string()
  .trim()
  .max(200)
  .regex(/^[a-z0-9_]+(\.[a-z0-9_]+)*$/, "Pick a category from the list");

// Coupons -------------------------------------------------------------------------------------------------------

export const COUPON_TYPES = ["percent", "flat", "free_delivery"] as const;
export const COUPON_SCOPES = ["all", "category", "seller", "first_order"] as const;
export type CouponScope = (typeof COUPON_SCOPES)[number];
/** What a coupon is doing right now (worked out from its dates, switch, uses and archive). */
export const COUPON_STATES = ["active", "scheduled", "paused", "expired", "used_up", "archived"] as const;
export type CouponState = (typeof COUPON_STATES)[number];

export const CouponInput = z
  .object({
    /** Customers type it at checkout. Upper-case letters, digits and dashes. Can't change once used. */
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9-]{3,20}$/, "Use 3 to 20 letters, digits or dashes"),
    title: z.string().trim().min(3).max(80),
    type: z.enum(COUPON_TYPES),
    /** Percent: basis points (100 = 1% … 9000 = 90%). Flat: paise off. Free delivery: 0. */
    value: z.number().int().min(0).max(10_000_000),
    maxDiscountPaise: Paise.max(10_000_000).nullable(),
    minOrderPaise: Paise.max(10_000_000),
    fundedBy: z.enum(["platform", "seller"]),
    scope: z.enum(COUPON_SCOPES),
    categoryPath: CategoryPath.nullable(),
    storeId: Uuid.nullable(),
    limitTotal: z.number().int().min(1).max(1_000_000).nullable(),
    limitPerUser: z.number().int().min(1).max(100),
    limitPerPhone: z.number().int().min(1).max(100).nullable(),
    limitPerDevice: z.number().int().min(1).max(100).nullable(),
    validFrom: When,
    validTo: When.nullable(),
  })
  .strict()
  .superRefine((c, ctx) => {
    const issue = (path: string, message: string) => ctx.addIssue({ code: "custom", path: [path], message });
    if (c.type === "percent" && (c.value < 100 || c.value > 9000)) issue("value", "A percent coupon takes 1% to 90% off");
    if (c.type === "flat" && c.value < 100) issue("value", "A flat coupon takes at least ₹1 off");
    if (c.type === "free_delivery" && c.value !== 0) issue("value", "Free delivery has no amount");
    if (c.type !== "percent" && c.maxDiscountPaise != null) issue("maxDiscountPaise", "Only percent coupons have a maximum discount");
    if (c.scope === "category" && !c.categoryPath) issue("categoryPath", "Choose the category");
    if (c.scope !== "category" && c.categoryPath) issue("categoryPath", "Only category coupons have a category");
    if (c.scope === "seller" && !c.storeId) issue("storeId", "Choose the shop");
    if (c.scope !== "seller" && c.storeId) issue("storeId", "Only shop coupons have a shop");
    if (c.fundedBy === "seller" && c.scope !== "seller") issue("fundedBy", "A shop can only pay for a coupon on its own items");
    if (c.validTo && new Date(c.validTo) <= new Date(c.validFrom)) issue("validTo", "The end must be after the start");
    if (c.limitTotal != null && c.limitPerUser > c.limitTotal) issue("limitPerUser", "Can't be more than the total uses");
  });
export type CouponInput = z.infer<typeof CouponInput>;

export const AdminCouponRow = z.object({
  id: Uuid,
  code: z.string(),
  title: z.string(),
  type: z.enum(COUPON_TYPES),
  value: z.number().int(),
  maxDiscountPaise: Paise.nullable(),
  minOrderPaise: Paise,
  fundedBy: z.enum(["platform", "seller"]),
  scope: z.enum(COUPON_SCOPES),
  categoryPath: z.string().nullable(),
  categoryName: z.string().nullable(),
  storeId: Uuid.nullable(),
  storeName: z.string().nullable(),
  limitTotal: z.number().int().nullable(),
  limitPerUser: z.number().int(),
  limitPerPhone: z.number().int().nullable(),
  limitPerDevice: z.number().int().nullable(),
  validFrom: z.string(),
  validTo: z.string().nullable(),
  isActive: z.boolean(),
  archivedAt: z.string().nullable(),
  state: z.enum(COUPON_STATES),
  /** Times used (orders placed with it). */
  uses: z.number().int(),
  /** Total discount given. */
  discountPaise: Paise,
  createdAt: z.string(),
});
export type AdminCouponRow = z.infer<typeof AdminCouponRow>;

export const AdminCouponDetail = AdminCouponRow.extend({
  /** Code, type and who pays can't change once anyone has used it. */
  locked: z.boolean(),
  report: z.object({
    uses: z.number().int(),
    customers: z.number().int(),
    discountPaise: Paise,
    /** Value of the orders it was used on. */
    ordersPaise: Paise,
    /** Last 30 days, oldest first; days without uses are 0. */
    byDay: z.array(z.object({ date: z.string(), uses: z.number().int(), discountPaise: Paise })),
    recent: z.array(
      z.object({
        orderId: Uuid,
        orderNo: z.string(),
        customerName: z.string(),
        discountPaise: Paise,
        orderTotalPaise: Paise,
        at: z.string(),
      }),
    ),
  }),
  history: z.array(MarketingHistoryEntry),
});
export type AdminCouponDetail = z.infer<typeof AdminCouponDetail>;

// Special offers ------------------------------------------------------------------------------------------------

export const OFFER_STATES = ["live", "scheduled", "paused", "ended", "archived"] as const;
export type OfferState = (typeof OFFER_STATES)[number];

export const SpecialOfferInput = z
  .object({
    title: z.string().trim().min(3).max(80),
    kind: z.enum(["percent", "flat"]),
    /** Percent: basis points (100 = 1% … 9000 = 90%). Flat: paise off each item. */
    value: z.number().int().min(1).max(10_000_000),
    /** Percent offers only: the most taken off one item. */
    maxDiscountPaise: Paise.max(10_000_000).nullable(),
    /** Either chosen products or one whole category. */
    target: z.enum(["products", "category"]),
    productIds: z.array(Uuid).max(200),
    categoryId: Uuid.nullable(),
    startsAt: When,
    endsAt: When,
  })
  .strict()
  .superRefine((o, ctx) => {
    const issue = (path: string, message: string) => ctx.addIssue({ code: "custom", path: [path], message });
    if (o.kind === "percent" && (o.value < 100 || o.value > 9000)) issue("value", "A percent offer takes 1% to 90% off");
    if (o.kind === "flat" && o.value < 100) issue("value", "A flat offer takes at least ₹1 off");
    if (o.kind === "flat" && o.maxDiscountPaise != null) issue("maxDiscountPaise", "Only percent offers have a maximum");
    if (o.target === "products" && o.productIds.length === 0) issue("productIds", "Choose at least one product");
    if (o.target === "category" && !o.categoryId) issue("categoryId", "Choose the category");
    if (new Date(o.endsAt) <= new Date(o.startsAt)) issue("endsAt", "The end must be after the start");
  });
export type SpecialOfferInput = z.infer<typeof SpecialOfferInput>;

export const PickedProduct = z.object({
  id: Uuid,
  title: z.string(),
  storeName: z.string(),
  imageKey: z.string().nullable(),
  pricePaise: Paise.nullable(),
  status: z.string(),
});
export type PickedProduct = z.infer<typeof PickedProduct>;

export const AdminOfferRow = z.object({
  id: Uuid,
  title: z.string(),
  kind: z.enum(["percent", "flat"]),
  value: z.number().int(),
  maxDiscountPaise: Paise.nullable(),
  target: z.enum(["products", "category"]),
  categoryId: Uuid.nullable(),
  categoryName: z.string().nullable(),
  productCount: z.number().int(),
  /** Up to 6, for the list. */
  preview: z.array(PickedProduct),
  startsAt: z.string(),
  endsAt: z.string(),
  status: z.enum(["scheduled", "active", "paused", "ended"]),
  state: z.enum(OFFER_STATES),
  archivedAt: z.string().nullable(),
  /** Items sold at the offer price and what the platform paid for it. */
  units: z.number().int(),
  discountPaise: Paise,
  createdAt: z.string(),
});
export type AdminOfferRow = z.infer<typeof AdminOfferRow>;

export const AdminOfferDetail = AdminOfferRow.extend({
  products: z.array(PickedProduct),
  history: z.array(MarketingHistoryEntry),
});
export type AdminOfferDetail = z.infer<typeof AdminOfferDetail>;

// Advertisements ------------------------------------------------------------------------------------------------

export const AD_KINDS = ["banner", "featured_product", "featured_seller", "featured_brand"] as const;
export type AdKind = (typeof AD_KINDS)[number];
/**
 * Where a paid placement shows on the customer site and apps. Every one carries a "Sponsored" label.
 *  - home_banners: one of the home banners (kind banner)
 *  - home_products: first in the home page's first product row (featured product, or a brand's best item)
 *  - home_shops: first in "Shops near you" (featured seller)
 */
export const AD_PLACEMENTS = ["home_banners", "home_products", "home_shops"] as const;
export type AdPlacement = (typeof AD_PLACEMENTS)[number];
/** The placement each kind uses. */
export const AD_PLACEMENT_FOR: Record<AdKind, AdPlacement> = {
  banner: "home_banners",
  featured_product: "home_products",
  featured_brand: "home_products",
  featured_seller: "home_shops",
};
export const AD_STATES = ["live", "scheduled", "paused", "ended", "cancelled"] as const;
export type AdState = (typeof AD_STATES)[number];

export const AdInput = z
  .object({
    kind: z.enum(AD_KINDS),
    /** Internal name, e.g. "Zomi Handloom — Christmas banner". */
    title: z.string().trim().min(3).max(80),
    bannerId: Uuid.nullable(),
    productId: Uuid.nullable(),
    sellerId: Uuid.nullable(),
    brandId: Uuid.nullable(),
    startsAt: When,
    endsAt: When,
    /** The price agreed with the advertiser, for the record (no billing yet). */
    pricePaise: Paise.max(100_000_000),
    notes: z.string().trim().max(500).nullable(),
  })
  .strict()
  .superRefine((a, ctx) => {
    const issue = (path: string, message: string) => ctx.addIssue({ code: "custom", path: [path], message });
    const need = { banner: "bannerId", featured_product: "productId", featured_seller: "sellerId", featured_brand: "brandId" } as const;
    for (const [kind, field] of Object.entries(need)) {
      const value = a[field as keyof typeof a];
      if (a.kind === kind && !value) issue(field, "Choose what is being advertised");
      if (a.kind !== kind && value) issue(field, "Not used for this kind of advert");
    }
    if (new Date(a.endsAt) <= new Date(a.startsAt)) issue("endsAt", "The end must be after the start");
  });
export type AdInput = z.infer<typeof AdInput>;

export const AdminAdRow = z.object({
  id: Uuid,
  kind: z.enum(AD_KINDS),
  title: z.string(),
  placement: z.enum(AD_PLACEMENTS),
  /** What is advertised, in words: the banner title, product, shop or brand name. */
  subject: z.string(),
  subjectHref: z.string().nullable(),
  imageKey: z.string().nullable(),
  bannerId: Uuid.nullable(),
  productId: Uuid.nullable(),
  sellerId: Uuid.nullable(),
  brandId: Uuid.nullable(),
  startsAt: z.string(),
  endsAt: z.string(),
  pricePaise: Paise,
  status: z.enum(["scheduled", "active", "paused", "ended", "cancelled"]),
  state: z.enum(AD_STATES),
  views: z.number().int(),
  clicks: z.number().int(),
  notes: z.string().nullable(),
  createdAt: z.string(),
  history: z.array(MarketingHistoryEntry),
});
export type AdminAdRow = z.infer<typeof AdminAdRow>;

// Lookups -------------------------------------------------------------------------------------------------------

export const MarketingLookups = z.object({
  categories: z.array(z.object({ id: Uuid, name: z.string(), path: z.string(), depth: z.number().int() })),
  stores: z.array(z.object({ id: Uuid, sellerId: Uuid, name: z.string(), locality: z.string() })),
  brands: z.array(z.object({ id: Uuid, name: z.string() })),
  banners: z.array(z.object({ id: Uuid, title: z.string(), imageKey: z.string().nullable(), live: z.boolean() })),
});
export type MarketingLookups = z.infer<typeof MarketingLookups>;

const Counts = <T extends readonly [string, ...string[]]>(keys: T) => z.record(z.enum(keys), z.number().int());

// Contract ------------------------------------------------------------------------------------------------------

export const adminMarketingContract = {
  coupons: oc
    .input(z.object({ state: z.enum(COUPON_STATES).optional(), q: Search }).strict())
    .output(z.object({ items: z.array(AdminCouponRow), counts: Counts(COUPON_STATES) })),
  coupon: oc.input(z.object({ id: Uuid }).strict()).output(AdminCouponDetail),
  /** Create (no id) or edit. Code, type and who pays are locked once the coupon has been used. */
  couponSave: oc.input(z.object({ id: Uuid.optional(), coupon: CouponInput }).strict()).output(AdminCouponRow),
  /** Pause (customers can't use it from the next checkout) or resume. */
  couponSetActive: oc
    .input(z.object({ id: Uuid, active: z.boolean(), reason: Reason.optional() }).strict())
    .output(AdminCouponRow),
  /** Archive hides it everywhere and stops it working; restore brings it back as it was. */
  couponArchive: oc.input(z.object({ id: Uuid, archived: z.boolean() }).strict()).output(AdminCouponRow),

  /** Ends an approved seller offer now (before its end date). The seller is told why. */
  promotionEnd: oc
    .input(z.object({ id: Uuid, reason: Reason }).strict())
    .output(z.object({ status: z.literal("ended") })),

  offers: oc
    .input(z.object({ state: z.enum(OFFER_STATES).optional(), q: Search }).strict())
    .output(z.object({ items: z.array(AdminOfferRow), counts: Counts(OFFER_STATES) })),
  offer: oc.input(z.object({ id: Uuid }).strict()).output(AdminOfferDetail),
  offerSave: oc.input(z.object({ id: Uuid.optional(), offer: SpecialOfferInput }).strict()).output(AdminOfferRow),
  offerSetStatus: oc
    .input(z.object({ id: Uuid, action: z.enum(["pause", "resume", "end"]), reason: Reason.optional() }).strict())
    .output(AdminOfferRow),
  offerArchive: oc.input(z.object({ id: Uuid, archived: z.boolean() }).strict()).output(AdminOfferRow),

  ads: oc
    .input(z.object({ state: z.enum(AD_STATES).optional() }).strict())
    .output(z.object({ items: z.array(AdminAdRow), counts: Counts(AD_STATES) })),
  adSave: oc.input(z.object({ id: Uuid.optional(), ad: AdInput }).strict()).output(AdminAdRow),
  adSetStatus: oc
    .input(z.object({ id: Uuid, action: z.enum(["pause", "resume", "cancel"]), reason: Reason.optional() }).strict())
    .output(AdminAdRow),

  /** Categories, shops, brands and banners for the pickers. */
  marketingLookups: oc.input(z.object({}).strict()).output(MarketingLookups),
  /** Live products by title or shop (q), or exactly these ids (to show what is already picked). */
  marketingProducts: oc
    .input(z.object({ q: z.string().trim().max(80).optional(), ids: z.array(Uuid).max(200).optional() }).strict())
    .output(z.array(PickedProduct)),
};
