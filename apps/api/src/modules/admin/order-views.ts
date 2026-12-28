/**
 * The admin's order list and order page (phase2plan.md 4.4). The list filters by status, payment, shop, locality or
 * pincode, date, returns, disputes and deadlines; the page shows one customer order with a part per shop (own store
 * included), each with its own status, items (prices and commission as snapshotted at checkout), money, shipments,
 * rider, delivery-code state (never the code), proof photo, refunds with Cashfree ids, timeline and admin history.
 * Personal data is masked; staff reveal it with admin.reveal, which is logged.
 */
import { sql } from "drizzle-orm";
import { allowedTransitions, canTransition, STATUS_LABEL, type OrderStatus } from "@toumun/domain";
import type { AdminAuditEntry } from "@toumun/contracts";
import type { AddressSnapshot } from "@toumun/db/schema";
import { maskPhone, maskTail } from "../../lib/pii";
import { notFound, os, requireStaff } from "../../orpc";
import { iso, isoOrNull, num } from "./audit";
import { canAssignRider } from "./ops";
import { syncRejectedRefundApprovals } from "./refunds";

const OPEN = ["confirmed", "accepted", "packed", "ready_for_pickup", "out_for_delivery"] as const;
const OPEN_SQL = sql.raw(`(${OPEN.map((s) => `'${s}'`).join(",")})`);
const PAID_STATES: OrderStatus[] = [
  "confirmed",
  "accepted",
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
  "cancelled",
  "rejected",
  "refunded",
];

/** A deadline that has passed on an open part (accept, pack, or the 1-hour promise). */
const LATE = sql`(
  (so.status = 'confirmed' and so.accept_by < now())
  or (so.status = 'accepted' and so.pack_by < now())
  or (so.promised_by < now() and so.status in ${OPEN_SQL}))`;
/** One falls due within 10 minutes. */
const DUE = sql`(
  (so.status = 'confirmed' and so.accept_by < now() + interval '10 minutes')
  or (so.status = 'accepted' and so.pack_by < now() + interval '10 minutes')
  or (so.promised_by < now() + interval '10 minutes' and so.status in ${OPEN_SQL}))`;

/** "Flat 2, Lamka Road, …" → "••••Road, New Lamka, Churachandpur 795128": enough to sort orders, nothing to visit. */
const maskedAddress = (a: AddressSnapshot) =>
  [a.line1 ? maskTail(a.line1) : null, a.locality, `${a.city} ${a.pincode}`].filter(Boolean).join(", ");

export const orders = os.admin.orders.use(requireStaff("orders.view")).handler(async ({ input, context }) => {
  const { db } = context;
  const like = input.q ? `%${input.q}%` : null;
  const digits = input.q?.replace(/\D/g, "") ?? "";
  const phoneLike = digits.length >= 4 ? `%${digits}%` : null;
  const where = sql`
    (${like}::text is null or o.order_no ilike ${like} or o.address->>'name' ilike ${like}
      or (${phoneLike}::text is not null and o.address->>'phone' like ${phoneLike})
      or exists (select 1 from seller_orders s2 where s2.order_id = o.id and s2.sub_order_no ilike ${like}))
    and (${input.status ?? null}::text is null or exists (select 1 from seller_orders s3 where s3.order_id = o.id and s3.status = ${input.status ?? null}))
    and (${input.storeId ?? null}::uuid is null or exists (select 1 from seller_orders s4 where s4.order_id = o.id and s4.store_id = ${input.storeId ?? null}))
    and (${input.payment ?? null}::text is null or o.payment_method = ${input.payment ?? null})
    and (${input.from ?? null}::date is null or (o.placed_at at time zone 'Asia/Kolkata')::date >= ${input.from ?? null}::date)
    and (${input.to ?? null}::date is null or (o.placed_at at time zone 'Asia/Kolkata')::date <= ${input.to ?? null}::date)
    and (${input.cancelRequests ?? false}::boolean = false or exists (select 1 from seller_orders s5 where s5.order_id = o.id and s5.cancel_request_status = 'pending'))
    and (${input.locality ?? null}::text is null or o.address->>'locality' ilike ${input.locality ?? null})
    and (${input.pincode ?? null}::text is null or o.address->>'pincode' = ${input.pincode ?? null})
    and (${input.hasReturn ?? false}::boolean = false or exists (select 1 from returns rt join seller_orders s6 on s6.id = rt.seller_order_id where s6.order_id = o.id))
    and (${input.hasDispute ?? false}::boolean = false or exists (select 1 from support_tickets t join seller_orders s7 on s7.id = t.seller_order_id where s7.order_id = o.id and t.kind = 'dispute'))
    and (${input.sla ?? null}::text is null
      or (${input.sla ?? null} = 'late' and exists (select 1 from seller_orders so where so.order_id = o.id and ${LATE}))
      or (${input.sla ?? null} = 'due' and exists (select 1 from seller_orders so where so.order_id = o.id and ${DUE})))`;
  const dir = input.dir === "asc" ? sql`asc` : sql`desc`;
  const orderBy = input.sort === "total" ? sql`o.total_paise ${dir}, o.placed_at desc` : sql`o.placed_at ${dir}`;
  const r = await db.execute<{
    id: string;
    order_no: string;
    placed_at: Date;
    address: AddressSnapshot;
    payment_method: "online" | "cod";
    payment_status: string;
    total_paise: string;
    item_count: number;
    shops: { name: string; status: OrderStatus }[];
    pending_cancel: number;
    promised_by: Date | null;
    late: boolean;
    due: boolean;
    has_return: boolean;
    has_dispute: boolean;
  }>(sql`
    select o.id, o.order_no, o.placed_at, o.address, o.payment_method, o.payment_status, o.total_paise,
      (select coalesce(sum(oi.qty), 0)::int from order_items oi join seller_orders so on so.id = oi.seller_order_id where so.order_id = o.id) as item_count,
      (select json_agg(json_build_object('name', st.name, 'status', so.status) order by so.sub_order_no) from seller_orders so join stores st on st.id = so.store_id where so.order_id = o.id) as shops,
      (select count(*)::int from seller_orders so where so.order_id = o.id and so.cancel_request_status = 'pending') as pending_cancel,
      (select min(so.promised_by) from seller_orders so where so.order_id = o.id and so.status in ${OPEN_SQL}) as promised_by,
      exists (select 1 from seller_orders so where so.order_id = o.id and ${LATE}) as late,
      exists (select 1 from seller_orders so where so.order_id = o.id and ${DUE}) as due,
      exists (select 1 from returns rt join seller_orders so on so.id = rt.seller_order_id where so.order_id = o.id) as has_return,
      exists (select 1 from support_tickets t join seller_orders so on so.id = t.seller_order_id where so.order_id = o.id and t.kind = 'dispute') as has_dispute
    from orders o where ${where}
    order by ${orderBy} limit ${input.pageSize} offset ${(input.page - 1) * input.pageSize}`);
  const [total, stores, localities] = await Promise.all([
    db.execute<{ n: number }>(sql`select count(*)::int as n from orders o where ${where}`),
    db.execute<{ id: string; name: string }>(sql`select id, name from stores where deleted_at is null order by name`),
    db.execute<{ l: string }>(sql`
      select distinct o.address->>'locality' as l from orders o where o.placed_at > now() - interval '180 days' and o.address->>'locality' <> '' order by 1 limit 200`),
  ]);
  return {
    items: r.rows.map((o) => ({
      id: o.id,
      orderNo: o.order_no,
      placedAt: iso(o.placed_at),
      customerName: o.address.name,
      customerPhone: maskPhone(o.address.phone),
      locality: o.address.locality,
      pincode: o.address.pincode ?? "",
      paymentMethod: o.payment_method,
      paymentStatus: o.payment_status as "pending",
      totalPaise: num(o.total_paise),
      itemCount: o.item_count,
      shops: o.shops ?? [],
      pendingCancelRequests: o.pending_cancel,
      promisedBy: isoOrNull(o.promised_by),
      sla: o.late ? ("late" as const) : o.due ? ("due" as const) : null,
      hasReturn: o.has_return,
      hasDispute: o.has_dispute,
    })),
    total: total.rows[0]!.n,
    page: input.page,
    pageSize: input.pageSize,
    stores: stores.rows,
    localities: localities.rows.map((x) => x.l),
  };
});

type SellerOrderDb = {
  id: string;
  sub_order_no: string;
  status: OrderStatus;
  store_id: string;
  store_name: string;
  store_phone: string;
  seller_id: string;
  subtotal_paise: string;
  delivery_fee_paise: string;
  total_paise: string;
  commission_paise: string;
  taxes: string;
  payment_fee_paise: string;
  gst_on_payment_fee_paise: string;
  payment_fee_bps: number;
  payable_paise: string;
  promised_by: Date | null;
  accept_by: Date | null;
  pack_by: Date | null;
  delivered_at: Date | null;
  reject_reason: string | null;
  cancel_reason: string | null;
  cancel_request_status: "pending" | "approved" | "rejected" | null;
  cancel_request_reason: string | null;
  cancel_requested_at: Date | null;
  courier_name: string | null;
  awb: string | null;
  rider_id: string | null;
  rider_name: string | null;
  rider_phone: string | null;
  carrier: string | null;
  delivered_by: string | null;
  return_id: string | null;
  return_status: string | null;
  items: {
    id: string;
    title: string;
    variantLabel: string | null;
    sku: string;
    qty: number;
    unitPricePaise: string;
    unitMrpPaise: string;
    lineTotalPaise: string;
    discountPaise: string;
    commissionPaise: string;
    gstRateBps: number;
    imageKey: string | null;
    condition: "like_new" | "good" | "fair" | "for_parts" | null;
  }[];
  shipments: {
    id: string;
    kind: "forward" | "return";
    carrier: "platform_rider" | "seller" | "courier";
    courierName: string | null;
    trackingNo: string | null;
    pattern: string | null;
    riderName: string | null;
    attempts: number;
    failedReason: string | null;
    pickedAt: string | null;
    deliveredAt: string | null;
    proofPhotoId: string | null;
  }[];
  timeline: { from: string | null; to: string; actor: string; note: string | null; at: string }[];
  refunds: {
    id: string;
    amountPaise: string;
    status: string;
    reason: string;
    createdAt: string;
    providerRefundId: string | null;
    initiatedBy: string | null;
    decidedBy: string | null;
    approvalId: string | null;
  }[];
};

/** "https://…/track?awb={awb}" + "EK123" → the tracking page (the number is URL-encoded). */
export const trackingUrl = (pattern: string | null, awb: string | null) =>
  !pattern || !awb ? null : pattern.includes("{awb}") ? pattern.replaceAll("{awb}", encodeURIComponent(awb)) : pattern;

export const order = os.admin.order.use(requireStaff("orders.view")).handler(async ({ input, context }) => {
  const { db } = context;
  await syncRejectedRefundApprovals(db);
  const r = await db.execute<{
    id: string;
    order_no: string;
    placed_at: Date;
    payment_method: "online" | "cod";
    payment_status: string;
    coupon_code: string | null;
    address: AddressSnapshot;
    subtotal_paise: string;
    discount_paise: string;
    delivery_fee_paise: string;
    cod_fee_paise: string;
    tax_paise: string;
    total_paise: string;
    user_id: string;
    user_name: string;
    user_phone: string | null;
    order_count: number;
    otp_on: boolean;
  }>(sql`
    select o.*, u.name as user_name, u.phone_number as user_phone, (select count(*)::int from orders o2 where o2.user_id = o.user_id) as order_count,
      coalesce((select (value->>'deliveryOtp')::boolean from settings where key = 'orders'), true) as otp_on
    from orders o join users u on u.id = o.user_id where o.id = ${input.id}`);
  const o = r.rows[0];
  if (!o) throw notFound("Order");
  const pays = await db.execute<{
    id: string;
    provider: string;
    method: string | null;
    amount_paise: string;
    status: string;
    created_at: Date;
    provider_order_id: string;
    provider_payment_id: string | null;
    failure_reason: string | null;
  }>(sql`
    select id, provider, method, amount_paise, status, created_at, provider_order_id, provider_payment_id, failure_reason
    from payments where order_id = ${o.id} order by created_at`);
  const sos = await db.execute<SellerOrderDb>(sql`
    select so.id, so.sub_order_no, so.status, so.store_id, st.name as store_name, st.phone as store_phone, so.seller_id,
      so.subtotal_paise, so.delivery_fee_paise, so.total_paise, so.commission_paise, so.payable_paise, so.promised_by, so.delivered_at, so.reject_reason, so.cancel_reason,
      (so.gst_on_commission_paise + so.tcs_paise + so.tds_paise) as taxes, so.payment_fee_paise, so.gst_on_payment_fee_paise, so.payment_fee_bps,
      so.accept_by, so.pack_by, so.cancel_request_status, so.cancel_request_reason, so.cancel_requested_at, sh.courier_name, sh.awb,
      ru.id as rider_id, ru.name as rider_name, ru.phone_number as rider_phone, sh.carrier,
      (select case when actor_type = 'admin' and note like 'Marked delivered by NEIKart%' then 'staff' else actor_type end from order_status_history where seller_order_id = so.id and to_status = 'delivered' order by created_at desc limit 1) as delivered_by,
      rt.id as return_id, rt.status as return_status,
      coalesce((select json_agg(json_build_object('id', oi.id, 'title', oi.title_snapshot, 'variantLabel', oi.variant_label, 'sku', oi.sku, 'qty', oi.qty,
        'unitPricePaise', oi.unit_price_paise, 'unitMrpPaise', oi.unit_mrp_paise, 'lineTotalPaise', oi.line_total_paise, 'discountPaise', oi.discount_paise,
        'commissionPaise', oi.commission_paise, 'gstRateBps', oi.gst_rate_bps, 'imageKey', oi.image_key,
        'condition', (select p.condition from products p where p.id = oi.product_id)) order by oi.id) from order_items oi where oi.seller_order_id = so.id), '[]') as items,
      coalesce((select json_agg(json_build_object('id', s.id, 'kind', s.kind, 'carrier', s.carrier, 'courierName', coalesce(c.name, s.courier_name),
        'trackingNo', s.awb, 'pattern', c.tracking_url_pattern, 'riderName', nullif(u2.name, ''), 'attempts', s.attempts, 'failedReason', s.failed_reason,
        'pickedAt', s.picked_at, 'deliveredAt', s.delivered_at, 'proofPhotoId', s.proof_media_id) order by s.created_at)
        from shipments s left join couriers c on c.id = s.courier_id left join users u2 on u2.id = s.rider_user_id where s.seller_order_id = so.id), '[]') as shipments,
      coalesce((select json_agg(json_build_object('from', h.from_status, 'to', h.to_status, 'actor', h.actor_type, 'note', h.note, 'at', h.created_at) order by h.created_at)
        from order_status_history h where h.seller_order_id = so.id), '[]') as timeline,
      coalesce((select json_agg(json_build_object('id', rf.id, 'amountPaise', rf.amount_paise, 'status', rf.status, 'reason', rf.reason, 'createdAt', rf.created_at,
        'providerRefundId', rf.provider_refund_id, 'initiatedBy', iu.name, 'decidedBy', du.name,
        'approvalId', (select ar.id from approval_requests ar where ar.entity_type = 'refund' and ar.entity_id = rf.id::text order by ar.requested_at desc limit 1)) order by rf.created_at)
        from refunds rf left join users iu on iu.id = rf.initiated_by left join users du on du.id = rf.decided_by where rf.seller_order_id = so.id), '[]') as refunds
    from seller_orders so join stores st on st.id = so.store_id
    left join lateral (select sh.rider_user_id, sh.carrier, sh.courier_name, sh.awb from shipments sh where sh.seller_order_id = so.id and sh.kind = 'forward' order by sh.created_at desc limit 1) sh on true
    left join users ru on ru.id = sh.rider_user_id
    left join returns rt on rt.seller_order_id = so.id
    where so.order_id = ${o.id} order by so.sub_order_no`);
  const soIds = sos.rows.map((s) => s.id);
  const [tickets, hist] = await Promise.all([
    db.execute<{ id: string; ticket_no: string; kind: string; status: string }>(sql`
      select t.id, t.ticket_no, t.kind, t.status from support_tickets t join seller_orders so on so.id = t.seller_order_id
      where so.order_id = ${o.id} order by t.created_at desc`),
    db.execute<{ id: string; action: string; actor_name: string | null; reason: string | null; created_at: Date }>(sql`
      select a.id, a.action, u.name as actor_name, a.reason, a.created_at from audit_logs a left join users u on u.id = a.actor_id
      where (a.entity_type = 'order' and a.entity_id = ${o.id}::text)
        or (a.entity_type = 'seller_order' and a.entity_id = any(${`{${soIds.join(",")}}`}::text[]))
        or (a.entity_type = 'refund' and a.entity_id in (select rf.id::text from refunds rf join seller_orders so on so.id = rf.seller_order_id where so.order_id = ${o.id}))
      order by a.created_at desc limit 60`),
  ]);
  const a = o.address;
  const label = (s: string) => STATUS_LABEL[s as OrderStatus] ?? s;
  const history: AdminAuditEntry[] = hist.rows.map((h) => ({
    id: h.id,
    action: h.action,
    actorName: h.actor_name,
    reason: h.reason,
    createdAt: iso(h.created_at),
  }));
  return {
    id: o.id,
    orderNo: o.order_no,
    placedAt: iso(o.placed_at),
    paymentMethod: o.payment_method,
    paymentStatus: o.payment_status as "pending",
    couponCode: o.coupon_code,
    // Masked: staff reveal the full number or address with admin.reveal (logged).
    customer: { id: o.user_id, name: o.user_name, phone: maskPhone(o.user_phone), orderCount: o.order_count },
    address: {
      name: a.name,
      phone: maskPhone(a.phone) ?? "",
      text: maskedAddress(a),
      landmark: null,
    },
    money: {
      subtotalPaise: num(o.subtotal_paise),
      discountPaise: num(o.discount_paise),
      deliveryFeePaise: num(o.delivery_fee_paise),
      codFeePaise: num(o.cod_fee_paise),
      taxPaise: num(o.tax_paise),
      totalPaise: num(o.total_paise),
    },
    payments: pays.rows.map((p) => ({
      id: p.id,
      provider: p.provider,
      method: p.method,
      amountPaise: num(p.amount_paise),
      status: p.status,
      createdAt: iso(p.created_at),
      providerOrderId: p.provider_order_id,
      providerPaymentId: p.provider_payment_id,
      failureReason: p.failure_reason,
    })),
    sellerOrders: sos.rows.map((so) => {
      const forward = so.shipments.filter((s) => s.kind === "forward").at(-1);
      const platform = (forward?.carrier ?? so.carrier ?? "platform_rider") === "platform_rider";
      const deliveryCode: "not_needed" | "waiting" | "sent" | "checked" | "skipped_by_staff" =
        !o.otp_on || !platform
          ? "not_needed"
          : so.delivered_at
            ? so.delivered_by === "staff"
              ? "skipped_by_staff"
              : "checked"
            : so.status === "out_for_delivery" || so.status === "delivery_failed"
              ? "sent"
              : ["cancelled", "rejected", "payment_pending"].includes(so.status)
                ? "not_needed"
                : "waiting";
      const refunded = so.refunds
        .filter((x) => x.status !== "rejected" && x.status !== "failed")
        .reduce((n, x) => n + num(x.amountPaise), 0);
      const paidOnline = o.payment_method === "online" && pays.rows.some((p) => ["captured", "refunded", "partially_refunded"].includes(p.status));
      const paid = paidOnline || (o.payment_method === "cod" && Boolean(so.delivered_at)) ? num(so.total_paise) : 0;
      return {
        id: so.id,
        subOrderNo: so.sub_order_no,
        status: so.status,
        statusLabel: label(so.status),
        store: { id: so.store_id, name: so.store_name, phone: so.store_phone, sellerId: so.seller_id },
        items: so.items.map((i) => ({
          id: i.id,
          title: i.title,
          variantLabel: i.variantLabel,
          sku: i.sku,
          qty: i.qty,
          unitPricePaise: num(i.unitPricePaise),
          lineTotalPaise: num(i.lineTotalPaise),
          imageKey: i.imageKey,
          condition: i.condition,
          unitMrpPaise: num(i.unitMrpPaise),
          gstRateBps: i.gstRateBps,
          discountPaise: num(i.discountPaise),
          commissionPaise: num(i.commissionPaise),
        })),
        shipments: so.shipments.map((s) => ({
          id: s.id,
          kind: s.kind,
          carrier: s.carrier,
          courierName: s.courierName,
          trackingNo: s.trackingNo,
          trackingUrl: trackingUrl(s.pattern, s.trackingNo),
          riderName: s.riderName,
          attempts: s.attempts,
          failedReason: s.failedReason,
          pickedAt: isoOrNull(s.pickedAt),
          deliveredAt: isoOrNull(s.deliveredAt),
          proofPhotoId: s.proofPhotoId,
        })),
        deliveryCode,
        returnInfo: so.return_id ? { id: so.return_id, status: so.return_status ?? "" } : null,
        canMarkDelivered: so.status === "out_for_delivery",
        canRefund: paid - refunded > 0 && PAID_STATES.includes(so.status),
        canCancel: canTransition(so.status, "cancelled", "admin"),
        subtotalPaise: num(so.subtotal_paise),
        deliveryFeePaise: num(so.delivery_fee_paise),
        totalPaise: num(so.total_paise),
        commissionPaise: num(so.commission_paise),
        taxesPaise: num(so.taxes),
        paymentFeePaise: num(so.payment_fee_paise),
        gstOnPaymentFeePaise: num(so.gst_on_payment_fee_paise),
        paymentFeeBps: num(so.payment_fee_paise) > 0 ? so.payment_fee_bps : 0,
        payablePaise: num(so.payable_paise),
        // Riders are NEIKart's own delivery staff: their number is shown for calling them.
        rider: so.rider_id ? { id: so.rider_id, name: so.rider_name || "Rider", phone: so.rider_phone } : null,
        canAssignRider: canAssignRider(so.status, so.carrier),
        promisedBy: isoOrNull(so.promised_by),
        acceptBy: isoOrNull(so.accept_by),
        packBy: isoOrNull(so.pack_by),
        deliveredAt: isoOrNull(so.delivered_at),
        rejectReason: so.reject_reason,
        cancelReason: so.cancel_reason,
        cancelRequest: so.cancel_request_status
          ? { status: so.cancel_request_status, reason: so.cancel_request_reason, requestedAt: isoOrNull(so.cancel_requested_at) }
          : null,
        courier: so.courier_name && so.awb ? { name: so.courier_name, trackingNo: so.awb } : null,
        // The state machine's admin moves. "Cancelled" stays listed (admin.orderTransition sends it through the same
        // path as orderActions.cancel: reason, refunds above the limit held); "delivered" needs evidence, so it only
        // goes through orderActions.markDelivered. Overruling a rejected return has its own action on the Returns page.
        transitions: allowedTransitions(so.status, "admin")
          .filter((to) => to !== "delivered")
          .filter((to) => !(so.status === "return_rejected" && to === "return_approved"))
          .map((to) => ({ to, label: label(to) })),
        timeline: so.timeline.map((t) => ({ from: t.from, to: t.to, label: label(t.to), actor: t.actor, note: t.note, at: iso(t.at) })),
        refunds: so.refunds.map((x) => ({
          id: x.id,
          amountPaise: num(x.amountPaise),
          status: x.status,
          reason: x.reason,
          createdAt: iso(x.createdAt),
          providerRefundId: x.providerRefundId,
          initiatedBy: x.initiatedBy,
          decidedBy: x.decidedBy,
          approvalId: x.approvalId,
        })),
      };
    }),
    tickets: tickets.rows.map((t) => ({ id: t.id, ticketNo: t.ticket_no, kind: t.kind, status: t.status })),
    history,
  };
});
