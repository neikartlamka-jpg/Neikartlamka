"use client";

import { ta } from "@toumun/i18n/admin";
import type { OrderStatus } from "@toumun/domain";
import { clientApi } from "@/lib/client-api";
import { ActionButton } from "./action-dialog";

const DANGER = new Set<OrderStatus>([
  "cancelled",
  "rejected",
  "delivery_failed",
  "return_rejected",
]);
const VERB: Partial<Record<OrderStatus, string>> = {
  accepted: ta("admin.orders.verb.acceptForShop"),
  rejected: ta("admin.orders.verb.rejectForShop"),
  cancelled: ta("admin.orders.verb.cancel"),
  packed: ta("admin.orders.verb.packed"),
  ready_for_pickup: ta("admin.orders.verb.readyForPickup"),
  out_for_delivery: ta("admin.orders.verb.outForDelivery"),
  delivered: ta("admin.orders.verb.delivered"),
  delivery_failed: ta("admin.orders.verb.deliveryFailed"),
  rto_initiated: ta("admin.orders.verb.rtoInitiated"),
  rto_delivered: ta("admin.orders.verb.rtoDelivered"),
  return_requested: ta("admin.orders.verb.returnRequested"),
  return_approved: ta("admin.orders.verb.returnApproved"),
  return_rejected: ta("admin.orders.verb.returnRejected"),
  return_picked: ta("admin.orders.verb.returnPicked"),
  return_received: ta("admin.orders.verb.returnReceived"),
  refunded: ta("admin.orders.verb.refunded"),
};

/** What support can do to one shop's part of an order, straight from the shared order state machine. */
export function OrderTransitions({
  sellerOrderId,
  subOrderNo,
  transitions,
}: {
  sellerOrderId: string;
  subOrderNo: string;
  transitions: { to: OrderStatus; label: string }[];
}) {
  if (!transitions.length)
    return <p className="text-caption text-ink-3">{ta("admin.orders.transition.none")}</p>;
  return (
    <div className="flex flex-wrap gap-2">
      {transitions.map((t) => {
        const danger = DANGER.has(t.to);
        const needsReason = t.to === "cancelled" || t.to === "rejected";
        return (
          <ActionButton
            key={t.to}
            size="sm"
            variant={danger ? "ghost" : "secondary"}
            className={danger ? "text-danger hover:bg-danger-subtle" : undefined}
            destructive={danger}
            label={VERB[t.to] ?? t.label}
            title={ta("admin.orders.transition.title", {
              action: VERB[t.to] ?? t.label,
              subOrderNo,
            })}
            body={
              needsReason
                ? ta("admin.orders.transition.cancelBody")
                : ta("admin.orders.transition.body", { status: t.label })
            }
            reason={needsReason ? "required" : "optional"}
            reasonLabel={needsReason ? ta("admin.common.reason") : ta("admin.common.note")}
            reasonPlaceholder={
              needsReason
                ? ta("admin.orders.transition.cancelPlaceholder")
                : ta("admin.orders.transition.notePlaceholder")
            }
            confirmLabel={VERB[t.to] ?? t.label}
            done={ta("admin.orders.transition.done", { subOrderNo, status: t.label })}
            run={(note) => clientApi.admin.orderTransition({ sellerOrderId, to: t.to, note })}
          />
        );
      })}
    </div>
  );
}
