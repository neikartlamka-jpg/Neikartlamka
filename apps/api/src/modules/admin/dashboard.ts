import { sql } from "drizzle-orm";
import { can, type AdminPermission } from "@toumun/auth";
import type { OrderStatus } from "@toumun/domain";
import type { DashboardException, DashboardExceptionKey, DashboardSummary } from "@toumun/contracts";
import type { Db } from "../../db";
import { os, requireStaff } from "../../orpc";
import { iso, isoOrNull, num } from "./audit";
import { onTimeTodayStats, runningLateRows } from "./delivery";
import { getPayoutSettings, nextPayoutDate } from "./money-service";
import { COUNTS_AS_SALE } from "./overview";
import { NEAR_ACK_HOURS } from "./care";
import { notTestOrder, notTestSeller, notTestSellerOrder, notTestUser } from "../../lib/test-users";

/**
 * The dashboard (phase2plan.md 4.1). One request, plain counts over the tables that hold the work, so the page is
 * fast and never waits on another module. Each section is computed only when the caller's role may see it.
 */

const IST = sql`'Asia/Kolkata'`;
/** Orders by staff test accounts are never counted (users.is_test_user, lib/test-users.ts). */
const REAL_CUSTOMER = notTestOrder("o");

/** Hours before the 48-hour acknowledgement deadline when a grievance joins the queue: the Care page's own number. */
export const GRIEVANCE_WARN_HOURS = NEAR_ACK_HOURS;
/** When a ticket is due, exactly as the Care page counts it (care.ts): acknowledge first, then resolve. */
const TICKET_DUE = sql`(case when status = 'acknowledged' or acknowledged_at is not null then resolve_by else acknowledge_by end)`;
/** A bestseller: at least this many units sold in the last 30 days. */
export const BESTSELLER_UNITS = 3;

type DayDb = {
  which: "today" | "lastweek";
  orders: number;
  gmv: string;
  active_sellers: number;
  revenue: string;
  customers: number;
};

async function dayStats(db: Db) {
  const r = await db.execute<DayDb>(sql`
    with t as (select (now() at time zone ${IST}) as now_ist),
    w as (select * from (values ('today', 0), ('lastweek', 7)) v(which, shift))
    select w.which,
      count(distinct x.order_id)::int as orders,
      coalesce(sum(x.total_paise), 0) as gmv,
      count(distinct x.store_id)::int as active_sellers,
      -- NEIKart's own income: commission and the payment fee shops pay (docs/adr/017-payment-fee.md), or the own store's whole sale.
      coalesce(sum(case when x.own then x.total_paise else x.commission_paise + x.payment_fee_paise end), 0) as revenue,
      (select count(*)::int from users u where ',' || u.role || ',' like '%,customer,%' and ${notTestUser("u")}
        and (u.created_at at time zone ${IST})::date = (t.now_ist - make_interval(days => w.shift))::date
        and (u.created_at at time zone ${IST})::time <= t.now_ist::time) as customers
    from w cross join t
    left join lateral (
      select so.order_id, so.store_id, so.total_paise, so.commission_paise, so.payment_fee_paise, se.is_platform_owned as own
      from seller_orders so join orders o on o.id = so.order_id join sellers se on se.id = so.seller_id
      where (so.created_at at time zone ${IST})::date = (t.now_ist - make_interval(days => w.shift))::date
        and (so.created_at at time zone ${IST})::time <= t.now_ist::time
        and ${COUNTS_AS_SALE} and ${REAL_CUSTOMER}
    ) x on true
    group by w.which, w.shift, t.now_ist`);
  const out = (d?: DayDb) => {
    const orders = d?.orders ?? 0;
    const gmv = num(d?.gmv);
    return {
      orders,
      gmvPaise: gmv,
      aovPaise: orders ? Math.round(gmv / orders) : 0,
      newCustomers: d?.customers ?? 0,
      activeSellers: d?.active_sellers ?? 0,
      revenuePaise: num(d?.revenue),
    };
  };
  return {
    today: out(r.rows.find((x) => x.which === "today")),
    lastWeek: out(r.rows.find((x) => x.which === "lastweek")),
  };
}

async function trend(db: Db) {
  const r = await db.execute<{ date: string; orders: number; gmv: string }>(sql`
    select to_char(d.day, 'YYYY-MM-DD') as date, count(distinct x.order_id)::int as orders, coalesce(sum(x.total_paise), 0) as gmv
    from generate_series((now() at time zone ${IST})::date - 29, (now() at time zone ${IST})::date, interval '1 day') d(day)
    left join lateral (
      select so.order_id, so.total_paise from seller_orders so join orders o on o.id = so.order_id
      where (so.created_at at time zone ${IST})::date = d.day::date and ${COUNTS_AS_SALE} and ${REAL_CUSTOMER}
    ) x on true
    group by d.day order by d.day`);
  return r.rows.map((t) => ({ date: t.date, orders: t.orders, gmvPaise: num(t.gmv) }));
}

async function feed(db: Db) {
  const r = await db.execute<{
    id: string;
    order_no: string;
    placed_at: Date;
    total_paise: string;
    payment_method: "online" | "cod";
    locality: string | null;
    shops: string[];
    status: OrderStatus | null;
    express: boolean;
  }>(sql`
    select o.id, o.order_no, o.placed_at, o.total_paise, o.payment_method, o.address->>'locality' as locality,
      array(select st.name from seller_orders so join stores st on st.id = so.store_id where so.order_id = o.id order by so.sub_order_no) as shops,
      (select so.status from seller_orders so where so.order_id = o.id order by so.updated_at desc limit 1) as status,
      exists (select 1 from seller_orders so where so.order_id = o.id and so.promised_by is not null) as express
    from orders o
    where exists (select 1 from seller_orders so where so.order_id = o.id and so.status <> 'payment_pending')
      and ${REAL_CUSTOMER}
    order by o.placed_at desc limit 8`);
  return r.rows.map((o) => ({
    orderId: o.id,
    orderNo: o.order_no,
    placedAt: iso(o.placed_at),
    totalPaise: num(o.total_paise),
    paymentMethod: o.payment_method,
    shops: o.shops,
    locality: o.locality ?? "",
    status: o.status ?? "confirmed",
    express: o.express,
  }));
}

/** Each queue: the permission to see it, where it opens, and its count + oldest item. */
const EXCEPTIONS: { key: DashboardExceptionKey; perm: AdminPermission; href: string; sql: ReturnType<typeof sql> }[] = [
  {
    key: "kycWaiting",
    perm: "sellers.review",
    href: "/sellers/approvals",
    sql: sql`select count(*)::int as n, min(se.updated_at) as oldest from sellers se where se.status = 'kyc_pending' and ${notTestSeller("se")}`,
  },
  {
    // Normal orders past the shop's accept deadline (1-hour ones are in "Running late" above).
    key: "pastSellerSla",
    perm: "orders.view",
    href: "/orders?status=confirmed",
    sql: sql`select count(*)::int as n, min(accept_by) as oldest from seller_orders
      where status = 'confirmed' and promised_by is null and accept_by < now()`,
  },
  {
    key: "failedDeliveries",
    perm: "orders.view",
    href: "/orders?status=delivery_failed",
    sql: sql`select count(*)::int as n, min(updated_at) as oldest from seller_orders where status = 'delivery_failed'`,
  },
  {
    key: "returnsWaiting",
    perm: "orders.view",
    href: "/returns",
    sql: sql`select count(*)::int as n, min(created_at) as oldest from returns where status = 'requested'`,
  },
  {
    key: "disputesPastSla",
    perm: "care.manage",
    href: "/support/disputes",
    sql: sql`select count(*)::int as n, min(${TICKET_DUE}) as oldest from support_tickets
      where kind = 'dispute' and status in ('open', 'acknowledged') and ${TICKET_DUE} < now()`,
  },
  {
    key: "failedPayouts",
    perm: "money.view",
    href: "/money/payouts?status=failed",
    sql: sql`select count(*)::int as n, min(created_at) as oldest from payouts where status = 'failed'`,
  },
  {
    key: "reconciliation",
    perm: "money.view",
    href: "/money/reconciliation",
    sql: sql`select count(*)::int as n, min(detected_at) as oldest from reconciliation_items where status = 'open'`,
  },
  {
    // Own-store items that sell (3+ units in 30 days) and are at or under their low-stock mark.
    key: "lowStockBestsellers",
    perm: "inventory.manage",
    href: "/inventory?stock=low",
    sql: sql`select count(*)::int as n, null::timestamptz as oldest
      from inventory i join product_variants v on v.id = i.variant_id join products p on p.id = v.product_id
      join stores st on st.id = p.store_id join sellers se on se.id = st.seller_id
      where se.is_platform_owned and p.deleted_at is null and p.status = 'active'
        and i.on_hand - i.reserved <= coalesce(i.low_stock_at, 5)
        and (select coalesce(sum(oi.qty), 0) from order_items oi join seller_orders so on so.id = oi.seller_order_id
             where oi.variant_id = i.variant_id and so.created_at > now() - interval '30 days' and ${COUNTS_AS_SALE} and ${notTestSellerOrder("so")}) >= ${BESTSELLER_UNITS}`,
  },
  {
    key: "grievancesNearDeadline",
    perm: "care.manage",
    href: "/support/grievances",
    sql: sql`select count(*)::int as n, min(acknowledge_by) as oldest from support_tickets
      where kind = 'grievance' and acknowledged_at is null and status = 'open'
        and acknowledge_by < now() + make_interval(hours => ${GRIEVANCE_WARN_HOURS})`,
  },
];

async function exceptions(db: Db, role: string): Promise<DashboardException[]> {
  const mine = EXCEPTIONS.filter((e) => can(role, e.perm));
  const rows = await Promise.all(
    mine.map((e) => db.execute<{ n: number; oldest: Date | null }>(e.sql).then((r) => r.rows[0])),
  );
  return mine.map((e, i) => ({
    key: e.key,
    count: rows[i]?.n ?? 0,
    oldestAt: isoOrNull(rows[i]?.oldest ?? null),
    href: e.href,
  }));
}

async function supportQueue(db: Db) {
  const r = await db.execute<Record<string, string | number>>(sql`
    select
      (select count(*)::int from support_tickets where status = 'open') as complaints,
      (select count(*)::int from support_tickets where status in ('open', 'acknowledged') and resolve_by < now()) as overdue,
      (select count(*)::int from returns where status = 'requested') as returns,
      (select count(*)::int from refunds where status = 'awaiting_approval') as refunds,
      (select coalesce(sum(amount_paise), 0) from refunds where status = 'awaiting_approval') as refunds_paise,
      (select count(*)::int from seller_orders where cancel_request_status = 'pending') as cancels`);
  const x = r.rows[0]!;
  return {
    complaintsWaiting: Number(x.complaints),
    complaintsOverdue: Number(x.overdue),
    returnsWaiting: Number(x.returns),
    refundsWaiting: Number(x.refunds),
    refundsWaitingPaise: num(x.refunds_paise),
    cancelRequests: Number(x.cancels),
  };
}

async function financeQueue(db: Db) {
  const r = await db.execute<Record<string, string | number>>(sql`
    select
      (select coalesce(sum(so.payable_paise), 0) from seller_orders so join sellers se on se.id = so.seller_id
        where so.status = 'delivered' and not se.is_platform_owned and so.payout_id is null
          and (so.return_by is null or so.return_by < now())
          and not exists (select 1 from payout_items pi where pi.seller_order_id = so.id)) as due,
      (select count(distinct so.seller_id)::int from seller_orders so join sellers se on se.id = so.seller_id
        where so.status = 'delivered' and not se.is_platform_owned and so.payout_id is null
          and (so.return_by is null or so.return_by < now())
          and not exists (select 1 from payout_items pi where pi.seller_order_id = so.id)) as due_shops,
      (select count(*)::int from reconciliation_items where status = 'open') as recon,
      (select coalesce(sum(abs(coalesce(expected_paise, 0) - coalesce(actual_paise, 0))), 0) from reconciliation_items where status = 'open') as recon_paise,
      (select coalesce(sum(amount_paise), 0) from cod_collections where deposited_at is null) as cod,
      (select count(*)::int from cod_collections where deposited_at is null) as cod_n,
      (select count(*)::int from approval_requests where status = 'pending' and expires_at > now()) as approvals`);
  const x = r.rows[0]!;
  const ps = await getPayoutSettings(db);
  return {
    payoutsDuePaise: num(x.due),
    payoutsDueShops: Number(x.due_shops),
    nextPayoutDate: nextPayoutDate(ps.weekday),
    reconciliationOpen: Number(x.recon),
    reconciliationPaise: num(x.recon_paise),
    codWithRidersPaise: num(x.cod),
    codWithRidersCount: Number(x.cod_n),
    approvalsWaiting: Number(x.approvals),
  };
}

async function catalogQueue(db: Db) {
  const r = await db.execute<Record<string, number>>(sql`
    select
      (select count(*)::int from products where status = 'pending_review' and deleted_at is null) as new,
      (select count(*)::int from products where pending_changes is not null and deleted_at is null) as edits,
      (select count(*)::int from promotions where status = 'pending_review') as promos,
      (select count(*) filter (where i.on_hand - i.reserved > 0 and i.on_hand - i.reserved <= coalesce(i.low_stock_at, 5))::int
        from inventory i join product_variants v on v.id = i.variant_id join products p on p.id = v.product_id
        join stores st on st.id = p.store_id join sellers se on se.id = st.seller_id
        where se.is_platform_owned and p.deleted_at is null and p.status = 'active') as low,
      (select count(*) filter (where i.on_hand - i.reserved <= 0)::int
        from inventory i join product_variants v on v.id = i.variant_id join products p on p.id = v.product_id
        join stores st on st.id = p.store_id join sellers se on se.id = st.seller_id
        where se.is_platform_owned and p.deleted_at is null and p.status = 'active') as out`);
  const x = r.rows[0]!;
  return {
    productsNew: x.new ?? 0,
    productEdits: x.edits ?? 0,
    ownStoreLow: x.low ?? 0,
    ownStoreOut: x.out ?? 0,
    promotionsWaiting: x.promos ?? 0,
  };
}

/** Which dashboard the role starts on: the owner's, or one staff role's own work. */
export function dashboardFocus(role: string): DashboardSummary["focus"] {
  const roles = role.split(",").map((r) => r.trim());
  if (roles.includes("superadmin") || roles.includes("admin")) return "owner";
  if (roles.includes("finance")) return "finance";
  if (roles.includes("support")) return "support";
  if (roles.includes("catalog")) return "catalog";
  return "other";
}

const summary = os.admin.dashboard.summary.use(requireStaff()).handler(async ({ context }) => {
  const { db, adminRole: role } = context;
  const focus = dashboardFocus(role);
  const orders = can(role, "orders.view");
  const reports = can(role, "reports.view");
  // Sales totals are for the owner and finance (reports.view + orders.view); catalogue managers see their own queue.
  const sales = orders && reports;
  const [days, onTime, late, exc, tr, fd, sup, fin, cat] = await Promise.all([
    sales ? dayStats(db) : null,
    orders ? onTimeTodayStats(db) : null,
    orders ? runningLateRows(db) : [],
    exceptions(db, role),
    sales ? trend(db) : [],
    orders ? feed(db) : [],
    can(role, "care.manage") || can(role, "refunds.create") ? supportQueue(db) : null,
    can(role, "money.view") ? financeQueue(db) : null,
    can(role, "catalog.manage") ? catalogQueue(db) : null,
  ]);
  return {
    focus,
    generatedAt: new Date().toISOString(),
    today: days?.today ?? null,
    lastWeek: days?.lastWeek ?? null,
    onTime,
    runningLate: late,
    exceptions: exc,
    trend: tr,
    feed: fd,
    support: sup,
    finance: fin,
    catalog: cat,
  };
});

export const dashboardAdminRouter = { dashboard: { summary } };
