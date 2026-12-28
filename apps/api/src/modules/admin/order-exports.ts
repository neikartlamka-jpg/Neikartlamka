/**
 * CSV / Excel / PDF downloads for orders and delivery (phase2plan.md 4.4, 4.11, 4.14; lib/exports.ts registry).
 * Personal data stays out: orders carry the customer's name and locality, never phone numbers or addresses.
 */
import { sql } from "drizzle-orm";
import { z } from "zod";
import { STATUS_LABEL, type OrderStatus } from "@toumun/domain";
import type { Db } from "../../db";
import { registerExport } from "../../lib/exports";
import { onTimeByDay, onTimeStages } from "./ops";

const Period = z
  .object({ from: z.iso.date(), to: z.iso.date() })
  .strict()
  .refine((p) => p.from <= p.to, { message: "must start before it ends", path: ["to"] })
  .refine((p) => (Date.parse(p.to) - Date.parse(p.from)) / 86_400_000 <= 366, { message: "can cover at most a year", path: ["to"] });
type Period = z.infer<typeof Period>;

type OrderExportRow = {
  order_no: string;
  sub_order_no: string;
  placed_at: Date;
  customer: string;
  locality: string;
  pincode: string;
  store_name: string;
  payment_method: string;
  payment_status: string;
  status: OrderStatus;
  item_count: number;
  subtotal_paise: string;
  delivery_fee_paise: string;
  total_paise: string;
  commission_paise: string;
  payment_fee: string;
  payable_paise: string;
  refunded_paise: string;
  express: boolean;
  delivered_at: Date | null;
  delivered_late: boolean | null;
};

registerExport<Period, OrderExportRow>("orders", {
  permission: "orders.view",
  title: "Orders",
  description: "Every shop order placed in the period: customer, shop, payment, status, money and refunds.",
  params: Period as unknown as z.ZodType<Period>,
  period: (p) => `${p.from} to ${p.to}`,
  columns: [
    { header: "Order", type: "text", value: (r) => r.order_no, width: 16 },
    { header: "Shop order", type: "text", value: (r) => r.sub_order_no, width: 18 },
    { header: "Placed", type: "datetime", value: (r) => r.placed_at, width: 18 },
    { header: "Customer", type: "text", value: (r) => r.customer, width: 20 },
    { header: "Locality", type: "text", value: (r) => r.locality, width: 16 },
    { header: "Pincode", type: "text", value: (r) => r.pincode, width: 9 },
    { header: "Shop", type: "text", value: (r) => r.store_name, width: 22 },
    { header: "Payment", type: "text", value: (r) => (r.payment_method === "cod" ? "Cash on delivery" : "Online"), width: 14 },
    { header: "Payment status", type: "text", value: (r) => r.payment_status.replaceAll("_", " "), width: 14 },
    { header: "Status", type: "text", value: (r) => STATUS_LABEL[r.status] ?? r.status, width: 16 },
    { header: "Items", type: "integer", total: true, value: (r) => r.item_count, width: 7 },
    { header: "Items value", type: "money", total: true, value: (r) => Number(r.subtotal_paise), width: 12 },
    { header: "Delivery", type: "money", total: true, value: (r) => Number(r.delivery_fee_paise), width: 10 },
    { header: "Total", type: "money", total: true, value: (r) => Number(r.total_paise), width: 12 },
    { header: "Commission", type: "money", total: true, value: (r) => Number(r.commission_paise), width: 12 },
    { header: "Payment fee + GST", type: "money", total: true, value: (r) => Number(r.payment_fee), width: 12 },
    { header: "Owed to shop", type: "money", total: true, value: (r) => Number(r.payable_paise), width: 12 },
    { header: "Refunded", type: "money", total: true, value: (r) => Number(r.refunded_paise), width: 11 },
    { header: "Within 1 hour", type: "text", value: (r) => (r.express ? (r.delivered_late == null ? "Promised" : r.delivered_late ? "Late" : "On time") : ""), width: 12 },
    { header: "Delivered", type: "datetime", value: (r) => r.delivered_at, width: 18 },
  ],
  rows: async (db: Db, p) => {
    const r = await db.execute<OrderExportRow>(sql`
      select o.order_no, so.sub_order_no, o.placed_at, coalesce(o.address->>'name', '') as customer, coalesce(o.address->>'locality', '') as locality,
        coalesce(o.address->>'pincode', '') as pincode, st.name as store_name, o.payment_method, o.payment_status, so.status,
        (select coalesce(sum(qty), 0)::int from order_items where seller_order_id = so.id) as item_count,
        so.subtotal_paise, so.delivery_fee_paise, so.total_paise, so.commission_paise,
        (so.payment_fee_paise + so.gst_on_payment_fee_paise) as payment_fee, so.payable_paise,
        (select coalesce(sum(amount_paise), 0) from refunds where seller_order_id = so.id and status = 'processed') as refunded_paise,
        so.promised_by is not null as express, so.delivered_at, so.delivered_late
      from seller_orders so join orders o on o.id = so.order_id join stores st on st.id = so.store_id
      where (o.placed_at at time zone 'Asia/Kolkata')::date between ${p.from}::date and ${p.to}::date
      order by o.placed_at, so.sub_order_no`);
    return r.rows;
  },
});

const Days = z.object({ days: z.coerce.number().int().min(1).max(365).default(30) }).strict();
type Days = z.infer<typeof Days>;

type OnTimeExportRow = {
  group: string;
  name: string;
  delivered: number;
  onTime: number;
  late: number;
  percent: number | null;
  avgLate: number | null;
};

registerExport<Days, OnTimeExportRow>("on_time_deliveries", {
  permission: "reports.view",
  title: (p) => `Delivery within 1 hour, last ${p.days} days`,
  description:
    "Share of Lamka town orders delivered within the hour, by day, by shop and by rider, and the average minutes to accept, pack, pick up and deliver.",
  params: Days,
  period: (p) => `Last ${p.days} days`,
  columns: [
    { header: "By", type: "text", value: (r) => r.group, width: 10 },
    { header: "Day, shop or rider", type: "text", value: (r) => r.name, width: 26 },
    { header: "Delivered", type: "integer", value: (r) => r.delivered, width: 10 },
    { header: "On time", type: "integer", value: (r) => r.onTime, width: 9 },
    { header: "Late", type: "integer", value: (r) => r.late, width: 7 },
    { header: "On time share", type: "percent", value: (r) => (r.percent == null ? null : r.percent / 100), width: 12 },
    { header: "Average minutes late / minutes", type: "number", value: (r) => r.avgLate, width: 14 },
  ],
  rows: async (db: Db, p) => {
    const agg = sql`count(*)::int as delivered, count(*) filter (where late)::int as late, avg(late_min) filter (where late) as late_min`;
    const base = sql`
      with d as (
        select st.name as store_name, coalesce(nullif(ru.name, ''), 'Rider') as rider_name, sh.rider_user_id,
          coalesce(so.delivered_late, so.delivered_at > so.promised_by) as late, extract(epoch from (so.delivered_at - so.promised_by)) / 60 as late_min
        from seller_orders so join stores st on st.id = so.store_id
        left join lateral (select rider_user_id from shipments where seller_order_id = so.id and kind = 'forward' order by created_at desc limit 1) sh on true
        left join users ru on ru.id = sh.rider_user_id
        where so.promised_by is not null and so.delivered_at is not null and so.delivered_at >= now() - make_interval(days => ${p.days}))`;
    type G = { name: string; delivered: number; late: number; late_min: string | null };
    const [shops, riders, days, stages] = await Promise.all([
      db.execute<G>(sql`${base} select store_name as name, ${agg} from d group by store_name order by store_name`),
      db.execute<G>(sql`${base} select rider_name as name, ${agg} from d where rider_user_id is not null group by rider_user_id, rider_name order by rider_name`),
      onTimeByDay(db, p.days),
      onTimeStages(db, p.days),
    ]);
    const row = (group: string, x: G): OnTimeExportRow => ({
      group,
      name: x.name,
      delivered: x.delivered,
      onTime: x.delivered - x.late,
      late: x.late,
      percent: x.delivered ? Math.round(((x.delivered - x.late) / x.delivered) * 100) : null,
      avgLate: x.late_min == null ? null : Math.round(Number(x.late_min)),
    });
    const stage = (name: string, v: number | null): OnTimeExportRow => ({ group: "Step", name, delivered: 0, onTime: 0, late: 0, percent: null, avgLate: v });
    return [
      ...days.map((d) => ({ group: "Day", name: d.date, delivered: d.delivered, onTime: d.onTime, late: d.late, percent: d.onTimePercent, avgLate: d.avgLateMinutes })),
      ...shops.rows.map((x) => row("Shop", x)),
      ...riders.rows.map((x) => row("Rider", x)),
      stage("Minutes to accept", stages.accept),
      stage("Minutes to packed", stages.pack),
      stage("Minutes to pick up", stages.pickUp),
      stage("Minutes to delivered", stages.deliver),
    ];
  },
});

type ShipmentExportRow = {
  sub_order_no: string;
  store_name: string;
  kind: string;
  carrier: string;
  courier: string | null;
  awb: string | null;
  rider: string | null;
  status: OrderStatus;
  attempts: number;
  created_at: Date;
  picked_at: Date | null;
  delivered_at: Date | null;
};

registerExport<Period, ShipmentExportRow>("shipments", {
  permission: "orders.view",
  title: "Shipments",
  description: "Every delivery and return pickup created in the period, with the courier, tracking number and rider.",
  params: Period as unknown as z.ZodType<Period>,
  period: (p) => `${p.from} to ${p.to}`,
  columns: [
    { header: "Shop order", type: "text", value: (r) => r.sub_order_no, width: 18 },
    { header: "Shop", type: "text", value: (r) => r.store_name, width: 22 },
    { header: "Kind", type: "text", value: (r) => (r.kind === "return" ? "Return pickup" : "Delivery"), width: 13 },
    { header: "Carried by", type: "text", value: (r) => (r.carrier === "platform_rider" ? "NEIKart rider" : r.carrier === "seller" ? "Shop" : "Courier"), width: 13 },
    { header: "Courier", type: "text", value: (r) => r.courier ?? "", width: 14 },
    { header: "Tracking number", type: "text", value: (r) => r.awb ?? "", width: 18 },
    { header: "Rider", type: "text", value: (r) => r.rider ?? "", width: 16 },
    { header: "Status", type: "text", value: (r) => STATUS_LABEL[r.status] ?? r.status, width: 16 },
    { header: "Attempts", type: "integer", value: (r) => r.attempts, width: 9 },
    { header: "Created", type: "datetime", value: (r) => r.created_at, width: 18 },
    { header: "Picked up", type: "datetime", value: (r) => r.picked_at, width: 18 },
    { header: "Delivered", type: "datetime", value: (r) => r.delivered_at, width: 18 },
  ],
  rows: async (db: Db, p) => {
    const r = await db.execute<ShipmentExportRow>(sql`
      select so.sub_order_no, st.name as store_name, s.kind, s.carrier, coalesce(c.name, s.courier_name) as courier, s.awb, nullif(ru.name, '') as rider,
        so.status, s.attempts, s.created_at, s.picked_at, s.delivered_at
      from shipments s join seller_orders so on so.id = s.seller_order_id join stores st on st.id = so.store_id
      left join couriers c on c.id = s.courier_id left join users ru on ru.id = s.rider_user_id
      where (s.created_at at time zone 'Asia/Kolkata')::date between ${p.from}::date and ${p.to}::date
      order by s.created_at`);
    return r.rows;
  },
});
