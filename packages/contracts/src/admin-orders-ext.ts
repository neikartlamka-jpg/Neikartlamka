import { oc } from "@orpc/contract";
import { ORDER_STATUSES } from "@toumun/domain";
import { z } from "zod";
import { Paise, Uuid } from "./common";

/**
 * Order actions in the admin panel (phase2plan.md 4.4): refund (full, an amount, or chosen items), cancel the whole
 * order or one shop's part, mark delivered with evidence (exceptional), resend notifications, and the cancellation
 * requests queue. Every change goes through the shared order state machine and is written to the audit log.
 * Spread into adminContract as `orderActions`.
 */

const Reason = z.string().trim().min(3).max(500);

export const RefundOptions = z.object({
  sellerOrderId: Uuid,
  subOrderNo: z.string(),
  paymentMethod: z.enum(["online", "cod"]),
  /** What the customer paid for this shop's part (0 for cash not yet collected). */
  paidPaise: Paise,
  /** Refunds already sent or waiting (not rejected or failed). */
  refundedPaise: Paise,
  refundablePaise: Paise,
  /** Above this a second person must approve (refund_over_limit). */
  selfLimitPaise: Paise,
  /** Refunds staff already raised on this part (not rejected or failed): the limit counts them together. */
  staffRefundedPaise: Paise,
  /** Cash on delivery: the refund is sent by hand (UPI) and recorded with its transfer reference. */
  manual: z.boolean(),
  /** Why a refund can't be made now (nothing paid, already fully refunded…); null when it can. */
  blocked: z.string().nullable(),
  items: z.array(
    z.object({
      orderItemId: Uuid,
      title: z.string(),
      variantLabel: z.string().nullable(),
      qty: z.number().int(),
      /** What the customer paid per unit after offers and coupon share, tax included. */
      unitPaidPaise: Paise,
    }),
  ),
});
export type RefundOptions = z.infer<typeof RefundOptions>;

export const AdminRefundInput = z
  .object({
    sellerOrderId: Uuid,
    /** full: everything still refundable · amount: an amount you type · items: chosen items and quantities. */
    kind: z.enum(["full", "amount", "items"]),
    amountPaise: z.number().int().min(100).max(10_000_000).optional(),
    items: z.array(z.object({ orderItemId: Uuid, qty: z.number().int().min(1).max(999) }).strict()).max(50).optional(),
    reason: Reason,
    /** Cash-on-delivery refunds sent by hand: the UPI transfer reference (required to record it as sent). */
    transferRef: z.string().trim().min(4).max(60).optional(),
  })
  .strict();
export type AdminRefundInput = z.infer<typeof AdminRefundInput>;

export const AdminRefundResult = z.object({
  refundId: Uuid,
  amountPaise: Paise,
  /** pending: queued to Cashfree now · processed: recorded as sent by hand · awaiting_approval: waits for a second person. */
  status: z.enum(["pending", "processed", "awaiting_approval"]),
  approvalId: Uuid.nullable(),
});
export type AdminRefundResult = z.infer<typeof AdminRefundResult>;

export const CancellationRow = z.object({
  sellerOrderId: Uuid,
  orderId: Uuid,
  orderNo: z.string(),
  subOrderNo: z.string(),
  storeName: z.string(),
  storePhone: z.string().nullable(),
  sellerId: Uuid,
  status: z.enum(ORDER_STATUSES),
  statusLabel: z.string(),
  paymentMethod: z.enum(["online", "cod"]),
  totalPaise: Paise,
  itemCount: z.number().int(),
  customerName: z.string(),
  reason: z.string().nullable(),
  requestedAt: z.string().nullable(),
  minutesWaiting: z.number().int(),
  decision: z.enum(["pending", "approved", "rejected"]),
  /** The shop's side: when they packed it, whether a rider is already on the way, and their note if they decided. */
  sellerView: z.object({
    packedAt: z.string().nullable(),
    readyAt: z.string().nullable(),
    riderAssigned: z.boolean(),
    decidedBy: z.enum(["seller", "admin", "system"]).nullable(),
    decisionNote: z.string().nullable(),
    decidedAt: z.string().nullable(),
  }),
});
export type CancellationRow = z.infer<typeof CancellationRow>;

export const adminOrderActionsContract = {
  orderActions: {
    refundOptions: oc.input(z.object({ sellerOrderId: Uuid }).strict()).output(RefundOptions),
    /**
     * Refund full / an amount / chosen items. Up to the owner's limit (₹2,000) it goes out at once (refunds.create);
     * above it, it waits for a second person with refunds.approve (approval kind refund_over_limit).
     */
    refund: oc.input(AdminRefundInput).output(AdminRefundResult),
    /** Cancels the whole order (every part that can still be cancelled) or the chosen shop parts. Reason required. */
    cancel: oc
      .input(z.object({ orderId: Uuid, sellerOrderIds: z.array(Uuid).min(1).max(20).optional(), reason: Reason }).strict())
      .output(
        z.object({
          cancelled: z.array(z.object({ sellerOrderId: Uuid, subOrderNo: z.string() })),
          skipped: z.array(z.object({ sellerOrderId: Uuid, subOrderNo: z.string(), why: z.string() })),
          refundsAwaitingApproval: z.number().int(),
        }),
      ),
    /** Exceptional: marks an out-for-delivery parcel delivered without the customer's code. Reason and evidence stored. */
    markDelivered: oc
      .input(
        z
          .object({
            sellerOrderId: Uuid,
            reason: Reason,
            /** What proves it: "Customer confirmed by phone at 4:10 pm", "Rider's photo sent on WhatsApp". */
            evidence: z.string().trim().min(10).max(1000),
            /** COD: whether the rider has the cash (recorded against the rider). */
            cashCollected: z.boolean().default(false),
          })
          .strict(),
      )
      .output(z.object({ status: z.enum(ORDER_STATUSES) })),
    /** Sends the latest update again to the customer, the shop or the rider. At most once every 2 minutes per order. */
    resend: oc
      .input(z.object({ sellerOrderId: Uuid, to: z.enum(["customer", "shop", "rider"]) }).strict())
      .output(z.object({ queued: z.number().int() })),
    cancellations: oc
      .input(
        z
          .object({
            decision: z.enum(["pending", "decided"]).default("pending"),
            page: z.number().int().min(1).default(1),
            pageSize: z.number().int().min(10).max(100).default(25),
          })
          .strict(),
      )
      .output(
        z.object({
          items: z.array(CancellationRow),
          total: z.number().int(),
          page: z.number().int(),
          pageSize: z.number().int(),
          pending: z.number().int(),
        }),
      ),
  },
};
