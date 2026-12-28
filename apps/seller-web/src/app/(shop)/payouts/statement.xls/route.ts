import type { NextRequest } from "next/server";
import { feeRateForLabel, STATUS_LABEL } from "@toumun/domain";
import { paymentFeeLabel, ts } from "@toumun/i18n/seller";
import { userApi } from "@/lib/session";
import { linesFor, monthParam, netOf, totalsOf } from "@/lib/statement";

const esc = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

type Cell = string | number | null;
/** Text cells stay text (no formula is ever written), money cells are real numbers in rupees. */
const cell = (v: Cell, style?: string) => {
  const s = style ? ` ss:StyleID="${style}"` : "";
  if (v === null) return `<Cell${s}/>`;
  if (typeof v === "number") return `<Cell${s}><Data ss:Type="Number">${v / 100}</Data></Cell>`;
  return `<Cell${s}><Data ss:Type="String">${esc(v)}</Data></Cell>`;
};
const row = (cells: Cell[], style?: string) =>
  `<Row>${cells.map((c, i) => cell(c, typeof c === "number" ? "money" : i === 0 ? style : undefined)).join("")}</Row>`;
const sheet = (name: string, widths: number[], rows: string[]) =>
  `<Worksheet ss:Name="${esc(name)}"><Table>${widths.map((w) => `<Column ss:Width="${w}"/>`).join("")}${rows.join("")}</Table></Worksheet>`;

/**
 * Earnings statement as an Excel workbook (SpreadsheetML 2003 XML): opens in Excel, LibreOffice
 * and Google Sheets without any library. Sheets: Orders, Payouts and Summary.
 */
export async function GET(req: NextRequest) {
  let p;
  try {
    p = await (await userApi()).seller.payouts({});
  } catch (e) {
    console.error("statement.xls", e);
    return new Response(ts("seller.statement.signInAgain"), { status: 401 });
  }
  const month = monthParam(req.nextUrl.searchParams.get("month"));
  const lines = linesFor(p.lines, month);
  const t = totalsOf(lines);
  const head = (cells: string[]) =>
    `<Row ss:StyleID="head">${cells.map((c) => cell(c)).join("")}</Row>`;

  const orders = sheet(
    ts("seller.statement.file.sheetOrders"),
    [110, 80, 110, 80, 90, 80, 80, 90, 90, 80, 60],
    [
      head([
        ts("seller.payouts.col.order"),
        ts("seller.payouts.col.date"),
        ts("seller.payouts.col.status"),
        ts("seller.statement.file.sale"),
        ts("seller.statement.file.discountFunded"),
        ts("seller.statement.file.commission"),
        ts("seller.statement.file.taxesHeld"),
        ts("seller.statement.file.paymentFee"),
        ts("seller.statement.file.refundAdjustment"),
        ts("seller.statement.file.youGet"),
        ts("seller.statement.col.paidOut"),
      ]),
      ...lines.map((l) =>
        row([
          l.subOrderNo,
          l.date.slice(0, 10),
          STATUS_LABEL[l.status],
          l.grossPaise,
          l.discountFundedPaise,
          l.commissionPaise,
          l.taxesPaise,
          l.paymentFeePaise,
          l.refundAdjustmentPaise,
          netOf(l),
          l.settled ? ts("seller.common.yes") : ts("seller.common.no"),
        ]),
      ),
    ],
  );
  const payouts = sheet(
    ts("seller.statement.file.sheetPayouts"),
    [80, 80, 80, 80, 80, 80, 90, 90, 80, 80, 120],
    [
      head([
        ts("seller.statement.from"),
        ts("seller.statement.to"),
        ts("seller.payouts.col.status"),
        ts("seller.statement.file.gross"),
        ts("seller.statement.file.commission"),
        ts("seller.statement.file.taxes"),
        ts("seller.statement.file.paymentFee"),
        ts("seller.statement.file.adjustments"),
        ts("seller.statement.file.paid"),
        ts("seller.statement.file.paidOn"),
        ts("seller.payouts.col.utr"),
      ]),
      ...p.history.map(
        (h) =>
          `<Row>${[
            cell(h.periodStart.slice(0, 10)),
            cell(h.periodEnd.slice(0, 10)),
            cell(h.status),
            cell(h.grossPaise, "money"),
            cell(h.commissionPaise, "money"),
            cell(h.taxesPaise, "money"),
            cell(h.paymentFeePaise, "money"),
            // Signed number: negative adjustments are money taken off.
            `<Cell ss:StyleID="money"><Data ss:Type="Number">${h.adjustmentsPaise / 100}</Data></Cell>`,
            cell(h.netPaise, "money"),
            cell(h.paidAt ? h.paidAt.slice(0, 10) : ""),
            cell(h.utr ?? ""),
          ].join("")}</Row>`,
      ),
    ],
  );
  const summary = sheet(
    ts("seller.statement.summary"),
    [200, 100],
    [
      head([ts("seller.statement.heading"), ""]),
      row([ts("seller.statement.file.shop"), p.account.shopName]),
      row([ts("seller.statement.file.business"), p.account.legalName]),
      row([
        ts("seller.statement.file.gstin"),
        p.account.gstin ?? ts("seller.statement.file.notRegistered"),
      ]),
      row([ts("seller.payouts.col.period"), month ?? ts("seller.statement.file.allOrders")]),
      row([null]),
      row([ts("seller.statement.file.sales"), t.sale]),
      row([ts("seller.statement.file.discountsFunded"), t.discountFunded]),
      row([ts("seller.statement.file.commission"), t.commission]),
      row([ts("seller.statement.file.taxesFull"), t.taxes]),
      row([`${paymentFeeLabel(feeRateForLabel(lines.map((l) => l.paymentFeeBps), p.paymentFee.bps))} (₹)`, t.paymentFee]),
      row([ts("seller.statement.file.refundAdjustments"), t.refunds]),
      row([ts("seller.statement.file.youEarned"), t.net], "bold"),
      row([null]),
      row([ts("seller.statement.file.owedNow"), p.balancePaise]),
      row([ts("seller.statement.file.onTheWay"), p.upcomingPaise]),
    ],
  );

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
<Styles>
<Style ss:ID="head"><Font ss:Bold="1" ss:Color="#FFFFFF"/><Interior ss:Color="#022A6D" ss:Pattern="Solid"/></Style>
<Style ss:ID="money"><NumberFormat ss:Format="#,##0.00"/></Style>
<Style ss:ID="bold"><Font ss:Bold="1"/></Style>
</Styles>
${summary}${orders}${payouts}
</Workbook>`;
  const day = new Date().toISOString().slice(0, 10);
  return new Response(xml, {
    headers: {
      "content-type": "application/vnd.ms-excel; charset=utf-8",
      "content-disposition": `attachment; filename="neikart-earnings-${month ?? day}.xls"`,
      "cache-control": "private, no-store",
    },
  });
}
