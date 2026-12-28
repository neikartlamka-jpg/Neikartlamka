import { oc } from "@orpc/contract";
import { MAX_RETURN_PHOTOS, ORDER_STATUSES, RETURN_REASON_CODES } from "@toumun/domain";
import { z } from "zod";
import { Paise, Uuid } from "./common";

/**
 * Returns, end to end (phase1plan.md 9.3): the customer asks (reason, photos, within the window), the shop
 * approves or rejects, a rider picks the parcel up, the shop confirms it arrived, and an admin approves the refund.
 * A return covers the whole shop order.
 */

export const RETURN_STATUSES = [
  "requested",
  "approved",
  "rejected",
  "picked",
  "received",
  "refunded",
] as const;
export type ReturnStatus = (typeof RETURN_STATUSES)[number];

export const RETURN_STATUS_LABEL: Record<ReturnStatus, string> = {
  requested: "Waiting for the shop",
  approved: "Approved, rider will collect",
  rejected: "Not approved",
  picked: "Picked up, on its way to the shop",
  received: "Received by the shop, refund being checked",
  refunded: "Refunded",
};

export const ReturnReasonCode = z.enum(RETURN_REASON_CODES);

/** The return as the customer sees it on their order page. */
export const ReturnInfo = z.object({
  id: Uuid,
  status: z.enum(RETURN_STATUSES),
  statusLabel: z.string(),
  reasonCode: z.string(),
  reasonLabel: z.string(),
  note: z.string().nullable(),
  photoIds: z.array(Uuid),
  decisionNote: z.string().nullable(),
  createdAt: z.string(),
});
export type ReturnInfo = z.infer<typeof ReturnInfo>;

/** What the order page needs to offer (or explain) the return button. */
export const ReturnOffer = z.object({
  open: z.boolean(),
  deadline: z.string().nullable(),
  reasons: z.array(ReturnReasonCode),
  photosRequired: z.boolean(),
  /** Cash-on-delivery orders: the customer gives a UPI ID for the refund. */
  needsRefundUpi: z.boolean(),
  rule: z.string(),
});
export type ReturnOffer = z.infer<typeof ReturnOffer>;

const UpiId = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9._-]{2,64}@[a-z][a-z0-9.-]{1,32}$/, "Enter a UPI ID like name@bank");

export const ReturnRequestInput = z
  .object({
    sellerOrderId: Uuid,
    reasonCode: ReturnReasonCode,
    note: z.string().trim().max(500).optional(),
    /** From POST /upload/return-photo. */
    photoMediaIds: z.array(Uuid).max(MAX_RETURN_PHOTOS).default([]),
    refundUpi: UpiId.optional(),
  })
  .strict();

/** A return in the shop's Returns tab (seller web and app). The customer's phone and address are not shown. */
export const SellerReturnRow = z.object({
  id: Uuid,
  sellerOrderId: Uuid,
  subOrderNo: z.string(),
  orderStatus: z.enum(ORDER_STATUSES),
  status: z.enum(RETURN_STATUSES),
  statusLabel: z.string(),
  customerName: z.string(),
  locality: z.string(),
  reasonCode: z.string(),
  reasonLabel: z.string(),
  note: z.string().nullable(),
  photoIds: z.array(Uuid),
  decisionNote: z.string().nullable(),
  totalPaise: Paise,
  paymentMethod: z.enum(["online", "cod"]),
  items: z.array(
    z.object({
      title: z.string(),
      variantLabel: z.string().nullable(),
      qty: z.number().int(),
      imageKey: z.string().nullable(),
    }),
  ),
  requestedAt: z.string(),
  deliveredAt: z.string().nullable(),
  pickedAt: z.string().nullable(),
  receivedAt: z.string().nullable(),
  canDecide: z.boolean(),
  canMarkReceived: z.boolean(),
});
export type SellerReturnRow = z.infer<typeof SellerReturnRow>;

export const SELLER_RETURN_TABS = ["open", "done"] as const;

export const ReturnDecisionInput = z
  .object({
    id: Uuid,
    decision: z.enum(["approve", "reject"]),
    note: z.string().trim().min(3).max(300).optional(),
  })
  .strict();

/** Admin view: everything the shop sees, plus the refund and the COD refund UPI ID. */
export const AdminReturnRow = SellerReturnRow.omit({
  canDecide: true,
  canMarkReceived: true,
}).extend({
  orderId: Uuid,
  orderNo: z.string(),
  storeName: z.string(),
  refundUpi: z.string().nullable(),
  decidedBy: z.string().nullable(),
  refund: z.object({ id: Uuid, status: z.string(), amountPaise: Paise }).nullable(),
});
export type AdminReturnRow = z.infer<typeof AdminReturnRow>;

export const sellerReturnsContract = {
  /** Returns tab: open (needs the shop or is on its way back) and done. */
  returns: oc
    .input(z.object({ tab: z.enum(SELLER_RETURN_TABS).default("open") }).strict())
    .output(z.array(SellerReturnRow)),
  /** Approve (a rider is sent to collect) or reject with a reason the customer sees. */
  returnDecision: oc.input(ReturnDecisionInput).output(SellerReturnRow),
  /** The returned parcel reached the shop: the refund goes to an admin for approval. */
  returnReceived: oc.input(z.object({ id: Uuid }).strict()).output(SellerReturnRow),
};

export const adminReturnsContract = {
  /**
   * Overrule a shop that turned a return down (phase1plan.md 9.3: the seller cannot refuse a refund on their
   * own). The return is approved and a rider is sent to collect it. Audited; the customer and the shop are told.
   */
  returnOverride: oc
    .input(z.object({ id: Uuid, note: z.string().trim().min(3).max(500) }).strict())
    .output(z.object({ status: z.enum(RETURN_STATUSES) })),
  returns: oc
    .input(z.object({ status: z.enum(RETURN_STATUSES).optional() }).strict())
    .output(
      z.object({
        items: z.array(AdminReturnRow),
        counts: z.record(z.enum(RETURN_STATUSES), z.number().int()),
      }),
    ),
};
