import { sql, type SQL } from "drizzle-orm";
import {
  REPORT_IDS,
  ReportRange,
  type ReportId,
  type ReportResult,
  type ReportValueType,
} from "@toumun/contracts";
import type { Db } from "../../db";
import { registerExport, type ExportColumn } from "../../lib/exports";
import type { XlsxCellType } from "../../lib/xlsx";
import { os, requireStaff } from "../../orpc";
import { notTestOrder } from "../../lib/test-users";
import { num } from "./audit";

/**
 * Reports (phase2plan.md 4.14). One definition per report: its columns, how its rows are loaded for a period, and its
 * headline numbers. The screen (admin.reports.run) and the downloads (export kinds `report_<id>`, CSV / Excel / PDF)
 * use the same definition, so a file always matches what staff saw.
 *
 * Rules shared by every report:
 * - Days are India days (Asia/Kolkata). A shop order belongs to the day it was placed.
 * - A sale is a shop order that is paid or cash on delivery and wasn't cancelled or rejected (overview.ts
 *   COUNTS_AS_SALE). "Sales" is what the customer pays for that shop's part, delivery charge included; "Item sales"
 *   is the items only (after discounts, GST included), so it adds up across categories and products.
 * - Staff test accounts (users.is_test_user) are never counted.
 */

const IST = sql`'Asia/Kolkata'`;
type Range = { from: string; to: string };
type Cell = string | number | null;
export interface ReportRow {
  id: string;
  href: string | null;
  emphasis?: boolean;
  cells: Record<string, Cell>;
}
interface Col {
  key: string;
  /** Column heading in downloaded files (the screen uses packages/i18n admin.reports.col.<key>). */
  header: string;
  type: ReportValueType;
  total?: boolean;
  width?: number;
}
/** `now`: a figure of today's state (stock on hand), so there is no "previous period" to compare with. */
type Headline = { key: string; type: ReportValueType; invert?: boolean; now?: boolean };
interface ReportDef {
  title: string;
  /** One plain sentence saying what it shows (printed on the PDF too). */
  description: string;
  columns: Col[];
  rows: (db: Db, r: Range) => Promise<ReportRow[]>;
  headlines: Headline[];
  headline: (db: Db, r: Range) => Promise<Record<string, number | null>>;
  chart?: {
    type: "money" | "integer" | "percent";
    key: string;
    points: (rows: ReportRow[]) => { date: string; value: number }[];
  };
}

/** Rows shown on screen; the download has all of them. */
export const SCREEN_ROWS = 300;

const inRange = (col: SQL, r: Range) =>
  sql`(${col} at time zone ${IST})::date between ${r.from}::date and ${r.to}::date`;

/** Every shop order placed in the period by a real (non-test) customer, with the order's details. */
const shopOrders = (r: Range) => sql`
  select so.id, so.order_id, so.store_id, so.seller_id, so.status, so.total_paise, so.subtotal_paise, so.discount_paise,
    so.delivery_fee_paise, so.commission_paise, so.gst_on_commission_paise, so.payment_fee_paise, so.gst_on_payment_fee_paise,
    so.payable_paise, so.created_at, so.delivered_at,
    so.promised_by, so.delivered_late, so.cancel_reason, so.reject_reason,
    o.user_id, o.payment_method, coalesce(nullif(trim(o.address->>'locality'), ''), 'Not given') as locality,
    (so.created_at at time zone ${IST})::date as day,
    so.status not in ('payment_pending', 'cancelled', 'rejected') as is_sale
  from seller_orders so join orders o on o.id = so.order_id
  where ${notTestOrder("o")} and ${inRange(sql`so.created_at`, r)}`;

/** Items of the period's sales, with their top-level category and whether that category is second-hand. */
const saleItems = (r: Range) => sql`
  select oi.*, s.order_id, s.store_id, s.seller_id, s.day, s.user_id,
    oi.line_total_paise - oi.discount_paise as item_sales_paise,
    coalesce(root.name, initcap(replace(split_part(oi.category_path, '.', 1), '_', ' '))) as root_name,
    split_part(oi.category_path, '.', 1) as root_path,
    coalesce(leaf.is_second_hand, root.is_second_hand, false) as second_hand
  from (${shopOrders(r)}) s
  join order_items oi on oi.seller_order_id = s.id
  left join categories root on root.path::text = split_part(oi.category_path, '.', 1)
  left join categories leaf on leaf.path::text = oi.category_path
  where s.is_sale`;

/** "Has this shop order ever been in one of these states?" (status history, or where it is now). */
const reached = (
  states: string[],
) => sql`(s.status = any(${`{${states.join(",")}}`}::text[]) or exists (
  select 1 from order_status_history h where h.seller_order_id = s.id and h.to_status = any(${`{${states.join(",")}}`}::text[])))`;

const ACCEPTED_OR_LATER = [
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
  "refunded",
];
const SHIPPED_OR_LATER = [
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
];
const DELIVERED_OR_LATER = [
  "delivered",
  "return_requested",
  "return_approved",
  "return_rejected",
  "return_picked",
  "return_received",
  "refunded",
];

const ratio = (a: number, b: number) => (b > 0 ? a / b : null);
const days = (r: Range) =>
  Math.round((Date.parse(`${r.to}T00:00:00Z`) - Date.parse(`${r.from}T00:00:00Z`)) / 86_400_000) +
  1;
const shiftDay = (d: string, n: number) =>
  new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** The period of the same length that ends the day before `r` starts. */
export const previousRange = (r: Range): Range => ({
  from: shiftDay(r.from, -days(r)),
  to: shiftDay(r.from, -1),
});

/** Whole-period sales numbers several reports headline. */
async function salesTotals(db: Db, r: Range) {
  const t = await db.execute<Record<string, string | number | null>>(sql`
    with s as (${shopOrders(r)})
    select count(distinct s.order_id) filter (where s.is_sale)::int as orders,
      coalesce(sum(s.total_paise) filter (where s.is_sale), 0) as sales,
      coalesce(sum(s.commission_paise) filter (where s.is_sale), 0) as commission,
      count(distinct s.user_id) filter (where s.is_sale)::int as customers,
      count(distinct s.order_id) filter (where s.is_sale and s.payment_method = 'cod')::int as cod_orders,
      coalesce(sum(s.total_paise) filter (where s.is_sale and s.payment_method = 'cod'), 0) as cod_sales,
      count(distinct s.store_id) filter (where s.is_sale)::int as shops,
      (select coalesce(sum(i.item_sales_paise) filter (where i.second_hand), 0) from (${saleItems(r)}) i) as second_hand,
      (select coalesce(sum(i.qty), 0) from (${saleItems(r)}) i) as items,
      (select coalesce(sum(i.item_sales_paise), 0) from (${saleItems(r)}) i) as item_sales,
      (select coalesce(sum(i.item_sales_paise), 0) from (${saleItems(r)}) i join sellers se on se.id = i.seller_id where se.is_platform_owned) as own_sales
    from s`);
  const x = t.rows[0] ?? {};
  const orders = num(x.orders);
  const sales = num(x.sales);
  return {
    orders,
    sales,
    commission: num(x.commission),
    customers: num(x.customers),
    codOrders: num(x.cod_orders),
    codSales: num(x.cod_sales),
    shops: num(x.shops),
    secondHand: num(x.second_hand),
    items: num(x.items),
    itemSales: num(x.item_sales),
    ownSales: num(x.own_sales),
    aov: orders ? Math.round(sales / orders) : 0,
  };
}

const money = (v: unknown) => num(v as string);
const sumOf = (rows: ReportRow[], key: string) =>
  rows.reduce((a, r) => a + (Number(r.cells[key]) || 0), 0);

// The reports --------------------------------------------------------------------------------------------------

const REPORTS: Record<ReportId, ReportDef> = {
  sales_by_day: {
    title: "Sales by day",
    description:
      "Orders and sales for each day of the period, with commission earned and second-hand sales on their own line.",
    columns: [
      { key: "date", header: "Day", type: "date", width: 14 },
      { key: "orders", header: "Orders", type: "integer", total: true },
      { key: "items", header: "Items sold", type: "integer", total: true },
      { key: "sales", header: "Sales", type: "money", total: true, width: 14 },
      { key: "second_hand", header: "Second-hand sales", type: "money", total: true, width: 16 },
      { key: "commission", header: "Commission earned", type: "money", total: true, width: 16 },
      { key: "aov", header: "Average order", type: "money", width: 14 },
    ],
    rows: async (db, r) => {
      const x = await db.execute<Record<string, string | number>>(sql`
        with s as (${shopOrders(r)}), i as (${saleItems(r)}),
        d as (select generate_series(${r.from}::date, ${r.to}::date, interval '1 day')::date as day),
        so_day as (select day, count(distinct order_id)::int as orders, sum(total_paise) as sales, sum(commission_paise) as commission
          from s where is_sale group by day),
        it_day as (select day, sum(qty)::int as items, sum(item_sales_paise) filter (where second_hand) as second_hand from i group by day)
        select to_char(d.day, 'YYYY-MM-DD') as date, coalesce(a.orders, 0) as orders, coalesce(b.items, 0) as items,
          coalesce(a.sales, 0) as sales, coalesce(b.second_hand, 0) as second_hand, coalesce(a.commission, 0) as commission
        from d left join so_day a on a.day = d.day left join it_day b on b.day = d.day order by d.day desc`);
      return x.rows.map((d) => {
        const orders = num(d.orders);
        const sales = money(d.sales);
        return {
          id: String(d.date),
          href: null,
          cells: {
            date: String(d.date),
            orders,
            items: num(d.items),
            sales,
            second_hand: money(d.second_hand),
            commission: money(d.commission),
            aov: orders ? Math.round(sales / orders) : 0,
          },
        };
      });
    },
    headlines: [
      { key: "sales", type: "money" },
      { key: "orders", type: "integer" },
      { key: "aov", type: "money" },
      { key: "commission", type: "money" },
      { key: "second_hand", type: "money" },
    ],
    headline: async (db, r) => {
      const t = await salesTotals(db, r);
      return {
        sales: t.sales,
        orders: t.orders,
        aov: t.aov,
        commission: t.commission,
        second_hand: t.secondHand,
      };
    },
    chart: {
      type: "money",
      key: "sales",
      points: (rows) =>
        [...rows]
          .reverse()
          .map((r) => ({ date: String(r.cells.date), value: Number(r.cells.sales) })),
    },
  },

  sales_by_category: {
    title: "Sales by category",
    description:
      "Item sales in each top-level category (after discounts, without delivery charges); second-hand is its own line.",
    columns: [
      { key: "category", header: "Category", type: "text", width: 26 },
      { key: "orders", header: "Orders", type: "integer" },
      { key: "items", header: "Items sold", type: "integer", total: true },
      { key: "item_sales", header: "Item sales", type: "money", total: true, width: 14 },
      { key: "share", header: "Share of item sales", type: "percent", width: 12 },
    ],
    rows: async (db, r) => {
      const x = await db.execute<Record<string, string | number | boolean>>(sql`
        select root_path, root_name, bool_or(second_hand) as second_hand, count(distinct order_id)::int as orders,
          sum(qty)::int as items, sum(item_sales_paise) as item_sales
        from (${saleItems(r)}) i group by root_path, root_name order by sum(item_sales_paise) desc`);
      const total = x.rows.reduce((a, c) => a + money(c.item_sales), 0);
      return x.rows.map((c) => ({
        id: String(c.root_path),
        href: null,
        emphasis: Boolean(c.second_hand),
        cells: {
          category: c.second_hand ? `${String(c.root_name)} (second-hand)` : String(c.root_name),
          orders: num(c.orders as number),
          items: num(c.items as number),
          item_sales: money(c.item_sales),
          share: ratio(money(c.item_sales), total),
        },
      }));
    },
    headlines: [
      { key: "item_sales", type: "money" },
      { key: "items", type: "integer" },
      { key: "second_hand", type: "money" },
      { key: "second_hand_share", type: "percent" },
    ],
    headline: async (db, r) => {
      const t = await salesTotals(db, r);
      return {
        item_sales: t.itemSales,
        items: t.items,
        second_hand: t.secondHand,
        second_hand_share: ratio(t.secondHand, t.itemSales),
      };
    },
  },

  sales_by_seller: {
    title: "Sales by shop",
    description:
      "Orders, sales and commission for each shop, the NEIKart own store included, biggest first.",
    columns: [
      { key: "shop", header: "Shop", type: "text", width: 28 },
      { key: "orders", header: "Orders", type: "integer", total: true },
      { key: "items", header: "Items sold", type: "integer", total: true },
      { key: "sales", header: "Sales", type: "money", total: true, width: 14 },
      { key: "commission", header: "Commission earned", type: "money", total: true, width: 16 },
      { key: "payable", header: "Owed to the shop", type: "money", total: true, width: 16 },
      { key: "share", header: "Share of sales", type: "percent" },
    ],
    rows: async (db, r) => {
      const x = await db.execute<Record<string, string | number | boolean>>(sql`
        with s as (${shopOrders(r)}),
        q as (select oi.seller_order_id, sum(oi.qty)::int as qty from order_items oi join s on s.id = oi.seller_order_id group by 1)
        select st.id, st.name, st.seller_id, se.is_platform_owned, count(*)::int as orders, coalesce(sum(q.qty), 0)::int as items,
          sum(s.total_paise) as sales, sum(s.commission_paise) as commission, sum(s.payable_paise) as payable
        from s join stores st on st.id = s.store_id join sellers se on se.id = st.seller_id left join q on q.seller_order_id = s.id
        where s.is_sale group by st.id, st.name, st.seller_id, se.is_platform_owned order by sum(s.total_paise) desc`);
      const total = x.rows.reduce((a, c) => a + money(c.sales), 0);
      return x.rows.map((c) => ({
        id: String(c.id),
        href: `/sellers/${String(c.seller_id)}`,
        emphasis: Boolean(c.is_platform_owned),
        cells: {
          shop: String(c.name),
          orders: num(c.orders as number),
          items: num(c.items as number),
          sales: money(c.sales),
          commission: money(c.commission),
          payable: money(c.payable),
          share: ratio(money(c.sales), total),
        },
      }));
    },
    headlines: [
      { key: "sales", type: "money" },
      { key: "shops", type: "integer" },
      { key: "commission", type: "money" },
      { key: "own_sales", type: "money" },
    ],
    headline: async (db, r) => {
      const t = await salesTotals(db, r);
      return { sales: t.sales, shops: t.shops, commission: t.commission, own_sales: t.ownSales };
    },
  },

  sales_by_locality: {
    title: "Sales by locality",
    description:
      "Where orders are delivered: orders, customers and sales for each locality, and how many paid cash.",
    columns: [
      { key: "locality", header: "Locality", type: "text", width: 24 },
      { key: "orders", header: "Orders", type: "integer", total: true },
      { key: "customers", header: "Customers", type: "integer" },
      { key: "sales", header: "Sales", type: "money", total: true, width: 14 },
      { key: "aov", header: "Average order", type: "money" },
      { key: "cod_share", header: "Paid cash on delivery", type: "percent" },
    ],
    rows: async (db, r) => {
      const x = await db.execute<Record<string, string | number>>(sql`
        with s as (${shopOrders(r)})
        select locality, count(distinct order_id)::int as orders, count(distinct user_id)::int as customers, sum(total_paise) as sales,
          count(distinct order_id) filter (where payment_method = 'cod')::int as cod_orders
        from s where is_sale group by locality order by sum(total_paise) desc`);
      return x.rows.map((c) => {
        const orders = num(c.orders);
        const sales = money(c.sales);
        return {
          id: String(c.locality),
          href: null,
          cells: {
            locality: String(c.locality),
            orders,
            customers: num(c.customers),
            sales,
            aov: orders ? Math.round(sales / orders) : 0,
            cod_share: ratio(num(c.cod_orders), orders),
          },
        };
      });
    },
    headlines: [
      { key: "sales", type: "money" },
      { key: "orders", type: "integer" },
      { key: "customers", type: "integer" },
      { key: "localities", type: "integer" },
    ],
    headline: async (db, r) => {
      const t = await salesTotals(db, r);
      const l = await db.execute<{ n: number }>(sql`
        with s as (${shopOrders(r)}) select count(distinct locality)::int as n from s where is_sale`);
      return {
        sales: t.sales,
        orders: t.orders,
        customers: t.customers,
        localities: l.rows[0]?.n ?? 0,
      };
    },
  },

  orders_funnel: {
    title: "Orders funnel",
    description:
      "How far each shop order got: placed, paid or confirmed, accepted by the shop, packed, out with a rider and delivered.",
    columns: [
      { key: "stage", header: "Stage", type: "text", width: 34 },
      { key: "count", header: "Shop orders", type: "integer" },
      { key: "of_placed", header: "Of all placed", type: "percent" },
      { key: "from_previous", header: "From the stage before", type: "percent", width: 16 },
    ],
    rows: async (db, r) => {
      // Each stage includes every order that got further, so the funnel never grows going down (an order delivered
      // without a recorded "packed" step still counts as packed).
      const delivered = sql`(s.delivered_at is not null or ${reached(DELIVERED_OR_LATER)})`;
      const shipped = sql`(${reached(SHIPPED_OR_LATER)} or ${delivered})`;
      const packed = sql`(${reached(["packed", "ready_for_pickup"])} or ${shipped})`;
      const accepted = sql`(${reached(ACCEPTED_OR_LATER)} or ${packed})`;
      const confirmed = sql`(${reached(["confirmed", "rejected"])} or ${accepted})`;
      const x = await db.execute<Record<string, number>>(sql`
        with s as (${shopOrders(r)})
        select count(*)::int as placed,
          count(*) filter (where ${confirmed})::int as confirmed,
          count(*) filter (where ${accepted})::int as accepted,
          count(*) filter (where ${packed})::int as packed,
          count(*) filter (where ${shipped})::int as shipped,
          count(*) filter (where ${delivered})::int as delivered,
          count(*) filter (where s.status in ('cancelled', 'rejected'))::int as lost
        from s`);
      const f = x.rows[0] ?? ({} as Record<string, number>);
      const stages: [string, string][] = [
        ["placed", "Placed (online orders before payment included)"],
        ["confirmed", "Paid, or confirmed as cash on delivery"],
        ["accepted", "Accepted by the shop"],
        ["packed", "Packed"],
        ["shipped", "Out for delivery"],
        ["delivered", "Delivered"],
      ];
      const placed = num(f.placed);
      const rows: ReportRow[] = stages.map(([key, stage], i) => ({
        id: key,
        href: null,
        cells: {
          stage,
          count: num(f[key]),
          of_placed: ratio(num(f[key]), placed),
          from_previous: i === 0 ? null : ratio(num(f[key]), num(f[stages[i - 1]![0]])),
        },
      }));
      rows.push({
        id: "lost",
        href: "/orders?status=cancelled",
        emphasis: true,
        cells: {
          stage: "Cancelled or rejected (any stage)",
          count: num(f.lost),
          of_placed: ratio(num(f.lost), placed),
          from_previous: null,
        },
      });
      return rows;
    },
    headlines: [
      { key: "placed", type: "integer" },
      { key: "delivered", type: "integer" },
      { key: "delivered_rate", type: "percent" },
      { key: "accept_rate", type: "percent" },
    ],
    headline: async (db, r) => {
      const rows = await REPORTS.orders_funnel.rows(db, r);
      const c = (k: string) => Number(rows.find((x) => x.id === k)?.cells.count ?? 0);
      return {
        placed: c("placed"),
        delivered: c("delivered"),
        delivered_rate: ratio(c("delivered"), c("confirmed")),
        accept_rate: ratio(c("accepted"), c("confirmed")),
      };
    },
  },

  cancellations: {
    title: "Cancellations and returns to shop",
    description:
      "Shop orders that were cancelled, rejected, failed at the door or sent back to the shop (RTO), grouped by who and why.",
    columns: [
      { key: "outcome", header: "What happened", type: "text", width: 26 },
      { key: "by", header: "By", type: "text", width: 12 },
      { key: "reason", header: "Reason", type: "text", width: 36 },
      { key: "count", header: "Shop orders", type: "integer", total: true },
      { key: "value", header: "Order value", type: "money", total: true, width: 14 },
    ],
    rows: async (db, r) => {
      const x = await db.execute<Record<string, string | number>>(sql`
        with s as (${shopOrders(r)}),
        t as (
          select s.*, case
              when s.status = 'cancelled' and exists (select 1 from order_status_history h where h.seller_order_id = s.id and h.from_status = 'payment_pending' and h.to_status = 'cancelled') then 'Online payment not finished'
              when s.status = 'cancelled' then 'Cancelled'
              when s.status = 'rejected' then 'Rejected by the shop'
              when ${reached(["rto_initiated", "rto_delivered"])} then 'Sent back to the shop (RTO)'
              when ${reached(["delivery_failed"])} then 'Delivery failed, then delivered'
            end as outcome,
            (select h.actor_type from order_status_history h where h.seller_order_id = s.id
              and h.to_status in ('cancelled', 'rejected', 'rto_initiated', 'delivery_failed') order by h.created_at desc limit 1) as by_whom
          from s)
        select outcome, coalesce(by_whom, 'system') as by_whom,
          coalesce(nullif(trim(coalesce(cancel_reason, reject_reason)), ''), 'No reason given') as reason,
          count(*)::int as count, sum(total_paise) as value
        from t where outcome is not null group by 1, 2, 3 order by count(*) desc, 1`);
      const WHO: Record<string, string> = {
        customer: "Customer",
        seller: "Shop",
        rider: "Rider",
        admin: "NEIKart staff",
        system: "Automatic",
      };
      return x.rows.map((c, i) => ({
        id: `${i}`,
        href: null,
        emphasis: c.outcome === "Online payment not finished",
        cells: {
          outcome: String(c.outcome),
          by: WHO[String(c.by_whom)] ?? String(c.by_whom),
          reason: String(c.reason),
          count: num(c.count),
          value: money(c.value),
        },
      }));
    },
    headlines: [
      { key: "cancel_rate", type: "percent", invert: true },
      { key: "reject_rate", type: "percent", invert: true },
      { key: "rto_rate", type: "percent", invert: true },
      { key: "failed", type: "integer", invert: true },
    ],
    headline: async (db, r) => {
      const x = await db.execute<Record<string, number>>(sql`
        with s as (${shopOrders(r)})
        select count(*) filter (where ${reached(["confirmed", ...ACCEPTED_OR_LATER, "rejected"])})::int as confirmed,
          count(*) filter (where s.status = 'cancelled' and ${reached(["confirmed"])})::int as cancelled,
          count(*) filter (where s.status = 'rejected')::int as rejected,
          count(*) filter (where ${reached(SHIPPED_OR_LATER)})::int as shipped,
          count(*) filter (where ${reached(["rto_initiated", "rto_delivered"])})::int as rto,
          count(*) filter (where ${reached(["delivery_failed"])})::int as failed
        from s`);
      const f = x.rows[0] ?? ({} as Record<string, number>);
      return {
        cancel_rate: ratio(num(f.cancelled), num(f.confirmed)),
        reject_rate: ratio(num(f.rejected), num(f.confirmed)),
        rto_rate: ratio(num(f.rto), num(f.shipped)),
        failed: num(f.failed),
      };
    },
  },

  payment_mix: {
    title: "Cash on delivery and online payments",
    description:
      "How customers paid: cash on delivery or online (by UPI, card, net banking or wallet), with each one's share.",
    columns: [
      { key: "method", header: "Paid by", type: "text", width: 26 },
      { key: "orders", header: "Orders", type: "integer", total: true },
      { key: "sales", header: "Sales", type: "money", total: true, width: 14 },
      { key: "share", header: "Share of orders", type: "percent" },
      { key: "aov", header: "Average order", type: "money" },
    ],
    rows: async (db, r) => {
      const x = await db.execute<Record<string, string | number>>(sql`
        with s as (${shopOrders(r)}),
        m as (select s.*, case when s.payment_method = 'cod' then 'cod' else coalesce((select p.method from payments p
            where p.order_id = s.order_id and p.status in ('captured', 'authorized', 'refunded') order by p.created_at desc limit 1), 'online') end as method
          from s where s.is_sale)
        select method, count(distinct order_id)::int as orders, sum(total_paise) as sales from m group by method order by count(distinct order_id) desc`);
      const LABEL: Record<string, string> = {
        cod: "Cash on delivery",
        upi: "Online: UPI",
        card: "Online: card",
        netbanking: "Online: net banking",
        wallet: "Online: wallet",
        online: "Online: other",
      };
      const total = x.rows.reduce((a, c) => a + num(c.orders), 0);
      return x.rows.map((c) => {
        const orders = num(c.orders);
        const sales = money(c.sales);
        return {
          id: String(c.method),
          href: null,
          emphasis: c.method === "cod",
          cells: {
            method: LABEL[String(c.method)] ?? `Online: ${String(c.method)}`,
            orders,
            sales,
            share: ratio(orders, total),
            aov: orders ? Math.round(sales / orders) : 0,
          },
        };
      });
    },
    headlines: [
      { key: "cod_share", type: "percent" },
      { key: "cod_sales", type: "money" },
      { key: "online_sales", type: "money" },
      { key: "orders", type: "integer" },
    ],
    headline: async (db, r) => {
      const t = await salesTotals(db, r);
      return {
        cod_share: ratio(t.codOrders, t.orders),
        cod_sales: t.codSales,
        online_sales: t.sales - t.codSales,
        orders: t.orders,
      };
    },
  },

  top_products: {
    title: "Top products",
    description:
      "The products that sold the most in the period, by item sales, with units and orders.",
    columns: [
      { key: "product", header: "Product", type: "text", width: 36 },
      { key: "shop", header: "Shop", type: "text", width: 24 },
      { key: "units", header: "Units sold", type: "integer", total: true },
      { key: "orders", header: "Orders", type: "integer" },
      { key: "item_sales", header: "Item sales", type: "money", total: true, width: 14 },
      { key: "avg_price", header: "Average price", type: "money" },
    ],
    rows: async (db, r) => {
      const x = await db.execute<Record<string, string | number>>(sql`
        select i.product_id, coalesce(p.title, max(i.title_snapshot)) as title, st.name as shop, sum(i.qty)::int as units,
          count(distinct i.order_id)::int as orders, sum(i.item_sales_paise) as item_sales
        from (${saleItems(r)}) i left join products p on p.id = i.product_id join stores st on st.id = i.store_id
        group by i.product_id, p.title, st.name order by sum(i.item_sales_paise) desc, sum(i.qty) desc`);
      return x.rows.map((c) => {
        const units = num(c.units);
        const sales = money(c.item_sales);
        return {
          id: String(c.product_id),
          href: `/products/${String(c.product_id)}`,
          cells: {
            product: String(c.title),
            shop: String(c.shop),
            units,
            orders: num(c.orders),
            item_sales: sales,
            avg_price: units ? Math.round(sales / units) : 0,
          },
        };
      });
    },
    headlines: [
      { key: "products_sold", type: "integer" },
      { key: "items", type: "integer" },
      { key: "item_sales", type: "money" },
      { key: "top10_share", type: "percent" },
    ],
    headline: async (db, r) => {
      const x = await db.execute<Record<string, string | number>>(sql`
        with p as (select product_id, sum(item_sales_paise) as s, sum(qty) as q from (${saleItems(r)}) i group by product_id)
        select count(*)::int as products, coalesce(sum(q), 0)::int as items, coalesce(sum(s), 0) as sales,
          coalesce((select sum(s) from (select s from p order by s desc limit 10) t), 0) as top10 from p`);
      const f = x.rows[0] ?? {};
      return {
        products_sold: num(f.products),
        items: num(f.items),
        item_sales: money(f.sales),
        top10_share: ratio(money(f.top10), money(f.sales)),
      };
    },
  },

  customers: {
    title: "New and returning customers",
    description:
      "Customers who ordered each day: first-time buyers and people who had bought before, and what each group spent.",
    columns: [
      { key: "date", header: "Day", type: "date", width: 14 },
      { key: "customers", header: "Customers who ordered", type: "integer", width: 14 },
      { key: "new", header: "New customers", type: "integer", total: true },
      { key: "returning", header: "Returning customers", type: "integer", width: 14 },
      { key: "new_sales", header: "Sales to new customers", type: "money", total: true, width: 16 },
      {
        key: "returning_sales",
        header: "Sales to returning customers",
        type: "money",
        total: true,
        width: 18,
      },
    ],
    rows: async (db, r) => {
      const x = await db.execute<Record<string, string | number>>(sql`
        with s as (${shopOrders(r)}),
        firsts as (select o.user_id, min((so.created_at at time zone ${IST})::date) as first_day
          from seller_orders so join orders o on o.id = so.order_id
          where so.status not in ('payment_pending', 'cancelled', 'rejected') and o.user_id in (select user_id from s)
          group by o.user_id),
        d as (select generate_series(${r.from}::date, ${r.to}::date, interval '1 day')::date as day),
        x as (select s.day, s.user_id, s.total_paise, f.first_day = s.day as is_new from s join firsts f on f.user_id = s.user_id where s.is_sale)
        select to_char(d.day, 'YYYY-MM-DD') as date,
          count(distinct x.user_id)::int as customers,
          count(distinct x.user_id) filter (where x.is_new)::int as new,
          count(distinct x.user_id) filter (where not x.is_new)::int as returning,
          coalesce(sum(x.total_paise) filter (where x.is_new), 0) as new_sales,
          coalesce(sum(x.total_paise) filter (where not x.is_new), 0) as returning_sales
        from d left join x on x.day = d.day group by d.day order by d.day desc`);
      return x.rows.map((c) => ({
        id: String(c.date),
        href: null,
        cells: {
          date: String(c.date),
          customers: num(c.customers),
          new: num(c.new),
          returning: num(c.returning),
          new_sales: money(c.new_sales),
          returning_sales: money(c.returning_sales),
        },
      }));
    },
    headlines: [
      { key: "customers", type: "integer" },
      { key: "new", type: "integer" },
      { key: "returning", type: "integer" },
      { key: "repeat_rate", type: "percent" },
    ],
    headline: async (db, r) => {
      const x = await db.execute<Record<string, number>>(sql`
        with s as (${shopOrders(r)}),
        firsts as (select o.user_id, min((so.created_at at time zone ${IST})::date) as first_day
          from seller_orders so join orders o on o.id = so.order_id
          where so.status not in ('payment_pending', 'cancelled', 'rejected') and o.user_id in (select user_id from s)
          group by o.user_id)
        select count(distinct s.user_id)::int as customers,
          count(distinct s.user_id) filter (where f.first_day >= ${r.from}::date)::int as new
        from s join firsts f on f.user_id = s.user_id where s.is_sale`);
      const f = x.rows[0] ?? ({} as Record<string, number>);
      const customers = num(f.customers);
      const returning = customers - num(f.new);
      return { customers, new: num(f.new), returning, repeat_rate: ratio(returning, customers) };
    },
    chart: {
      type: "integer",
      key: "new",
      points: (rows) =>
        [...rows]
          .reverse()
          .map((r) => ({ date: String(r.cells.date), value: Number(r.cells.new) })),
    },
  },

  seller_performance: {
    title: "Shop performance",
    description:
      "How each shop handled its orders: how many it accepted, how fast, how many it turned down, and how many arrived on time.",
    columns: [
      { key: "shop", header: "Shop", type: "text", width: 28 },
      { key: "received", header: "Orders received", type: "integer", total: true },
      { key: "accept_rate", header: "Accepted", type: "percent" },
      { key: "accept_minutes", header: "Average minutes to accept", type: "minutes", width: 16 },
      {
        key: "reject_rate",
        header: "Turned down or cancelled by the shop",
        type: "percent",
        width: 18,
      },
      { key: "delivered", header: "Delivered", type: "integer", total: true },
      { key: "on_time", header: "On time (1-hour orders)", type: "percent", width: 14 },
      { key: "rating", header: "Rating", type: "text" },
      { key: "sales", header: "Sales", type: "money", total: true, width: 14 },
    ],
    rows: async (db, r) => {
      const x = await db.execute<Record<string, string | number | null>>(sql`
        with s as (${shopOrders(r)}),
        c as (select s.*, ${reached(["confirmed", ...ACCEPTED_OR_LATER, "rejected"])} as was_confirmed, ${reached(ACCEPTED_OR_LATER)} as was_accepted,
          (select extract(epoch from (a.created_at - cf.created_at)) / 60
             from order_status_history a join order_status_history cf on cf.seller_order_id = a.seller_order_id and cf.to_status = 'confirmed'
             where a.seller_order_id = s.id and a.to_status = 'accepted' order by a.created_at limit 1) as accept_min,
          exists (select 1 from order_status_history h where h.seller_order_id = s.id and h.actor_type = 'seller' and h.to_status in ('rejected', 'cancelled')) as shop_refused
          from s)
        select st.id, st.seller_id, st.name, st.rating_avg, st.rating_count,
          count(*) filter (where was_confirmed)::int as received,
          count(*) filter (where was_accepted)::int as accepted,
          avg(accept_min) as accept_minutes,
          count(*) filter (where shop_refused)::int as refused,
          count(*) filter (where c.delivered_at is not null)::int as delivered,
          count(*) filter (where c.delivered_at is not null and c.promised_by is not null)::int as promised,
          count(*) filter (where c.delivered_at is not null and c.promised_by is not null and not coalesce(c.delivered_late, c.delivered_at > c.promised_by))::int as on_time,
          coalesce(sum(c.total_paise) filter (where c.is_sale), 0) as sales
        from c join stores st on st.id = c.store_id
        group by st.id, st.seller_id, st.name, st.rating_avg, st.rating_count
        having count(*) filter (where was_confirmed) > 0
        order by count(*) filter (where was_confirmed) desc, st.name`);
      return x.rows.map((c) => {
        const received = num(c.received);
        return {
          id: String(c.id),
          href: `/sellers/${String(c.seller_id)}`,
          cells: {
            shop: String(c.name),
            received,
            accept_rate: ratio(num(c.accepted), received),
            accept_minutes:
              c.accept_minutes == null ? null : Math.round(Number(c.accept_minutes) * 10) / 10,
            reject_rate: ratio(num(c.refused), received),
            delivered: num(c.delivered),
            on_time: ratio(num(c.on_time), num(c.promised)),
            rating:
              num(c.rating_count) > 0
                ? `${Number(c.rating_avg).toFixed(1)} (${num(c.rating_count)})`
                : null,
            sales: money(c.sales),
          },
        };
      });
    },
    headlines: [
      { key: "shops", type: "integer" },
      { key: "accept_rate", type: "percent" },
      { key: "accept_minutes", type: "minutes", invert: true },
      { key: "on_time", type: "percent" },
    ],
    headline: async (db, r) => {
      const rows = await REPORTS.seller_performance.rows(db, r);
      const received = sumOf(rows, "received");
      const accepted = rows.reduce(
        (a, x) => a + (Number(x.cells.accept_rate) || 0) * Number(x.cells.received),
        0,
      );
      const mins = rows.filter((x) => x.cells.accept_minutes != null);
      const x = await db.execute<Record<string, number>>(sql`
        with s as (${shopOrders(r)})
        select count(*) filter (where delivered_at is not null and promised_by is not null)::int as promised,
          count(*) filter (where delivered_at is not null and promised_by is not null and not coalesce(delivered_late, delivered_at > promised_by))::int as on_time
        from s`);
      const f = x.rows[0] ?? ({} as Record<string, number>);
      return {
        shops: rows.length,
        accept_rate: ratio(Math.round(accepted), received),
        accept_minutes: mins.length
          ? Math.round(
              (mins.reduce(
                (a, m) => a + Number(m.cells.accept_minutes) * Number(m.cells.received),
                0,
              ) /
                Math.max(
                  1,
                  mins.reduce((a, m) => a + Number(m.cells.received), 0),
                )) *
                10,
            ) / 10
          : null,
        on_time: ratio(num(f.on_time), num(f.promised)),
      };
    },
  },

  own_store: {
    title: "Own store",
    description:
      "What the NEIKart own store sold, the margin where the purchase cost is recorded, and the value of the stock on hand.",
    columns: [
      { key: "product", header: "Product", type: "text", width: 36 },
      { key: "units", header: "Units sold", type: "integer", total: true },
      { key: "item_sales", header: "Item sales", type: "money", total: true, width: 14 },
      { key: "sales_ex_gst", header: "Sales before GST", type: "money", total: true, width: 14 },
      { key: "cost", header: "Purchase cost", type: "money", total: true, width: 16 },
      { key: "margin", header: "Margin", type: "money", total: true, width: 14 },
      { key: "margin_pct", header: "Margin %", type: "percent" },
      { key: "on_hand", header: "In stock", type: "integer", total: true },
      { key: "stock_cost", header: "Stock value at cost", type: "money", total: true, width: 16 },
      {
        key: "stock_price",
        header: "Stock value at selling price",
        type: "money",
        total: true,
        width: 18,
      },
    ],
    rows: async (db, r) => {
      const x = await db.execute<Record<string, string | number | null>>(sql`
        with own as (select p.id, p.title from products p join stores st on st.id = p.store_id join sellers se on se.id = st.seller_id
            where se.is_platform_owned and p.deleted_at is null),
        sold as (select i.product_id, sum(i.qty)::int as units, sum(i.item_sales_paise) as item_sales,
            sum(i.item_sales_paise - i.tax_paise) as ex_gst,
            sum(i.qty * v.cost_paise) as cost, bool_and(v.cost_paise is not null) as cost_known,
            sum(i.item_sales_paise - i.tax_paise) filter (where v.cost_paise is not null) as ex_gst_known
          from (${saleItems(r)}) i join product_variants v on v.id = i.variant_id
          where i.product_id in (select id from own) group by i.product_id),
        stock as (select v.product_id, sum(inv.on_hand)::int as on_hand,
            sum(inv.on_hand * v.cost_paise) as stock_cost, sum(inv.on_hand * v.price_paise) as stock_price
          from product_variants v join inventory inv on inv.variant_id = v.id
          where v.product_id in (select id from own) and v.deleted_at is null group by v.product_id)
        select own.id, own.title, coalesce(sold.units, 0) as units, coalesce(sold.item_sales, 0) as item_sales,
          coalesce(sold.ex_gst, 0) as ex_gst, sold.cost, sold.cost_known, sold.ex_gst_known,
          coalesce(stock.on_hand, 0) as on_hand, stock.stock_cost, coalesce(stock.stock_price, 0) as stock_price
        from own left join sold on sold.product_id = own.id left join stock on stock.product_id = own.id
        where sold.units > 0 or stock.on_hand > 0
        order by coalesce(sold.item_sales, 0) desc, own.title`);
      return x.rows.map((c) => {
        const costKnown = c.cost != null && Boolean(c.cost_known);
        const cost = costKnown ? money(c.cost) : null;
        const margin = cost == null ? null : money(c.ex_gst) - cost;
        return {
          id: String(c.id),
          href: `/products/${String(c.id)}`,
          cells: {
            product: String(c.title),
            units: num(c.units as number),
            item_sales: money(c.item_sales),
            sales_ex_gst: money(c.ex_gst),
            cost,
            margin,
            margin_pct: margin == null ? null : ratio(margin, money(c.ex_gst)),
            on_hand: num(c.on_hand as number),
            stock_cost: c.stock_cost == null ? null : money(c.stock_cost),
            stock_price: money(c.stock_price),
          },
        };
      });
    },
    headlines: [
      { key: "item_sales", type: "money" },
      { key: "margin", type: "money" },
      { key: "stock_cost", type: "money", now: true },
      { key: "stock_price", type: "money", now: true },
    ],
    headline: async (db, r) => {
      const rows = await REPORTS.own_store.rows(db, r);
      const withCost = rows.filter((x) => x.cells.margin != null);
      return {
        item_sales: sumOf(rows, "item_sales"),
        margin: withCost.length ? sumOf(withCost, "margin") : null,
        stock_cost: sumOf(rows, "stock_cost"),
        stock_price: sumOf(rows, "stock_price"),
      };
    },
  },

  commission_by_seller: {
    title: "Commission by shop",
    description:
      "The commission NEIKart earned from each shop's sales, the GST on it, and the rate it works out to.",
    columns: [
      { key: "shop", header: "Shop", type: "text", width: 28 },
      { key: "orders", header: "Orders", type: "integer", total: true },
      { key: "item_sales", header: "Item sales", type: "money", total: true, width: 14 },
      { key: "commission", header: "Commission", type: "money", total: true, width: 14 },
      { key: "gst", header: "GST on commission", type: "money", total: true, width: 14 },
      { key: "rate", header: "Effective rate", type: "percent" },
      // Charged to shops on online orders (docs/adr/017-payment-fee.md); not part of the commission rate.
      { key: "payment_fee", header: "Payment fee", type: "money", total: true, width: 14 },
      { key: "payment_fee_gst", header: "GST on payment fee", type: "money", total: true, width: 14 },
    ],
    rows: async (db, r) => {
      const x = await db.execute<Record<string, string | number | boolean>>(sql`
        with s as (${shopOrders(r)})
        select st.id, st.seller_id, st.name, se.is_platform_owned, count(*)::int as orders,
          sum(s.subtotal_paise - s.discount_paise) as item_sales, sum(s.commission_paise) as commission, sum(s.gst_on_commission_paise) as gst,
          sum(s.payment_fee_paise) as payment_fee, sum(s.gst_on_payment_fee_paise) as payment_fee_gst
        from s join stores st on st.id = s.store_id join sellers se on se.id = st.seller_id where s.is_sale
        group by st.id, st.seller_id, st.name, se.is_platform_owned order by sum(s.commission_paise) desc, st.name`);
      return x.rows.map((c) => ({
        id: String(c.id),
        href: `/sellers/${String(c.seller_id)}`,
        emphasis: Boolean(c.is_platform_owned),
        cells: {
          shop: c.is_platform_owned
            ? `${String(c.name)} (own store, no commission)`
            : String(c.name),
          orders: num(c.orders as number),
          item_sales: money(c.item_sales),
          commission: money(c.commission),
          gst: money(c.gst),
          rate: ratio(money(c.commission), money(c.item_sales)),
          payment_fee: money(c.payment_fee),
          payment_fee_gst: money(c.payment_fee_gst),
        },
      }));
    },
    headlines: [
      { key: "commission", type: "money" },
      { key: "gst", type: "money" },
      { key: "rate", type: "percent" },
      { key: "shops", type: "integer" },
    ],
    headline: async (db, r) => {
      const rows = await REPORTS.commission_by_seller.rows(db, r);
      const c = sumOf(rows, "commission");
      return {
        commission: c,
        gst: sumOf(rows, "gst"),
        rate: ratio(c, sumOf(rows, "item_sales")),
        shops: rows.length,
      };
    },
  },

  commission_by_category: {
    title: "Commission by category",
    description:
      "The commission NEIKart earned in each top-level category and the rate it works out to.",
    columns: [
      { key: "category", header: "Category", type: "text", width: 26 },
      { key: "items", header: "Items sold", type: "integer", total: true },
      { key: "item_sales", header: "Item sales", type: "money", total: true, width: 14 },
      { key: "commission", header: "Commission", type: "money", total: true, width: 14 },
      { key: "rate", header: "Effective rate", type: "percent" },
    ],
    rows: async (db, r) => {
      const x = await db.execute<Record<string, string | number | boolean>>(sql`
        select root_path, root_name, bool_or(second_hand) as second_hand, sum(qty)::int as items,
          sum(item_sales_paise) as item_sales, sum(commission_paise) as commission
        from (${saleItems(r)}) i group by root_path, root_name order by sum(commission_paise) desc, root_name`);
      return x.rows.map((c) => ({
        id: String(c.root_path),
        href: null,
        emphasis: Boolean(c.second_hand),
        cells: {
          category: c.second_hand ? `${String(c.root_name)} (second-hand)` : String(c.root_name),
          items: num(c.items as number),
          item_sales: money(c.item_sales),
          commission: money(c.commission),
          rate: ratio(money(c.commission), money(c.item_sales)),
        },
      }));
    },
    headlines: [
      { key: "commission", type: "money" },
      { key: "item_sales", type: "money" },
      { key: "rate", type: "percent" },
      { key: "categories", type: "integer" },
    ],
    headline: async (db, r) => {
      const rows = await REPORTS.commission_by_category.rows(db, r);
      const c = sumOf(rows, "commission");
      const s = sumOf(rows, "item_sales");
      return { commission: c, item_sales: s, rate: ratio(c, s), categories: rows.length };
    },
  },
};

export const reportDef = (id: ReportId) => REPORTS[id];

/** Sums of the columns that add up; a column with no known value at all (no purchase costs yet) has no total. */
function totalsOf(rows: ReportRow[], cols: Col[]): Record<string, number> | null {
  if (!cols.length || !rows.length) return null;
  const out: Record<string, number> = {};
  for (const c of cols)
    if (rows.some((r) => r.cells[c.key] != null)) out[c.key] = sumOf(rows, c.key);
  return out;
}

/** The report's rows for a period, plus totals of every column that adds up. Used by the screen and the tests. */
export async function runReport(
  db: Db,
  id: ReportId,
  r: Range,
  compare = true,
): Promise<ReportResult> {
  const def = REPORTS[id];
  const prev = compare ? previousRange(r) : null;
  const [rows, now, before] = await Promise.all([
    def.rows(db, r),
    def.headline(db, r),
    prev ? def.headline(db, prev) : Promise.resolve(null),
  ]);
  const totalCols = def.columns.filter((c) => c.total);
  return {
    report: id,
    from: r.from,
    to: r.to,
    previous: prev,
    headline: def.headlines.map((h) => ({
      key: h.key,
      type: h.type,
      value: now[h.key] ?? null,
      previous: before && !h.now ? (before[h.key] ?? null) : null,
      invert: Boolean(h.invert),
    })),
    columns: def.columns.map((c) => ({ key: c.key, type: c.type, total: Boolean(c.total) })),
    rows: rows.slice(0, SCREEN_ROWS).map((x) => ({ ...x, emphasis: Boolean(x.emphasis) })),
    totals: totalsOf(rows, totalCols),
    chart: def.chart
      ? { type: def.chart.type, key: def.chart.key, points: def.chart.points(rows) }
      : null,
    truncated: rows.length > SCREEN_ROWS,
    generatedAt: new Date().toISOString(),
  };
}

const run = os.admin.reports.run
  .use(requireStaff("reports.view"))
  .handler(async ({ input, context }) =>
    runReport(context.db, input.report, { from: input.from, to: input.to }, input.compare),
  );

// Downloads: one export kind per report (CSV, Excel with real number/date cells and a totals row, PDF) ------------

const PERIOD = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
const fmtDay = (d: string) => PERIOD.format(new Date(`${d}T00:00:00Z`));
export const periodLabel = (r: Range) =>
  r.from === r.to ? fmtDay(r.from) : `${fmtDay(r.from)} – ${fmtDay(r.to)}`;
const FILE_TYPE: Record<ReportValueType, XlsxCellType> = {
  text: "text",
  integer: "integer",
  money: "money",
  percent: "percent",
  date: "date",
  minutes: "number",
};

for (const id of REPORT_IDS) {
  const def = REPORTS[id];
  registerExport<Range, ReportRow>(`report_${id}`, {
    permission: "reports.view",
    title: (p) => `${def.title}, ${periodLabel(p)}`,
    description: `${def.description} Staff test accounts are left out.`,
    params: ReportRange,
    period: periodLabel,
    columns: def.columns.map((c): ExportColumn<ReportRow> => ({
      header: c.header,
      type: FILE_TYPE[c.type],
      total: c.total,
      width: c.width,
      value: (r) => {
        const v = r.cells[c.key];
        return c.type === "date" && typeof v === "string" ? new Date(`${v}T00:00:00Z`) : v;
      },
    })),
    rows: (db, p) => def.rows(db, p),
  });
}

export const reportsAdminRouter = { reports: { run } };
