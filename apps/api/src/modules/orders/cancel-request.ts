import { sql } from "drizzle-orm";
import { customerCanRequestCancel, IllegalTransitionError, type OrderStatus } from "@toumun/domain";
import type { Db, Tx } from "../../db";
import { notifyCancelDecided, notifyCancelRequested, notifyRefundAwaiting } from "../../lib/order-alerts";
import { conflict, notFound } from "../../orpc";
import { transitionSellerOrder } from "./service";

/**
 * Cancellation after packing (phase1plan.md, customer order screen): the customer asks, the shop or the
 * admin decides. Approval cancels through the state machine, which puts the stock back and queues the
 * refund of a paid online order.
 */
export async function requestCancel(db: Db, opts: { sellerOrderId: string; userId: string; reason: string }): Promise<void> {
  await db.transaction(async (tx) => {
    const r = await tx.execute<{ status: OrderStatus; cancel_request_status: string | null }>(sql`
      select so.status, so.cancel_request_status from seller_orders so join orders o on o.id = so.order_id
      where so.id = ${opts.sellerOrderId} and o.user_id = ${opts.userId} for update of so`);
    const so = r.rows[0];
    if (!so) throw notFound("Order");
    if (so.cancel_request_status === "pending") throw conflict("You've already asked to cancel. The shop will reply soon.");
    if (so.cancel_request_status) throw conflict("The shop has already answered your cancellation request.");
    if (!customerCanRequestCancel(so.status))
      throw conflict("This order can't be cancelled now. Once it's out for delivery you can refuse it at the door or request a return.");
    await tx.execute(sql`
      update seller_orders set cancel_request_status = 'pending', cancel_request_reason = ${opts.reason}, cancel_requested_at = now(),
        version = version + 1, updated_at = now()
      where id = ${opts.sellerOrderId}`);
  });
  await notifyCancelRequested(db, opts.sellerOrderId, opts.reason);
}

/** Approves (cancels) or rejects a pending request. Throws CONFLICT when nothing is pending or the order moved on. */
export async function decideCancelRequest(
  db: Db,
  opts: { sellerOrderId: string; decision: "approve" | "reject"; note: string | null; actor: "seller" | "admin"; actorId: string },
  /** Runs inside the same transaction after the decision (the admin uses it to hold a refund above the limit). */
  inTx?: (tx: Tx) => Promise<void>,
): Promise<"approved" | "rejected"> {
  const status = opts.decision === "approve" ? "approved" : "rejected";
  await db.transaction(async (tx) => {
    const r = await tx.execute<{ cancel_request_status: string | null; cancel_request_reason: string | null }>(sql`
      select cancel_request_status, cancel_request_reason from seller_orders where id = ${opts.sellerOrderId} for update`);
    const so = r.rows[0];
    if (!so || so.cancel_request_status !== "pending") throw conflict("There's no cancellation request waiting on this order.");
    if (opts.decision === "approve") {
      try {
        await transitionSellerOrder(tx, {
          sellerOrderId: opts.sellerOrderId,
          to: "cancelled",
          actor: opts.actor,
          actorId: opts.actorId,
          note: `Cancelled at the customer's request: ${so.cancel_request_reason ?? "no reason given"}`,
        });
      } catch (e) {
        if (e instanceof IllegalTransitionError)
          throw conflict("This order is already with the rider and can't be cancelled. Reject the request instead.");
        throw e;
      }
    }
    await tx.execute(sql`
      update seller_orders set cancel_request_status = ${status}, updated_at = now()
      where id = ${opts.sellerOrderId}`);
    if (inTx) await inTx(tx);
  });
  await notifyCancelDecided(db, opts.sellerOrderId, opts.decision, opts.note, opts.actor);
  // A shop-approved cancellation after packing refunds only once an admin approves (phase1plan.md 9.3).
  if (opts.decision === "approve") await notifyRefundAwaiting(db, opts.sellerOrderId);
  return status;
}
