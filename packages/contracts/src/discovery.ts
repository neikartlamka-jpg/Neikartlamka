import { oc } from "@orpc/contract";
import { z } from "zod";
import { CustomerPoint, ImageRef, Paise, ProductCard, Uuid } from "./common";

const Ok = z.object({ ok: z.literal(true) });
const SearchQuery = z.string().trim().min(1).max(80);

export const STOCK_ALERT_KINDS = ["back_in_stock", "price_drop"] as const;
export const StockAlertKind = z.enum(STOCK_ALERT_KINDS);

export const StockAlert = z.object({
  id: Uuid,
  kind: StockAlertKind,
  /** Price when the alert was set: a price-drop alert fires when the price goes below it. */
  targetPricePaise: Paise.nullable(),
  notifiedAt: z.string().nullable(),
  createdAt: z.string(),
  variantId: Uuid,
  variantLabel: z.string(),
  pricePaise: Paise,
  available: z.number().int(),
  product: z.object({ id: Uuid, slug: z.string(), title: z.string(), image: ImageRef }),
});
export type StockAlert = z.infer<typeof StockAlert>;

/**
 * Signed-in shopping memory: recently viewed products, search history and stock / price alerts
 * (phase1plan.md "account": recently viewed, search history, stock and price alerts).
 * Guests keep the same lists on the device and send them with `mergeGuest` after signing in.
 */
export const engagementContract = {
  recordView: oc.input(z.object({ productId: Uuid }).strict()).output(Ok),
  recentlyViewed: oc
    .input(
      z
        .object({
          limit: z.number().int().min(1).max(20).default(12),
          point: CustomerPoint.optional(),
        })
        .strict(),
    )
    .output(z.array(ProductCard)),
  /** Cards for product ids kept on a guest's device, in the order given. */
  productCards: oc
    .input(z.object({ ids: z.array(Uuid).max(20), point: CustomerPoint.optional() }).strict())
    .output(z.array(ProductCard)),
  clearRecentlyViewed: oc.input(z.object({}).strict()).output(Ok),
  recordSearch: oc.input(z.object({ q: SearchQuery }).strict()).output(Ok),
  /** Distinct recent searches, newest first. */
  searchHistory: oc.input(z.object({}).strict()).output(z.array(z.string())),
  removeSearch: oc.input(z.object({ q: SearchQuery }).strict()).output(Ok),
  clearSearchHistory: oc.input(z.object({}).strict()).output(Ok),
  /** After sign-in: moves the guest's device history into the account (oldest first). */
  mergeGuest: oc
    .input(
      z
        .object({
          views: z
            .array(z.object({ productId: Uuid, at: z.number().int().positive() }))
            .max(20)
            .default([]),
          searches: z.array(SearchQuery).max(20).default([]),
        })
        .strict(),
    )
    .output(Ok),
  alerts: oc.input(z.object({}).strict()).output(z.array(StockAlert)),
  /** Which alerts the user already has on this product, so buttons show "On". */
  alertsForProduct: oc
    .input(z.object({ productId: Uuid }).strict())
    .output(z.array(z.object({ id: Uuid, variantId: Uuid, kind: StockAlertKind }))),
  createAlert: oc
    .input(z.object({ variantId: Uuid, kind: StockAlertKind }).strict())
    .output(z.object({ id: Uuid })),
  removeAlert: oc.input(z.object({ id: Uuid }).strict()).output(Ok),
  /** My wishlist, newest first. Hidden or deleted products drop out. */
  wishlist: oc
    .input(
      z
        .object({
          limit: z.number().int().min(1).max(100).default(60),
          point: CustomerPoint.optional(),
        })
        .strict(),
    )
    .output(z.array(ProductCard)),
  /** Just the ids, so hearts on cards can show filled without loading the cards. */
  wishlistIds: oc.input(z.object({}).strict()).output(z.array(Uuid)),
  addToWishlist: oc.input(z.object({ productId: Uuid }).strict()).output(Ok),
  removeFromWishlist: oc.input(z.object({ productId: Uuid }).strict()).output(Ok),
  /** "Buy again": products from my delivered orders that are still on sale, most recently bought first. */
  buyAgain: oc
    .input(
      z
        .object({
          limit: z.number().int().min(1).max(20).default(12),
          point: CustomerPoint.optional(),
        })
        .strict(),
    )
    .output(z.array(ProductCard)),
  /**
   * Public: what people around here search for most (last 30 days). A query only shows once several
   * different people have searched it, so nobody's own search is ever revealed.
   */
  popularSearches: oc
    .input(z.object({ limit: z.number().int().min(1).max(10).default(6) }).strict())
    .output(z.array(z.string())),
};

export const AdminBrand = z.object({
  id: Uuid,
  name: z.string(),
  slug: z.string(),
  productCount: z.number().int(),
  createdAt: z.string(),
});
export type AdminBrand = z.infer<typeof AdminBrand>;

/** Admin catalogue merchandising: brands (rename, merge) and the home page "Featured" row. */
export const catalogAdminContract = {
  brands: oc
    .input(z.object({ q: z.string().trim().max(80).default("") }).strict())
    .output(z.array(AdminBrand)),
  renameBrand: oc
    .input(z.object({ id: Uuid, name: z.string().trim().min(1).max(60) }).strict())
    .output(AdminBrand),
  /** Moves every product of `fromId` to `intoId` and deletes `fromId`. */
  mergeBrands: oc
    .input(
      z
        .object({ fromId: Uuid, intoId: Uuid })
        .strict()
        .refine((v) => v.fromId !== v.intoId, {
          message: "Choose two different brands",
          path: ["intoId"],
        }),
    )
    .output(z.object({ moved: z.number().int() })),
  featured: oc.input(z.object({}).strict()).output(
    z.array(
      z.object({
        id: Uuid,
        slug: z.string(),
        title: z.string(),
        storeName: z.string(),
        status: z.string(),
      }),
    ),
  ),
  /** Replaces the admin-chosen featured list (order kept). Empty falls back to top-rated items. */
  setFeatured: oc
    .input(z.object({ productIds: z.array(Uuid).max(24) }).strict())
    .output(z.object({ count: z.number().int() })),
  /** Find active products by title for the featured picker. */
  findProducts: oc
    .input(z.object({ q: z.string().trim().min(2).max(80) }).strict())
    .output(
      z.array(z.object({ id: Uuid, slug: z.string(), title: z.string(), storeName: z.string() })),
    ),
};
