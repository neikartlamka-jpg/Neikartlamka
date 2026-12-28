import type { Context as HonoContext } from "hono";
import { sql } from "drizzle-orm";
import { sellerCan, type CategoryReportRow, type ProductReportRow } from "@toumun/contracts";
import { formatDate } from "@toumun/utils/date";
import { db } from "../../db";
import { INK_2, NAVY, PdfDocument, rs } from "../../lib/pdf";
import { PLATFORM_STORE_MESSAGE } from "../../orpc";
import { jsonError, pdfResponse, sessionUser } from "./documents";
import { reportBreakdown } from "./reports";

export interface ReportData {
  shopName: string;
  days: number;
  daily: { date: string; orders: number; units: number; salesPaise: number }[];
  products: ProductReportRow[];
  categories: CategoryReportRow[];
  stock: {
    title: string;
    sku: string;
    onHand: number;
    valuePaise: number;
    status: "ok" | "low" | "out";
  }[];
}

const MOVEMENT = { fast: "Fast", steady: "Steady", slow: "Slow" } as const;
const STOCK = { ok: "In stock", low: "Running low", out: "Out of stock" } as const;
const plain = (p: number) => rs(p).replace("Rs. ", "");

/** The seller's sales and stock report as an A4 PDF: same figures as seller-web /reports. */
export function reportPdf(r: ReportData): Uint8Array {
  const doc = new PdfDocument({
    title: `NEIKart sales report, last ${r.days} days`,
    author: r.shopName,
  });
  const m = doc.margin;
  const right = doc.width - m;
  const total = r.daily.reduce(
    (a, d) => ({
      orders: a.orders + d.orders,
      units: a.units + d.units,
      paise: a.paise + d.salesPaise,
    }),
    { orders: 0, units: 0, paise: 0 },
  );

  doc.text("NEIKART SALES REPORT", m, doc.y + 9, { font: "bold", size: 9, color: NAVY });
  doc.text(r.shopName, m, doc.y + 30, { font: "bold", size: 18 });
  doc.y += 40;
  const first = r.daily[0]?.date;
  const last = r.daily.at(-1)?.date;
  doc.paragraph(
    `Last ${r.days} days${first && last ? `: ${formatDate(`${first}T00:00:00+05:30`)} to ${formatDate(`${last}T00:00:00+05:30`)}` : ""}. Printed ${formatDate(new Date())}.`,
    { size: 9, color: INK_2 },
  );
  doc.y += 4;
  doc.line(m, doc.y, right, doc.y, { width: 1.5, color: NAVY });
  doc.y += 14;

  const kpis: [string, string][] = [
    ["Sales", rs(total.paise)],
    ["Orders", String(total.orders)],
    ["Items sold", String(total.units)],
  ];
  for (const [k, v] of kpis) {
    doc.text(k, m, doc.y + 12, { size: 9.5, color: INK_2 });
    doc.text(v, m, doc.y + 12, { size: 9.5, font: "bold", align: "right", width: 220 });
    doc.y += 16;
  }

  const section = (title: string) => {
    doc.y += 8;
    doc.rule({ gap: 10 });
    doc.text(title, m, doc.y + 10, { font: "bold", size: 11 });
    doc.y += 18;
  };

  section("Sales by product");
  if (r.products.length === 0) doc.paragraph("No products yet.", { size: 9, color: INK_2 });
  else
    doc.table(
      [
        { header: "Product", width: 200 },
        { header: "Category", width: 110 },
        { header: "Sold", width: 45, align: "right" },
        { header: "Sales", width: 70, align: "right" },
        { header: "In stock", width: 50, align: "right" },
        { header: "Selling", width: 40 },
      ],
      r.products.map((p) => [
        p.title,
        p.category,
        String(p.unitsSold),
        plain(p.salesPaise),
        String(p.inStock),
        MOVEMENT[p.movement],
      ]),
      { size: 8, zebra: true },
    );

  section("Sales by category");
  if (r.categories.length === 0)
    doc.paragraph("No sales in this period.", { size: 9, color: INK_2 });
  else
    doc.table(
      [
        { header: "Category", width: 250 },
        { header: "Orders", width: 80, align: "right" },
        { header: "Items sold", width: 80, align: "right" },
        { header: "Sales", width: 105, align: "right" },
      ],
      r.categories.map((c) => [
        c.category,
        String(c.orders),
        String(c.unitsSold),
        plain(c.salesPaise),
      ]),
      { size: 8, zebra: true },
    );

  section("Sales by day");
  doc.table(
    [
      { header: "Day", width: 200 },
      { header: "Orders", width: 100, align: "right" },
      { header: "Items sold", width: 100, align: "right" },
      { header: "Sales", width: 115, align: "right" },
    ],
    [...r.daily]
      .reverse()
      .map((d) => [
        formatDate(`${d.date}T00:00:00+05:30`),
        String(d.orders),
        String(d.units),
        plain(d.salesPaise),
      ]),
    { size: 8, zebra: true },
  );

  section("Stock");
  if (r.stock.length === 0) doc.paragraph("No stock recorded.", { size: 9, color: INK_2 });
  else
    doc.table(
      [
        { header: "Item", width: 220 },
        { header: "SKU", width: 100 },
        { header: "In stock", width: 55, align: "right" },
        { header: "Value", width: 70, align: "right" },
        { header: "Status", width: 70 },
      ],
      r.stock.map((s) => [s.title, s.sku, String(s.onHand), plain(s.valuePaise), STOCK[s.status]]),
      { size: 8, zebra: true },
    );
  doc.y += 6;
  doc.paragraph(
    "Amounts in Indian rupees (Rs.). Sales count orders that have left the shop (ready for pickup or later); cancelled and rejected orders are left out. Stock value is at your selling prices.",
    {
      size: 8,
      color: INK_2,
    },
  );
  return doc.toBytes();
}

/** GET /pdf/report?days=7..90 — the shop's sales and stock report. Shop members whose role includes reports. */
export async function reportPdfRoute(c: HonoContext) {
  const user = await sessionUser(c);
  if (!user) return jsonError(401, "Please sign in to download your report.");
  const r = await db.execute<{
    store_id: string;
    store_name: string;
    role: string;
    status: string;
    is_platform_owned: boolean;
  }>(sql`
    select st.id as store_id, st.name as store_name, m.role, se.status, se.is_platform_owned from seller_members m join sellers se on se.id = m.seller_id
    join stores st on st.seller_id = se.id and st.deleted_at is null
    where m.user_id = ${user.id} order by se.is_platform_owned, (m.role = 'owner') desc, st.created_at limit 1`);
  const mem = r.rows[0];
  if (!mem || (mem.status !== "active" && mem.status !== "suspended"))
    return jsonError(403, "This account isn't linked to a live shop.");
  if (mem.is_platform_owned) return jsonError(403, PLATFORM_STORE_MESSAGE);
  if (!sellerCan(mem.role, "reports"))
    return jsonError(403, "Your role in this shop can't see reports. Ask the shop owner.");
  const days = Number(c.req.query("days") ?? 30);
  if (!Number.isInteger(days) || days < 1 || days > 90)
    return jsonError(400, "Choose a period of 1 to 90 days.");

  const storeId = mem.store_id;
  // Same rules as the reports procedures (modules/seller/reports.ts).
  const [daily, breakdown, stock] = await Promise.all([
    db.execute<{ date: string; orders: number; units: number; sales: string }>(sql`
      select to_char(d.day, 'YYYY-MM-DD') as date, coalesce(count(distinct so.id), 0)::int as orders,
        coalesce(sum(oi.qty), 0)::int as units, coalesce(sum(oi.line_total_paise), 0) as sales
      from generate_series(current_date - (${days}::int - 1), current_date, interval '1 day') d(day)
      left join seller_orders so on so.store_id = ${storeId} and date_trunc('day', so.created_at) = d.day
        and so.status not in ('payment_pending', 'confirmed', 'accepted', 'packed', 'rejected', 'cancelled')
      left join order_items oi on oi.seller_order_id = so.id
      group by d.day order by d.day`),
    reportBreakdown(db, storeId, days),
    db.execute<{
      title: string;
      sku: string;
      on_hand: number;
      price_paise: string;
      status: "ok" | "low" | "out";
    }>(sql`
      select p.title, v.sku, i.on_hand, v.price_paise,
        case when i.on_hand - i.reserved <= 0 then 'out' when i.on_hand - i.reserved <= i.low_stock_at then 'low' else 'ok' end as status
      from product_variants v join products p on p.id = v.product_id join inventory i on i.variant_id = v.id
      where p.store_id = ${storeId} and v.is_active and v.deleted_at is null and p.deleted_at is null
      order by status desc, p.title`),
  ]);
  const bytes = reportPdf({
    shopName: mem.store_name,
    days,
    daily: daily.rows.map((d) => ({
      date: d.date,
      orders: d.orders,
      units: d.units,
      salesPaise: Number(d.sales),
    })),
    ...breakdown,
    stock: stock.rows.map((s) => ({
      title: s.title,
      sku: s.sku,
      onHand: s.on_hand,
      valuePaise: s.on_hand * Number(s.price_paise),
      status: s.status,
    })),
  });
  return pdfResponse(bytes, `neikart-report-last-${days}-days.pdf`);
}
