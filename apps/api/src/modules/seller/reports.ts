import { sql } from "drizzle-orm";
import type { CategoryReportRow, ProductReportRow } from "@toumun/contracts";
import type { Db } from "../../db";
import { os, sellerCan } from "../../orpc";

const DELIVERED_LIKE = sql`so.status not in ('payment_pending', 'confirmed', 'accepted', 'packed', 'rejected', 'cancelled')`;

const sales = os.reports.sales.use(sellerCan("reports")).handler(async ({ input, context }) => {
  const r = await context.db.execute<{
    date: string;
    orders: number;
    units: number;
    sales: string;
  }>(sql`
    select to_char(d.day, 'YYYY-MM-DD') as date,
      coalesce(count(distinct so.id), 0)::int as orders,
      coalesce(sum(oi.qty), 0)::int as units,
      coalesce(sum(oi.line_total_paise), 0) as sales
    from generate_series(current_date - (${input.days}::int - 1), current_date, interval '1 day') d(day)
    left join seller_orders so on so.store_id = ${context.storeId} and date_trunc('day', so.created_at) = d.day and ${DELIVERED_LIKE}
    left join order_items oi on oi.seller_order_id = so.id
    group by d.day order by d.day`);
  return r.rows.map((x) => ({
    date: x.date,
    orders: x.orders,
    unitsSold: x.units,
    salesPaise: Number(x.sales),
  }));
});

const stock = os.reports.stock.use(sellerCan("reports")).handler(async ({ context }) => {
  const r = await context.db.execute<{
    title: string;
    sku: string;
    on_hand: number;
    price_paise: string;
    status: "ok" | "low" | "out";
  }>(sql`
    select p.title, v.sku, i.on_hand, v.price_paise,
      case when i.on_hand - i.reserved <= 0 then 'out' when i.on_hand - i.reserved <= i.low_stock_at then 'low' else 'ok' end as status
    from product_variants v join products p on p.id = v.product_id join inventory i on i.variant_id = v.id
    where p.store_id = ${context.storeId} and v.is_active and v.deleted_at is null and p.deleted_at is null
    order by status desc, p.title`);
  return r.rows.map((x) => ({
    productTitle: x.title,
    sku: x.sku,
    onHand: x.on_hand,
    valuePaise: x.on_hand * Number(x.price_paise),
    status: x.status,
  }));
});

/** Sales by product, with fast and slow movers, and by category, for the last `days` days (India time). */
export async function reportBreakdown(
  db: Db,
  storeId: string,
  days: number,
): Promise<{ products: ProductReportRow[]; categories: CategoryReportRow[] }> {
  const since = sql`(current_date - (${days}::int - 1))`;
  const [prods, cats] = await Promise.all([
    db.execute<{
      id: string;
      title: string;
      category: string;
      units: number;
      sales: string;
      in_stock: number;
    }>(sql`
      select p.id, p.title, c.name as category,
        coalesce(s.units, 0)::int as units, coalesce(s.sales, 0) as sales,
        (select coalesce(sum(greatest(i.on_hand - i.reserved, 0)), 0)::int from product_variants v join inventory i on i.variant_id = v.id
          where v.product_id = p.id and v.is_active and v.deleted_at is null) as in_stock
      from products p join categories c on c.id = p.category_id
      left join lateral (
        select sum(oi.qty) as units, sum(oi.line_total_paise) as sales from order_items oi join seller_orders so on so.id = oi.seller_order_id
        where oi.product_id = p.id and so.store_id = ${storeId} and so.created_at >= ${since} and ${DELIVERED_LIKE}
      ) s on true
      where p.store_id = ${storeId} and p.deleted_at is null and (p.status in ('active', 'archived') or s.units > 0)
      order by units desc, sales desc, p.title`),
    db.execute<{ category: string; orders: number; units: number; sales: string }>(sql`
      select c.name as category, count(distinct so.id)::int as orders, sum(oi.qty)::int as units, sum(oi.line_total_paise) as sales
      from order_items oi join seller_orders so on so.id = oi.seller_order_id join products p on p.id = oi.product_id join categories c on c.id = p.category_id
      where so.store_id = ${storeId} and so.created_at >= ${since} and ${DELIVERED_LIKE}
      group by c.name order by sales desc`),
  ]);
  // Fast: the top fifth by units sold, and at least 3 sold. Slow: in stock, but sold once or not at all.
  const selling = prods.rows.filter((r) => r.units >= 3);
  const fastCount = Math.max(1, Math.ceil(prods.rows.length / 5));
  const fast = new Set(selling.slice(0, fastCount).map((r) => r.id));
  return {
    products: prods.rows.map((r) => ({
      productId: r.id,
      title: r.title,
      category: r.category,
      unitsSold: r.units,
      salesPaise: Number(r.sales),
      inStock: r.in_stock,
      movement: fast.has(r.id) ? "fast" : r.in_stock > 0 && r.units <= 1 ? "slow" : "steady",
    })),
    categories: cats.rows.map((r) => ({
      category: r.category,
      orders: r.orders,
      unitsSold: r.units,
      salesPaise: Number(r.sales),
    })),
  };
}

const breakdown = os.reports.breakdown
  .use(sellerCan("reports"))
  .handler(({ input, context }) => reportBreakdown(context.db, context.storeId, input.days));

export const reportsRouter = { sales, stock, breakdown };
