import type { NextRequest } from "next/server";
import { ts } from "@toumun/i18n/seller";
import { daysParam, isMoney, reportSections } from "@/lib/report-export";

/** Quotes a cell and defuses spreadsheet formulas (=, +, -, @ at the start). */
const cell = (v: string | number) => {
  const s = String(v);
  return `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replaceAll('"', '""')}"`;
};

/** The reports page as a CSV file that Excel and Google Sheets open directly. ?days=7|30|90 */
export async function GET(req: NextRequest) {
  const days = daysParam(req.nextUrl.searchParams.get("days"));
  let sections;
  try {
    sections = await reportSections(days);
  } catch (e) {
    console.error("reports csv", e);
    return new Response(ts("seller.reports.export.signInAgain"), { status: 401 });
  }
  const lines: string[] = [];
  for (const s of sections) {
    if (lines.length) lines.push("");
    lines.push(cell(s.title));
    lines.push(s.head.map(cell).join(","));
    for (const r of s.rows)
      lines.push(
        r
          .map((v, i) => (typeof v === "number" && isMoney(s, i) ? (v / 100).toFixed(2) : v))
          .map(cell)
          .join(","),
      );
  }
  const csv = "\uFEFF" + lines.join("\r\n");
  const day = new Date().toISOString().slice(0, 10);
  return new Response(csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="neikart-report-${days}d-${day}.csv"`,
      "cache-control": "private, no-store",
    },
  });
}
