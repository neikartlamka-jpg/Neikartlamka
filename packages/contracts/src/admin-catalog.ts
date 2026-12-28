import { oc } from "@orpc/contract";
import { z } from "zod";
import { Paise, Uuid } from "./common";
import { PRODUCT_CONDITIONS } from "./constants";
import { LegalInput, SecondHandInput, SpecInput } from "./seller";

/**
 * Catalogue module of the admin panel (phase2plan.md 4.3): the category tree (drag or buttons to reorder), attributes
 * and options, the product approval queue (new products and changes to live ones, before/after, bulk approve as a
 * background job), second-hand checklist, prohibited keywords, brands with logos and duplicates, product search
 * across sellers, hide with reason, and add/edit a product for a seller. Spread into adminContract as
 * `admin.catalog.*`. Every procedure needs catalog.manage.
 */

const Search = z.string().trim().max(80).optional();
const Reason = z.string().trim().min(3).max(500);
/** Product photo or category/brand image: an upload (u/…) or a demo image. */
/** Also the seeded category pictures (categories/<slug>). */
const ImageKey = z.string().regex(/^(u\/[0-9a-f-]{36}|demo\/[a-z0-9-]{1,60}|categories\/[a-z0-9_-]{1,60})$/, "Upload the image again");
const PageIn = {
  page: z.number().int().min(1).max(1000).default(1),
  pageSize: z.number().int().min(10).max(100).default(25),
};
const Paged = <T extends z.ZodType>(item: T) =>
  z.object({ items: z.array(item), total: z.number().int(), page: z.number().int(), pageSize: z.number().int() });

/** GST rates a category can default to (basis points). */
export const GST_RATES_BPS = [0, 300, 500, 1200, 1800, 2800] as const;

/** The second-hand prohibited list as the client gave it (phase2plan.md 4.3); the keywords themselves are in prohibited_keywords. */
export const SECOND_HAND_PROHIBITED = ["Medicines", "Cosmetics", "Food", "Undergarments", "Helmets", "SIM cards"] as const;

// Queue summary ----------------------------------------------------------------------------------------------------

export const CatalogQueueSummary = z.object({
  newProducts: z.number().int(),
  changes: z.number().int(),
  /** Of the waiting ones: second-hand listings (need their checklist). */
  secondHand: z.number().int(),
  /** Waiting, or live, products whose words match an active prohibited keyword. */
  flagged: z.number().int(),
  oldestWaitingSince: z.string().nullable(),
});
export type CatalogQueueSummary = z.infer<typeof CatalogQueueSummary>;

// Categories -------------------------------------------------------------------------------------------------------

export const AdminCategory = z.object({
  id: Uuid,
  parentId: Uuid.nullable(),
  name: z.string(),
  slug: z.string(),
  depth: z.number().int(),
  sort: z.number().int(),
  imageKey: z.string().nullable(),
  defaultHsn: z.string().nullable(),
  defaultGstRateBps: z.number().int(),
  returnWindowDays: z.number().int(),
  requiresLegalMetrology: z.boolean(),
  /** Set on this category. Children of a second-hand category are second-hand too (`inheritedSecondHand`). */
  isSecondHand: z.boolean(),
  inheritedSecondHand: z.boolean(),
  isActive: z.boolean(),
  /** Products in this category (not counting sub-categories), all statuses except deleted. */
  productCount: z.number().int(),
  liveCount: z.number().int(),
  attributes: z.array(z.object({ attributeId: Uuid, required: z.boolean() })),
  /** The active category commission rule (read-only here; changed in Commission with a second approver). */
  commission: z.object({ ruleId: Uuid, percentBps: z.number().int(), fixedPaise: z.number().int(), inherited: z.boolean() }).nullable(),
});
export type AdminCategory = z.infer<typeof AdminCategory>;

export const CategoryInput = z
  .object({
    /** Omit to add a new category. */
    id: Uuid.optional(),
    parentId: Uuid.nullable(),
    name: z.string().trim().min(2).max(60),
    /** Lower-case letters, digits and dashes; used in the shop's web address. */
    slug: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "Use lower-case letters, numbers and dashes")
      .max(60),
    imageKey: ImageKey.nullable(),
    defaultHsn: z
      .string()
      .trim()
      .regex(/^(\d{4}|\d{6}|\d{8})?$/, "HSN codes have 4, 6 or 8 digits")
      .transform((v) => v || null)
      .nullable(),
    defaultGstRateBps: z.number().int().refine((v) => (GST_RATES_BPS as readonly number[]).includes(v), "Choose a GST rate"),
    returnWindowDays: z.number().int().min(0, "0 means no returns").max(30, "At most 30 days"),
    requiresLegalMetrology: z.boolean(),
    isSecondHand: z.boolean(),
    isActive: z.boolean(),
  })
  .strict();
export type CategoryInput = z.infer<typeof CategoryInput>;

export const AdminAttribute = z.object({
  id: Uuid,
  code: z.string(),
  name: z.string(),
  type: z.enum(["text", "number", "enum", "bool"]),
  unit: z.string().nullable(),
  isVariantAxis: z.boolean(),
  isFilterable: z.boolean(),
  options: z.array(z.string()),
  /** Categories that use it. */
  categoryCount: z.number().int(),
});
export type AdminAttribute = z.infer<typeof AdminAttribute>;

export const AttributeInput = z
  .object({
    id: Uuid.optional(),
    code: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z][a-z0-9_]{1,39}$/, "Use lower-case letters, numbers and underscores, starting with a letter"),
    name: z.string().trim().min(2).max(40),
    type: z.enum(["text", "number", "enum", "bool"]),
    unit: z.string().trim().max(12).transform((v) => v || null).nullable(),
    isVariantAxis: z.boolean(),
    isFilterable: z.boolean(),
    options: z
      .array(z.string().trim().min(1).max(40))
      .max(60)
      .refine((o) => new Set(o.map((x) => x.toLowerCase())).size === o.length, "Each option can be listed once"),
  })
  .strict()
  .refine((a) => a.type !== "enum" || a.options.length >= 2, { message: "A choice list needs at least 2 options", path: ["options"] });
export type AttributeInput = z.infer<typeof AttributeInput>;

// Brands -----------------------------------------------------------------------------------------------------------

export const AdminBrandRow = z.object({
  id: Uuid,
  name: z.string(),
  slug: z.string(),
  logoKey: z.string().nullable(),
  productCount: z.number().int(),
  createdAt: z.string(),
  /** Other brands whose names look the same (likely duplicates to merge). */
  lookalikes: z.array(z.object({ id: Uuid, name: z.string(), productCount: z.number().int() })),
});
export type AdminBrandRow = z.infer<typeof AdminBrandRow>;

// Prohibited keywords ----------------------------------------------------------------------------------------------

export const ProhibitedRow = z.object({
  id: Uuid,
  keyword: z.string(),
  /** all = never allowed; second_hand = not allowed as a used item. */
  scope: z.enum(["all", "second_hand"]),
  reason: z.string().nullable(),
  isActive: z.boolean(),
  createdAt: z.string(),
  /** Live or waiting products it flags now. */
  matches: z.number().int(),
});
export type ProhibitedRow = z.infer<typeof ProhibitedRow>;

export const ProductFlag = z.object({
  keyword: z.string(),
  scope: z.enum(["all", "second_hand"]),
  reason: z.string().nullable(),
  /** Where it was found. */
  field: z.enum(["title", "description", "brand", "specs"]),
});
export type ProductFlag = z.infer<typeof ProductFlag>;

// Products ---------------------------------------------------------------------------------------------------------

export const CATALOG_PRODUCT_FILTERS = ["all", "live", "waiting", "changes", "hidden", "rejected", "draft", "flagged"] as const;

export const CatalogProductRow = z.object({
  id: Uuid,
  title: z.string(),
  slug: z.string(),
  status: z.string(),
  hasPendingChanges: z.boolean(),
  imageKey: z.string().nullable(),
  storeName: z.string(),
  storeId: Uuid,
  sellerId: Uuid,
  sellerStatus: z.string(),
  isPlatformOwned: z.boolean(),
  categoryName: z.string(),
  brand: z.string().nullable(),
  isSecondHand: z.boolean(),
  pricePaise: Paise.nullable(),
  mrpPaise: Paise.nullable(),
  onHand: z.number().int(),
  soldCount: z.number().int(),
  flags: z.array(z.string()),
  rejectReason: z.string().nullable(),
  updatedAt: z.string(),
});
export type CatalogProductRow = z.infer<typeof CatalogProductRow>;

export const ReviewQueueRow = z.object({
  id: Uuid,
  kind: z.enum(["new", "change"]),
  title: z.string(),
  imageKey: z.string().nullable(),
  storeName: z.string(),
  sellerId: Uuid,
  categoryName: z.string(),
  isSecondHand: z.boolean(),
  pricePaise: Paise.nullable(),
  flags: z.array(z.string()),
  submittedAt: z.string(),
  /** For changes: which parts changed (title, description, photos, category, brand, specs, condition…). */
  changed: z.array(z.string()),
});
export type ReviewQueueRow = z.infer<typeof ReviewQueueRow>;

export const ProductVersionFull = z.object({
  title: z.string(),
  description: z.string(),
  categoryId: Uuid,
  categoryName: z.string(),
  brand: z.string(),
  imageKeys: z.array(z.string()),
  specs: z.array(z.object({ key: z.string(), value: z.string() })),
  legal: z.record(z.string(), z.string()),
  countryOfOrigin: z.string(),
  secondHand: z
    .object({
      condition: z.enum(PRODUCT_CONDITIONS),
      conditionNote: z.string(),
      priceWhenNewPaise: Paise.nullable(),
      hasBillAndBox: z.boolean(),
      usedAge: z.string(),
      warrantyLeft: z.string(),
      /** Masked except the last 4 digits. */
      imeiMasked: z.string(),
      ownershipDeclared: z.boolean(),
    })
    .nullable(),
});
export type ProductVersionFull = z.infer<typeof ProductVersionFull>;

export const SECOND_HAND_CHECKS = ["actual_photos", "condition_stated", "not_prohibited", "ownership", "imei"] as const;
export type SecondHandCheck = (typeof SECOND_HAND_CHECKS)[number];

export const ProductReview = z.object({
  id: Uuid,
  slug: z.string(),
  status: z.string(),
  kind: z.enum(["new", "change", "none"]),
  rejectReason: z.string().nullable(),
  submittedAt: z.string(),
  store: z.object({ id: Uuid, name: z.string(), slug: z.string(), sellerId: Uuid, sellerStatus: z.string() }),
  isSecondHand: z.boolean(),
  isPhone: z.boolean(),
  /** What customers see now (for a new product: what was sent). */
  current: ProductVersionFull,
  /** The change waiting for approval, or null. */
  pending: ProductVersionFull.nullable(),
  changed: z.array(z.string()),
  flags: z.array(ProductFlag),
  secondHandChecks: z.array(
    z.object({
      key: z.enum(SECOND_HAND_CHECKS),
      state: z.enum(["pass", "fail", "warn", "manual", "na"]),
      detail: z.string(),
    }),
  ),
  variants: z.array(
    z.object({
      id: Uuid,
      label: z.string(),
      sku: z.string(),
      pricePaise: Paise,
      mrpPaise: Paise,
      onHand: z.number().int(),
      isActive: z.boolean(),
    }),
  ),
});
export type ProductReview = z.infer<typeof ProductReview>;

export const BulkJob = z.object({
  jobId: z.string(),
  decision: z.enum(["approve", "reject"]),
  state: z.enum(["running", "done"]),
  total: z.number().int(),
  done: z.number().int(),
  /** Products left as they were, with why (second-hand needs the checklist, flagged, already decided…). */
  skipped: z.array(z.object({ id: Uuid, title: z.string(), message: z.string() })),
});
export type BulkJob = z.infer<typeof BulkJob>;

/** Add or edit a product in a seller's shop, with the seller's own simple form (phase2plan.md 4.3). */
export const StaffProductInput = z
  .object({
    storeId: Uuid,
    /** Omit to add a new product. */
    id: Uuid.optional(),
    title: z.string().trim().min(3).max(120),
    categoryId: Uuid,
    description: z.string().trim().max(4000).default(""),
    brand: z.string().trim().max(60).default(""),
    imageKeys: z.array(ImageKey).min(1, "Add at least one photo").max(6),
    secondHand: SecondHandInput.optional(),
    specs: z.array(SpecInput).max(30).default([]),
    legal: LegalInput.optional(),
    countryOfOrigin: z.string().trim().min(2).max(60).default("India"),
    /** Sizes / colours. Existing ones keep their id; ones left out stop selling. */
    variants: z
      .array(
        z
          .object({
            id: Uuid.optional(),
            size: z.string().trim().max(40).default(""),
            colour: z.string().trim().max(40).default(""),
            sku: z
              .string()
              .trim()
              .max(40)
              .regex(/^[A-Za-z0-9._/-]*$/, "Use letters, numbers, dashes, dots or slashes in the SKU")
              .default(""),
            pricePaise: Paise.min(100),
            mrpPaise: Paise.min(100),
            onHand: z.number().int().min(0).max(100_000),
          })
          .strict()
          .refine((v) => v.pricePaise <= v.mrpPaise, { message: "Selling price can't be more than MRP", path: ["pricePaise"] }),
      )
      .min(1, "Add at least one size or colour with a price")
      .max(30),
    /** Why staff are doing this (e.g. "Shop asked by phone"). Shown to the seller and logged. */
    note: z.string().trim().min(3, "Say why, for the seller and the log").max(300),
  })
  .strict()
  .refine((v) => !v.secondHand || v.imageKeys.length >= 3, { message: "Add at least 3 photos of the actual item", path: ["imageKeys"] });
export type StaffProductInput = z.infer<typeof StaffProductInput>;

export const StaffProductForm = z.object({
  id: Uuid,
  storeId: Uuid,
  storeName: z.string(),
  status: z.string(),
  hasPendingChanges: z.boolean(),
  title: z.string(),
  categoryId: Uuid,
  description: z.string(),
  brand: z.string(),
  imageKeys: z.array(z.string()),
  secondHand: SecondHandInput.omit({ ownershipDeclared: true }).nullable(),
  specs: z.array(z.object({ key: z.string(), value: z.string() })),
  legal: LegalInput,
  countryOfOrigin: z.string(),
  variants: z.array(
    z.object({
      id: Uuid,
      size: z.string(),
      colour: z.string(),
      sku: z.string(),
      pricePaise: Paise,
      mrpPaise: Paise,
      onHand: z.number().int(),
      reserved: z.number().int(),
    }),
  ),
});
export type StaffProductForm = z.infer<typeof StaffProductForm>;

// Contract ---------------------------------------------------------------------------------------------------------

export const adminCatalogContract = {
  catalog: {
    /** For the dashboard: products waiting for approval. */
    queueSummary: oc.input(z.object({}).strict()).output(CatalogQueueSummary),

    categories: oc.input(z.object({}).strict()).output(z.array(AdminCategory)),
    saveCategory: oc.input(CategoryInput).output(AdminCategory),
    /** Moves a category under `parentId` (null = top level) at position `index` among its new siblings. */
    moveCategory: oc
      .input(z.object({ id: Uuid, parentId: Uuid.nullable(), index: z.number().int().min(0).max(500) }).strict())
      .output(z.array(AdminCategory)),
    /** Deletes an empty category (no sub-categories, no products, never used). Others can be hidden instead (isActive). */
    deleteCategory: oc.input(z.object({ id: Uuid }).strict()).output(z.object({ removed: z.literal(true) })),
    /** Which attributes a category's products fill in, in order, and which are required. */
    setCategoryAttributes: oc
      .input(
        z
          .object({ categoryId: Uuid, items: z.array(z.object({ attributeId: Uuid, required: z.boolean() }).strict()).max(40) })
          .strict(),
      )
      .output(AdminCategory),

    attributes: oc.input(z.object({}).strict()).output(z.array(AdminAttribute)),
    saveAttribute: oc.input(AttributeInput).output(AdminAttribute),
    removeAttribute: oc.input(z.object({ id: Uuid }).strict()).output(z.object({ removed: z.literal(true) })),

    brands: oc
      .input(z.object({ q: Search, duplicatesOnly: z.boolean().default(false), ...PageIn }).strict())
      .output(Paged(AdminBrandRow)),
    createBrand: oc
      .input(z.object({ name: z.string().trim().min(1).max(60), logoKey: ImageKey.nullable().default(null) }).strict())
      .output(AdminBrandRow),
    setBrandLogo: oc.input(z.object({ id: Uuid, logoKey: ImageKey.nullable() }).strict()).output(AdminBrandRow),

    prohibited: oc.input(z.object({}).strict()).output(z.array(ProhibitedRow)),
    saveProhibited: oc
      .input(
        z
          .object({
            id: Uuid.optional(),
            keyword: z.string().trim().toLowerCase().min(2).max(40),
            scope: z.enum(["all", "second_hand"]),
            reason: z.string().trim().max(200).transform((v) => v || null).nullable(),
            isActive: z.boolean().default(true),
          })
          .strict(),
      )
      .output(ProhibitedRow),
    removeProhibited: oc.input(z.object({ id: Uuid }).strict()).output(z.object({ removed: z.literal(true) })),

    /** Product search across all sellers. */
    products: oc
      .input(
        z
          .object({
            q: Search,
            filter: z.enum(CATALOG_PRODUCT_FILTERS).default("all"),
            sellerId: Uuid.optional(),
            categoryId: Uuid.optional(),
            secondHand: z.boolean().optional(),
            sort: z.enum(["updated", "title", "price", "sold", "stock"]).default("updated"),
            dir: z.enum(["asc", "desc"]).default("desc"),
            ...PageIn,
          })
          .strict(),
      )
      .output(
        Paged(CatalogProductRow).extend({
          counts: z.object(Object.fromEntries(CATALOG_PRODUCT_FILTERS.map((f) => [f, z.number().int()])) as Record<(typeof CATALOG_PRODUCT_FILTERS)[number], z.ZodNumber>),
        }),
      ),
    /** The approval queue (left of the split view): oldest first. */
    reviewQueue: oc
      .input(
        z
          .object({ kind: z.enum(["all", "new", "change", "second_hand", "flagged"]).default("all"), q: Search, ...PageIn })
          .strict(),
      )
      .output(
        Paged(ReviewQueueRow).extend({
          counts: z.object({ all: z.number().int(), new: z.number().int(), change: z.number().int(), second_hand: z.number().int(), flagged: z.number().int() }),
        }),
      ),
    /** One product with before/after, flags and the second-hand checklist (right of the split view). */
    review: oc.input(z.object({ id: Uuid }).strict()).output(ProductReview),
    /** Approve or reject what waits on one product. Second-hand approvals need every applicable check ticked. */
    decide: oc
      .input(
        z
          .object({
            id: Uuid,
            decision: z.enum(["approve", "reject"]),
            reason: Reason.optional(),
            checklist: z.partialRecord(z.enum(SECOND_HAND_CHECKS), z.boolean()).default({}),
          })
          .strict(),
      )
      .output(z.object({ status: z.string(), hasPendingChanges: z.boolean() })),
    /** Approve or reject many at once. Runs in the background; poll bulkStatus for progress. */
    bulkDecide: oc
      .input(
        z
          .object({ ids: z.array(Uuid).min(1).max(200), decision: z.enum(["approve", "reject"]), reason: Reason.optional() })
          .strict(),
      )
      .output(BulkJob),
    bulkStatus: oc.input(z.object({ jobId: z.string().regex(/^[0-9a-f-]{36}$/) }).strict()).output(BulkJob),
    /** Takes a product off the site (e.g. a prohibited item). The seller sees the reason and can fix and re-send it. */
    hide: oc.input(z.object({ id: Uuid, reason: Reason }).strict()).output(z.object({ status: z.string() })),
    /**
     * Puts a product hidden by staff back on sale. `undo`: the "Undo" right after hiding — puts it back exactly as it
     * was (live, or still waiting for approval with the seller's change), only for the same staff member within 5 minutes.
     */
    restore: oc.input(z.object({ id: Uuid, undo: z.boolean().optional() }).strict()).output(z.object({ status: z.string() })),

    /** Shops staff can add a product to (search by name). */
    stores: oc
      .input(z.object({ q: Search }).strict())
      .output(z.array(z.object({ id: Uuid, name: z.string(), sellerId: Uuid, sellerStatus: z.string(), locality: z.string(), isPlatformOwned: z.boolean() }))),
    productForm: oc.input(z.object({ id: Uuid }).strict()).output(StaffProductForm),
    /** Adds or edits a product for a seller. Goes live at once (staff approve it); the seller is told; logged. */
    saveProduct: oc.input(StaffProductInput).output(z.object({ id: Uuid, slug: z.string(), status: z.string() })),
  },
};
