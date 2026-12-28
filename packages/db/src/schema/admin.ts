import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { citext, createdAt, id, paise, updatedAt } from "./_columns";
import { users } from "./auth";
import { brands, categories, products } from "./catalog";
import { deliveryZones } from "./geo";
import { orders, sellerOrders } from "./orders";
import { payments, refunds } from "./payments";
import { payouts } from "./money";
import { banners, cmsPages } from "./engagement";
import { sellers } from "./sellers";

/**
 * Phase 2 admin foundation (migration 0016, docs/adr/016-admin-foundation.md). Module agents build on these
 * tables; they never add their own migrations.
 */

// Two-person approvals -------------------------------------------------------------------------------------------

export const APPROVAL_STATUSES = ["pending", "approved", "rejected", "expired", "executed", "failed", "cancelled"] as const;

/**
 * A money or policy action waiting for a second person (phase2plan.md 5). The payload is stored with its SHA-256,
 * so what the approver sees is exactly what runs. apps/api/src/lib/approvals.ts is the only writer.
 */
export const approvalRequests = pgTable(
  "approval_requests",
  {
    id: id(),
    /** Registered kind: refund_over_limit, payout_run, ledger_adjustment, commission_change, … */
    kind: text("kind").notNull(),
    status: text("status", { enum: APPROVAL_STATUSES }).notNull().default("pending"),
    /** One-line description shown in the inbox ("Refund ₹3,500 on TB-2612-0001"). */
    summary: text("summary").notNull(),
    payload: jsonb("payload").notNull(),
    payloadHash: text("payload_hash").notNull(),
    amountPaise: paise("amount_paise"),
    reason: text("reason").notNull(),
    entityType: text("entity_type"),
    entityId: text("entity_id"),
    requestedBy: uuid("requested_by")
      .notNull()
      .references(() => users.id),
    requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    decidedBy: uuid("decided_by").references(() => users.id),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    decisionNote: text("decision_note"),
    executedAt: timestamp("executed_at", { withTimezone: true }),
    result: jsonb("result"),
    error: text("error"),
  },
  (t) => [
    index("approval_requests_status_idx").on(t.status, t.expiresAt),
    index("approval_requests_kind_idx").on(t.kind, t.requestedAt),
    index("approval_requests_entity_idx").on(t.entityType, t.entityId),
    check("approval_requests_two_people_ck", sql`${t.decidedBy} is null or ${t.decidedBy} <> ${t.requestedBy}`),
  ],
);

// Saved views, notes ------------------------------------------------------------------------------------------------

/** A staff member's saved table filters (the page's URL query), per page. */
export const savedViews = pgTable(
  "saved_views",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** The admin page, e.g. "orders", "sellers", "products". */
    page: text("page").notNull(),
    name: text("name").notNull(),
    /** The URL query string, without the leading "?". */
    query: text("query").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("saved_views_user_page_name_uq").on(t.userId, t.page, t.name)],
);

/** Internal notes on any object (order, seller, customer, product, ticket…). Never shown to customers or sellers. */
export const adminNotes = pgTable(
  "admin_notes",
  {
    id: id(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id").notNull(),
    authorId: uuid("author_id").references(() => users.id, { onDelete: "set null" }),
    body: text("body").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("admin_notes_entity_idx").on(t.entityType, t.entityId, t.createdAt)],
);

// Exports ---------------------------------------------------------------------------------------------------------

export const EXPORT_FORMATS = ["csv", "xlsx", "pdf"] as const;
export const EXPORT_STATUSES = ["queued", "running", "ready", "failed", "expired"] as const;

/** A file built in the background (CSV / Excel / PDF) and kept in private storage; links last 15 minutes. */
export const exports = pgTable(
  "exports",
  {
    id: id(),
    kind: text("kind").notNull(),
    format: text("format", { enum: EXPORT_FORMATS }).notNull(),
    params: jsonb("params").notNull().default({}),
    status: text("status", { enum: EXPORT_STATUSES }).notNull().default("queued"),
    title: text("title").notNull(),
    fileName: text("file_name"),
    storageKey: text("storage_key"),
    bytes: integer("bytes"),
    sha256: text("sha256"),
    rowCount: integer("row_count"),
    error: text("error"),
    attempts: integer("attempts").notNull().default(0),
    requestedBy: uuid("requested_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    /** After this the file is deleted from storage and the row reads "expired". */
    expiresAt: timestamp("expires_at", { withTimezone: true }),
  },
  (t) => [
    index("exports_user_idx").on(t.requestedBy, t.createdAt),
    index("exports_status_idx").on(t.status, t.createdAt),
  ],
);

// Staff -------------------------------------------------------------------------------------------------------------

/** An invitation for a new staff member (email + phone, roles). Only the token's hash is stored. */
export const staffInvites = pgTable(
  "staff_invites",
  {
    id: id(),
    email: citext("email").notNull(),
    phone: text("phone"),
    name: text("name"),
    /** Comma-separated staff roles, as users.role. */
    roles: text("roles").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    invitedBy: uuid("invited_by").references(() => users.id, { onDelete: "set null" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    acceptedBy: uuid("accepted_by").references(() => users.id, { onDelete: "set null" }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedBy: uuid("revoked_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("staff_invites_email_idx").on(t.email)],
);

/** Better Auth twoFactor plugin storage (TOTP secret + backup codes, both encrypted by Better Auth). Names must match the plugin. */
export const twoFactors = pgTable(
  "two_factors",
  {
    id: id(),
    secret: text("secret").notNull(),
    backupCodes: text("backup_codes").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    verified: boolean("verified").default(true),
    failedVerificationCount: integer("failed_verification_count").default(0),
    lockedUntil: timestamp("locked_until", { withTimezone: true }),
  },
  (t) => [index("two_factors_user_idx").on(t.userId), index("two_factors_secret_idx").on(t.secret)],
);

// Customers --------------------------------------------------------------------------------------------------------

export const DATA_REQUEST_KINDS = ["export", "correction", "deletion"] as const;
export const DATA_REQUEST_STATUSES = ["open", "in_progress", "completed", "rejected"] as const;

/** DPDP rights requests (export, correction, deletion) with a due date. */
export const dataRequests = pgTable(
  "data_requests",
  {
    id: id(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    kind: text("kind", { enum: DATA_REQUEST_KINDS }).notNull(),
    status: text("status", { enum: DATA_REQUEST_STATUSES }).notNull().default("open"),
    details: text("details"),
    /** How the request arrived: app, email, grievance, staff. */
    source: text("source").notNull().default("app"),
    dueAt: timestamp("due_at", { withTimezone: true }).notNull(),
    handledBy: uuid("handled_by").references(() => users.id, { onDelete: "set null" }),
    resolution: text("resolution"),
    exportId: uuid("export_id").references(() => exports.id, { onDelete: "set null" }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("data_requests_status_idx").on(t.status, t.dueAt), index("data_requests_user_idx").on(t.userId)],
);

// Money -----------------------------------------------------------------------------------------------------------

export const RECON_SOURCES = ["cashfree_pg", "cashfree_payouts", "cod", "settlement"] as const;
export const RECON_KINDS = [
  "missing_in_system",
  "missing_at_provider",
  "amount_mismatch",
  "status_mismatch",
  "refund_without_record",
  "settlement_mismatch",
  "duplicate",
  "cod_difference",
] as const;
export const RECON_STATUSES = ["open", "resolved", "ignored"] as const;

/** One difference found by the hourly reconciliation job; resolved by staff with a note. */
export const reconciliationItems = pgTable(
  "reconciliation_items",
  {
    id: id(),
    source: text("source", { enum: RECON_SOURCES }).notNull(),
    kind: text("kind", { enum: RECON_KINDS }).notNull(),
    /** The provider's id for the thing that differs (Cashfree order / payment / refund / transfer id, deposit ref). */
    providerRef: text("provider_ref").notNull(),
    paymentId: uuid("payment_id").references(() => payments.id),
    refundId: uuid("refund_id").references(() => refunds.id),
    payoutId: uuid("payout_id").references(() => payouts.id),
    orderId: uuid("order_id").references(() => orders.id),
    expectedPaise: paise("expected_paise"),
    actualPaise: paise("actual_paise"),
    details: jsonb("details"),
    status: text("status", { enum: RECON_STATUSES }).notNull().default("open"),
    resolvedBy: uuid("resolved_by").references(() => users.id),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    resolutionNote: text("resolution_note"),
    detectedAt: timestamp("detected_at", { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("reconciliation_items_uq").on(t.source, t.kind, t.providerRef),
    index("reconciliation_items_status_idx").on(t.status, t.detectedAt),
  ],
);

export const PAYOUT_RUN_STATUSES = ["draft", "pending_approval", "approved", "processing", "completed", "failed", "cancelled"] as const;

/** A weekly payout run: preview → approve (two people above the limit) → send → UTRs recorded. */
export const payoutRuns = pgTable(
  "payout_runs",
  {
    id: id(),
    runNo: text("run_no").notNull().unique(),
    status: text("status", { enum: PAYOUT_RUN_STATUSES }).notNull().default("draft"),
    /** Orders delivered and past their return window up to this time are included. */
    cutoffAt: timestamp("cutoff_at", { withTimezone: true }).notNull(),
    payoutCount: integer("payout_count").notNull().default(0),
    totalPaise: paise("total_paise").notNull().default(0),
    provider: text("provider", { enum: ["cashfree_payouts", "bank_file", "simulator"] }).notNull().default("simulator"),
    approvalRequestId: uuid("approval_request_id").references(() => approvalRequests.id),
    note: text("note"),
    createdBy: uuid("created_by").references(() => users.id),
    approvedBy: uuid("approved_by").references(() => users.id),
    createdAt: createdAt(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (t) => [index("payout_runs_status_idx").on(t.status, t.createdAt)],
);

/** Which seller orders a payout pays for. One seller order is paid once, ever. */
export const payoutItems = pgTable(
  "payout_items",
  {
    id: id(),
    payoutId: uuid("payout_id")
      .notNull()
      .references(() => payouts.id, { onDelete: "cascade" }),
    sellerOrderId: uuid("seller_order_id")
      .notNull()
      .references(() => sellerOrders.id),
    grossPaise: paise("gross_paise").notNull(),
    commissionPaise: paise("commission_paise").notNull().default(0),
    taxesPaise: paise("taxes_paise").notNull().default(0),
    /** Payment fee + GST on it (docs/adr/017-payment-fee.md). */
    paymentFeePaise: paise("payment_fee_paise").notNull().default(0),
    adjustmentsPaise: paise("adjustments_paise").notNull().default(0),
    netPaise: paise("net_paise").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("payout_items_seller_order_uq").on(t.sellerOrderId), index("payout_items_payout_idx").on(t.payoutId)],
);

/** Money held back from a seller (all of it) or from one seller order, until released. */
export const payoutHolds = pgTable(
  "payout_holds",
  {
    id: id(),
    sellerId: uuid("seller_id")
      .notNull()
      .references(() => sellers.id),
    /** Null: the whole seller is on hold. */
    sellerOrderId: uuid("seller_order_id").references(() => sellerOrders.id),
    reason: text("reason").notNull(),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: createdAt(),
    releasedBy: uuid("released_by").references(() => users.id),
    releasedAt: timestamp("released_at", { withTimezone: true }),
    releaseNote: text("release_note"),
  },
  (t) => [
    index("payout_holds_seller_idx").on(t.sellerId, t.releasedAt),
    index("payout_holds_seller_order_idx").on(t.sellerOrderId),
  ],
);

// Delivery ----------------------------------------------------------------------------------------------------------

/** Courier companies sellers can pick when they enter a tracking number. `{awb}` in the pattern is replaced. */
export const couriers = pgTable("couriers", {
  id: id(),
  name: text("name").notNull().unique(),
  code: text("code").notNull().unique(),
  trackingUrlPattern: text("tracking_url_pattern"),
  isActive: boolean("is_active").notNull().default(true),
  sort: integer("sort").notNull().default(0),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** Which delivery zones a rider works in. */
export const riderZones = pgTable(
  "rider_zones",
  {
    riderUserId: uuid("rider_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    zoneId: uuid("zone_id")
      .notNull()
      .references(() => deliveryZones.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.riderUserId, t.zoneId] })],
);

// Catalogue ---------------------------------------------------------------------------------------------------------

export const PROHIBITED_SCOPES = ["all", "second_hand", "review"] as const;

/** Words that flag a listing (or a review) for a closer look. "second_hand" applies to second-hand categories only. */
export const prohibitedKeywords = pgTable(
  "prohibited_keywords",
  {
    id: id(),
    keyword: citext("keyword").notNull(),
    scope: text("scope", { enum: PROHIBITED_SCOPES }).notNull().default("all"),
    reason: text("reason"),
    isActive: boolean("is_active").notNull().default(true),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("prohibited_keywords_uq").on(t.keyword, t.scope)],
);

// Marketing and website ---------------------------------------------------------------------------------------------

export const HOME_SECTION_KINDS = [
  "banners",
  "categories",
  "featured_products",
  "best_selling",
  "new_arrivals",
  "special_offers",
  "recommended",
  "trusted_sellers",
  "recently_viewed",
  "customer_support",
  "collection",
] as const;

/** The homepage manager: which sections show, in what order, with what in them. */
export const homeSections = pgTable(
  "home_sections",
  {
    id: id(),
    /** Stable name, e.g. "featured_products"; extra collection sections use "collection:<slug>". */
    key: text("key").notNull().unique(),
    kind: text("kind", { enum: HOME_SECTION_KINDS }).notNull(),
    title: text("title").notNull(),
    subtitle: text("subtitle"),
    enabled: boolean("enabled").notNull().default(true),
    position: integer("position").notNull().default(0),
    /** Kind-specific settings: { limit, collectionId, sellerIds, categoryIds, … }. */
    config: jsonb("config").$type<Record<string, unknown>>().notNull().default({}),
    pinnedProductIds: uuid("pinned_product_ids").array().notNull().default(sql`'{}'::uuid[]`),
    hiddenProductIds: uuid("hidden_product_ids").array().notNull().default(sql`'{}'::uuid[]`),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("home_sections_position_idx").on(t.position)],
);

export const AD_KINDS = ["banner", "featured_product", "featured_seller", "featured_brand"] as const;
export const AD_STATUSES = ["scheduled", "active", "paused", "ended", "cancelled"] as const;

/** Paid placements sold by hand; every one shows a "Sponsored" label. Views and clicks are counted. */
export const adPlacements = pgTable(
  "ad_placements",
  {
    id: id(),
    kind: text("kind", { enum: AD_KINDS }).notNull(),
    title: text("title").notNull(),
    /** Where it shows: home_top, home_mid, category_top, search, … */
    placement: text("placement").notNull(),
    sellerId: uuid("seller_id").references(() => sellers.id),
    brandId: uuid("brand_id").references(() => brands.id),
    productId: uuid("product_id").references(() => products.id, { onDelete: "set null" }),
    bannerId: uuid("banner_id").references(() => banners.id, { onDelete: "set null" }),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    /** The price agreed with the advertiser, for the record. */
    pricePaise: paise("price_paise").notNull().default(0),
    status: text("status", { enum: AD_STATUSES }).notNull().default("scheduled"),
    views: bigint("views", { mode: "number" }).notNull().default(0),
    clicks: bigint("clicks", { mode: "number" }).notNull().default(0),
    notes: text("notes"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("ad_placements_live_idx").on(t.placement, t.status, t.startsAt),
    check("ad_placements_dates_ck", sql`${t.endsAt} > ${t.startsAt}`),
  ],
);

/** Curated product lists for the homepage. */
export const collections = pgTable("collections", {
  id: id(),
  title: text("title").notNull(),
  slug: text("slug").notNull().unique(),
  description: text("description"),
  imageKey: text("image_key"),
  isActive: boolean("is_active").notNull().default(true),
  startsAt: timestamp("starts_at", { withTimezone: true }),
  endsAt: timestamp("ends_at", { withTimezone: true }),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
});

export const collectionItems = pgTable(
  "collection_items",
  {
    collectionId: uuid("collection_id")
      .notNull()
      .references(() => collections.id, { onDelete: "cascade" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    sort: integer("sort").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.collectionId, t.productId] })],
);

export const SPECIAL_OFFER_STATUSES = ["scheduled", "active", "paused", "ended"] as const;

/** Platform-funded offers on chosen products or a category, with dates. They fill the "Special offers" section. */
export const specialOffers = pgTable(
  "special_offers",
  {
    id: id(),
    title: text("title").notNull(),
    kind: text("kind", { enum: ["percent", "flat"] }).notNull(),
    /** Basis points for percent, paise for flat. */
    value: integer("value").notNull(),
    maxDiscountPaise: paise("max_discount_paise"),
    categoryId: uuid("category_id").references(() => categories.id),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    status: text("status", { enum: SPECIAL_OFFER_STATUSES }).notNull().default("scheduled"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
  },
  (t) => [
    index("special_offers_live_idx").on(t.status, t.startsAt, t.endsAt),
    check("special_offers_dates_ck", sql`${t.endsAt} > ${t.startsAt}`),
    check("special_offers_value_ck", sql`${t.value} > 0`),
  ],
);

export const specialOfferProducts = pgTable(
  "special_offer_products",
  {
    offerId: uuid("offer_id")
      .notNull()
      .references(() => specialOffers.id, { onDelete: "cascade" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.offerId, t.productId] })],
);

/** Every published version of a policy page, kept for legal reference. Append-only (trigger in migration 0016). */
export const cmsPageVersions = pgTable(
  "cms_page_versions",
  {
    id: id(),
    pageId: uuid("page_id")
      .notNull()
      .references(() => cmsPages.id),
    version: integer("version").notNull(),
    title: text("title").notNull(),
    bodyMd: text("body_md").notNull(),
    changeNote: text("change_note"),
    /** Everyone must accept this version again at their next sign-in (phase1plan.md 9.9). */
    requiresReaccept: boolean("requires_reaccept").notNull().default(false),
    publishedBy: uuid("published_by").references(() => users.id),
    publishedAt: timestamp("published_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("cms_page_versions_uq").on(t.pageId, t.version)],
);

export const HELP_AUDIENCES = ["customer", "seller", "admin"] as const;

/** FAQ / help articles. The admin panel's "?" links to the admin ones. */
export const helpArticles = pgTable(
  "help_articles",
  {
    id: id(),
    slug: text("slug").notNull(),
    audience: text("audience", { enum: HELP_AUDIENCES }).notNull().default("customer"),
    title: text("title").notNull(),
    bodyMd: text("body_md").notNull(),
    category: text("category"),
    sort: integer("sort").notNull().default(0),
    isPublished: boolean("is_published").notNull().default(false),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("help_articles_slug_uq").on(t.audience, t.slug)],
);

// Notifications -----------------------------------------------------------------------------------------------------

export const BROADCAST_STATUSES = ["draft", "scheduled", "sending", "sent", "cancelled", "failed"] as const;

/** A push / in-app message to a segment of customers (locality, last order date), rate limited, opt-outs respected. */
export const broadcasts = pgTable(
  "broadcasts",
  {
    id: id(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    href: text("href"),
    channels: text("channels").array().notNull().default(sql`'{push}'::text[]`),
    /** { localities?: string[], pincodes?: string[], lastOrderWithinDays?: number, lastOrderBeforeDays?: number, testUsersOnly?: boolean } */
    segment: jsonb("segment").$type<Record<string, unknown>>().notNull().default({}),
    status: text("status", { enum: BROADCAST_STATUSES }).notNull().default("draft"),
    scheduledAt: timestamp("scheduled_at", { withTimezone: true }),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    recipientCount: integer("recipient_count").notNull().default(0),
    sentCount: integer("sent_count").notNull().default(0),
    failedCount: integer("failed_count").notNull().default(0),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("broadcasts_status_idx").on(t.status, t.scheduledAt)],
);

/**
 * "Who is told about each sale" (phase2plan.md 4.13): staff who get sale alerts, and on which channels.
 * The panel bell and Sales feed are always on. Email defaults to every order, SMS on (client asked, 21 Dec).
 */
export const saleAlertRecipients = pgTable("sale_alert_recipients", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  push: boolean("push").notNull().default(true),
  email: text("email", { enum: ["each", "hourly", "off"] }).notNull().default("each"),
  sms: boolean("sms").notNull().default(true),
  whatsapp: boolean("whatsapp").notNull().default(false),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});
