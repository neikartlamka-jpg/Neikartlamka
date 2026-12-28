import { sql } from "drizzle-orm";
import { boolean, check, date, index, integer, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { createdAt, id, paise, updatedAt } from "./_columns";
import { users } from "./auth";
import { productVariants } from "./catalog";

/**
 * Own store inventory & warehouse (phase2plan.md 4.19). Serves the platform-owned seller only; marketplace sellers
 * keep their stock in `inventory` without a location.
 *
 * `inventory` stays the one number checkout reserves against (on hand per variant). For own-store variants,
 * `stock_levels` splits that on-hand figure by location, and the sum over locations always equals inventory.on_hand.
 */
export const stockLocations = pgTable("stock_locations", {
  id: id(),
  name: text("name").notNull().unique(),
  code: text("code").notNull().unique(),
  address: text("address"),
  /** Where online orders are packed from (exactly one). */
  isDefault: boolean("is_default").notNull().default(false),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** On hand per variant per location (own store). Sum over locations = inventory.on_hand. */
export const stockLevels = pgTable(
  "stock_levels",
  {
    variantId: uuid("variant_id")
      .notNull()
      .references(() => productVariants.id, { onDelete: "cascade" }),
    locationId: uuid("location_id")
      .notNull()
      .references(() => stockLocations.id),
    onHand: integer("on_hand").notNull().default(0),
    /** Shelf or bin, free text ("Rack B2"). */
    bin: text("bin"),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ columns: [t.variantId, t.locationId] }),
    index("stock_levels_location_idx").on(t.locationId),
    check("stock_levels_nonneg_ck", sql`${t.onHand} >= 0`),
  ],
);

export const suppliers = pgTable(
  "suppliers",
  {
    id: id(),
    name: text("name").notNull(),
    phone: text("phone"),
    email: text("email"),
    address: text("address"),
    gstin: text("gstin"),
    /** What they supply, in the owner's words. */
    supplies: text("supplies"),
    notes: text("notes"),
    isActive: boolean("is_active").notNull().default(true),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
  },
  (t) => [index("suppliers_name_idx").on(t.name)],
);

/** "Stock in": a delivery from a supplier. Posting it raises stock and records the cost. */
export const stockReceipts = pgTable(
  "stock_receipts",
  {
    id: id(),
    receiptNo: text("receipt_no").notNull().unique(),
    supplierId: uuid("supplier_id").references(() => suppliers.id),
    locationId: uuid("location_id")
      .notNull()
      .references(() => stockLocations.id),
    billNo: text("bill_no"),
    billDate: date("bill_date"),
    status: text("status", { enum: ["draft", "posted", "cancelled"] }).notNull().default("draft"),
    totalCostPaise: paise("total_cost_paise").notNull().default(0),
    note: text("note"),
    createdBy: uuid("created_by").references(() => users.id),
    postedBy: uuid("posted_by").references(() => users.id),
    postedAt: timestamp("posted_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("stock_receipts_supplier_idx").on(t.supplierId, t.createdAt)],
);

export const stockReceiptItems = pgTable(
  "stock_receipt_items",
  {
    id: id(),
    receiptId: uuid("receipt_id")
      .notNull()
      .references(() => stockReceipts.id, { onDelete: "cascade" }),
    variantId: uuid("variant_id")
      .notNull()
      .references(() => productVariants.id),
    qty: integer("qty").notNull(),
    unitCostPaise: paise("unit_cost_paise").notNull(),
  },
  (t) => [
    index("stock_receipt_items_receipt_idx").on(t.receiptId),
    check("stock_receipt_items_qty_ck", sql`${t.qty} > 0 and ${t.unitCostPaise} >= 0`),
  ],
);

/** Moving stock between locations: create → sent → received (differences recorded per item). */
export const stockTransfers = pgTable(
  "stock_transfers",
  {
    id: id(),
    transferNo: text("transfer_no").notNull().unique(),
    fromLocationId: uuid("from_location_id")
      .notNull()
      .references(() => stockLocations.id),
    toLocationId: uuid("to_location_id")
      .notNull()
      .references(() => stockLocations.id),
    status: text("status", { enum: ["draft", "sent", "received", "cancelled"] }).notNull().default("draft"),
    note: text("note"),
    createdBy: uuid("created_by").references(() => users.id),
    sentBy: uuid("sent_by").references(() => users.id),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    receivedBy: uuid("received_by").references(() => users.id),
    receivedAt: timestamp("received_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("stock_transfers_status_idx").on(t.status, t.createdAt),
    check("stock_transfers_locations_ck", sql`${t.fromLocationId} <> ${t.toLocationId}`),
  ],
);

export const stockTransferItems = pgTable(
  "stock_transfer_items",
  {
    id: id(),
    transferId: uuid("transfer_id")
      .notNull()
      .references(() => stockTransfers.id, { onDelete: "cascade" }),
    variantId: uuid("variant_id")
      .notNull()
      .references(() => productVariants.id),
    qtySent: integer("qty_sent").notNull(),
    /** Filled on receipt; a difference from qty_sent is written off with a reason. */
    qtyReceived: integer("qty_received"),
    note: text("note"),
  },
  (t) => [
    uniqueIndex("stock_transfer_items_uq").on(t.transferId, t.variantId),
    check("stock_transfer_items_qty_ck", sql`${t.qtySent} > 0 and (${t.qtyReceived} is null or ${t.qtyReceived} >= 0)`),
  ],
);

/** A stock count: open a sheet, enter counted quantities, review differences, post them as adjustments. */
export const stockCounts = pgTable(
  "stock_counts",
  {
    id: id(),
    countNo: text("count_no").notNull().unique(),
    locationId: uuid("location_id")
      .notNull()
      .references(() => stockLocations.id),
    status: text("status", { enum: ["open", "review", "posted", "cancelled"] }).notNull().default("open"),
    note: text("note"),
    startedBy: uuid("started_by").references(() => users.id),
    postedBy: uuid("posted_by").references(() => users.id),
    postedAt: timestamp("posted_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("stock_counts_location_idx").on(t.locationId, t.createdAt)],
);

export const stockCountItems = pgTable(
  "stock_count_items",
  {
    id: id(),
    countId: uuid("count_id")
      .notNull()
      .references(() => stockCounts.id, { onDelete: "cascade" }),
    variantId: uuid("variant_id")
      .notNull()
      .references(() => productVariants.id),
    /** On hand at this location when the sheet was opened. */
    expectedQty: integer("expected_qty").notNull(),
    countedQty: integer("counted_qty"),
    countedBy: uuid("counted_by").references(() => users.id),
    countedAt: timestamp("counted_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("stock_count_items_uq").on(t.countId, t.variantId),
    check("stock_count_items_qty_ck", sql`${t.expectedQty} >= 0 and (${t.countedQty} is null or ${t.countedQty} >= 0)`),
  ],
);
