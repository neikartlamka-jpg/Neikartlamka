import { oc } from "@orpc/contract";
import { z } from "zod";

/**
 * Reports (phase2plan.md 4.14): sales by day / category / shop / locality, orders funnel, cancellations and RTO,
 * payment mix (COD share), top products, new vs returning customers, seller performance, own store, commission per
 * shop and per category. Every report has a date range (IST days) and is compared with the period of the same length
 * just before it. Staff test accounts (users.is_test_user) are left out. Money is integer paise.
 *
 * Each report is also an export kind `report_<id>` (CSV, Excel, PDF) through admin.exports.create with
 * params `{ from, to }`.
 */

export const REPORT_IDS = [
  "sales_by_day",
  "sales_by_category",
  "sales_by_seller",
  "sales_by_locality",
  "orders_funnel",
  "cancellations",
  "payment_mix",
  "top_products",
  "customers",
  "seller_performance",
  "own_store",
  "commission_by_seller",
  "commission_by_category",
] as const;
export type ReportId = (typeof REPORT_IDS)[number];

/** Same names as the export column types, so the screen and the files agree. */
export const REPORT_VALUE_TYPES = [
  "text",
  "integer",
  "money",
  "percent",
  "date",
  "minutes",
] as const;
export type ReportValueType = (typeof REPORT_VALUE_TYPES)[number];

/** Longest range one report covers (a year, leap day included). */
export const REPORT_MAX_DAYS = 366;

const Day = z.iso.date();

export const ReportRange = z
  .object({ from: Day, to: Day })
  .strict()
  .refine((r) => r.from <= r.to, {
    message: "The start date must be on or before the end date",
    path: ["from"],
  })
  .refine(
    (r) =>
      (Date.parse(`${r.to}T00:00:00Z`) - Date.parse(`${r.from}T00:00:00Z`)) / 86_400_000 <
      REPORT_MAX_DAYS,
    { message: "Choose a period of a year or less", path: ["to"] },
  );
export type ReportRange = z.infer<typeof ReportRange>;

export const ReportRunInput = z
  .object({
    report: z.enum(REPORT_IDS),
    from: Day,
    to: Day,
    /** Also work out the headline numbers for the period of the same length just before. */
    compare: z.boolean().default(true),
  })
  .strict()
  .refine((r) => r.from <= r.to, {
    message: "The start date must be on or before the end date",
    path: ["from"],
  })
  .refine(
    (r) =>
      (Date.parse(`${r.to}T00:00:00Z`) - Date.parse(`${r.from}T00:00:00Z`)) / 86_400_000 <
      REPORT_MAX_DAYS,
    { message: "Choose a period of a year or less", path: ["to"] },
  );
export type ReportRunInput = z.input<typeof ReportRunInput>;

const Cell = z.union([z.string(), z.number(), z.null()]);

export const ReportResult = z.object({
  report: z.enum(REPORT_IDS),
  from: z.string(),
  to: z.string(),
  /** The period compared with (same number of days, just before), or null when not asked for. */
  previous: z.object({ from: z.string(), to: z.string() }).nullable(),
  /** Headline numbers; `previous` is the same number for the previous period. */
  headline: z.array(
    z.object({
      key: z.string(),
      type: z.enum(REPORT_VALUE_TYPES),
      value: z.number().nullable(),
      previous: z.number().nullable(),
      /** Lower is better (cancellation rate…). */
      invert: z.boolean(),
    }),
  ),
  columns: z.array(
    z.object({ key: z.string(), type: z.enum(REPORT_VALUE_TYPES), total: z.boolean() }),
  ),
  rows: z.array(
    z.object({
      id: z.string(),
      /** Where the row opens in the panel, if anywhere. */
      href: z.string().nullable(),
      cells: z.record(z.string(), Cell),
      /** A line that sums others or stands apart (e.g. "Second-hand" in sales by category). */
      emphasis: z.boolean(),
    }),
  ),
  /** Sum of each column marked `total`, over every row (null when nothing adds up). */
  totals: z.record(z.string(), z.number()).nullable(),
  /** One series per day for the line chart, when the report has one. */
  chart: z
    .object({
      type: z.enum(["money", "integer", "percent"]),
      key: z.string(),
      points: z.array(z.object({ date: z.string(), value: z.number() })),
    })
    .nullable(),
  /** More rows exist than shown on screen (the download has them all). */
  truncated: z.boolean(),
  generatedAt: z.string(),
});
export type ReportResult = z.infer<typeof ReportResult>;

export const adminReportsContract = {
  reports: {
    /** One report for a period, with the previous period's headline numbers. reports.view. */
    run: oc.input(ReportRunInput).output(ReportResult),
  },
};
