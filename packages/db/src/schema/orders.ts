import { boolean, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid, type AnyPgColumn } from "drizzle-orm/pg-core";
import { ORDER_STATUSES } from "@toumun/domain";
import { createdAt, geographyPoint, id, paise, updatedAt } from "./_columns";
import { users } from "./auth";
import { productVariants, products } from "./catalog";
import { sellers, stores } from "./sellers";
import { couriers } from "./admin";

export interface AddressSnapshot {
  name: string;
  phone: string;
  line1: string;
  line2?: string | null;
  landmark?: string | null;
  locality: string;
  city: string;
  district: string;
  stateCode: string;
  pincode: string;
}

/** One checkout. Split into one seller order per shop. */
export const orders = pgTable(
  "orders",
  {
    id: id(),
    orderNo: text("order_no").notNull().unique(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    idempotencyKey: text("idempotency_key").notNull(),
    address: jsonb("address").$type<AddressSnapshot>().notNull(),
    deliveryPoint: geographyPoint("delivery_point").notNull(),
    paymentMethod: text("payment_method", { enum: ["online", "cod"] }).notNull(),
    paymentStatus: text("payment_status", { enum: ["pending", "paid", "failed", "refunded", "partially_refunded", "cod_pending", "cod_collected"] })
      .notNull()
      .default("pending"),
    subtotalPaise: paise("subtotal_paise").notNull(),
    discountPaise: paise("discount_paise").notNull().default(0),
    deliveryFeePaise: paise("delivery_fee_paise").notNull().default(0),
    codFeePaise: paise("cod_fee_paise").notNull().default(0),
    taxPaise: paise("tax_paise").notNull().default(0),
    totalPaise: paise("total_paise").notNull(),
    couponCode: text("coupon_code"),
    couponFundedBy: text("coupon_funded_by", { enum: ["platform", "seller"] }),
    /** Secret for the guest tracking link /track/<token>; random, unguessable. */
    /** SHA-256 (hex) of the shareable tracking link token, never the token (apps/api/src/lib/track-token.ts). */
    trackToken: text("track_token").unique(),
    placedAt: timestamp("placed_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("orders_user_idem_uq").on(t.userId, t.idempotencyKey),
    index("orders_user_idx").on(t.userId, t.placedAt),
  ],
);

export const sellerOrders = pgTable(
  "seller_orders",
  {
    id: id(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    subOrderNo: text("sub_order_no").notNull().unique(),
    sellerId: uuid("seller_id")
      .notNull()
      .references(() => sellers.id),
    storeId: uuid("store_id")
      .notNull()
      .references(() => stores.id),
    status: text("status", { enum: ORDER_STATUSES }).notNull(),
    subtotalPaise: paise("subtotal_paise").notNull(),
    discountPaise: paise("discount_paise").notNull().default(0),
    deliveryFeePaise: paise("delivery_fee_paise").notNull().default(0),
    taxPaise: paise("tax_paise").notNull().default(0),
    totalPaise: paise("total_paise").notNull(),
    commissionPaise: paise("commission_paise").notNull().default(0),
    gstOnCommissionPaise: paise("gst_on_commission_paise").notNull().default(0),
    tcsPaise: paise("tcs_paise").notNull().default(0),
    tdsPaise: paise("tds_paise").notNull().default(0),
    /**
     * Payment fee snapshot (docs/adr/017-payment-fee.md): who pays and the rate when the order was placed, and what the
     * shop pays on an online order. Changing Settings → Money never touches an order already placed. Rows from before
     * 25 Dec 2026 keep policy "platform", rate 0, fee 0.
     */
    paymentFeePolicy: text("payment_fee_policy", { enum: ["platform", "seller"] }).notNull().default("platform"),
    paymentFeeBps: integer("payment_fee_bps").notNull().default(0),
    paymentFeePaise: paise("payment_fee_paise").notNull().default(0),
    gstOnPaymentFeePaise: paise("gst_on_payment_fee_paise").notNull().default(0),
    payablePaise: paise("payable_paise").notNull().default(0),
    codAmountPaise: paise("cod_amount_paise").notNull().default(0),
    rejectReason: text("reject_reason"),
    cancelReason: text("cancel_reason"),
    /** Customer asked to cancel after packing; the seller (or admin) decides. */
    cancelRequestStatus: text("cancel_request_status", { enum: ["pending", "approved", "rejected"] }),
    cancelRequestReason: text("cancel_request_reason"),
    cancelRequestedAt: timestamp("cancel_requested_at", { withTimezone: true }),
    acceptBy: timestamp("accept_by", { withTimezone: true }),
    /** For 1-hour orders: when the seller must have packed. */
    packBy: timestamp("pack_by", { withTimezone: true }),
    /** Set when the order qualifies for the 1-hour Lamka town promise; shown to customer, seller, rider. */
    promisedBy: timestamp("promised_by", { withTimezone: true }),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
    deliveredLate: boolean("delivered_late"),
    /** The delivery_fee_rules row that produced delivery_fee_paise (null: the shop's own fee, before rules existed). */
    deliveryFeeRuleId: uuid("delivery_fee_rule_id"),
    returnBy: timestamp("return_by", { withTimezone: true }),
    payoutId: uuid("payout_id"),
    version: integer("version").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("seller_orders_seller_status_idx").on(t.sellerId, t.status, t.createdAt),
    index("seller_orders_order_idx").on(t.orderId),
  ],
);

export const orderItems = pgTable(
  "order_items",
  {
    id: id(),
    sellerOrderId: uuid("seller_order_id")
      .notNull()
      .references(() => sellerOrders.id, { onDelete: "cascade" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id),
    variantId: uuid("variant_id")
      .notNull()
      .references(() => productVariants.id),
    titleSnapshot: text("title_snapshot").notNull(),
    variantLabel: text("variant_label"),
    imageKey: text("image_key"),
    sku: text("sku").notNull(),
    hsnCode: text("hsn_code"),
    qty: integer("qty").notNull(),
    unitMrpPaise: paise("unit_mrp_paise").notNull(),
    /** The shop's normal price per unit. A seller offer is `unit_price × qty − line_total` (seller-funded). */
    unitPricePaise: paise("unit_price_paise").notNull(),
    /** Coupon share for this line (seller or platform funded, see orders.coupon_funded_by). */
    discountPaise: paise("discount_paise").notNull().default(0),
    gstRateBps: integer("gst_rate_bps").notNull(),
    taxPaise: paise("tax_paise").notNull(),
    /** After the seller offer, before the coupon. */
    lineTotalPaise: paise("line_total_paise").notNull(),
    commissionRuleId: uuid("commission_rule_id"),
    /** The seller offer (promotions.id) that priced this line, if any: offer sales are counted from it. */
    promotionId: uuid("promotion_id"),
    commissionPaise: paise("commission_paise").notNull().default(0),
    categoryPath: text("category_path").notNull(),
    returnWindowDays: integer("return_window_days").notNull().default(0),
  },
  (t) => [index("order_items_seller_order_idx").on(t.sellerOrderId)],
);

export const shipments = pgTable(
  "shipments",
  {
    id: id(),
    sellerOrderId: uuid("seller_order_id")
      .notNull()
      .references(() => sellerOrders.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["forward", "return"] }).notNull().default("forward"),
    carrier: text("carrier", { enum: ["platform_rider", "seller", "courier"] }).notNull().default("platform_rider"),
    riderUserId: uuid("rider_user_id").references(() => users.id),
    awb: text("awb"),
    /** Courier company name when carrier = courier (e.g. India Post); awb is its tracking number. */
    courierName: text("courier_name"),
    /** The courier picked from the admin's list (couriers, migration 0016). */
    courierId: uuid("courier_id").references((): AnyPgColumn => couriers.id),
    deliveryOtpHash: text("delivery_otp_hash"),
    attempts: integer("attempts").notNull().default(0),
    failedReason: text("failed_reason"),
    proofMediaId: uuid("proof_media_id"),
    pickedAt: timestamp("picked_at", { withTimezone: true }),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("shipments_rider_idx").on(t.riderUserId, t.createdAt), index("shipments_seller_order_idx").on(t.sellerOrderId)],
);

export const orderStatusHistory = pgTable(
  "order_status_history",
  {
    id: id(),
    sellerOrderId: uuid("seller_order_id")
      .notNull()
      .references(() => sellerOrders.id, { onDelete: "cascade" }),
    fromStatus: text("from_status"),
    toStatus: text("to_status").notNull(),
    actorType: text("actor_type", { enum: ["customer", "seller", "rider", "admin", "system"] }).notNull(),
    actorId: uuid("actor_id"),
    note: text("note"),
    createdAt: createdAt(),
  },
  (t) => [index("order_status_history_so_idx").on(t.sellerOrderId, t.createdAt)],
);

/**
 * A delivery job offered to an on-duty rider the moment the shop accepts (phase1plan.md 9.12). Every on-duty
 * rider gets one row; the first to take the job sets accepted_at, and the shipment becomes theirs.
 */
export const riderJobOffers = pgTable(
  "rider_job_offers",
  {
    id: id(),
    sellerOrderId: uuid("seller_order_id")
      .notNull()
      .references(() => sellerOrders.id, { onDelete: "cascade" }),
    riderUserId: uuid("rider_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    offeredAt: timestamp("offered_at", { withTimezone: true }).notNull().defaultNow(),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("rider_job_offers_so_rider_uq").on(t.sellerOrderId, t.riderUserId),
    index("rider_job_offers_rider_idx").on(t.riderUserId, t.offeredAt),
  ],
);

/** Tax invoices are issued by the seller; numbered per seller per financial year. */
export const invoices = pgTable(
  "invoices",
  {
    id: id(),
    sellerOrderId: uuid("seller_order_id")
      .notNull()
      .unique()
      .references(() => sellerOrders.id),
    sellerId: uuid("seller_id").notNull(),
    financialYear: text("financial_year").notNull(),
    seq: integer("seq").notNull(),
    invoiceNo: text("invoice_no").notNull(),
    issuedAt: createdAt(),
  },
  (t) => [uniqueIndex("invoices_seller_fy_seq_uq").on(t.sellerId, t.financialYear, t.seq)],
);

