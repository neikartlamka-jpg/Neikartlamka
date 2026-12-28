import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAt, id, paise, updatedAt } from "./_columns";
import { users } from "./auth";
import { orderItems, orders, sellerOrders } from "./orders";

export const payments = pgTable(
  "payments",
  {
    id: id(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id),
    /** "razorpay" stays for rows made before the switch to Cashfree (docs/adr/012). */
    provider: text("provider", { enum: ["cashfree", "razorpay", "simulator"] }).notNull(),
    providerOrderId: text("provider_order_id").notNull().unique(),
    providerPaymentId: text("provider_payment_id").unique(),
    method: text("method"),
    amountPaise: paise("amount_paise").notNull(),
    status: text("status", {
      enum: ["created", "authorized", "captured", "failed", "refunded", "partially_refunded"],
    })
      .notNull()
      .default("created"),
    capturedAt: timestamp("captured_at", { withTimezone: true }),
    failureReason: text("failure_reason"),
    raw: jsonb("raw"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("payments_order_idx").on(t.orderId)],
);

/** Every webhook, deduplicated by provider event id. Makes webhook handling idempotent. */
export const paymentWebhookEvents = pgTable("payment_webhook_events", {
  id: id(),
  provider: text("provider").notNull(),
  providerEventId: text("provider_event_id").notNull().unique(),
  eventType: text("event_type").notNull(),
  payload: jsonb("payload").notNull(),
  signatureOk: boolean("signature_ok").notNull(),
  processedAt: timestamp("processed_at", { withTimezone: true }),
  createdAt: createdAt(),
});

export const refunds = pgTable(
  "refunds",
  {
    id: id(),
    paymentId: uuid("payment_id").references(() => payments.id),
    sellerOrderId: uuid("seller_order_id")
      .notNull()
      .references(() => sellerOrders.id),
    providerRefundId: text("provider_refund_id").unique(),
    amountPaise: paise("amount_paise").notNull(),
    method: text("method", { enum: ["source", "bank", "upi"] })
      .notNull()
      .default("source"),
    reason: text("reason").notNull(),
    status: text("status", {
      enum: ["awaiting_approval", "pending", "processed", "failed", "rejected"],
    })
      .notNull()
      .default("pending"),
    initiatedBy: uuid("initiated_by").references(() => users.id),
    decidedBy: uuid("decided_by").references(() => users.id),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    decisionNote: text("decision_note"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("refunds_seller_order_idx").on(t.sellerOrderId)],
);

export const returns = pgTable(
  "returns",
  {
    id: id(),
    sellerOrderId: uuid("seller_order_id")
      .notNull()
      .references(() => sellerOrders.id),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    reasonCode: text("reason_code").notNull(),
    note: text("note"),
    photoMediaIds: jsonb("photo_media_ids").$type<string[]>().notNull().default([]),
    status: text("status", {
      enum: ["requested", "approved", "rejected", "picked", "received", "refunded"],
    })
      .notNull()
      .default("requested"),
    decisionNote: text("decision_note"),
    /** Who on the shop side (or admin) approved or rejected it, and when. */
    decidedBy: uuid("decided_by").references(() => users.id),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    /** Cash-on-delivery orders: where the refund goes (UPI ID). Shown to admins only. */
    refundUpi: text("refund_upi"),
    pickedAt: timestamp("picked_at", { withTimezone: true }),
    receivedAt: timestamp("received_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  // One return per shop order (a rejected return is final; the customer can raise a grievance).
  (t) => [
    uniqueIndex("returns_seller_order_uq").on(t.sellerOrderId),
    index("returns_status_idx").on(t.status, t.createdAt),
  ],
);

export const returnItems = pgTable("return_items", {
  id: id(),
  returnId: uuid("return_id")
    .notNull()
    .references(() => returns.id, { onDelete: "cascade" }),
  orderItemId: uuid("order_item_id")
    .notNull()
    .references(() => orderItems.id),
  qty: integer("qty").notNull(),
});

/** Cash collected by riders for COD orders, reconciled at daily handover. */
export const codCollections = pgTable(
  "cod_collections",
  {
    id: id(),
    sellerOrderId: uuid("seller_order_id")
      .notNull()
      .unique()
      .references(() => sellerOrders.id),
    riderUserId: uuid("rider_user_id")
      .notNull()
      .references(() => users.id),
    amountPaise: paise("amount_paise").notNull(),
    collectedAt: timestamp("collected_at", { withTimezone: true }).notNull().defaultNow(),
    depositedAt: timestamp("deposited_at", { withTimezone: true }),
    depositRef: text("deposit_ref"),
  },
  (t) => [index("cod_collections_rider_idx").on(t.riderUserId, t.collectedAt)],
);
