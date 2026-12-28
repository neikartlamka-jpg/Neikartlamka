/**
 * Order actions for staff (phase2plan.md 4.4): refund (full, an amount or chosen items), cancel the whole order or one
 * shop's part, mark delivered with evidence (exceptional), resend notifications, and the queue of cancellation
 * requests after packing. Every status change goes through transitionSellerOrder (the shared state machine), every
 * action is audited, and refunds above the owner's limit wait for a second person (refund-rules.ts).
 */
import { ORPCError } from "@orpc/server";
import { sql } from "drizzle-orm";
import { canTransition, IllegalTransitionError, STATUS_LABEL, type OrderStatus } from "@toumun/domain";
import type { CancellationRow, RefundOptions } from "@toumun/contracts";
import type { Tx } from "../../db";
import { getApprovalLimits } from "../../lib/approvals";
import { queueCustomerOrderUpdate } from "../../lib/notify";
import { notifyRefundAwaiting, notifyRefundDecided } from "../../lib/order-alerts";
import { badRequest, conflict, notFound, os, requireStaff } from "../../orpc";
import { journalForOrder, transitionSellerOrder } from "../orders/service";
import { closeAfterRefund, reverseOrderEntry } from "../orders/returns";
import { tellRider } from "../rider/offers";
import { audit, iso, isoOrNull, num, tellSeller, type AdminActor } from "./audit";
import { askSecondApprover, holdNewRefundsOverLimit, rupees, staffRefundedPaise } from "./refund-rules";

const PAID_ONLINE = sql`p.status in ('captured', 'refunded', 'partially_refunded')`;

/** What can still be refunded on one shop's part, and how. */
export async function refundOptionsFor(tx: Tx, sellerOrderId: string): Promise<RefundOptions & { paymentId: string | null }> {
  const r = await tx.execute<{
    sub_order_no: string;
    status: OrderStatus;
    payment_method: "online" | "cod";
    total_paise: string;
    payment_id: string | null;
    cod_collected: boolean;
    refunded: string;
  }>(sql`
    select so.sub_order_no, so.status, o.payment_method, so.total_paise,
      (select p.id from payments p where p.order_id = o.id and ${PAID_ONLINE} order by p.created_at desc limit 1) as payment_id,
      exists (select 1 from cod_collections c where c.seller_order_id = so.id) as cod_collected,
      (select coalesce(sum(amount_paise), 0) from refunds where seller_order_id = so.id and status not in ('rejected', 'failed')) as refunded
    from seller_orders so join orders o on o.id = so.order_id where so.id = ${sellerOrderId}`);
  const so = r.rows[0];
  if (!so) throw notFound("Order");
  const items = await tx.execute<{ id: string; title: string; variant_label: string | null; qty: number; line_total_paise: string; discount_paise: string }>(sql`
    select id, title_snapshot as title, variant_label, qty, line_total_paise, discount_paise from order_items where seller_order_id = ${sellerOrderId} order by id`);
  const manual = so.payment_method === "cod";
  const paid = manual ? (so.cod_collected ? num(so.total_paise) : 0) : so.payment_id ? num(so.total_paise) : 0;
  const refunded = num(so.refunded);
  const refundable = Math.max(0, paid - refunded);
  const { refundSelfLimitPaise } = await getApprovalLimits(tx);
  const blocked =
    paid === 0
      ? manual
        ? "The cash for this part hasn't been collected yet, so there is nothing to refund. Cancel it instead."
        : "Nothing has been paid for this part yet."
      : refundable === 0
        ? "Everything paid for this part has already been refunded or is waiting for approval."
        : null;
  return {
    sellerOrderId,
    subOrderNo: so.sub_order_no,
    paymentMethod: so.payment_method,
    paidPaise: paid,
    refundedPaise: refunded,
    refundablePaise: refundable,
    selfLimitPaise: refundSelfLimitPaise,
    staffRefundedPaise: await staffRefundedPaise(tx, sellerOrderId),
    manual,
    blocked,
    paymentId: so.payment_id,
    items: items.rows.map((i) => ({
      orderItemId: i.id,
      title: i.title,
      variantLabel: i.variant_label,
      qty: i.qty,
      unitPaidPaise: Math.floor((num(i.line_total_paise) - num(i.discount_paise)) / Math.max(1, i.qty)),
    })),
  };
}

const refundOptions = os.admin.orderActions.refundOptions
  .use(requireStaff(["refunds.create", "refunds.approve"]))
  .handler(async ({ input, context }) =>
    context.db.transaction(async (tx) => {
      const { paymentId: _p, ...o } = await refundOptionsFor(tx, input.sellerOrderId);
      return o;
    }),
  );

const refund = os.admin.orderActions.refund.use(requireStaff("refunds.create")).handler(async ({ input, context }) => {
  const { db } = context;
  const result = await db.transaction(async (tx) => {
    // One refund at a time per shop order: the lock stops two staff refunding the same money twice.
    const lock = await tx.execute(sql`select 1 from seller_orders where id = ${input.sellerOrderId} for update`);
    if (!lock.rows[0]) throw notFound("Order");
    const o = await refundOptionsFor(tx, input.sellerOrderId);
    if (o.blocked) throw conflict(o.blocked);

    let amount: number;
    let what: string;
    if (input.kind === "full") {
      amount = o.refundablePaise;
      what = "Full refund";
    } else if (input.kind === "amount") {
      if (!input.amountPaise) throw badRequest("Enter the amount to refund.");
      amount = input.amountPaise;
      what = "Part refund";
    } else {
      if (!input.items?.length) throw badRequest("Choose the items to refund.");
      amount = 0;
      const parts: string[] = [];
      for (const it of input.items) {
        const line = o.items.find((x) => x.orderItemId === it.orderItemId);
        if (!line) throw badRequest("One of the items isn't in this order. Refresh the page.");
        if (it.qty > line.qty) throw badRequest(`Only ${line.qty} of “${line.title}” were ordered.`);
        amount += line.unitPaidPaise * it.qty;
        parts.push(`${it.qty} × ${line.title}`);
      }
      what = `Refund for ${parts.join(", ")}`;
    }
    if (amount <= 0) throw badRequest("The refund must be more than ₹0.");
    if (amount > o.refundablePaise)
      throw badRequest(`At most ${rupees(o.refundablePaise)} can still be refunded on ${o.subOrderNo}.`);

    // The limit counts every staff refund on this shop order that still stands, not just this one (no splitting).
    const over = (await staffRefundedPaise(tx, input.sellerOrderId)) + amount > o.selfLimitPaise;
    const reason = `${what}: ${input.reason}`;
    const method = o.manual ? "upi" : "source";
    let status: "pending" | "processed" | "awaiting_approval";
    let approvalId: string | null = null;
    if (over) status = "awaiting_approval";
    else if (o.manual) {
      if (!input.transferRef)
        throw badRequest("Cash orders are refunded by hand: send the money to the customer's UPI ID, then enter the transfer reference.");
      status = "processed";
    } else status = "pending";

    const ins = await tx.execute<{ id: string }>(sql`
      insert into refunds (payment_id, seller_order_id, amount_paise, method, reason, status, initiated_by, decided_by, decided_at, decision_note)
      values (${o.manual ? null : o.paymentId}, ${input.sellerOrderId}, ${amount}, ${method}, ${reason}, ${status}, ${context.user.id},
        ${status === "awaiting_approval" ? null : context.user.id}, ${status === "awaiting_approval" ? null : sql`now()`},
        ${status === "processed" ? (input.transferRef ?? null) : null})
      returning id`);
    const refundId = ins.rows[0]!.id;
    if (over) approvalId = await askSecondApprover(tx, context, { id: refundId, amountPaise: amount, subOrderNo: o.subOrderNo, reason });
    if (status === "processed") {
      await reverseOrderEntry(tx, { refundId, sourceKey: `cod_collect:${input.sellerOrderId}`, reason, amountPaise: amount });
      if (amount >= o.refundablePaise) await closeAfterRefund(tx, input.sellerOrderId);
    }
    await audit(tx, context, {
      action: "refund.create",
      entityType: "refund",
      entityId: refundId,
      after: {
        sellerOrderId: input.sellerOrderId,
        kind: input.kind,
        amountPaise: amount,
        status,
        items: input.items ?? null,
        approvalId,
      },
      reason: input.reason,
    });
    return { refundId, amountPaise: amount, status, approvalId };
  });
  if (result.status === "awaiting_approval") await notifyRefundAwaiting(db, input.sellerOrderId);
  else await notifyRefundDecided(db, input.sellerOrderId, "approve", result.amountPaise, null);
  return result;
});

/** A refund already sent is never touched here; cancelling only queues what the state machine owes. */
export async function adminCancelPart(
  tx: Tx,
  actor: AdminActor,
  sellerOrderId: string,
  reason: string,
): Promise<{ ok: true; subOrderNo: string; held: number } | { ok: false; subOrderNo: string; why: string }> {
  const r = await tx.execute<{ status: OrderStatus; sub_order_no: string; seller_id: string; cancel_request_status: string | null }>(
    sql`select status, sub_order_no, seller_id, cancel_request_status from seller_orders where id = ${sellerOrderId} for update`,
  );
  const so = r.rows[0];
  if (!so) throw notFound("Order");
  if (!canTransition(so.status, "cancelled", "admin"))
    return {
      ok: false,
      subOrderNo: so.sub_order_no,
      why:
        so.status === "out_for_delivery"
          ? "It's with the rider. Mark the delivery failed first, or let the customer refuse it."
          : so.status === "cancelled" || so.status === "rejected"
            ? "It's already cancelled."
            : `It's ${STATUS_LABEL[so.status].toLowerCase()}, so it can't be cancelled. Use a refund or a return instead.`,
    };
  await transitionSellerOrder(tx, { sellerOrderId, to: "cancelled", actor: "admin", actorId: actor.user.id, note: reason });
  if (so.cancel_request_status === "pending")
    await tx.execute(sql`update seller_orders set cancel_request_status = 'approved' where id = ${sellerOrderId}`);
  const held = await holdNewRefundsOverLimit(tx, actor, sellerOrderId, `Cancelled by NEIKart: ${reason}`);
  await audit(tx, actor, {
    action: "order.cancel",
    entityType: "seller_order",
    entityId: sellerOrderId,
    before: { status: so.status },
    after: { status: "cancelled", refundsHeldForApproval: held },
    reason,
  });
  await tellSeller(tx, so.seller_id, `Order ${so.sub_order_no} cancelled`, `NEIKart support cancelled this order: ${reason}`, "/orders");
  return { ok: true, subOrderNo: so.sub_order_no, held };
}

const cancel = os.admin.orderActions.cancel.use(requireStaff("orders.manage")).handler(async ({ input, context }) => {
  const out = await context.db.transaction(async (tx) => {
    const parts = await tx.execute<{ id: string }>(sql`
      select id from seller_orders where order_id = ${input.orderId}
        ${input.sellerOrderIds ? sql`and id = any(${`{${input.sellerOrderIds.join(",")}}`}::uuid[])` : sql``}
      order by sub_order_no`);
    if (!parts.rows.length) throw notFound("Order");
    if (input.sellerOrderIds && parts.rows.length !== input.sellerOrderIds.length)
      throw badRequest("One of the shop orders isn't part of this order. Refresh the page.");
    const cancelled: { sellerOrderId: string; subOrderNo: string }[] = [];
    const skipped: { sellerOrderId: string; subOrderNo: string; why: string }[] = [];
    let held = 0;
    for (const p of parts.rows) {
      const res = await adminCancelPart(tx, context, p.id, input.reason);
      if (res.ok) {
        cancelled.push({ sellerOrderId: p.id, subOrderNo: res.subOrderNo });
        held += res.held;
      } else skipped.push({ sellerOrderId: p.id, subOrderNo: res.subOrderNo, why: res.why });
    }
    if (!cancelled.length) throw conflict(skipped[0]?.why ?? "Nothing here can be cancelled now.");
    return { cancelled, skipped, refundsAwaitingApproval: held };
  });
  for (const c of out.cancelled) await notifyRefundAwaiting(context.db, c.sellerOrderId);
  return out;
});

const markDelivered = os.admin.orderActions.markDelivered.use(requireStaff("orders.manage")).handler(async ({ input, context }) =>
  context.db.transaction(async (tx) => {
    const r = await tx.execute<{
      status: OrderStatus;
      order_id: string;
      payment_method: "online" | "cod";
      cod_amount_paise: string;
      rider_user_id: string | null;
      carrier: string | null;
      seller_id: string;
      sub_order_no: string;
    }>(sql`
      select so.status, so.order_id, o.payment_method, so.cod_amount_paise, sh.rider_user_id, sh.carrier, so.seller_id, so.sub_order_no
      from seller_orders so join orders o on o.id = so.order_id
      left join lateral (select rider_user_id, carrier from shipments where seller_order_id = so.id and kind = 'forward' order by created_at desc limit 1) sh on true
      where so.id = ${input.sellerOrderId} for update of so`);
    const so = r.rows[0];
    if (!so) throw notFound("Order");
    if (so.status !== "out_for_delivery")
      throw conflict("Only a parcel that is out for delivery can be marked delivered. Refresh to see where it is now.");
    const isCod = so.payment_method === "cod";
    if (isCod && !input.cashCollected) throw badRequest("Confirm that the rider collected the cash before marking it delivered.");
    if (isCod && !so.rider_user_id) throw conflict("Give the delivery to the rider who has the cash first, so the cash is counted against them.");
    try {
      await transitionSellerOrder(tx, {
        sellerOrderId: input.sellerOrderId,
        to: "delivered",
        actor: "admin",
        actorId: context.user.id,
        note: `Marked delivered by NEIKart without the customer's code: ${input.reason}`,
      });
    } catch (e) {
      if (e instanceof IllegalTransitionError) throw conflict("This delivery has moved on. Refresh the page.");
      throw e;
    }
    await tx.execute(sql`update shipments set delivered_at = now(), updated_at = now() where seller_order_id = ${input.sellerOrderId} and kind = 'forward'`);
    await tx.execute(sql`
      update products p set sold_count = p.sold_count + oi.qty from order_items oi where oi.seller_order_id = ${input.sellerOrderId} and p.id = oi.product_id`);
    if (isCod) {
      await tx.execute(sql`
        insert into cod_collections (seller_order_id, rider_user_id, amount_paise) values (${input.sellerOrderId}, ${so.rider_user_id}, ${num(so.cod_amount_paise)})
        on conflict (seller_order_id) do nothing`);
      await journalForOrder(tx, so.order_id, "cod_collect", input.sellerOrderId);
      await tx.execute(sql`
        update orders set payment_status = 'cod_collected', updated_at = now() where id = ${so.order_id} and not exists (
          select 1 from seller_orders where order_id = ${so.order_id} and status in ('confirmed','accepted','packed','ready_for_pickup','out_for_delivery','delivery_failed'))`);
    }
    await audit(tx, context, {
      action: "order.mark_delivered",
      entityType: "seller_order",
      entityId: input.sellerOrderId,
      before: { status: so.status },
      after: { status: "delivered", evidence: input.evidence, cashCollected: isCod ? input.cashCollected : null },
      reason: input.reason,
    });
    await tellSeller(tx, so.seller_id, `Order ${so.sub_order_no} delivered`, `NEIKart support recorded this order as delivered.`, "/orders");
    return { status: "delivered" as const };
  }),
);

const RESEND_GAP_MINUTES = 2;

const resend = os.admin.orderActions.resend.use(requireStaff("orders.manage")).handler(async ({ input, context }) =>
  context.db.transaction(async (tx) => {
    const r = await tx.execute<{ status: OrderStatus; sub_order_no: string; seller_id: string; user_id: string; rider_user_id: string | null; store_name: string; locality: string | null }>(sql`
      select so.status, so.sub_order_no, so.seller_id, o.user_id, st.name as store_name, o.address->>'locality' as locality,
        (select rider_user_id from shipments where seller_order_id = so.id and kind = 'forward' order by created_at desc limit 1) as rider_user_id
      from seller_orders so join orders o on o.id = so.order_id join stores st on st.id = so.store_id
      where so.id = ${input.sellerOrderId} for update of so`);
    const so = r.rows[0];
    if (!so) throw notFound("Order");
    const recent = await tx.execute(sql`
      select 1 from audit_logs where action = 'order.resend' and entity_type = 'seller_order' and entity_id = ${input.sellerOrderId}
        and after->>'to' = ${input.to} and created_at > now() - make_interval(mins => ${RESEND_GAP_MINUTES}) limit 1`);
    if (recent.rows[0])
      throw new ORPCError("TOO_MANY_REQUESTS", { message: `This was just sent. Wait ${RESEND_GAP_MINUTES} minutes before sending it again.` });
    let queued = 0;
    const label = STATUS_LABEL[so.status];
    if (input.to === "customer") {
      const before = await tx.execute<{ n: number }>(sql`select count(*)::int as n from notifications where user_id = ${so.user_id}`);
      await queueCustomerOrderUpdate(tx, input.sellerOrderId, so.status, null);
      const after = await tx.execute<{ n: number }>(sql`select count(*)::int as n from notifications where user_id = ${so.user_id}`);
      queued = after.rows[0]!.n - before.rows[0]!.n;
      if (!queued) throw badRequest(`There is no customer message for “${label}”. Call the customer instead.`);
    } else if (input.to === "shop") {
      await tellSeller(tx, so.seller_id, `Please check order ${so.sub_order_no}`, `NEIKart support: order ${so.sub_order_no} is “${label}”. Please open it and take the next step.`, "/orders");
      queued = 1;
    } else {
      if (!so.rider_user_id) throw badRequest("No rider has this delivery yet. Give it to a rider first.");
      await tellRider(tx, so.rider_user_id, `Reminder: ${so.sub_order_no}`, `NEIKart support: ${so.sub_order_no} from ${so.store_name} to ${so.locality ?? "the customer"} is “${label}”.`);
      queued = 1;
    }
    await audit(tx, context, { action: "order.resend", entityType: "seller_order", entityId: input.sellerOrderId, after: { to: input.to, status: so.status, queued } });
    return { queued };
  }),
);

const cancellations = os.admin.orderActions.cancellations.use(requireStaff("orders.view")).handler(async ({ input, context }) => {
  const { db } = context;
  const where = input.decision === "pending" ? sql`so.cancel_request_status = 'pending'` : sql`so.cancel_request_status in ('approved', 'rejected')`;
  const r = await db.execute<{
    id: string;
    order_id: string;
    order_no: string;
    sub_order_no: string;
    store_name: string;
    store_phone: string | null;
    seller_id: string;
    status: OrderStatus;
    payment_method: "online" | "cod";
    total_paise: string;
    item_count: number;
    customer_name: string | null;
    reason: string | null;
    requested_at: Date | null;
    decision: "pending" | "approved" | "rejected";
    packed_at: Date | null;
    ready_at: Date | null;
    rider: boolean;
    cancel_actor: "seller" | "admin" | "system" | null;
    cancel_at: Date | null;
    admin_note: string | null;
    admin_at: Date | null;
  }>(sql`
    select so.id, o.id as order_id, o.order_no, so.sub_order_no, st.name as store_name, st.phone as store_phone, so.seller_id, so.status,
      o.payment_method, so.total_paise, (select coalesce(sum(qty), 0)::int from order_items where seller_order_id = so.id) as item_count,
      o.address->>'name' as customer_name, so.cancel_request_reason as reason, so.cancel_requested_at as requested_at, so.cancel_request_status as decision,
      (select max(created_at) from order_status_history where seller_order_id = so.id and to_status = 'packed') as packed_at,
      (select max(created_at) from order_status_history where seller_order_id = so.id and to_status = 'ready_for_pickup') as ready_at,
      exists (select 1 from shipments where seller_order_id = so.id and kind = 'forward' and rider_user_id is not null) as rider,
      (select actor_type from order_status_history where seller_order_id = so.id and to_status = 'cancelled' order by created_at desc limit 1) as cancel_actor,
      (select created_at from order_status_history where seller_order_id = so.id and to_status = 'cancelled' order by created_at desc limit 1) as cancel_at,
      (select reason from audit_logs where entity_type = 'seller_order' and entity_id = so.id::text and action like 'order.cancel_request.%' order by created_at desc limit 1) as admin_note,
      (select created_at from audit_logs where entity_type = 'seller_order' and entity_id = so.id::text and action like 'order.cancel_request.%' order by created_at desc limit 1) as admin_at
    from seller_orders so join orders o on o.id = so.order_id join stores st on st.id = so.store_id
    where ${where}
    order by ${input.decision === "pending" ? sql`so.cancel_requested_at asc` : sql`so.updated_at desc`}
    limit ${input.pageSize} offset ${(input.page - 1) * input.pageSize}`);
  const [total, pending] = await Promise.all([
    db.execute<{ n: number }>(sql`select count(*)::int as n from seller_orders so where ${where}`),
    db.execute<{ n: number }>(sql`select count(*)::int as n from seller_orders where cancel_request_status = 'pending'`),
  ]);
  const now = Date.now();
  const items: CancellationRow[] = r.rows.map((x) => {
    const decidedBy = x.decision === "pending" ? null : x.admin_at ? "admin" : x.cancel_actor === "seller" || x.decision === "rejected" ? "seller" : (x.cancel_actor ?? null);
    return {
      sellerOrderId: x.id,
      orderId: x.order_id,
      orderNo: x.order_no,
      subOrderNo: x.sub_order_no,
      storeName: x.store_name,
      storePhone: x.store_phone,
      sellerId: x.seller_id,
      status: x.status,
      statusLabel: STATUS_LABEL[x.status],
      paymentMethod: x.payment_method,
      totalPaise: num(x.total_paise),
      itemCount: x.item_count,
      customerName: x.customer_name ?? "",
      reason: x.reason,
      requestedAt: isoOrNull(x.requested_at),
      minutesWaiting: x.requested_at ? Math.max(0, Math.floor((now - new Date(x.requested_at).getTime()) / 60_000)) : 0,
      decision: x.decision,
      sellerView: {
        packedAt: isoOrNull(x.packed_at),
        readyAt: isoOrNull(x.ready_at),
        riderAssigned: x.rider,
        decidedBy: decidedBy as "seller" | "admin" | "system" | null,
        decisionNote: decidedBy === "admin" ? x.admin_note : null,
        decidedAt: decidedBy === "admin" ? isoOrNull(x.admin_at) : x.cancel_at ? iso(x.cancel_at) : null,
      },
    };
  });
  return { items, total: total.rows[0]!.n, page: input.page, pageSize: input.pageSize, pending: pending.rows[0]!.n };
});

export const orderActionsRouter = {
  orderActions: { refundOptions, refund, cancel, markDelivered, resend, cancellations },
};
