import { ORDER_STATUSES } from "@toumun/domain";
import { z } from "zod";

/**
 * Shared pieces of the order flow used by the customer, seller, admin and rider contracts:
 * cancellation requests after packing, courier details, the 1-hour deadline and the second-hand label.
 */

/** Same values as PRODUCT_CONDITIONS in seller.ts; null on an order line means the item is new. */
export const ItemCondition = z.enum(["like_new", "good", "fair", "for_parts"]);

/** A customer's request to cancel after packing; the shop or the admin approves or rejects it. */
export const CancelRequest = z.object({
  status: z.enum(["pending", "approved", "rejected"]),
  reason: z.string().nullable(),
  requestedAt: z.string().nullable(),
});
export type CancelRequest = z.infer<typeof CancelRequest>;

/** Set when the shop sends the parcel through a courier company. */
export const CourierInfo = z.object({ name: z.string(), trackingNo: z.string() });
export type CourierInfo = z.infer<typeof CourierInfo>;

export const CancelDecisionInput = z
  .object({
    decision: z.enum(["approve", "reject"]),
    note: z.string().trim().min(3).max(200).optional(),
  })
  .strict();

export const CourierInput = z
  .object({
    courierName: z.string().trim().min(2, "Enter the courier company").max(60),
    trackingNo: z
      .string()
      .trim()
      .min(4, "Enter the tracking number")
      .max(40)
      .regex(/^[A-Za-z0-9-]+$/, "Letters, digits and dashes only"),
  })
  .strict();

/** What the public tracking link shows: status only, no name, phone or address. */
export const TrackView = z.object({
  orderNo: z.string(),
  placedAt: z.string(),
  locality: z.string(),
  parts: z.array(
    z.object({
      subOrderNo: z.string(),
      storeName: z.string(),
      status: z.enum(ORDER_STATUSES),
      statusLabel: z.string(),
      step: z.enum(["placed", "accepted", "packed", "on_the_way", "delivered"]),
      itemCount: z.number().int(),
      promisedBy: z.string().nullable(),
      courier: CourierInfo.nullable(),
      cancelRequest: z.enum(["pending", "approved", "rejected"]).nullable(),
      updatedAt: z.string(),
    }),
  ),
});
export type TrackView = z.infer<typeof TrackView>;
