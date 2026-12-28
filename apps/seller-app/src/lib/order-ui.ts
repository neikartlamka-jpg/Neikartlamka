import { formatINR } from "@toumun/utils/money";
import type { BadgeTone } from "@toumun/ui-native";
import type { SellerAction, SellerOrderRow } from "@toumun/contracts";
import { ts } from "@toumun/i18n/seller";

/** Mirrors apps/seller-web/src/components/order-card.tsx exactly, so the action logic matches the seller web dashboard. */
export const ACTION_LABEL: Record<SellerAction, string> = {
  accept: ts("seller.orders.action.accept"),
  reject: ts("seller.orders.action.reject"),
  pack: ts("seller.orders.action.pack"),
  ready: ts("seller.orders.action.ready"),
  cancel: ts("seller.orders.action.cancel"),
};

export const REASONS: Record<"reject" | "cancel", string[]> = {
  reject: [
    ts("seller.orders.reason.outOfStock"),
    ts("seller.orders.reason.closingEarly"),
    ts("seller.orders.reason.cantDeliverArea"),
    ts("seller.orders.reason.listingWrong"),
  ],
  cancel: [
    ts("seller.orders.reason.damaged"),
    ts("seller.orders.reason.outOfStockAfterAccept"),
    ts("seller.orders.reason.customerAsked"),
  ],
};

export const ORDER_STATUS_TONE: Partial<Record<SellerOrderRow["status"], BadgeTone>> = {
  confirmed: "navy",
  accepted: "info",
  packed: "info",
  ready_for_pickup: "warning",
  out_for_delivery: "warning",
  delivered: "success",
  cancelled: "danger",
  rejected: "danger",
  delivery_failed: "danger",
};

/** Minutes left to accept, shown from the server's deadline. */
export function acceptLeft(acceptBy: string | null): string | null {
  if (!acceptBy) return null;
  const mins = Math.round((new Date(acceptBy).getTime() - Date.now()) / 60_000);
  if (mins <= 0) return ts("seller.orders.acceptNow");
  return ts("seller.orders.acceptWithin", { minutes: mins });
}

/** Minutes left to pack an accepted order (pack_by, the 15-minute pack clock). */
export function packLeft(packBy: string | null): string | null {
  if (!packBy) return null;
  const mins = Math.round((new Date(packBy).getTime() - Date.now()) / 60_000);
  if (mins <= 0) return ts("seller.orders.packNow");
  return ts("seller.orders.packWithin", { minutes: mins });
}

/** The countdown for the shop's next step: accept (confirmed) or pack (accepted). */
export function deadlineLeft(order: SellerOrderRow): string | null {
  if (order.status === "confirmed") return acceptLeft(order.acceptBy);
  if (order.status === "accepted") return packLeft(order.packBy);
  return null;
}

export function primaryAction(order: SellerOrderRow): SellerAction | undefined {
  return order.actions.find((a) => a === "accept" || a === "pack" || a === "ready");
}

export function negativeAction(order: SellerOrderRow): "reject" | "cancel" | undefined {
  return order.actions.find((a): a is "reject" | "cancel" => a === "reject" || a === "cancel");
}

/** Mirrors the payment line in apps/seller-web/src/components/order-card.tsx exactly. */
export function paymentText(order: SellerOrderRow): string {
  if (order.paymentMethod === "online") return ts("seller.orders.paidOnline");
  if (order.status === "delivered")
    return ts("seller.orders.paidInCashAmount", { amount: formatINR(order.codAmountPaise) });
  if (order.status === "cancelled" || order.status === "rejected")
    return ts("seller.orders.cashNothingCollected");
  return ts("seller.orders.cashRiderCollects", { amount: formatINR(order.codAmountPaise) });
}
