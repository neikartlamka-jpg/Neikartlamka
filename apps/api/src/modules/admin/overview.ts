import { sql } from "drizzle-orm";
import { STATUS_LABEL, type OrderStatus } from "@toumun/domain";
import type { SearchHit } from "@toumun/contracts";
import { notTestSeller } from "../../lib/test-users";
import { os, requireStaff } from "../../orpc";
import { iso, num } from "./audit";

/** Seller orders that count as sales: paid or cash-on-delivery orders the shop hasn't refused. */
export const COUNTS_AS_SALE = sql`so.status not in ('payment_pending', 'cancelled', 'rejected')`;
const IST = sql`'Asia/Kolkata'`;

type Totals = { orders: number; gmv: string; commission: string };

const overview = os.admin.overview.use(requireStaff("orders.view")).handler(async ({ context }) => {
  const { db } = context;
  const day = await db.execute<Totals & { which: string; customers: number }>(sql`
    with t as (select (now() at time zone ${IST}) as now_ist)
    select w.which,
      count(distinct so.order_id)::int as orders, coalesce(sum(so.total_paise), 0) as gmv, coalesce(sum(so.commission_paise), 0) as commission,
      (select count(*)::int from users u, t where (u.created_at at time zone ${IST})::date = (t.now_ist - w.shift)::date
        and (u.created_at at time zone ${IST})::time <= t.now_ist::time and u.role = 'customer') as customers
    from (values ('today', interval '0 day'), ('lastweek', interval '7 day')) w(which, shift)
    cross join t
    left join seller_orders so on (so.created_at at time zone ${IST})::date = (t.now_ist - w.shift)::date
      and (so.created_at at time zone ${IST})::time <= t.now_ist::time and ${COUNTS_AS_SALE}
    group by w.which, w.shift`);
  const week = await db.execute<Totals & { which: string }>(sql`
    with t as (select (now() at time zone ${IST})::date as d)
    select w.which, count(distinct so.order_id)::int as orders, coalesce(sum(so.total_paise), 0) as gmv, coalesce(sum(so.commission_paise), 0) as commission
    from (values ('week', 0), ('prev', 7)) w(which, shift) cross join t
    left join seller_orders so on (so.created_at at time zone ${IST})::date between t.d - 6 - w.shift and t.d - w.shift and ${COUNTS_AS_SALE}
    group by w.which`);
  const trend = await db.execute<{ date: string; orders: number; gmv: string }>(sql`
    select to_char(d.day, 'YYYY-MM-DD') as date, count(distinct so.order_id)::int as orders, coalesce(sum(so.total_paise), 0) as gmv
    from generate_series((now() at time zone ${IST})::date - 13, (now() at time zone ${IST})::date, interval '1 day') d(day)
    left join seller_orders so on (so.created_at at time zone ${IST})::date = d.day::date and ${COUNTS_AS_SALE}
    group by d.day order by d.day`);
  const byStatus = await db.execute<{ status: OrderStatus; count: number }>(sql`
    select status, count(*)::int as count from seller_orders where created_at > now() - interval '30 days' group by status order by count desc`);
  const q = await db.execute<Record<string, number>>(sql`
    select
      (select count(*)::int from sellers se where se.status = 'kyc_pending' and ${notTestSeller("se")}) as seller_applications,
      (select count(*)::int from products where status = 'pending_review' and deleted_at is null) as products_new,
      (select count(*)::int from products where pending_changes is not null and deleted_at is null) as product_edits,
      (select count(*)::int from promotions where status = 'pending_review') as promotions,
      (select count(*)::int from refunds where status in ('pending', 'awaiting_approval')) as refunds_pending,
      (select count(*)::int from seller_orders where status = 'confirmed') as orders_waiting,
      (select count(*)::int from seller_orders where status = 'delivery_failed') as delivery_failed,
      (select count(*)::int from sellers where status = 'active') as active_sellers,
      (select count(*)::int from products where status = 'active' and deleted_at is null) as live_products`);
  const top = await db.execute<{
    store_id: string;
    seller_id: string;
    name: string;
    orders: number;
    gmv: string;
  }>(sql`
    select st.id as store_id, st.seller_id, st.name, count(so.id)::int as orders, coalesce(sum(so.total_paise), 0) as gmv
    from seller_orders so join stores st on st.id = so.store_id
    where so.created_at > now() - interval '30 days' and ${COUNTS_AS_SALE}
    group by st.id order by gmv desc limit 5`);
  const recent = await db.execute<{
    id: string;
    order_no: string;
    placed_at: Date;
    name: string;
    total_paise: string;
    payment_method: "online" | "cod";
    shops: string[];
    status: OrderStatus;
  }>(sql`
    select o.id, o.order_no, o.placed_at, o.address->>'name' as name, o.total_paise, o.payment_method,
      array(select st.name from seller_orders so join stores st on st.id = so.store_id where so.order_id = o.id order by so.sub_order_no) as shops,
      (select so.status from seller_orders so where so.order_id = o.id order by so.updated_at desc limit 1) as status
    from orders o order by o.placed_at desc limit 8`);

  const d = Object.fromEntries(day.rows.map((r) => [r.which, r]));
  const w = Object.fromEntries(week.rows.map((r) => [r.which, r]));
  const dayOut = (r?: Totals & { customers: number }) => {
    const orders = r?.orders ?? 0;
    const gmv = num(r?.gmv);
    return {
      orders,
      gmvPaise: gmv,
      aovPaise: orders ? Math.round(gmv / orders) : 0,
      newCustomers: r?.customers ?? 0,
    };
  };
  const weekOut = (r?: Totals) => ({
    orders: r?.orders ?? 0,
    gmvPaise: num(r?.gmv),
    commissionPaise: num(r?.commission),
  });
  const qr = q.rows[0]!;
  return {
    today: dayOut(d.today),
    lastWeekSameDay: dayOut(d.lastweek),
    week: weekOut(w.week),
    previousWeek: weekOut(w.prev),
    trend: trend.rows.map((t) => ({ date: t.date, orders: t.orders, gmvPaise: num(t.gmv) })),
    byStatus: byStatus.rows.map((s) => ({
      status: s.status,
      label: STATUS_LABEL[s.status],
      count: s.count,
    })),
    queues: {
      sellerApplications: qr.seller_applications!,
      productsNew: qr.products_new!,
      productEdits: qr.product_edits!,
      promotions: qr.promotions!,
      refundsPending: qr.refunds_pending!,
      ordersWaiting: qr.orders_waiting!,
      deliveryFailed: qr.delivery_failed!,
    },
    activeSellers: qr.active_sellers!,
    liveProducts: qr.live_products!,
    topShops: top.rows.map((t) => ({
      storeId: t.store_id,
      sellerId: t.seller_id,
      name: t.name,
      orders: t.orders,
      gmvPaise: num(t.gmv),
    })),
    recentOrders: recent.rows.map((o) => ({
      id: o.id,
      orderNo: o.order_no,
      placedAt: iso(o.placed_at),
      customerName: o.name,
      totalPaise: num(o.total_paise),
      paymentMethod: o.payment_method,
      shops: o.shops,
      status: o.status ?? "payment_pending",
    })),
  };
});

/** Minutes before a deadline that a 1-hour order starts showing on the overview. */
export const AT_RISK_MINUTES = 10;

/**
 * 1-hour orders whose next deadline is within 10 minutes or already passed, not yet delivered:
 * confirmed → accept_by, accepted → pack_by, packed / with the rider → promised_by.
 */
const expressAtRisk = os.admin.expressAtRisk.use(requireStaff("orders.view")).handler(async ({ context }) => {
  const r = await context.db.execute<{
    id: string; order_id: string; sub_order_no: string; store_name: string; status: OrderStatus;
    stage: "accept" | "pack" | "deliver"; due_at: Date; promised_by: Date;
  }>(sql`
    select x.* from (
      select so.id, so.order_id, so.sub_order_no, st.name as store_name, so.status, so.promised_by,
        case when so.status = 'confirmed' then 'accept' when so.status = 'accepted' then 'pack' else 'deliver' end as stage,
        case when so.status = 'confirmed' then coalesce(so.accept_by, so.promised_by)
             when so.status = 'accepted' then coalesce(so.pack_by, so.promised_by)
             else so.promised_by end as due_at
      from seller_orders so join stores st on st.id = so.store_id
      where so.promised_by is not null
        and so.status in ('confirmed', 'accepted', 'packed', 'ready_for_pickup', 'out_for_delivery', 'delivery_failed')
    ) x
    where x.due_at <= now() + make_interval(mins => ${AT_RISK_MINUTES})
    order by x.due_at asc
    limit 50`);
  return r.rows.map((x) => ({
    sellerOrderId: x.id,
    orderId: x.order_id,
    subOrderNo: x.sub_order_no,
    storeName: x.store_name,
    status: x.status,
    statusLabel: STATUS_LABEL[x.status],
    stage: x.stage,
    dueAt: iso(x.due_at),
    minutesLeft: Math.floor((new Date(x.due_at).getTime() - Date.now()) / 60_000),
    promisedBy: iso(x.promised_by),
    href: `/orders/${x.order_id}`,
  }));
});

/** The top bar's search: orders, shops, products and customers in one list. */
const search = os.admin.search.use(requireStaff("orders.view")).handler(async ({ input, context }) => {
  const like = `%${input.q.replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
  const digits = input.q.replace(/\D/g, "");
  const phoneLike = digits.length >= 4 ? `%${digits}%` : null;
  const r = await context.db.execute<{
    kind: SearchHit["kind"];
    id: string;
    title: string;
    subtitle: string;
  }>(sql`
    (select 'order' as kind, o.id, o.order_no as title, (o.address->>'name') || ', ' || to_char(o.placed_at at time zone ${IST}, 'DD Mon') as subtitle
      from orders o where o.order_no ilike ${like} or exists (select 1 from seller_orders so where so.order_id = o.id and so.sub_order_no ilike ${like})
      order by o.placed_at desc limit 5)
    union all
    (select 'seller', se.id, coalesce(st.name, se.display_name), se.legal_name || ', ' || se.status
      from sellers se left join stores st on st.seller_id = se.id and st.deleted_at is null
      where se.display_name ilike ${like} or se.legal_name ilike ${like} or st.name ilike ${like} limit 5)
    union all
    (select 'product', p.id, p.title, st.name || ', ' || p.status
      from products p join stores st on st.id = p.store_id where p.deleted_at is null and p.title ilike ${like} order by p.updated_at desc limit 5)
    union all
    (select 'customer', u.id, u.name, coalesce(u.phone_number, u.email)
      from users u where u.name ilike ${like} or (${phoneLike}::text is not null and u.phone_number like ${phoneLike}) limit 5)`);
  const href = (x: { kind: SearchHit["kind"]; id: string; subtitle: string }) =>
    x.kind === "order"
      ? `/orders/${x.id}`
      : x.kind === "seller"
        ? `/sellers/${x.id}`
        : x.kind === "product"
          ? `/products/${x.id}`
          : `/customers?q=${encodeURIComponent(x.subtitle)}`;
  return r.rows.map((x) => ({ ...x, href: href(x) }));
});

export const overviewRouter = { overview, search, expressAtRisk };
