import type { NextRequest } from "next/server";
import { ts } from "@toumun/i18n/seller";
import { daysParam, isMoney, reportSections } from "@/lib/report-export";

const esc = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
/** Text cells stay text (no formula is ever written); money is a real number in rupees. */
const cell = (v: string | number, money: boolean) =>
  typeof v === "number"
    ? `<Cell${money ? ' ss:StyleID="money"' : ""}><Data ss:Type="Number">${money ? v / 100 : v}</Data></Cell>`
    : `<Cell><Data ss:Type="String">${esc(v)}</Data></Cell>`;

/**
 * The reports page as an Excel workbook (SpreadsheetML 2003 XML, same as the earnings statement):
 * one sheet each for sales by day, by product, by category, and stock. ?days=7|30|90
 */
export async function GET(req: NextRequest) {
  const days = daysParam(req.nextUrl.searchParams.get("days"));
  let sections;
  try {
    sections = await reportSections(days);
  } catch (e) {
    console.error("reports xls", e);
    return new Response(ts("seller.reports.export.signInAgain"), { status: 401 });
  }
  const sheets = sections.map((s, n) => {
    const name =
      [
        ts("seller.reports.salesByDay"),
        ts("seller.reports.export.sheetByProduct"),
        ts("seller.reports.export.sheetByCategory"),
        ts("seller.reports.stock"),
      ][n] ?? ts("seller.reports.export.sheetN", { n: n + 1 });
    const head = `<Row ss:StyleID="head">${s.head.map((h) => cell(h, false)).join("")}</Row>`;
    const rows = s.rows.map(
      (r) => `<Row>${r.map((v, i) => cell(v, isMoney(s, i))).join("")}</Row>`,
    );
    const cols = s.head.map((_, i) => `<Column ss:Width="${i === 0 ? 200 : 90}"/>`).join("");
    return `<Worksheet ss:Name="${esc(name)}"><Table>${cols}${head}${rows.join("")}</Table></Worksheet>`;
  });
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
<Styles>
<Style ss:ID="head"><Font ss:Bold="1" ss:Color="#FFFFFF"/><Interior ss:Color="#022A6D" ss:Pattern="Solid"/></Style>
<Style ss:ID="money"><NumberFormat ss:Format="#,##0.00"/></Style>
</Styles>
${sheets.join("")}
</Workbook>`;
  const day = new Date().toISOString().slice(0, 10);
  return new Response(xml, {
    headers: {
      "content-type": "application/vnd.ms-excel; charset=utf-8",
      "content-disposition": `attachment; filename="neikart-report-${days}d-${day}.xls"`,
      "cache-control": "private, no-store",
    },
  });
}
