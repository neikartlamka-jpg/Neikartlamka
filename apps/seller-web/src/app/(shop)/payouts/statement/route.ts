import { STATUS_LABEL } from "@toumun/domain";
import { ts } from "@toumun/i18n/seller";
import { userApi } from "@/lib/session";
import { netOf } from "@/lib/statement";

const rupees = (paise: number) => (paise / 100).toFixed(2);
/** Quotes a cell and defuses spreadsheet formulas (=, +, -, @ at the start). */
const cell = (v: string | number) => {
  const s = String(v);
  return `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replaceAll('"', '""')}"`;
};

/** Earnings statement as a CSV file that Excel and Google Sheets open directly. */
export async function GET() {
  let p;
  try {
    p = await (await userApi()).seller.payouts({});
  } catch (e) {
    console.error("statement", e);
    return new Response(ts("seller.statement.signInAgain"), { status: 401 });
  }
  const rows = [
    [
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
    ],
    ...p.lines.map((l) => [
      l.subOrderNo,
      l.date.slice(0, 10),
      STATUS_LABEL[l.status],
      rupees(l.grossPaise),
      rupees(l.discountFundedPaise),
      rupees(l.commissionPaise),
      rupees(l.taxesPaise),
      rupees(l.paymentFeePaise),
      rupees(l.refundAdjustmentPaise),
      rupees(netOf(l)),
      l.settled ? ts("seller.common.yes") : ts("seller.common.no"),
    ]),
    [],
    [ts("seller.payouts.owedNow"), "", "", "", "", "", "", "", "", rupees(p.balancePaise), ""],
    [ts("seller.payouts.onTheWay"), "", "", "", "", "", "", "", "", rupees(p.upcomingPaise), ""],
  ];
  const csv = "\uFEFF" + rows.map((r) => r.map(cell).join(",")).join("\r\n");
  const day = new Date().toISOString().slice(0, 10);
  return new Response(csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="neikart-earnings-${day}.csv"`,
      "cache-control": "private, no-store",
    },
  });
}
