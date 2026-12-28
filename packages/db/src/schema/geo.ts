import { boolean, check, index, integer, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { createdAt, geographyMultiPolygon, geographyPoint, id, paise, updatedAt } from "./_columns";

/** India Post pincode directory (data.gov.in, GODL-India), one row per pincode. */
export const pincodes = pgTable(
  "pincodes",
  {
    pincode: text("pincode").primaryKey(),
    locality: text("locality").notNull(),
    district: text("district").notNull(),
    stateCode: text("state_code").notNull(),
    stateName: text("state_name").notNull(),
    centroid: geographyPoint("centroid").notNull(),
    isServiceable: boolean("is_serviceable").notNull().default(false),
    codAllowed: boolean("cod_allowed").notNull().default(true),
  },
  (t) => [index("pincodes_centroid_gix").using("gist", t.centroid)],
);

/** Named localities inside a pincode (e.g. "New Lamka", "Bungmual") with a point for search. */
export const localities = pgTable(
  "localities",
  {
    id: id(),
    name: text("name").notNull(),
    pincode: text("pincode")
      .notNull()
      .references(() => pincodes.pincode),
    point: geographyPoint("point").notNull(),
    /** Inside Lamka town: eligible for the 1-hour delivery promise. */
    isExpress: boolean("is_express").notNull().default(false),
  },
  (t) => [index("localities_pincode_idx").on(t.pincode)],
);

/** Delivery zones drawn by admins (platform zone when storeId is null). */
export const deliveryZones = pgTable(
  "delivery_zones",
  {
    id: id(),
    storeId: uuid("store_id"),
    name: text("name").notNull(),
    area: geographyMultiPolygon("area").notNull(),
    deliveryFeePaise: paise("delivery_fee_paise").notNull().default(0),
    minOrderPaise: paise("min_order_paise").notNull().default(0),
    etaMinutes: integer("eta_minutes").notNull().default(90),
    active: boolean("active").notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("delivery_zones_area_gix").using("gist", t.area)],
);

export const storeServiceablePincodes = pgTable(
  "store_serviceable_pincodes",
  {
    storeId: uuid("store_id").notNull(),
    pincode: text("pincode")
      .notNull()
      .references(() => pincodes.pincode),
  },
  (t) => [primaryKey({ columns: [t.storeId, t.pincode] })],
);

/**
 * Delivery charges, written only by admins (phase1plan.md 9.7). The server picks the rule when it prices a cart:
 * a shop exception (scope store) wins, then a zone rule covering the delivery point, then the platform rule.
 * Flat fee per shop in the order, free above an optional subtotal. Orders keep the rule id they were priced with.
 */
export const deliveryFeeRules = pgTable(
  "delivery_fee_rules",
  {
    id: id(),
    scope: text("scope", { enum: ["platform", "zone", "store"] }).notNull(),
    zoneId: uuid("zone_id").references(() => deliveryZones.id, { onDelete: "cascade" }),
    storeId: uuid("store_id"),
    feePaise: paise("fee_paise").notNull(),
    freeAbovePaise: paise("free_above_paise"),
    /** Optional extra per whole kilometre beyond `includedKm` (shop → delivery point, straight line). Null = flat fee only. */
    perKmPaise: paise("per_km_paise"),
    includedKm: integer("included_km").notNull().default(0),
    active: boolean("active").notNull().default(true),
    validFrom: timestamp("valid_from", { withTimezone: true }).notNull().defaultNow(),
    validTo: timestamp("valid_to", { withTimezone: true }),
    createdBy: uuid("created_by"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("delivery_fee_rules_scope_idx").on(t.scope, t.active),
    check(
      "delivery_fee_rules_scope_ck",
      sql`(${t.scope} = 'platform' and ${t.zoneId} is null and ${t.storeId} is null)
        or (${t.scope} = 'zone' and ${t.zoneId} is not null and ${t.storeId} is null)
        or (${t.scope} = 'store' and ${t.storeId} is not null and ${t.zoneId} is null)`,
    ),
    check(
      "delivery_fee_rules_per_km_ck",
      sql`${t.perKmPaise} is null or (${t.perKmPaise} between 0 and 10000 and ${t.includedKm} between 0 and 50)`,
    ),
  ],
);
