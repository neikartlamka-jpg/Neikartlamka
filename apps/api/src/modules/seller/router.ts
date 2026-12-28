import { sql } from "drizzle-orm";
import { ORPCError } from "@orpc/server";
import {
  allowedTransitions,
  IllegalTransitionError,
  sellerCanChatCustomer,
  STATUS_LABEL,
  type OrderStatus,
} from "@toumun/domain";
import { ROLE_PERMISSIONS, sellerCan as roleCan, type SellerAction, type SellerOrderRow } from "@toumun/contracts";
import type { Db } from "../../db";
import { badRequest, notFound, os, requireSeller, sellerCan } from "../../orpc";
import { transitionSellerOrder } from "../orders/service";
import { decideCancelRequest } from "../orders/cancel-request";
import { sellerReturnsRouter } from "../orders/returns";
import { earningsRouter, sellerMoney } from "./earnings";
import { productEditRouter } from "./product-edit";
import { visibilityRouter } from "./visibility";
import { sellerDisputesRouter } from "./disputes";

const ACTION_TO: Record<SellerAction, OrderStatus> = {
  accept: "accepted",
  reject: "rejected",
  pack: "packed",
  ready: "ready_for_pickup",
  cancel: "cancelled",
};
const TO_ACTION = Object.fromEntries(Object.entries(ACTION_TO).map(([a, s]) => [s, a])) as Partial<
  Record<OrderStatus, SellerAction>
>;

const TAB_STATUSES: Record<string, OrderStatus[]> = {
  new: ["confirmed"],
  preparing: ["accepted", "packed"],
  ready: ["ready_for_pickup", "out_for_delivery", "delivery_failed"],
  history: [
    "delivered",
    "cancelled",
    "rejected",
    "rto_initiated",
    "rto_delivered",
    "return_requested",
    "return_approved",
    "return_rejected",
    "return_picked",
    "return_received",
    "refunded",
  ],
};

type OrderRowDb = {
  id: string;
  sub_order_no: string;
  status: OrderStatus;
  created_at: Date;
  accept_by: Date | null;
  payment_method: "online" | "cod";
  total_paise: string;
  payable_paise: string;
  cod_amount_paise: string;
  customer_name: string;
  locality: string;
  customer_phone: string | null;
  delivered_at: Date | null;
  reject_reason: string | null;
  cancel_reason: string | null;
  pack_by: Date | null;
  promised_by: Date | null;
  cancel_request_status: "pending" | "approved" | "rejected" | null;
  cancel_request_reason: string | null;
  cancel_requested_at: Date | null;
  courier_name: string | null;
  awb: string | null;
  items: {
    title: string;
    variantLabel: string | null;
    sku: string;
    qty: number;
    imageKey: string | null;
    condition: "like_new" | "good" | "fair" | "for_parts" | null;
  }[];
};

/** The shop can record courier details from acceptance until the parcel is out. */
const COURIER_STATUSES = new Set<OrderStatus>(["accepted", "packed", "ready_for_pickup", "out_for_delivery"]);

async function loadOrders(
  db: Db,
  storeId: string,
  where: ReturnType<typeof sql>,
  limit = 100,
): Promise<SellerOrderRow[]> {
  const r = await db.execute<OrderRowDb>(sql`
    select so.id, so.sub_order_no, so.status, so.created_at, so.accept_by, o.payment_method, so.total_paise, so.payable_paise, so.cod_amount_paise,
      o.address->>'name' as customer_name, o.address->>'locality' as locality, o.address->>'phone' as customer_phone, so.delivered_at, so.reject_reason, so.cancel_reason,
      so.pack_by, so.promised_by, so.cancel_request_status, so.cancel_request_reason, so.cancel_requested_at, sh.courier_name, sh.awb,
      coalesce((select json_agg(json_build_object('title', oi.title_snapshot, 'variantLabel', oi.variant_label, 'sku', oi.sku, 'qty', oi.qty, 'imageKey', oi.image_key,
          'condition', (select p.condition from products p where p.id = oi.product_id)) order by oi.id)
        from order_items oi where oi.seller_order_id = so.id), '[]') as items
    from seller_orders so join orders o on o.id = so.order_id
    left join lateral (select courier_name, awb from shipments where seller_order_id = so.id and kind = 'forward' and carrier = 'courier' order by created_at desc limit 1) sh on true
    where so.store_id = ${storeId} and ${where}
    order by so.created_at desc limit ${limit}`);
  return r.rows.map((o) => ({
    id: o.id,
    subOrderNo: o.sub_order_no,
    status: o.status,
    statusLabel: STATUS_LABEL[o.status],
    placedAt: new Date(o.created_at).toISOString(),
    acceptBy: o.accept_by ? new Date(o.accept_by).toISOString() : null,
    paymentMethod: o.payment_method,
    totalPaise: Number(o.total_paise),
    payablePaise: Number(o.payable_paise),
    codAmountPaise: Number(o.cod_amount_paise),
    customerName: o.customer_name.split(" ")[0] ?? "",
    locality: o.locality,
    // While the order is active and for 7 days after delivery (phase1plan.md 9.8); never for cancelled orders.
    customerPhone: sellerCanChatCustomer({
      status: o.status,
      deliveredAt: o.delivered_at ? new Date(o.delivered_at) : null,
    })
      ? o.customer_phone
      : null,
    items: o.items,
    actions: allowedTransitions(o.status, "seller")
      .map((s) => TO_ACTION[s])
      .filter((a): a is SellerAction => Boolean(a)),
    rejectReason: o.reject_reason,
    cancelReason: o.cancel_reason,
    packBy: o.pack_by ? new Date(o.pack_by).toISOString() : null,
    promisedBy: o.promised_by ? new Date(o.promised_by).toISOString() : null,
    cancelRequest: o.cancel_request_status
      ? {
          status: o.cancel_request_status,
          reason: o.cancel_request_reason,
          requestedAt: o.cancel_requested_at ? new Date(o.cancel_requested_at).toISOString() : null,
        }
      : null,
    courier: o.courier_name && o.awb ? { name: o.courier_name, trackingNo: o.awb } : null,
    canSetCourier: COURIER_STATUSES.has(o.status),
  }));
}

const home = os.seller.home.use(requireSeller).handler(async ({ context }) => {
  const { db, sellerId, storeId } = context;
  const r = await db.execute<{
    display_name: string;
    seller_status: string;
    name: string;
    slug: string;
    is_open: boolean;
    prep_minutes: number;
    phone: string;
    n_new: number;
    n_prep: number;
    n_ready: number;
    n_out: number;
    today_orders: number;
    today_sales: string;
    low_stock: number;
  }>(sql`
    select se.display_name, se.status as seller_status, st.name, st.slug, st.is_open, st.prep_minutes, st.phone,
      count(so.id) filter (where so.status = 'confirmed')::int as n_new,
      count(so.id) filter (where so.status in ('accepted','packed'))::int as n_prep,
      count(so.id) filter (where so.status = 'ready_for_pickup')::int as n_ready,
      count(so.id) filter (where so.status in ('out_for_delivery','delivery_failed'))::int as n_out,
      count(so.id) filter (where so.created_at >= date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata'
        and so.status not in ('payment_pending','cancelled','rejected'))::int as today_orders,
      coalesce(sum(so.subtotal_paise) filter (where so.created_at >= date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata'
        and so.status not in ('payment_pending','cancelled','rejected')), 0) as today_sales,
      (select count(*)::int from products p join product_variants v on v.product_id = p.id join inventory i on i.variant_id = v.id
        where p.store_id = st.id and p.status = 'active' and v.is_active and i.on_hand - i.reserved <= i.low_stock_at) as low_stock
    from sellers se join stores st on st.id = ${storeId}
    left join seller_orders so on so.store_id = st.id
    where se.id = ${sellerId}
    group by se.id, st.id`);
  const x = r.rows[0]!;
  const t = (
    await db.execute<{
      sales: string;
      pending: number;
      listed: number;
      available: number;
      paid: string;
    }>(sql`
      select
        (select coalesce(sum(subtotal_paise - discount_paise), 0) from seller_orders where store_id = ${storeId}
          and status not in ('payment_pending','cancelled','rejected','refunded','rto_delivered')) as sales,
        (select count(*)::int from seller_orders where store_id = ${storeId}
          and status in ('confirmed','accepted','packed','ready_for_pickup','out_for_delivery')) as pending,
        (select count(*)::int from products where store_id = ${storeId} and status = 'active' and deleted_at is null) as listed,
        (select coalesce(sum(greatest(i.on_hand - i.reserved, 0)), 0)::int from products p join product_variants v on v.product_id = p.id
          join inventory i on i.variant_id = v.id where p.store_id = ${storeId} and p.status = 'active' and v.is_active) as available,
        (select coalesce(sum(net_paise), 0) from payouts where seller_id = ${sellerId} and status = 'paid') as paid`)
  ).rows[0]!;
  const money = await sellerMoney(db, sellerId);
  const best = await db.execute<{
    product_id: string;
    title: string;
    units: number;
    sales: string;
  }>(sql`
    select oi.product_id, max(oi.title_snapshot) as title, sum(oi.qty)::int as units, sum(oi.line_total_paise) as sales
    from order_items oi join seller_orders so on so.id = oi.seller_order_id
    where so.store_id = ${storeId} and so.created_at > now() - interval '30 days'
      and so.status not in ('payment_pending','cancelled','rejected','refunded','rto_delivered')
    group by oi.product_id order by units desc, sales desc limit 5`);
  const daily = await db.execute<{ date: string; orders: number; sales: string }>(sql`
    select to_char(d.day, 'YYYY-MM-DD') as date, count(so.id)::int as orders, coalesce(sum(so.subtotal_paise - so.discount_paise), 0) as sales
    from generate_series((now() at time zone 'Asia/Kolkata')::date - 27, (now() at time zone 'Asia/Kolkata')::date, interval '1 day') d(day)
    left join seller_orders so on so.store_id = ${storeId} and (so.created_at at time zone 'Asia/Kolkata')::date = d.day::date
      and so.status not in ('payment_pending','cancelled','rejected')
    group by d.day order by d.day`);
  // Staff see only the money their role allows: earnings and payouts for the owner, sales figures for managers too.
  const role = context.sellerRole;
  const earn = (paise: number) => (roleCan(role, "payouts") ? paise : 0);
  const sale = (paise: number) => (roleCan(role, "reports") ? paise : 0);
  const a = (
    await db.execute<{
      out: number;
      awaiting: number;
      rejected: number;
      unanswered: number;
      avg: string | null;
      n: number;
    }>(sql`
      select
        (select count(*)::int from products p join product_variants v on v.product_id = p.id join inventory i on i.variant_id = v.id
          where p.store_id = ${storeId} and p.status = 'active' and p.deleted_at is null and v.is_active and v.deleted_at is null and i.on_hand - i.reserved <= 0) as out,
        (select count(*)::int from products where store_id = ${storeId} and deleted_at is null and status = 'pending_review') as awaiting,
        (select count(*)::int from products where store_id = ${storeId} and deleted_at is null and status = 'rejected') as rejected,
        (select count(*)::int from reviews rv join products p on p.id = rv.product_id
          where p.store_id = ${storeId} and rv.status = 'published' and rv.seller_reply is null) as unanswered,
        (select avg(rv.rating)::numeric(3,2) from reviews rv join products p on p.id = rv.product_id where p.store_id = ${storeId} and rv.status = 'published') as avg,
        (select count(*)::int from reviews rv join products p on p.id = rv.product_id where p.store_id = ${storeId} and rv.status = 'published') as n`)
  ).rows[0]!;
  return {
    daily: daily.rows.map((d) => ({ date: d.date, orders: d.orders, salesPaise: sale(Number(d.sales)) })),
    attention: {
      outOfStock: a.out,
      awaitingApproval: a.awaiting,
      notApproved: a.rejected,
      unansweredReviews: a.unanswered,
    },
    rating: { average: a.avg ? Number(a.avg) : 0, count: a.n },
    totals: {
      salesPaise: sale(Number(t.sales)),
      pendingOrders: t.pending,
      productsListed: t.listed,
      availableUnits: t.available,
      earningsPaise: earn(money.earningsPaise),
      pendingPayoutPaise: earn(money.owedNowPaise),
      completedPayoutPaise: earn(Number(t.paid)),
    },
    bestSellers: best.rows.map((b) => ({
      productId: b.product_id,
      title: b.title,
      units: b.units,
      salesPaise: sale(Number(b.sales)),
    })),
    seller: { id: sellerId, displayName: x.display_name, status: x.seller_status },
    store: {
      id: storeId,
      name: x.name,
      slug: x.slug,
      isOpen: x.is_open,
      prepMinutes: x.prep_minutes,
      phone: x.phone,
    },
    counts: { new: x.n_new, preparing: x.n_prep, ready: x.n_ready, outForDelivery: x.n_out },
    today: { orders: x.today_orders, salesPaise: sale(Number(x.today_sales)) },
    lowStock: x.low_stock,
    balancePaise: earn(money.owedNowPaise),
    me: { role, permissions: [...ROLE_PERMISSIONS[role]], shopName: x.name },
  };
});

const setOpen = os.seller.setOpen.use(sellerCan("settings")).handler(async ({ input, context }) => {
  await context.db.execute(
    sql`update stores set is_open = ${input.isOpen}, updated_at = now() where id = ${context.storeId}`,
  );
  return { isOpen: input.isOpen };
});

const orders = os.seller.orders
  .use(sellerCan("orders"))
  .handler(({ input, context }) =>
    loadOrders(
      context.db,
      context.storeId,
      sql`so.status = any(${`{${TAB_STATUSES[input.tab]!.join(",")}}`}::text[])`,
      input.tab === "history" ? 50 : 100,
    ),
  );

const orderAction = os.seller.orderAction.use(sellerCan("orders")).handler(async ({ input, context }) => {
  const { db, storeId, user } = context;
  const own = await db.execute(
    sql`select 1 from seller_orders where id = ${input.id} and store_id = ${storeId}`,
  );
  if (!own.rows[0]) throw notFound("Order");
  if ((input.action === "reject" || input.action === "cancel") && !input.reason)
    throw badRequest("Choose a reason so the customer knows what happened.");
  try {
    await db.transaction((tx) =>
      transitionSellerOrder(tx, {
        sellerOrderId: input.id,
        to: ACTION_TO[input.action],
        actor: "seller",
        actorId: user.id,
        note: input.reason ?? null,
      }),
    );
  } catch (e) {
    if (e instanceof IllegalTransitionError)
      throw new ORPCError("CONFLICT", {
        message: "This order has moved on since you opened it. Refresh to see where it is now.",
      });
    throw e;
  }
  const [row] = await loadOrders(db, storeId, sql`so.id = ${input.id}`, 1);
  return row!;
});

/** Approve or reject the customer's request to cancel a packed order. Approving cancels and refunds a paid order. */
const cancelRequestDecision = os.seller.cancelRequestDecision
  .use(sellerCan("orders"))
  .handler(async ({ input, context }) => {
    const { db, storeId, user } = context;
    const own = await db.execute(sql`select 1 from seller_orders where id = ${input.id} and store_id = ${storeId}`);
    if (!own.rows[0]) throw notFound("Order");
    if (input.decision === "reject" && !input.note)
      throw badRequest("Tell the customer why the order can't be cancelled.");
    await decideCancelRequest(db, {
      sellerOrderId: input.id,
      decision: input.decision,
      note: input.note ?? null,
      actor: "seller",
      actorId: user.id,
    });
    const [row] = await loadOrders(db, storeId, sql`so.id = ${input.id}`, 1);
    return row!;
  });

/** Courier company and tracking number, for parcels the shop sends by courier instead of a NEIKart rider. */
const setCourier = os.seller.setCourier.use(sellerCan("orders")).handler(async ({ input, context }) => {
  const { db, storeId } = context;
  const r = await db.execute<{ status: OrderStatus }>(
    sql`select status from seller_orders where id = ${input.id} and store_id = ${storeId}`,
  );
  const so = r.rows[0];
  if (!so) throw notFound("Order");
  if (!COURIER_STATUSES.has(so.status))
    throw new ORPCError("CONFLICT", { message: "Courier details can be added once the order is accepted and until it's delivered." });
  const updated = await db.execute(sql`
    update shipments set carrier = 'courier', courier_name = ${input.courierName}, awb = ${input.trackingNo.toUpperCase()}, updated_at = now()
    where seller_order_id = ${input.id} and kind = 'forward' returning id`);
  if (!updated.rows[0])
    await db.execute(sql`
      insert into shipments (seller_order_id, carrier, courier_name, awb)
      values (${input.id}, 'courier', ${input.courierName}, ${input.trackingNo.toUpperCase()})`);
  const [row] = await loadOrders(db, storeId, sql`so.id = ${input.id}`, 1);
  return row!;
});

type SlipDb = {
  order_no: string;
  sub_order_no: string;
  placed_at: Date;
  status: string;
  payment_method: "online" | "cod";
  cod_amount_paise: string;
  subtotal_paise: string;
  discount_paise: string;
  delivery_fee_paise: string;
  total_paise: string;
  address: Record<string, string | null>;
  store_name: string;
  legal_name: string;
  line1: string | null;
  locality: string | null;
  city: string | null;
  pincode: string | null;
  phone: string | null;
  gstin: string | null;
  items: {
    title: string;
    variant_label: string | null;
    sku: string;
    qty: number;
    unit_price_paise: number;
    line_total_paise: number;
    condition: "like_new" | "good" | "fair" | "for_parts" | null;
  }[];
  promised_by: Date | null;
};
const joinParts = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(", ");

const packingSlip = os.seller.packingSlip.use(sellerCan("orders")).handler(async ({ input, context }) => {
  const r = await context.db.execute<SlipDb>(sql`
    select o.order_no, so.sub_order_no, o.placed_at, so.status, o.payment_method, so.cod_amount_paise, so.subtotal_paise, so.discount_paise,
      so.delivery_fee_paise, so.total_paise, so.promised_by, o.address, st.name as store_name, se.legal_name, st.line1, st.locality, st.city, st.pincode, st.phone, se.gstin,
      (select json_agg(json_build_object('title', oi.title_snapshot, 'variant_label', oi.variant_label, 'sku', oi.sku, 'qty', oi.qty,
        'unit_price_paise', oi.unit_price_paise, 'line_total_paise', oi.line_total_paise,
        'condition', (select p.condition from products p where p.id = oi.product_id)) order by oi.title_snapshot) from order_items oi where oi.seller_order_id = so.id) as items
    from seller_orders so join orders o on o.id = so.order_id join stores st on st.id = so.store_id join sellers se on se.id = so.seller_id
    where so.id = ${input.id} and so.store_id = ${context.storeId} and so.status <> 'payment_pending'`);
  const x = r.rows[0];
  if (!x) throw notFound("Order");
  const a = x.address;
  return {
    orderNo: x.order_no,
    subOrderNo: x.sub_order_no,
    placedAt: new Date(x.placed_at).toISOString(),
    statusLabel: STATUS_LABEL[x.status as keyof typeof STATUS_LABEL] ?? x.status,
    paymentMethod: x.payment_method,
    codAmountPaise: Number(x.cod_amount_paise),
    shop: {
      name: x.store_name,
      legalName: x.legal_name,
      address: joinParts(x.line1, x.locality, x.city, x.pincode),
      phone: x.phone,
      gstin: x.gstin,
    },
    deliverTo: {
      name: a.name ?? "",
      phone: a.phone ?? "",
      address: joinParts(a.line1, a.line2, a.locality, a.city, a.pincode),
      landmark: a.landmark ?? null,
    },
    items: (x.items ?? []).map((i) => ({
      title: i.title,
      variantLabel: i.variant_label,
      sku: i.sku,
      qty: i.qty,
      unitPricePaise: Number(i.unit_price_paise),
      lineTotalPaise: Number(i.line_total_paise),
      condition: i.condition ?? null,
    })),
    promisedBy: x.promised_by ? new Date(x.promised_by).toISOString() : null,
    subtotalPaise: Number(x.subtotal_paise),
    discountPaise: Number(x.discount_paise),
    deliveryFeePaise: Number(x.delivery_fee_paise),
    totalPaise: Number(x.total_paise),
  };
});

type VariantDb = {
  id: string;
  options: Record<string, string>;
  sku: string;
  price_paise: string;
  mrp_paise: string;
  on_hand: number;
  reserved: number;
  is_active: boolean;
};
const toVariant = (v: VariantDb) => ({
  id: v.id,
  label: Object.values(v.options ?? {}).join(" · ") || "Standard",
  size: v.options?.size ?? "",
  colour: v.options?.colour ?? "",
  sku: v.sku,
  pricePaise: Number(v.price_paise),
  mrpPaise: Number(v.mrp_paise),
  onHand: v.on_hand ?? 0,
  reserved: v.reserved ?? 0,
  isActive: v.is_active,
});

const products = os.seller.products.use(sellerCan("catalog")).handler(async ({ input, context }) => {
  const filter =
    input.filter === "low"
      ? sql`and exists (select 1 from product_variants v join inventory i on i.variant_id = v.id where v.product_id = p.id and v.is_active and i.on_hand - i.reserved between 1 and i.low_stock_at)`
      : input.filter === "out"
        ? sql`and exists (select 1 from product_variants v left join inventory i on i.variant_id = v.id where v.product_id = p.id and v.is_active and coalesce(i.on_hand - i.reserved, 0) <= 0)`
        : input.filter === "hidden"
          ? sql`and p.status <> 'active'`
          : sql``;
  const q = input.q
    ? sql`and (p.title ilike ${`%${input.q.replace(/[%_\\]/g, "\\$&")}%`} or exists (select 1 from product_variants v where v.product_id = p.id and v.sku ilike ${`%${input.q.replace(/[%_\\]/g, "\\$&")}%`}))`
    : sql``;
  const r = await context.db.execute<{
    id: string;
    title: string;
    slug: string;
    status: string;
    category: string;
    image_key: string | null;
    sold_count: number;
    variants: VariantDb[];
  }>(sql`
    select p.id, p.title, p.slug, p.status, c.name as category, p.sold_count,
      (select storage_key from media m where m.owner_type = 'product' and m.owner_id = p.id and m.status = 'ready' order by m.sort limit 1) as image_key,
      coalesce((select json_agg(json_build_object('id', v.id, 'options', v.options, 'sku', v.sku, 'price_paise', v.price_paise, 'mrp_paise', v.mrp_paise,
        'on_hand', i.on_hand, 'reserved', i.reserved, 'is_active', v.is_active) order by v.sort, v.sku)
        from product_variants v left join inventory i on i.variant_id = v.id where v.product_id = p.id), '[]') as variants
    from products p join categories c on c.id = p.category_id
    where p.store_id = ${context.storeId} and p.deleted_at is null ${filter} ${q}
    order by p.status = 'active' desc, p.title limit 200`);
  return r.rows.map((p) => ({
    id: p.id,
    title: p.title,
    slug: p.slug,
    status: p.status,
    category: p.category,
    imageKey: p.image_key,
    soldCount: p.sold_count,
    variants: p.variants.map(toVariant),
  }));
});

const updateVariant = os.seller.updateVariant
  .use(sellerCan("catalog"))
  .handler(async ({ input, context }) => {
    const { db, storeId, user } = context;
    return db.transaction(async (tx) => {
      const cur = await tx.execute<{
        price_paise: string;
        mrp_paise: string;
        on_hand: number | null;
        reserved: number | null;
      }>(sql`
      select v.price_paise, v.mrp_paise, i.on_hand, i.reserved from product_variants v join products p on p.id = v.product_id
      left join inventory i on i.variant_id = v.id
      where v.id = ${input.variantId} and p.store_id = ${storeId} for update of v`);
      const c = cur.rows[0];
      if (!c) throw notFound("Product");
      const reserved = c.reserved ?? 0;
      if (input.onHand < reserved)
        throw badRequest(
          `${reserved} of these are in open orders. Stock can't go below ${reserved}.`,
        );
      await tx.execute(
        sql`update product_variants set price_paise = ${input.pricePaise}, mrp_paise = ${input.mrpPaise}, is_active = ${input.isActive}, updated_at = now() where id = ${input.variantId}`,
      );
      if (Number(c.price_paise) !== input.pricePaise || Number(c.mrp_paise) !== input.mrpPaise) {
        await tx.execute(
          sql`insert into price_history (variant_id, mrp_paise, price_paise, changed_by) values (${input.variantId}, ${input.mrpPaise}, ${input.pricePaise}, ${user.id})`,
        );
      }
      const delta = input.onHand - (c.on_hand ?? 0);
      await tx.execute(sql`
      insert into inventory (variant_id, on_hand, reserved) values (${input.variantId}, ${input.onHand}, 0)
      on conflict (variant_id) do update set on_hand = ${input.onHand}, updated_at = now()`);
      if (delta !== 0) {
        await tx.execute(
          sql`insert into inventory_movements (variant_id, delta, reason, actor_id) values (${input.variantId}, ${delta}, ${delta > 0 ? "restock" : "adjust"}, ${user.id})`,
        );
      }
      const v = await tx.execute<VariantDb>(sql`
      select v.id, v.options, v.sku, v.price_paise, v.mrp_paise, i.on_hand, i.reserved, v.is_active
      from product_variants v left join inventory i on i.variant_id = v.id where v.id = ${input.variantId}`);
      return toVariant(v.rows[0]!);
    });
  });

export const sellerRouter = {
  home,
  setOpen,
  orders,
  orderAction,
  cancelRequestDecision,
  setCourier,
  packingSlip,
  products,
  updateVariant,
  ...visibilityRouter,
  ...productEditRouter,
  ...earningsRouter,
  ...sellerReturnsRouter,
  disputes: sellerDisputesRouter,
};
