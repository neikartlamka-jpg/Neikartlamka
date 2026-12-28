import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { createdAt, deletedAt, id, ltree, paise, tsvector, updatedAt } from "./_columns";
import { users } from "./auth";
import { stores } from "./sellers";
import { stockLocations, suppliers } from "./warehouse";

export const categories = pgTable(
  "categories",
  {
    id: id(),
    parentId: uuid("parent_id").references((): AnyPgColumn => categories.id),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    path: ltree("path").notNull(),
    depth: integer("depth").notNull(),
    imageKey: text("image_key"),
    defaultHsn: text("default_hsn"),
    defaultGstRateBps: integer("default_gst_rate_bps").notNull().default(500),
    returnWindowDays: integer("return_window_days").notNull().default(7),
    /** Legal Metrology fields are required for packaged goods in these categories. */
    requiresLegalMetrology: boolean("requires_legal_metrology").notNull().default(false),
    /** Client's "second product category": used/second-hand goods, with their own condition fields and return rule. */
    isSecondHand: boolean("is_second_hand").notNull().default(false),
    sort: integer("sort").notNull().default(0),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("categories_path_uq").on(t.path),
    index("categories_path_gix").using("gist", t.path),
    index("categories_parent_idx").on(t.parentId),
  ],
);

export const attributes = pgTable("attributes", {
  id: id(),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
  type: text("type", { enum: ["text", "number", "enum", "bool"] }).notNull(),
  unit: text("unit"),
  isVariantAxis: boolean("is_variant_axis").notNull().default(false),
  isFilterable: boolean("is_filterable").notNull().default(false),
  options: jsonb("options").$type<string[]>(),
});

export const categoryAttributes = pgTable(
  "category_attributes",
  {
    categoryId: uuid("category_id")
      .notNull()
      .references(() => categories.id, { onDelete: "cascade" }),
    attributeId: uuid("attribute_id")
      .notNull()
      .references(() => attributes.id, { onDelete: "cascade" }),
    required: boolean("required").notNull().default(false),
    sort: integer("sort").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.categoryId, t.attributeId] })],
);

export const PRODUCT_STATUSES = [
  "draft",
  "pending_review",
  "active",
  "rejected",
  "archived",
] as const;
export const PRODUCT_CONDITIONS = ["like_new", "good", "fair", "for_parts"] as const;

/** Legal Metrology (Packaged Commodities) declarations shown on the listing. */
export interface LegalMetrology {
  manufacturer?: string;
  packer?: string;
  importer?: string;
  netQuantity?: string;
  mfgMonthYear?: string;
  bestBefore?: string;
  consumerCare?: string;
}

export const brands = pgTable("brands", {
  id: id(),
  name: text("name").notNull().unique(),
  slug: text("slug").notNull().unique(),
  logoKey: text("logo_key"),
  createdAt: createdAt(),
});

export const products = pgTable(
  "products",
  {
    id: id(),
    storeId: uuid("store_id")
      .notNull()
      .references(() => stores.id, { onDelete: "cascade" }),
    categoryId: uuid("category_id")
      .notNull()
      .references(() => categories.id),
    title: text("title").notNull(),
    slug: text("slug").notNull(),
    description: text("description").notNull().default(""),
    brand: text("brand"),
    brandId: uuid("brand_id").references(() => brands.id),
    hsnCode: text("hsn_code"),
    gstRateBps: integer("gst_rate_bps").notNull().default(500),
    countryOfOrigin: text("country_of_origin").notNull().default("India"),
    legal: jsonb("legal").$type<LegalMetrology>().notNull().default({}),
    attrs: jsonb("attrs").$type<Record<string, string | number | boolean>>().notNull().default({}),
    highlights: jsonb("highlights").$type<string[]>().notNull().default([]),
    status: text("status", { enum: PRODUCT_STATUSES }).notNull().default("draft"),
    rejectReason: text("reject_reason"),
    /** An edit to a live product awaiting approval: { title, description, categoryId, imageKeys, secondHand }. Applied on approve; the current row stays live meanwhile. */
    pendingChanges: jsonb("pending_changes"),
    /** Set only for listings in a second-hand category. */
    condition: text("condition", { enum: PRODUCT_CONDITIONS }),
    conditionNote: text("condition_note"),
    priceWhenNewPaise: paise("price_when_new_paise"),
    hasBillAndBox: boolean("has_bill_and_box").notNull().default(false),
    ownershipDeclared: boolean("ownership_declared").notNull().default(false),
    /** Second-hand only: "about 2 years", as the seller wrote it. */
    usedAge: text("used_age"),
    /** Second-hand only: warranty left, e.g. "8 months, brand service centre". Null means none or unknown. */
    warrantyLeft: text("warranty_left"),
    /** Second-hand phones: the IMEI, kept private (seller and admin only, never shown to customers). */
    imei: text("imei"),
    /**
     * Made to order (phase1plan.md "Made-to-order items show their own time"): days the seller needs to make it
     * before it can be delivered. Null for items in stock. Never promised for today or within the hour.
     */
    madeToOrderDays: smallint("made_to_order_days"),
    /**
     * @deprecated Not read anywhere. "Sponsored" is shown only for paid adverts (ad_placements, admin Marketing →
     * Advertisements), which are counted. Kept to avoid a destructive migration; do not use it for labels or ranking.
     */
    isSponsored: boolean("is_sponsored").notNull().default(false),
    ratingAvg: numeric("rating_avg", { precision: 2, scale: 1 }).notNull().default("0"),
    ratingCount: integer("rating_count").notNull().default(0),
    soldCount: integer("sold_count").notNull().default(0),
    searchVector: tsvector("search_vector").generatedAlwaysAs(
      (): ReturnType<typeof sql> =>
        sql`setweight(to_tsvector('simple'::regconfig, coalesce(title, '')), 'A') || setweight(to_tsvector('simple'::regconfig, coalesce(brand, '')), 'B') || setweight(to_tsvector('simple'::regconfig, coalesce(description, '')), 'C')`,
    ),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: deletedAt(),
  },
  (t) => [
    uniqueIndex("products_slug_uq")
      .on(t.slug)
      .where(sql`${t.deletedAt} is null`),
    index("products_store_status_idx").on(t.storeId, t.status),
    index("products_category_idx").on(t.categoryId),
    index("products_search_gin").using("gin", t.searchVector),
    index("products_title_trgm").using("gin", sql`${t.title} gin_trgm_ops`),
    check(
      "products_made_to_order_days_ck",
      sql`${t.madeToOrderDays} is null or ${t.madeToOrderDays} between 1 and 60`,
    ),
  ],
);

export const productVariants = pgTable(
  "product_variants",
  {
    id: id(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    sku: text("sku").notNull(),
    /** e.g. { size: "M", colour: "Maroon" }. Empty for single-variant products. */
    options: jsonb("options").$type<Record<string, string>>().notNull().default({}),
    mrpPaise: paise("mrp_paise").notNull(),
    pricePaise: paise("price_paise").notNull(),
    weightGrams: integer("weight_grams"),
    barcode: text("barcode"),
    /** Own store: purchase cost per unit (latest stock-in), for margin and stock value. Staff only. */
    costPaise: paise("cost_paise"),
    isActive: boolean("is_active").notNull().default(true),
    sort: integer("sort").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: deletedAt(),
  },
  (t) => [
    index("variants_product_idx").on(t.productId),
    check("variants_price_ck", sql`${t.pricePaise} > 0 and ${t.pricePaise} <= ${t.mrpPaise}`),
  ],
);

export const inventory = pgTable(
  "inventory",
  {
    variantId: uuid("variant_id")
      .primaryKey()
      .references(() => productVariants.id, { onDelete: "cascade" }),
    onHand: integer("on_hand").notNull().default(0),
    reserved: integer("reserved").notNull().default(0),
    lowStockAt: integer("low_stock_at").notNull().default(3),
    /** Own store: the location orders are packed from (stock_locations). Null for marketplace sellers. */
    locationId: uuid("location_id").references((): AnyPgColumn => stockLocations.id),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("inventory_nonneg_ck", sql`${t.onHand} >= 0 and ${t.reserved} >= 0`),
    check("inventory_reserved_ck", sql`${t.reserved} <= ${t.onHand}`),
  ],
);

/**
 * Why stock moved. Text column (no CHECK), so new reasons need no migration. Own-store warehouse reasons
 * (phase2plan.md 4.19): receive (stock in), transfer_out / transfer_in, damaged, expired, lost, found, count.
 */
export const INVENTORY_MOVEMENT_REASONS = [
  "reserve",
  "release",
  "sale",
  "restock",
  "adjust",
  "return",
  "receive",
  "transfer_out",
  "transfer_in",
  "damaged",
  "expired",
  "lost",
  "found",
  "count",
] as const;

export const inventoryMovements = pgTable(
  "inventory_movements",
  {
    id: id(),
    variantId: uuid("variant_id")
      .notNull()
      .references(() => productVariants.id, { onDelete: "cascade" }),
    delta: integer("delta").notNull(),
    reason: text("reason", { enum: INVENTORY_MOVEMENT_REASONS }).notNull(),
    refType: text("ref_type"),
    refId: uuid("ref_id"),
    actorId: uuid("actor_id"),
    /** Own store: where the stock moved (stock_locations). */
    locationId: uuid("location_id").references((): AnyPgColumn => stockLocations.id),
    supplierId: uuid("supplier_id").references((): AnyPgColumn => suppliers.id),
    unitCostPaise: paise("unit_cost_paise"),
    /** Why, in the staff member's words (adjustments must have one). */
    note: text("note"),
    createdAt: createdAt(),
  },
  (t) => [
    index("inventory_movements_variant_idx").on(t.variantId, t.createdAt),
    index("inventory_movements_location_idx").on(t.locationId, t.createdAt),
  ],
);

export const media = pgTable(
  "media",
  {
    id: id(),
    ownerType: text("owner_type", {
      enum: ["product", "store", "review", "banner", "category", "proof", "return"],
    }).notNull(),
    ownerId: uuid("owner_id"),
    uploadedBy: uuid("uploaded_by").references(() => users.id),
    storageKey: text("storage_key").notNull(),
    mime: text("mime").notNull(),
    width: integer("width"),
    height: integer("height"),
    bytes: integer("bytes"),
    blurhash: text("blurhash"),
    /** Generated sizes, e.g. { "400": { avif: key, webp: key } }. */
    variants: jsonb("variants").$type<Record<string, { avif: string; webp: string }>>(),
    alt: text("alt").notNull().default(""),
    /** "hidden": a review photo an admin took down (text column, no CHECK constraint, so no migration). */
    status: text("status", { enum: ["uploading", "processing", "ready", "failed", "hidden"] })
      .notNull()
      .default("uploading"),
    sort: integer("sort").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index("media_owner_idx").on(t.ownerType, t.ownerId, t.sort)],
);

/** Every price change. Powers the legally required "lowest price in 30 days" display. */
export const priceHistory = pgTable(
  "price_history",
  {
    id: id(),
    variantId: uuid("variant_id")
      .notNull()
      .references(() => productVariants.id, { onDelete: "cascade" }),
    mrpPaise: paise("mrp_paise").notNull(),
    pricePaise: paise("price_paise").notNull(),
    changedBy: uuid("changed_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("price_history_variant_idx").on(t.variantId, t.createdAt)],
);
