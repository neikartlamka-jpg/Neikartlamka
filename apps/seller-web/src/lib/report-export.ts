import { ts } from "@toumun/i18n/seller";
import { userApi } from "@/lib/session";

export const REPORT_RANGES = [7, 30, 90] as const;

/** ?days=7|30|90, anything else is 30 (same as the reports page). */
export const daysParam = (v: string | null) => REPORT_RANGES.find((d) => String(d) === v) ?? 30;

const MOVEMENT = {
  fast: ts("seller.reports.fastMover"),
  steady: ts("seller.reports.steady"),
  slow: ts("seller.reports.slowMover"),
} as const;
const STOCK = {
  ok: ts("seller.reports.stockInStock"),
  low: ts("seller.reports.stockRunningLow"),
  out: ts("seller.reports.stockOut"),
} as const;

type Cell = string | number;
export interface ReportSection {
  title: string;
  head: string[];
  /** Numbers are money in paise when the column title ends in "(₹)", otherwise plain counts. */
  rows: Cell[][];
}

/** Everything on the reports page as tables: sales by day, by product, by category, and stock. */
export async function reportSections(days: number): Promise<ReportSection[]> {
  const api = await userApi();
  const [sales, breakdown, stock] = await Promise.all([
    api.reports.sales({ days }),
    api.reports.breakdown({ days }),
    api.reports.stock({}),
  ]);
  return [
    {
      title: ts("seller.reports.export.salesByDayTitle", { days }),
      head: [
        ts("seller.reports.col.day"),
        ts("seller.reports.orders"),
        ts("seller.reports.itemsSold"),
        ts("seller.reports.col.salesRs"),
      ],
      rows: sales.map((r) => [r.date, r.orders, r.unitsSold, r.salesPaise]),
    },
    {
      title: ts("seller.reports.salesByProduct"),
      head: [
        ts("seller.reports.col.product"),
        ts("seller.reports.col.category"),
        ts("seller.reports.itemsSold"),
        ts("seller.reports.col.salesRs"),
        ts("seller.reports.col.inStock"),
        ts("seller.reports.col.movement"),
      ],
      rows: breakdown.products.map((r) => [
        r.title,
        r.category,
        r.unitsSold,
        r.salesPaise,
        r.inStock,
        MOVEMENT[r.movement],
      ]),
    },
    {
      title: ts("seller.reports.salesByCategory"),
      head: [
        ts("seller.reports.col.category"),
        ts("seller.reports.orders"),
        ts("seller.reports.itemsSold"),
        ts("seller.reports.col.salesRs"),
      ],
      rows: breakdown.categories.map((r) => [r.category, r.orders, r.unitsSold, r.salesPaise]),
    },
    {
      title: ts("seller.reports.export.stockToday"),
      head: [
        ts("seller.reports.col.product"),
        ts("seller.reports.col.sku"),
        ts("seller.reports.col.inStock"),
        ts("seller.reports.col.valueRs"),
        ts("seller.reports.col.status"),
      ],
      rows: stock.map((r) => [r.productTitle, r.sku, r.onHand, r.valuePaise, STOCK[r.status]]),
    },
  ];
}

/** Whether column `i` of a section holds money (paise). */
export const isMoney = (s: ReportSection, i: number) => s.head[i]!.endsWith("(₹)");
