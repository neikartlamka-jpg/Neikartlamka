import { sql } from "drizzle-orm";
import { boolean, check, index, integer, jsonb, pgTable, primaryKey, smallint, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { citext, createdAt, id, paise, updatedAt } from "./_columns";
import { users } from "./auth";
import { products } from "./catalog";
import { orderItems, orders } from "./orders";
import { stores } from "./sellers";

export const coupons = pgTable("coupons", {
  id: id(),
  code: citext("code").notNull().unique(),
  title: text("title").notNull(),
  type: text("type", { enum: ["percent", "flat", "free_delivery"] }).notNull(),
  value: integer("value").notNull().default(0),
  maxDiscountPaise: paise("max_discount_paise"),
  minOrderPaise: paise("min_order_paise").notNull().default(0),
  fundedBy: text("funded_by", { enum: ["platform", "seller"] }).notNull().default("platform"),
  storeId: uuid("store_id").references(() => stores.id),
  categoryPath: text("category_path"),
  firstOrderOnly: boolean("first_order_only").notNull().default(false),
  limitTotal: integer("limit_total"),
  limitPerUser: integer("limit_per_user").notNull().default(1),
  /** Uses per phone number / per device (null = no extra limit). */
  limitPerPhone: integer("limit_per_phone"),
  limitPerDevice: integer("limit_per_device"),
  validFrom: timestamp("valid_from", { withTimezone: true }).notNull().defaultNow(),
  validTo: timestamp("valid_to", { withTimezone: true }),
  isActive: boolean("is_active").notNull().default(true),
  createdBy: uuid("created_by"),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  createdAt: createdAt(),
});

export const couponRedemptions = pgTable(
  "coupon_redemptions",
  {
    id: id(),
    couponId: uuid("coupon_id")
      .notNull()
      .references(() => coupons.id),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id),
    discountPaise: paise("discount_paise").notNull(),
    phone: text("phone"),
    deviceId: text("device_id"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("coupon_redemptions_order_uq").on(t.couponId, t.orderId), index("coupon_redemptions_user_idx").on(t.couponId, t.userId)],
);

/** One review per order item, so every review is a verified purchase. */
export const reviews = pgTable(
  "reviews",
  {
    id: id(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    orderItemId: uuid("order_item_id")
      .unique()
      .references(() => orderItems.id),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    authorName: text("author_name").notNull(),
    rating: smallint("rating").notNull(),
    body: text("body").notNull().default(""),
    sellerReply: text("seller_reply"),
    status: text("status", { enum: ["published", "hidden", "reported"] }).notNull().default("published"),
    /** Set when the author changes the rating or text after posting. */
    editedAt: timestamp("edited_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("reviews_product_idx").on(t.productId, t.createdAt), check("reviews_rating_ck", sql`${t.rating} between 1 and 5`)],
);

export const banners = pgTable("banners", {
  id: id(),
  placement: text("placement", { enum: ["home_top", "home_mid", "category_top"] }).notNull(),
  title: text("title").notNull(),
  subtitle: text("subtitle"),
  imageKey: text("image_key"),
  alt: text("alt").notNull(),
  href: text("href").notNull(),
  isSponsored: boolean("is_sponsored").notNull().default(false),
  targeting: jsonb("targeting").$type<{ pincodes?: string[]; categoryPaths?: string[] }>(),
  sort: integer("sort").notNull().default(0),
  activeFrom: timestamp("active_from", { withTimezone: true }).notNull().defaultNow(),
  activeTo: timestamp("active_to", { withTimezone: true }),
  createdBy: uuid("created_by"),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const cmsPages = pgTable("cms_pages", {
  id: id(),
  slug: text("slug").notNull().unique(),
  title: text("title").notNull(),
  bodyMd: text("body_md").notNull(),
  version: integer("version").notNull().default(1),
  publishedAt: timestamp("published_at", { withTimezone: true }),
  /** Unpublished edit (Markdown); publishing copies it to title/body_md and a new cms_page_versions row. */
  draftTitle: text("draft_title"),
  draftBodyMd: text("draft_body_md"),
  draftUpdatedAt: timestamp("draft_updated_at", { withTimezone: true }),
  draftUpdatedBy: uuid("draft_updated_by"),
  updatedAt: updatedAt(),
});

export const PROMOTION_STATUSES = ["pending_review", "approved", "rejected", "ended"] as const;

/** A seller-funded offer on chosen products. Goes live only after admin approval. */
export const promotions = pgTable("promotions", {
  id: id(),
  storeId: uuid("store_id")
    .notNull()
    .references(() => stores.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  kind: text("kind", { enum: ["percent", "flat"] }).notNull(),
  value: integer("value").notNull(),
  startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
  endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
  status: text("status", { enum: PROMOTION_STATUSES }).notNull().default("pending_review"),
  rejectReason: text("reject_reason"),
  createdAt: createdAt(),
});

export const promotionProducts = pgTable(
  "promotion_products",
  {
    promotionId: uuid("promotion_id")
      .notNull()
      .references(() => promotions.id, { onDelete: "cascade" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.promotionId, t.productId] })],
);

/** Device-local for guests; synced to the account once signed in. One row per user per product. */
export const recentlyViewed = pgTable(
  "recently_viewed",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    viewedAt: timestamp("viewed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.productId] }), index("recently_viewed_user_idx").on(t.userId, t.viewedAt)],
);

export const searchHistory = pgTable(
  "search_history",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    query: text("query").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("search_history_user_idx").on(t.userId, t.createdAt)],
);

export const STOCK_ALERT_KINDS = ["back_in_stock", "price_drop"] as const;

export const stockAlerts = pgTable(
  "stock_alerts",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    variantId: uuid("variant_id").notNull(),
    kind: text("kind", { enum: STOCK_ALERT_KINDS }).notNull(),
    targetPricePaise: paise("target_price_paise"),
    notifiedAt: timestamp("notified_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("stock_alerts_user_variant_kind_uq").on(t.userId, t.variantId, t.kind)],
);

export const REVIEW_REPORT_REASONS = ["abusive", "spam", "off_topic", "personal_info", "fake", "other"] as const;
export const REVIEW_REPORT_STATUSES = ["open", "upheld", "dismissed"] as const;

/**
 * A customer or a shop flagging a review for the moderation queue. One report per person per review.
 * The review stays up until an admin decides: "upheld" hides it, "dismissed" keeps it.
 */
export const reviewReports = pgTable(
  "review_reports",
  {
    id: id(),
    reviewId: uuid("review_id")
      .notNull()
      .references(() => reviews.id, { onDelete: "cascade" }),
    reporterId: uuid("reporter_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    reporterRole: text("reporter_role", { enum: ["customer", "seller"] }).notNull(),
    reason: text("reason", { enum: REVIEW_REPORT_REASONS }).notNull(),
    note: text("note"),
    status: text("status", { enum: REVIEW_REPORT_STATUSES }).notNull().default("open"),
    decidedBy: uuid("decided_by").references(() => users.id),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    decisionNote: text("decision_note"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("review_reports_review_reporter_uq").on(t.reviewId, t.reporterId),
    index("review_reports_status_idx").on(t.status, t.createdAt),
  ],
);
