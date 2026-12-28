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
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAt, deletedAt, geographyPoint, id, paise, updatedAt } from "./_columns";
import { users } from "./auth";

export const SELLER_STATUSES = ["draft", "kyc_pending", "needs_changes", "active", "suspended", "rejected"] as const;
/** Shop staff roles. What each may do is in @toumun/contracts (SELLER_PERMISSIONS), enforced by the API. */
export const SELLER_ROLES = ["owner", "manager", "packer", "catalog"] as const;
export const BUSINESS_TYPES = ["individual", "proprietorship", "partnership", "llp", "company"] as const;

export const sellers = pgTable(
  "sellers",
  {
    id: id(),
    ownerUserId: uuid("owner_user_id")
      .notNull()
      .references(() => users.id),
    legalName: text("legal_name").notNull(),
    displayName: text("display_name").notNull(),
    contactEmail: text("contact_email"),
    /** True for the platform's own store (client's "Own store"). Pays no commission, run by staff. */
    isPlatformOwned: boolean("is_platform_owned").notNull().default(false),
    businessType: text("business_type", { enum: BUSINESS_TYPES }).notNull(),
    /** Encrypted PAN is held only if required; last 4 is for display. */
    panLast4: text("pan_last4"),
    panHolderName: text("pan_holder_name"),
    gstin: text("gstin"),
    gstEnrolmentNo: text("gst_enrolment_no"),
    msmeNo: text("msme_no"),
    status: text("status", { enum: SELLER_STATUSES }).notNull().default("draft"),
    kycStep: integer("kyc_step").notNull().default(1),
    reviewNote: text("review_note"),
    tdsExempt: boolean("tds_exempt").notNull().default(false),
    /** Not used. Reserved in phase 1 for a split-settlement account (Razorpay Route then; Cashfree Easy Split vendor id if adopted, plan.md §2). */
    razorpayAccountId: text("razorpay_account_id"),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    /** Staff member who filled in the application for the shopkeeper ("Register a seller"); null when self-registered. */
    registeredBy: uuid("registered_by"),
    suspendedAt: timestamp("suspended_at", { withTimezone: true }),
    suspendReason: text("suspend_reason"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("sellers_owner_uq").on(t.ownerUserId), index("sellers_status_idx").on(t.status)],
);

export const sellerMembers = pgTable(
  "seller_members",
  {
    sellerId: uuid("seller_id")
      .notNull()
      .references(() => sellers.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role", { enum: SELLER_ROLES }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.sellerId, t.userId] }), index("seller_members_user_idx").on(t.userId)],
);

/**
 * Staff invites. The owner invites a phone number or an email with a role; the person is linked to the shop
 * the first time they sign in with that verified phone or email. Removing a pending invite cancels it.
 */
export const sellerInvites = pgTable(
  "seller_invites",
  {
    id: id(),
    sellerId: uuid("seller_id")
      .notNull()
      .references(() => sellers.id, { onDelete: "cascade" }),
    /** E.164, e.g. +919812345678. */
    phone: text("phone"),
    /** Lower case. */
    email: text("email"),
    role: text("role", { enum: SELLER_ROLES }).notNull(),
    invitedBy: uuid("invited_by").references(() => users.id, { onDelete: "set null" }),
    acceptedBy: uuid("accepted_by").references(() => users.id, { onDelete: "set null" }),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index("seller_invites_seller_idx").on(t.sellerId),
    index("seller_invites_phone_idx").on(t.phone),
    index("seller_invites_email_idx").on(t.email),
    check("seller_invites_contact_ck", sql`${t.phone} is not null or ${t.email} is not null`),
  ],
);

export const KYC_DOC_TYPES = ["pan", "gst_certificate", "shop_photo", "owner_photo", "address_proof", "fssai"] as const;

export const sellerKycDocuments = pgTable(
  "seller_kyc_documents",
  {
    id: id(),
    sellerId: uuid("seller_id")
      .notNull()
      .references(() => sellers.id, { onDelete: "cascade" }),
    docType: text("doc_type", { enum: KYC_DOC_TYPES }).notNull(),
    /** Key in the private India bucket. Never public. */
    storageKey: text("storage_key").notNull(),
    sha256: text("sha256").notNull(),
    status: text("status", { enum: ["pending", "approved", "rejected"] }).notNull().default("pending"),
    rejectReason: text("reject_reason"),
    reviewedBy: uuid("reviewed_by"),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("kyc_docs_seller_idx").on(t.sellerId)],
);

/** Only provider references and the last 4 digits are kept; raw numbers live with Cashfree Payouts (beneficiary id in provider_fund_account_id). */
export const sellerPayoutAccounts = pgTable(
  "seller_payout_accounts",
  {
    id: id(),
    sellerId: uuid("seller_id")
      .notNull()
      .references(() => sellers.id, { onDelete: "cascade" }),
    method: text("method", { enum: ["bank", "upi"] }).notNull(),
    holderName: text("holder_name").notNull(),
    accountLast4: text("account_last4"),
    ifsc: text("ifsc"),
    upiId: text("upi_id"),
    providerFundAccountId: text("provider_fund_account_id"),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    verifiedName: text("verified_name"),
    /** A live shop changed its payout account: no payout to it before this time (phase3plan.md section 3, 48 hours). */
    cooldownUntil: timestamp("cooldown_until", { withTimezone: true }),
    isPrimary: boolean("is_primary").notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [index("payout_accounts_seller_idx").on(t.sellerId)],
);

export const stores = pgTable(
  "stores",
  {
    id: id(),
    sellerId: uuid("seller_id")
      .notNull()
      .references(() => sellers.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    tagline: text("tagline"),
    story: text("story"),
    ownerName: text("owner_name").notNull(),
    ownerPhotoKey: text("owner_photo_key"),
    coverPhotoKey: text("cover_photo_key"),
    logoKey: text("logo_key"),
    phone: text("phone").notNull(),
    whatsappPhone: text("whatsapp_phone"),
    line1: text("line1").notNull(),
    locality: text("locality").notNull(),
    city: text("city").notNull(),
    district: text("district").notNull(),
    stateCode: text("state_code").notNull(),
    pincode: text("pincode").notNull(),
    location: geographyPoint("location").notNull(),
    deliveryMode: text("delivery_mode", { enum: ["radius", "zones", "pincodes"] }).notNull().default("radius"),
    deliveryRadiusM: integer("delivery_radius_m").notNull().default(5_000),
    /** deliveryMode "pincodes": the 6-digit pincodes the shop delivers to. */
    deliveryPincodes: text("delivery_pincodes").array().notNull().default(sql`'{}'::text[]`),
    /** deliveryMode "zones": the locality names (localities.name) the shop delivers to. */
    deliveryLocalities: text("delivery_localities").array().notNull().default(sql`'{}'::text[]`),
    deliveryFeePaise: paise("delivery_fee_paise").notNull().default(2_000),
    freeDeliveryAbovePaise: paise("free_delivery_above_paise"),
    minOrderPaise: paise("min_order_paise").notNull().default(0),
    prepMinutes: integer("prep_minutes").notNull().default(30),
    openingHours: jsonb("opening_hours").$type<Record<string, [string, string] | null>>(),
    isOpen: boolean("is_open").notNull().default(true),
    sinceYear: integer("since_year"),
    ratingAvg: numeric("rating_avg", { precision: 2, scale: 1 }).notNull().default("0"),
    ratingCount: integer("rating_count").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: deletedAt(),
  },
  (t) => [
    uniqueIndex("stores_slug_uq").on(t.slug).where(sql`${t.deletedAt} is null`),
    index("stores_seller_idx").on(t.sellerId),
    index("stores_location_gix").using("gist", t.location),
    check("stores_radius_ck", sql`${t.deliveryRadiusM} between 500 and 50000`),
  ],
);

/** Whether a rider is available for jobs right now. One row per rider, created on first toggle. */
export const riderShifts = pgTable("rider_shifts", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  onDuty: boolean("on_duty").notNull().default(false),
  updatedAt: updatedAt(),
});
