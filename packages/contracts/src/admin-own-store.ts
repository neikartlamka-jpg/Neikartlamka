import { oc } from "@orpc/contract";
import { ORDER_STATUSES } from "@toumun/domain";
import { z } from "zod";
import { Paise, Uuid } from "./common";
import {
  LegalInput,
  PackingSlip,
  ProductDetailsInput,
  SELLER_ACTIONS,
  SpecInput,
} from "./seller";

/**
 * Own store (phase2plan.md 4.18): the platform's own seller (sellers.is_platform_owned, seeded as "NEIKart"),
 * run by staff from the admin panel. Products use the same rules as the seller product form (contracts/seller.ts),
 * plus a purchase cost per unit for margin. Published by staff without a second approval (still audited).
 * Orders move through the same state machine as a shop's. No commission: sales book to own_sales_revenue.
 * Every procedure needs catalog.manage (catalogue manager, admin, owner).
 */

export const OWN_PRODUCT_STATUSES = ["draft", "active", "archived"] as const;
export type OwnProductStatus = (typeof OWN_PRODUCT_STATUSES)[number];
/** List filters: everything, live, hidden, drafts, low stock, out of stock. */
export const OWN_PRODUCT_FILTERS = ["all", "active", "archived", "draft", "low", "out"] as const;

const Sku = z
  .string()
  .trim()
  .max(40)
  .regex(/^[A-Za-z0-9._/-]*$/, "Use letters, numbers, dashes, dots or slashes in the SKU")
  .default("");

/** What we paid per unit (GST included, as on the supplier's bill). Null when not known yet. */
export const CostPaise = Paise.max(100_000_000).nullable();

/** One size/colour of an own-store product. Stock is changed in Inventory (stock in, adjustments), not here. */
export const OwnVariantInput = z
  .object({
    size: z.string().trim().max(40).default(""),
    colour: z.string().trim().max(40).default(""),
    sku: Sku,
    pricePaise: Paise.min(100),
    mrpPaise: Paise.min(100),
    costPaise: CostPaise.default(null),
    /** New variants only: units already on the shelf (recorded as opening stock at the packing location). */
    openingStock: z.number().int().min(0).max(100_000).default(0),
  })
  .strict()
  .refine((v) => v.pricePaise <= v.mrpPaise, {
    message: "Selling price can't be more than MRP",
    path: ["pricePaise"],
  });
export type OwnVariantInput = z.infer<typeof OwnVariantInput>;

const ImageKey = z
  .string()
  .regex(/^(u\/[0-9a-f-]{36}|demo\/[a-z0-9-]{1,60})$/, "Upload the photo again");

export const OwnProductCreateInput = z
  .object({
    title: z.string().trim().min(3).max(120),
    categoryId: Uuid,
    description: z.string().trim().max(4000).default(""),
    brand: z.string().trim().max(60).default(""),
    imageKeys: z.array(ImageKey).min(1, "Add at least one photo").max(6),
    variants: z.array(OwnVariantInput).min(1, "Add at least one size or colour").max(30),
    specs: z
      .array(SpecInput)
      .max(30)
      .refine((rows) => new Set(rows.map((r) => r.key.toLowerCase())).size === rows.length, {
        message: "Each specification can be listed once",
      })
      .default([]),
    legal: LegalInput.optional(),
    countryOfOrigin: z.string().trim().min(2).max(60).default("India"),
    /** true puts it on sale at once; false keeps a draft. */
    publish: z.boolean().default(true),
  })
  .strict();
export type OwnProductCreateInput = z.infer<typeof OwnProductCreateInput>;

/** Same fields as the seller's edit (ProductDetailsInput), applied at once (no approval for the own store). */
export const OwnProductUpdateInput = ProductDetailsInput.safeExtend({
  /** true: on sale after saving; false: keep as it is (a draft stays a draft, a live product stays live). */
  publish: z.boolean().default(false),
});

export const OwnStockByLocation = z.object({
  locationId: Uuid,
  locationName: z.string(),
  onHand: z.number().int(),
});

export const OwnVariant = z.object({
  id: Uuid,
  label: z.string(),
  size: z.string(),
  colour: z.string(),
  sku: z.string(),
  pricePaise: Paise,
  mrpPaise: Paise,
  costPaise: Paise.nullable(),
  /** Price minus cost, as a share of the price (0.25 = 25%). Null when the cost isn't known. */
  marginPct: z.number().nullable(),
  onHand: z.number().int(),
  /** Held for open orders that aren't packed yet. */
  held: z.number().int(),
  available: z.number().int(),
  lowStockAt: z.number().int(),
  isActive: z.boolean(),
  byLocation: z.array(OwnStockByLocation),
});
export type OwnVariant = z.infer<typeof OwnVariant>;

export const OwnProductRow = z.object({
  id: Uuid,
  title: z.string(),
  slug: z.string(),
  status: z.string(),
  imageKey: z.string().nullable(),
  categoryName: z.string(),
  brand: z.string().nullable(),
  variantCount: z.number().int(),
  /** Lowest selling price across active variants. */
  pricePaise: Paise.nullable(),
  mrpPaise: Paise.nullable(),
  costPaise: Paise.nullable(),
  marginPct: z.number().nullable(),
  onHand: z.number().int(),
  held: z.number().int(),
  available: z.number().int(),
  stock: z.enum(["ok", "low", "out"]),
  soldLast30: z.number().int(),
  updatedAt: z.string(),
});
export type OwnProductRow = z.infer<typeof OwnProductRow>;

export const OwnProductDetail = z.object({
  id: Uuid,
  slug: z.string(),
  status: z.string(),
  title: z.string(),
  categoryId: Uuid,
  categoryName: z.string(),
  isSecondHand: z.boolean(),
  description: z.string(),
  brand: z.string(),
  imageKeys: z.array(z.string()),
  specs: z.array(SpecInput),
  legal: LegalInput,
  countryOfOrigin: z.string(),
  requiresLegalMetrology: z.boolean(),
  canDelete: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
  variants: z.array(OwnVariant),
  stats: z.object({
    soldLast30: z.number().int(),
    revenueLast30Paise: Paise,
    ratingAvg: z.number(),
    ratingCount: z.number().int(),
  }),
  history: z.array(
    z.object({
      id: Uuid,
      action: z.string(),
      actorName: z.string().nullable(),
      reason: z.string().nullable(),
      createdAt: z.string(),
    }),
  ),
});
export type OwnProductDetail = z.infer<typeof OwnProductDetail>;

export const OwnCategory = z.object({
  id: Uuid,
  name: z.string(),
  parent: z.string(),
  gstRateBps: z.number().int(),
  isSecondHand: z.boolean(),
  requiresLegalMetrology: z.boolean(),
});

// Packing queue --------------------------------------------------------------------------------------------------

export const PACKING_TABS = ["new", "preparing", "ready", "done"] as const;
export type PackingTab = (typeof PACKING_TABS)[number];

export const PackingOrder = z.object({
  id: Uuid,
  orderId: Uuid,
  subOrderNo: z.string(),
  status: z.enum(ORDER_STATUSES),
  statusLabel: z.string(),
  placedAt: z.string(),
  customerName: z.string(),
  locality: z.string(),
  paymentMethod: z.enum(["online", "cod"]),
  totalPaise: Paise,
  codAmountPaise: Paise,
  items: z.array(
    z.object({
      title: z.string(),
      variantLabel: z.string().nullable(),
      sku: z.string(),
      qty: z.number().int(),
      imageKey: z.string().nullable(),
      lineTotalPaise: Paise,
    }),
  ),
  acceptBy: z.string().nullable(),
  packBy: z.string().nullable(),
  promisedBy: z.string().nullable(),
  /** What staff may do next, from the shared state machine (the same steps a shop has). */
  actions: z.array(z.enum(SELLER_ACTIONS)),
});
export type PackingOrder = z.infer<typeof PackingOrder>;

// Sales ----------------------------------------------------------------------------------------------------------

export const OwnSalesPeriod = z.object({
  orders: z.number().int(),
  units: z.number().int(),
  /** What customers paid for the items (GST included, after discounts). */
  salesPaise: Paise,
  /** Units sold whose cost is known: their cost and their sales value. */
  costPaise: Paise,
  costedSalesPaise: Paise,
  /** costedSales − cost. Null when no sold unit has a known cost. */
  marginPaise: z.number().int().nullable(),
  marginPct: z.number().nullable(),
});
export type OwnSalesPeriod = z.infer<typeof OwnSalesPeriod>;

export const OwnSales = z.object({
  today: OwnSalesPeriod,
  week: OwnSalesPeriod,
  month: OwnSalesPeriod,
  /** Last 30 days, oldest first (India dates). */
  daily: z.array(z.object({ date: z.string(), orders: z.number().int(), salesPaise: Paise })),
  bestSellers: z.array(
    z.object({
      productId: Uuid,
      title: z.string(),
      imageKey: z.string().nullable(),
      units: z.number().int(),
      salesPaise: Paise,
      marginPaise: z.number().int().nullable(),
    }),
  ),
  /** Commission is never charged on own-store sales; this confirms the books (always 0). */
  commissionPaise: Paise,
});
export type OwnSales = z.infer<typeof OwnSales>;

export const OwnStoreSummary = z.object({
  sellerId: Uuid,
  storeId: Uuid,
  storeName: z.string(),
  storeSlug: z.string(),
  isOpen: z.boolean(),
  products: z.object({
    active: z.number().int(),
    draft: z.number().int(),
    archived: z.number().int(),
    low: z.number().int(),
    out: z.number().int(),
  }),
  packing: z.record(z.enum(PACKING_TABS), z.number().int()),
  today: OwnSalesPeriod,
  stockValueAtCostPaise: Paise,
});
export type OwnStoreSummary = z.infer<typeof OwnStoreSummary>;

const Reason = z.string().trim().min(3, "Say why in a few words").max(300);
const PageIn = {
  page: z.number().int().min(1).max(1000).default(1),
  pageSize: z.number().int().min(10).max(100).default(25),
};

export const adminOwnStoreContract = {
  ownStore: {
    summary: oc.input(z.object({}).strict()).output(OwnStoreSummary),
    categories: oc.input(z.object({}).strict()).output(z.array(OwnCategory)),
    products: oc
      .input(
        z
          .object({
            q: z.string().trim().max(80).optional(),
            filter: z.enum(OWN_PRODUCT_FILTERS).default("all"),
            sort: z.enum(["updated", "title", "price", "stock", "sold"]).default("updated"),
            dir: z.enum(["asc", "desc"]).default("desc"),
            ...PageIn,
          })
          .strict(),
      )
      .output(
        z.object({
          items: z.array(OwnProductRow),
          total: z.number().int(),
          page: z.number().int(),
          pageSize: z.number().int(),
          counts: z.record(z.enum(OWN_PRODUCT_FILTERS), z.number().int()),
        }),
      ),
    product: oc.input(z.object({ id: Uuid }).strict()).output(OwnProductDetail),
    createProduct: oc
      .input(OwnProductCreateInput)
      .output(z.object({ id: Uuid, slug: z.string(), status: z.string() })),
    updateProduct: oc
      .input(OwnProductUpdateInput)
      .output(z.object({ id: Uuid, status: z.string() })),
    /** Put on sale, hide (still kept), or restore. */
    setStatus: oc
      .input(
        z
          .object({ id: Uuid, status: z.enum(["active", "archived"]), reason: Reason.optional() })
          .strict(),
      )
      .output(z.object({ id: Uuid, status: z.string() })),
    /** Adds a size/colour (no variantId) or changes its labels, SKU, price, MRP and cost. */
    saveVariant: oc
      .input(z.object({ productId: Uuid, variantId: Uuid.optional(), variant: OwnVariantInput }).strict())
      .output(OwnVariant),
    /** Stops selling a variant (kept for past orders). The last one on sale can't be removed. */
    removeVariant: oc
      .input(z.object({ variantId: Uuid }).strict())
      .output(z.object({ removed: z.boolean() })),
    /** Low-stock level per variant (available at or below this shows as low). */
    setLowStockAt: oc
      .input(z.object({ variantId: Uuid, lowStockAt: z.number().int().min(0).max(10_000) }).strict())
      .output(z.object({ variantId: Uuid, lowStockAt: z.number().int() })),

    packingQueue: oc
      .input(z.object({ tab: z.enum(PACKING_TABS).default("new") }).strict())
      .output(
        z.object({
          items: z.array(PackingOrder),
          counts: z.record(z.enum(PACKING_TABS), z.number().int()),
        }),
      ),
    /** Accept, pack, mark ready for pickup, reject or cancel: the same transitions a shop makes. Audited. */
    orderAction: oc
      .input(
        z
          .object({ id: Uuid, action: z.enum(SELLER_ACTIONS), reason: Reason.optional() })
          .strict(),
      )
      .output(PackingOrder),
    packingSlip: oc.input(z.object({ id: Uuid }).strict()).output(PackingSlip),

    sales: oc.input(z.object({}).strict()).output(OwnSales),
  },
};
