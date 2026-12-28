import { sql } from "drizzle-orm";
import { ORPCError } from "@orpc/server";
import {
  CUSTOMER_STATUS_LABEL,
  customerCanCancel,
  customerCanRequestCancel,
  IllegalTransitionError,
  isTerminal,
  timelineStep,
  type OrderStatus,
} from "@toumun/domain";
import { cashfreeEnabled } from "../../lib/cashfree";
import { env } from "../../env";
import { conflict, notFound, os, requireUser } from "../../orpc";
import { deliveryOtp, transitionSellerOrder } from "./service";
import { requestCancel as requestCancelFor } from "./cancel-request";
import { requestReturn, returnViews } from "./returns";
import { canPayOnlineInstead, paymentLinkForOrder } from "../payments/payment-link";
import { handoffFor, settleCashfreeOrder } from "../payments/cashfree-order";
import { ensureTrackToken, trackLinkLive, trackTokenHash } from "../../lib/track-token";

type ItemConditionValue = "like_new" | "good" | "fair" | "for_parts";

/** One status for a whole order: the least advanced live shop order, else the first. */
function overallStatus(statuses: OrderStatus[]): OrderStatus {
  const live = statuses.filter((s) => !isTerminal(s));
  const rank = [
    "payment_pending",
    "confirmed",
    "accepted",
    "packed",
    "ready_for_pickup",
    "out_for_delivery",
    "delivery_failed",
  ];
  if (live.length) return [...live].sort((a, b) => rank.indexOf(a) - rank.indexOf(b))[0]!;
  return statuses.includes("delivered") ? "delivered" : statuses[0]!;
}

const PAYMENT_LABEL: Record<string, string> = {
  pending: "Payment pending",
  paid: "Paid online",
  failed: "Payment failed",
  refunded: "Refunded",
  partially_refunded: "Partly refunded",
  cod_pending: "Pay on delivery",
  cod_collected: "Paid on delivery",
};

const list = os.orders.list.use(requireUser).handler(async ({ context }) => {
  const r = await context.db.execute<{
    id: string;
    order_no: string;
    placed_at: Date;
    total_paise: string;
    item_count: number;
    stores: string[];
    images: (string | null)[];
    statuses: OrderStatus[];
  }>(sql`
    select o.id, o.order_no, o.placed_at, o.total_paise,
      (select coalesce(sum(oi.qty), 0)::int from order_items oi join seller_orders so on so.id = oi.seller_order_id where so.order_id = o.id) as item_count,
      array(select s.name from seller_orders so join stores s on s.id = so.store_id where so.order_id = o.id order by so.sub_order_no) as stores,
      array(select oi.image_key from order_items oi join seller_orders so on so.id = oi.seller_order_id where so.order_id = o.id order by so.sub_order_no, oi.id limit 4) as images,
      array(select so.status from seller_orders so where so.order_id = o.id order by so.sub_order_no) as statuses
    from orders o where o.user_id = ${context.user.id}
    order by o.placed_at desc limit 50`);
  return r.rows.map((o) => {
    const status = overallStatus(o.statuses);
    return {
      id: o.id,
      orderNo: o.order_no,
      placedAt: new Date(o.placed_at).toISOString(),
      totalPaise: Number(o.total_paise),
      itemCount: o.item_count,
      stores: o.stores,
      images: o.images.filter((x): x is string => !!x),
      status,
      statusLabel: CUSTOMER_STATUS_LABEL[status],
    };
  });
});

const get = os.orders.get.use(requireUser).handler(async ({ input, context }) => {
  const { db, user } = context;
  const o = await db.execute<{
    id: string;
    order_no: string;
    placed_at: Date;
    payment_method: "online" | "cod";
    payment_status: string;
    address: Record<string, string | null>;
    subtotal_paise: string;
    discount_paise: string;
    delivery_fee_paise: string;
    cod_fee_paise: string;
    total_paise: string;
    coupon_code: string | null;
    track_token: string | null;
  }>(sql`select * from orders where id = ${input.id} and user_id = ${user.id}`);
  const order = o.rows[0];
  if (!order) throw notFound("Order");

  // Back from a Cashfree checkout (or the webhook hasn't arrived yet): ask Cashfree before showing "awaiting payment".
  // A failed attempt doesn't close the Cashfree order, so a retry may have been paid since: check that too.
  if (cashfreeEnabled && order.payment_method === "online" && (order.payment_status === "pending" || order.payment_status === "failed")) {
    const cf = await db.execute<{ provider_order_id: string }>(sql`
      select provider_order_id from payments where order_id = ${order.id} and provider = 'cashfree' and status = 'created'
        and coalesce(raw->>'kind', '') <> 'payment_link' order by created_at desc limit 1`);
    const pending = cf.rows[0];
    if (pending) {
      const r = await settleCashfreeOrder(db, {
        orderId: order.id,
        providerOrderId: pending.provider_order_id,
      }).catch((e: unknown) => {
        console.error("cashfree status check failed", e);
        return { paid: false };
      });
      if (r.paid) order.payment_status = "paid";
    }
  }

  const sos = await db.execute<{
    id: string;
    sub_order_no: string;
    status: OrderStatus;
    subtotal_paise: string;
    delivery_fee_paise: string;
    discount_paise: string;
    total_paise: string;
    reject_reason: string | null;
    cancel_reason: string | null;
    store_name: string;
    store_slug: string;
    store_phone: string;
    store_locality: string;
    store_whatsapp: string | null;
    store_owner: string;
    cancel_request_status: "pending" | "approved" | "rejected" | null;
    cancel_request_reason: string | null;
    cancel_requested_at: Date | null;
    promised_by: Date | null;
    courier_name: string | null;
    awb: string | null;
    rider_name: string | null;
    rider_phone: string | null;
  }>(sql`
    select so.*, s.name as store_name, s.slug as store_slug, s.phone as store_phone, s.locality as store_locality, s.whatsapp_phone as store_whatsapp, s.owner_name as store_owner, sh.courier_name, sh.awb,
      case when ru.id is null then null else coalesce(nullif(trim(ru.name), ''), 'Your rider') end as rider_name, ru.phone_number as rider_phone
    from seller_orders so join stores s on s.id = so.store_id
    left join lateral (select courier_name, awb from shipments where seller_order_id = so.id and kind = 'forward' and carrier = 'courier' order by created_at desc limit 1) sh on true
    left join lateral (select rider_user_id from shipments where seller_order_id = so.id and kind = 'forward' and rider_user_id is not null order by created_at desc limit 1) rs on true
    left join users ru on ru.id = rs.rider_user_id
    where so.order_id = ${order.id} order by so.sub_order_no`);
  const ids = sos.rows.map((s) => s.id);
  const [items, history] = await Promise.all([
    db.execute<{
      id: string;
      seller_order_id: string;
      title_snapshot: string;
      variant_label: string | null;
      image_key: string | null;
      slug: string;
      qty: number;
      line_total_paise: string;
      condition: ItemConditionValue | null;
    }>(sql`
      select oi.id, oi.seller_order_id, oi.title_snapshot, oi.variant_label, oi.image_key, p.slug, oi.qty, oi.line_total_paise, p.condition
      from order_items oi join products p on p.id = oi.product_id where oi.seller_order_id = any(${`{${ids.join(",")}}`}::uuid[]) order by oi.id`),
    db.execute<{
      seller_order_id: string;
      to_status: OrderStatus;
      note: string | null;
      created_at: Date;
    }>(sql`
      select seller_order_id, to_status, note, created_at from order_status_history
      where seller_order_id = any(${`{${ids.join(",")}}`}::uuid[]) order by created_at`),
  ]);

  const returnsBySo = await returnViews(db, sos.rows, order.payment_method);
  const a = order.address;
  // "Pay now" after a failed attempt too, while the items are still held (the payment row is open until the
  // 15-minute unpaid-order job closes it). A success then re-claims the offer code (orders/service.ts markOrderPaid).
  const pendingOnline =
    order.payment_method === "online" &&
    (order.payment_status === "pending" || order.payment_status === "failed") &&
    sos.rows.some((so) => so.status === "payment_pending");
  const pay = pendingOnline
    ? (
        await db.execute<{
          provider: string;
          provider_order_id: string;
          amount_paise: string;
          raw: { payment_session_id?: string } | null;
        }>(sql`
        select provider, provider_order_id, amount_paise, raw from payments where order_id = ${order.id} and status = 'created'
          and provider in ('cashfree', 'simulator') and coalesce(raw->>'kind', '') <> 'payment_link' order by created_at desc limit 1`)
      ).rows[0]
    : undefined;

  return {
    id: order.id,
    orderNo: order.order_no,
    placedAt: new Date(order.placed_at).toISOString(),
    paymentMethod: order.payment_method,
    paymentStatus: order.payment_status,
    paymentLabel: PAYMENT_LABEL[order.payment_status] ?? order.payment_status,
    address: {
      name: a.name ?? "",
      phone: a.phone ?? "",
      line1: a.line1 ?? "",
      line2: a.line2 ?? null,
      landmark: a.landmark ?? null,
      locality: a.locality ?? "",
      city: a.city ?? "",
      pincode: a.pincode ?? "",
    },
    subtotalPaise: Number(order.subtotal_paise),
    discountPaise: Number(order.discount_paise),
    deliveryFeePaise: Number(order.delivery_fee_paise),
    codFeePaise: Number(order.cod_fee_paise),
    totalPaise: Number(order.total_paise),
    couponCode: order.coupon_code,
    trackToken: order.track_token ? await ensureTrackToken(db, order.id) : null,
    payOnlineInstead: canPayOnlineInstead(
      order,
      sos.rows.map((s) => s.status),
    ),
    payment: pay ? handoffFor(pay, { name: a.name ?? "", contact: a.phone ?? "" }) : null,
    sellerOrders: sos.rows.map((so) => {
      const live = !isTerminal(so.status) && so.status !== "payment_pending";
      const beforeDelivery = live && timelineStep(so.status) !== "delivered";
      return {
        id: so.id,
        subOrderNo: so.sub_order_no,
        status: so.status,
        statusLabel: CUSTOMER_STATUS_LABEL[so.status],
        step: timelineStep(so.status),
        store: {
          name: so.store_name,
          slug: so.store_slug,
          phone: so.store_phone,
          locality: so.store_locality,
          whatsappPhone: so.store_whatsapp,
          ownerName: so.store_owner,
        },
        items: items.rows
          .filter((i) => i.seller_order_id === so.id)
          .map((i) => ({
            id: i.id,
            title: i.title_snapshot,
            variantLabel: i.variant_label,
            imageKey: i.image_key,
            productSlug: i.slug,
            qty: i.qty,
            lineTotalPaise: Number(i.line_total_paise),
            condition: i.condition,
          })),
        subtotalPaise: Number(so.subtotal_paise),
        deliveryFeePaise: Number(so.delivery_fee_paise),
        discountPaise: Number(so.discount_paise),
        totalPaise: Number(so.total_paise),
        deliveryOtp: beforeDelivery ? deliveryOtp(so.id) : null,
        canCancel: customerCanCancel(so.status),
        timeline: history.rows
          .filter((h) => h.seller_order_id === so.id)
          .map((h) => ({
            status: h.to_status,
            label: CUSTOMER_STATUS_LABEL[h.to_status],
            at: new Date(h.created_at).toISOString(),
            note: h.note,
          })),
        rejectReason: so.reject_reason,
        cancelReason: so.cancel_reason,
        canRequestCancel: customerCanRequestCancel(so.status) && so.cancel_request_status === null,
        cancelRequest: so.cancel_request_status
          ? {
              status: so.cancel_request_status,
              reason: so.cancel_request_reason,
              requestedAt: so.cancel_requested_at
                ? new Date(so.cancel_requested_at).toISOString()
                : null,
            }
          : null,
        promisedBy: so.promised_by ? new Date(so.promised_by).toISOString() : null,
        courier: so.courier_name && so.awb ? { name: so.courier_name, trackingNo: so.awb } : null,
        // Only while the rider is on the way (the customer may call them); never after the delivery is closed.
        rider: riderFor(so),
        returnOffer: returnsBySo.get(so.id)?.offer ?? null,
        return: returnsBySo.get(so.id)?.info ?? null,
      };
    }),
  };
});

const RIDER_VISIBLE = new Set<OrderStatus>(["out_for_delivery", "delivery_failed"]);
function riderFor(so: {
  status: OrderStatus;
  rider_name: string | null;
  rider_phone: string | null;
}) {
  if (!RIDER_VISIBLE.has(so.status) || !so.rider_name) return null;
  return { name: so.rider_name.split(/\s+/)[0] ?? so.rider_name, phone: so.rider_phone };
}

const cancel = os.orders.cancel.use(requireUser).handler(async ({ input, context }) => {
  const { db, user } = context;
  const own = await db.execute<{ id: string }>(sql`
    select so.id from seller_orders so join orders o on o.id = so.order_id where so.id = ${input.sellerOrderId} and o.user_id = ${user.id}`);
  if (!own.rows[0]) throw notFound("Order");
  try {
    await db.transaction((tx) =>
      transitionSellerOrder(tx, {
        sellerOrderId: input.sellerOrderId,
        to: "cancelled",
        actor: "customer",
        actorId: user.id,
        note: input.reason,
      }),
    );
  } catch (e) {
    if (e instanceof IllegalTransitionError)
      throw new ORPCError("CONFLICT", {
        message: customerCanRequestCancel(e.from)
          ? "The shop has already packed this order. You can ask the shop to cancel it instead."
          : "This order can't be cancelled any more. You can refuse it at the door or request a return.",
      });
    throw e;
  }
  return { ok: true as const };
});

const requestCancel = os.orders.requestCancel
  .use(requireUser)
  .handler(async ({ input, context }) => {
    await requestCancelFor(context.db, {
      sellerOrderId: input.sellerOrderId,
      userId: context.user.id,
      reason: input.reason,
    });
    return { ok: true as const };
  });

/** Public tracking link: status, shop name and deadline only. No name, phone, address or items. */
const track = os.orders.track.handler(async ({ input, context }) => {
  const { db } = context;
  const o = await db.execute<{
    id: string;
    order_no: string;
    placed_at: Date;
    locality: string | null;
  }>(sql`
    select o.id, o.order_no, o.placed_at, o.address->>'locality' as locality from orders o
    where o.track_token = ${trackTokenHash(input.token)} and ${trackLinkLive("o")}`);
  const order = o.rows[0];
  if (!order) throw notFound("Order");
  const parts = await db.execute<{
    sub_order_no: string;
    status: OrderStatus;
    store_name: string;
    item_count: number;
    promised_by: Date | null;
    updated_at: Date;
    cancel_request_status: "pending" | "approved" | "rejected" | null;
    courier_name: string | null;
    awb: string | null;
  }>(sql`
    select so.sub_order_no, so.status, st.name as store_name, so.promised_by, so.updated_at, so.cancel_request_status,
      (select coalesce(sum(qty), 0)::int from order_items where seller_order_id = so.id) as item_count, sh.courier_name, sh.awb
    from seller_orders so join stores st on st.id = so.store_id
    left join lateral (select courier_name, awb from shipments where seller_order_id = so.id and kind = 'forward' and carrier = 'courier' order by created_at desc limit 1) sh on true
    where so.order_id = ${order.id} order by so.sub_order_no`);
  return {
    orderNo: order.order_no,
    placedAt: new Date(order.placed_at).toISOString(),
    locality: order.locality ?? "",
    parts: parts.rows.map((p) => ({
      subOrderNo: p.sub_order_no,
      storeName: p.store_name,
      status: p.status,
      statusLabel: CUSTOMER_STATUS_LABEL[p.status],
      step: timelineStep(p.status),
      itemCount: p.item_count,
      promisedBy: p.promised_by ? new Date(p.promised_by).toISOString() : null,
      courier: p.courier_name && p.awb ? { name: p.courier_name, trackingNo: p.awb } : null,
      cancelRequest: p.cancel_request_status,
      updatedAt: new Date(p.updated_at).toISOString(),
    })),
  };
});

/** "Pay online instead" for a cash-on-delivery order: a hosted link from the payment provider. */
const payOnlineLink = os.orders.payOnlineLink
  .use(requireUser)
  .handler(async ({ input, context }) => {
    const r = await paymentLinkForOrder(context.db, {
      orderId: input.id,
      userId: context.user.id,
      returnUrl: `${env.WEB_URL}/orders/${input.id}?payment=link`,
    });
    if ("error" in r) throw conflict(r.error);
    return r;
  });

export const ordersRouter = {
  list,
  get,
  cancel,
  requestCancel,
  requestReturn,
  track,
  payOnlineLink,
};
