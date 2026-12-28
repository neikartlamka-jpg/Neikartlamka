/**
 * Seller-order state machine. One module owns every transition; the API, the admin
 * panel and the rider app all go through `transition()`, so illegal states cannot exist.
 */
export const ORDER_STATUSES = [
  "payment_pending",
  "confirmed",
  "accepted",
  "rejected",
  "packed",
  "ready_for_pickup",
  "out_for_delivery",
  "delivered",
  "delivery_failed",
  "rto_initiated",
  "rto_delivered",
  "return_requested",
  "return_approved",
  "return_rejected",
  "return_picked",
  "return_received",
  "refunded",
  "cancelled",
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];
export type Actor = "customer" | "seller" | "rider" | "admin" | "system";

type Rule = { to: OrderStatus; by: readonly Actor[] };

const RULES: Record<OrderStatus, readonly Rule[]> = {
  payment_pending: [
    { to: "confirmed", by: ["system"] },
    { to: "cancelled", by: ["customer", "system", "admin"] },
  ],
  confirmed: [
    { to: "accepted", by: ["seller", "admin"] },
    { to: "rejected", by: ["seller", "admin"] },
    { to: "cancelled", by: ["customer", "system", "admin"] },
  ],
  accepted: [
    { to: "packed", by: ["seller", "admin"] },
    { to: "cancelled", by: ["customer", "seller", "admin"] },
  ],
  packed: [
    { to: "ready_for_pickup", by: ["seller", "admin"] },
    { to: "cancelled", by: ["seller", "admin"] },
  ],
  ready_for_pickup: [
    { to: "out_for_delivery", by: ["rider", "seller", "admin"] },
    // Only when the shop or admin approves the customer's cancellation request (or the parcel can't go out).
    { to: "cancelled", by: ["seller", "admin"] },
  ],
  out_for_delivery: [
    { to: "delivered", by: ["rider", "admin"] },
    { to: "delivery_failed", by: ["rider", "admin"] },
  ],
  delivery_failed: [
    { to: "out_for_delivery", by: ["rider", "admin"] },
    { to: "rto_initiated", by: ["rider", "admin", "system"] },
  ],
  rto_initiated: [{ to: "rto_delivered", by: ["rider", "seller", "admin"] }],
  delivered: [{ to: "return_requested", by: ["customer", "admin"] }],
  return_requested: [
    { to: "return_approved", by: ["seller", "admin"] },
    { to: "return_rejected", by: ["seller", "admin"] },
  ],
  return_approved: [{ to: "return_picked", by: ["rider", "admin"] }],
  return_picked: [{ to: "return_received", by: ["seller", "admin"] }],
  return_received: [{ to: "refunded", by: ["system", "admin"] }],
  rejected: [],
  // A shop may not refuse a refund on its own (phase1plan.md 9.3): an admin can overrule the rejection.
  return_rejected: [{ to: "return_approved", by: ["admin"] }],
  rto_delivered: [],
  refunded: [],
  cancelled: [],
};

export function allowedTransitions(from: OrderStatus, actor: Actor): OrderStatus[] {
  return RULES[from].filter((r) => r.by.includes(actor)).map((r) => r.to);
}

export function canTransition(from: OrderStatus, to: OrderStatus, actor: Actor): boolean {
  return RULES[from].some((r) => r.to === to && r.by.includes(actor));
}

export class IllegalTransitionError extends Error {
  constructor(
    readonly from: OrderStatus,
    readonly to: OrderStatus,
    readonly actor: Actor,
  ) {
    super(`A ${actor} cannot move an order from "${from}" to "${to}".`);
    this.name = "IllegalTransitionError";
  }
}

export function transition(from: OrderStatus, to: OrderStatus, actor: Actor): OrderStatus {
  if (!canTransition(from, to, actor)) throw new IllegalTransitionError(from, to, actor);
  return to;
}

/** Finished for everyone except an admin override (a rejected return can still be overruled; it is not "live"). */
export const isTerminal = (s: OrderStatus): boolean => RULES[s].length === 0 || s === "return_rejected";

/** Customer may cancel until the shop packs the order. */
export const customerCanCancel = (s: OrderStatus): boolean => canTransition(s, "cancelled", "customer");

/** After packing and before a rider takes it, the customer may only *ask* to cancel; the shop or admin decides. */
export const CANCEL_REQUEST_STATUSES: readonly OrderStatus[] = ["packed", "ready_for_pickup"];
export const customerCanRequestCancel = (s: OrderStatus): boolean => CANCEL_REQUEST_STATUSES.includes(s);

/**
 * The seller's "Chat with the customer on WhatsApp" (phase1plan.md 9.8): available while the order is active and for
 * this many days after delivery. Never for cancelled, rejected or returned-to-shop orders.
 */
export const SELLER_CHAT_DAYS_AFTER_DELIVERY = 7;

/** Accepted and not yet delivered: the shop is working on it. */
export const SELLER_CHAT_ACTIVE_STATUSES: readonly OrderStatus[] = [
  "accepted",
  "packed",
  "ready_for_pickup",
  "out_for_delivery",
  "delivery_failed",
];
/** Delivered, including a return the customer has started since. */
const DELIVERED_STATUSES: readonly OrderStatus[] = [
  "delivered",
  "return_requested",
  "return_approved",
  "return_rejected",
  "return_picked",
  "return_received",
  "refunded",
];

/** Whether the shop may see the customer's phone and open a WhatsApp chat with them for this order. */
export function sellerCanChatCustomer(o: { status: OrderStatus; deliveredAt: Date | null; now?: Date }): boolean {
  if (SELLER_CHAT_ACTIVE_STATUSES.includes(o.status)) return true;
  if (!DELIVERED_STATUSES.includes(o.status) || !o.deliveredAt) return false;
  const until = o.deliveredAt.getTime() + SELLER_CHAT_DAYS_AFTER_DELIVERY * 86_400_000;
  return (o.now ?? new Date()).getTime() <= until;
}

/** The simple timeline the customer sees. Internal states map onto these steps. */
export const TIMELINE_STEPS = ["placed", "accepted", "packed", "on_the_way", "delivered"] as const;
export type TimelineStep = (typeof TIMELINE_STEPS)[number];

export function timelineStep(s: OrderStatus): TimelineStep {
  switch (s) {
    case "payment_pending":
    case "confirmed":
      return "placed";
    case "accepted":
      return "accepted";
    case "packed":
    case "ready_for_pickup":
      return "packed";
    case "out_for_delivery":
    case "delivery_failed":
      return "on_the_way";
    default:
      return "delivered";
  }
}

/** Plain-language status for customers. */
export const CUSTOMER_STATUS_LABEL: Record<OrderStatus, string> = {
  payment_pending: "Waiting for payment",
  confirmed: "Order placed",
  accepted: "Shop is preparing your order",
  rejected: "Shop couldn't take this order",
  packed: "Packed",
  ready_for_pickup: "Packed, waiting for rider",
  out_for_delivery: "On the way",
  delivered: "Delivered",
  delivery_failed: "Delivery attempt missed",
  rto_initiated: "Returning to shop",
  rto_delivered: "Returned to shop",
  return_requested: "Return requested",
  return_approved: "Return approved",
  return_rejected: "Return not approved",
  return_picked: "Return picked up",
  return_received: "Return received by shop",
  refunded: "Refunded",
  cancelled: "Cancelled",
};

/** Short labels for seller and admin tables. */
export const STATUS_LABEL: Record<OrderStatus, string> = {
  payment_pending: "Payment pending",
  confirmed: "New",
  accepted: "Accepted",
  rejected: "Rejected",
  packed: "Packed",
  ready_for_pickup: "Ready",
  out_for_delivery: "Out for delivery",
  delivered: "Delivered",
  delivery_failed: "Delivery failed",
  rto_initiated: "RTO",
  rto_delivered: "RTO delivered",
  return_requested: "Return requested",
  return_approved: "Return approved",
  return_rejected: "Return rejected",
  return_picked: "Return picked",
  return_received: "Return received",
  refunded: "Refunded",
  cancelled: "Cancelled",
};

export type StatusTone = "neutral" | "navy" | "success" | "warning" | "danger" | "info";

export function statusTone(s: OrderStatus): StatusTone {
  if (s === "delivered" || s === "refunded") return "success";
  if (s === "confirmed" || s === "return_requested") return "info";
  if (s === "delivery_failed" || s === "payment_pending" || s === "rto_initiated") return "warning";
  if (s === "rejected" || s === "cancelled" || s === "return_rejected") return "danger";
  if (s === "out_for_delivery") return "navy";
  return "neutral";
}
