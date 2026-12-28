import type { Metadata } from "next";
import { Bank, DownloadSimple, FilePdf, Wallet } from "@phosphor-icons/react/ssr";
import { buttonClass, cn } from "@toumun/ui-web";
import { Chip, Empty, Kpi, KpiStrip, PageHeader, Panel, td, th } from "@/components/hub";
import { formatDate } from "@toumun/utils/date";
import { money } from "@/lib/format";
import { requirePermission, userApi } from "@/lib/session";
import { LOST, netOf, totalsOf } from "@/lib/statement";
import { ScrollRegion } from "@/components/scroll-region";
import { paymentFeeLabel, ts } from "@toumun/i18n/seller";
import { feeRateForLabel } from "@toumun/domain";

export const metadata: Metadata = { title: ts("seller.payouts.title") };

const DONE = new Set(["delivered"]);
const PAYOUT_TONE = {
  paid: "success",
  scheduled: "navy",
  processing: "info",
  failed: "danger",
  on_hold: "warning",
} as const;
const PAYOUT_LABEL = {
  paid: ts("seller.payouts.status.paid"),
  scheduled: ts("seller.payouts.status.scheduled"),
  processing: ts("seller.payouts.status.processing"),
  failed: ts("seller.payouts.status.failed"),
  on_hold: ts("seller.payouts.status.onHold"),
} as const;
const signed = (p: number) => (p === 0 ? "—" : `${p < 0 ? "−" : "+"}${money(Math.abs(p))}`);

export default async function PayoutsPage() {
  await requirePermission("payouts");
  const api = await userApi();
  const [p, home] = await Promise.all([api.seller.payouts({}), api.seller.home({})]);
  const t = totalsOf(p.lines);
  const fees = t.commission + t.paymentFee + t.taxes;
  const feeLabel = paymentFeeLabel(feeRateForLabel(p.lines.map((l) => l.paymentFeeBps), p.paymentFee.bps));
  return (
    <div>
      <PageHeader
        title={ts("seller.payouts.title")}
        description={ts("seller.payouts.description")}
        actions={
          p.lines.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              <a href="/statement" className={buttonClass({ variant: "secondary", size: "sm" })}>
                <FilePdf size={16} aria-hidden /> {ts("seller.payouts.statementPdf")}
              </a>
              <a
                href="/payouts/statement.xls"
                download
                className={buttonClass({ variant: "secondary", size: "sm" })}
              >
                <DownloadSimple size={16} aria-hidden /> {ts("seller.reports.excel")}
              </a>
              <a
                href="/payouts/statement"
                download
                className={buttonClass({ variant: "secondary", size: "sm" })}
              >
                <DownloadSimple size={16} aria-hidden /> {ts("seller.reports.csv")}
              </a>
            </div>
          ) : null
        }
      />

      <KpiStrip>
        <Kpi
          label={ts("seller.payouts.owedNow")}
          value={money(p.balancePaise)}
          sub={<span className="text-caption text-ink-3">{ts("seller.payouts.owedNowSub")}</span>}
        />
        <Kpi
          label={ts("seller.payouts.onTheWay")}
          value={money(p.upcomingPaise)}
          sub={<span className="text-caption text-ink-3">{ts("seller.payouts.onTheWaySub")}</span>}
        />
        <Kpi
          label={ts("seller.payouts.totalEarnings")}
          value={money(home.totals.earningsPaise)}
          sub={
            <span className="text-caption text-ink-3">{ts("seller.payouts.totalEarningsSub")}</span>
          }
        />
        <Kpi
          label={ts("seller.payouts.paidToBank")}
          value={money(home.totals.completedPayoutPaise)}
          sub={<span className="text-caption text-ink-3">{ts("seller.payouts.paidToBankSub")}</span>}
        />
      </KpiStrip>

      <Panel
        title={ts("seller.payouts.lines.title")}
        id="lines"
        description={
          p.lines.length
            ? ts("seller.payouts.lines.summary", { count: p.lines.length, fees: money(fees) }) +
              (t.discountFunded
                ? ts("seller.payouts.lines.summaryDiscount", { amount: money(t.discountFunded) })
                : "") +
              (t.refunds ? ts("seller.payouts.lines.summaryRefunds", { amount: money(t.refunds) }) : "")
            : undefined
        }
        className="mt-4"
      >
        {p.lines.length === 0 ? (
          <Empty
            icon={<Wallet size={24} aria-hidden />}
            title={ts("seller.payouts.lines.emptyTitle")}
            body={ts("seller.payouts.lines.emptyBody")}
          />
        ) : (
          <ScrollRegion className="max-h-[70vh] overflow-auto" label={ts("seller.payouts.lines.scrollLabel")}>
            {/* Ten columns: tighter padding, two-line headers and amounts that never break ("−₹2.85" on one line). */}
            <table className="w-full min-w-[58rem] text-left text-body-sm [&_td]:px-3 [&_td]:whitespace-nowrap [&_th]:px-3 [&_thead_th]:whitespace-normal">
              <caption className="sr-only">
                {ts("seller.payouts.lines.caption")}
              </caption>
              <thead>
                <tr>
                  <th scope="col" className={th}>
                    {ts("seller.payouts.col.order")}
                  </th>
                  <th scope="col" className={th}>
                    {ts("seller.payouts.col.date")}
                  </th>
                  <th scope="col" className={cn(th, "text-right")}>
                    {ts("seller.payouts.col.sale")}
                  </th>
                  <th scope="col" className={cn(th, "text-right")}>
                    {ts("seller.payouts.col.discountFunded")}
                  </th>
                  <th scope="col" className={cn(th, "text-right")}>
                    {ts("seller.payouts.col.commission")}
                  </th>
                  <th scope="col" className={cn(th, "text-right")}>
                    {ts("seller.payouts.col.taxes")}
                  </th>
                  <th scope="col" className={cn(th, "text-right")}>
                    <abbr title={feeLabel} className="no-underline">
                      {ts("seller.payouts.col.paymentFee")}
                    </abbr>
                  </th>
                  <th scope="col" className={cn(th, "text-right")}>
                    {ts("seller.payouts.col.refundAdjustment")}
                  </th>
                  <th scope="col" className={cn(th, "text-right")}>
                    {ts("seller.payouts.col.youGet")}
                  </th>
                  <th scope="col" className={th}>
                    {ts("seller.payouts.col.payout")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {p.lines.map((l) => {
                  const lost = LOST.has(l.status);
                  return (
                    <tr
                      key={l.subOrderNo}
                      className={cn("hover:bg-canvas", lost ? "text-ink-3" : "text-ink")}
                    >
                      <th
                        scope="row"
                        className={cn(td, "font-medium whitespace-nowrap tabular-nums")}
                      >
                        {l.subOrderNo}
                      </th>
                      <td className={cn(td, "whitespace-nowrap text-ink-2")}>
                        {formatDate(l.date)}
                      </td>
                      <td className={cn(td, "text-right tabular-nums")}>{money(l.grossPaise)}</td>
                      <td className={cn(td, "text-right text-ink-2 tabular-nums")}>
                        {l.discountFundedPaise > 0 ? `−${money(l.discountFundedPaise)}` : "—"}
                      </td>
                      <td className={cn(td, "text-right text-ink-2 tabular-nums")}>
                        −{money(l.commissionPaise)}
                      </td>
                      <td className={cn(td, "text-right text-ink-2 tabular-nums")}>
                        −{money(l.taxesPaise)}
                      </td>
                      <td className={cn(td, "text-right text-ink-2 tabular-nums")}>
                        {l.paymentFeePaise > 0 ? `−${money(l.paymentFeePaise)}` : "—"}
                      </td>
                      <td className={cn(td, "text-right text-ink-2 tabular-nums")}>
                        {l.refundAdjustmentPaise > 0 ? `−${money(l.refundAdjustmentPaise)}` : "—"}
                      </td>
                      <td className={cn(td, "text-right font-semibold tabular-nums")}>
                        {money(netOf(l))}
                      </td>
                      <td className={td}>
                        {l.settled ? (
                          <Chip tone="success">{ts("seller.payouts.status.paid")}</Chip>
                        ) : lost ? (
                          <Chip>{ts("seller.payouts.line.noSale")}</Chip>
                        ) : DONE.has(l.status) ? (
                          <Chip tone="navy">{ts("seller.payouts.line.nextPayout")}</Chip>
                        ) : (
                          <Chip tone="warning">{ts("seller.payouts.line.afterDelivery")}</Chip>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </ScrollRegion>
        )}
      </Panel>
      <Panel
        title={ts("seller.payouts.history.title")}
        id="history"
        description={ts("seller.payouts.history.description")}
        className="mt-4"
      >
        {p.history.length === 0 ? (
          <Empty
            icon={<Bank size={24} aria-hidden />}
            title={ts("seller.payouts.history.emptyTitle")}
            body={ts("seller.payouts.history.emptyBody")}
          />
        ) : (
          <ScrollRegion className="overflow-auto" label={ts("seller.payouts.history.caption")}>
            <table className="w-full min-w-[44rem] text-left text-body-sm">
              <caption className="sr-only">{ts("seller.payouts.history.caption")}</caption>
              <thead>
                <tr>
                  <th scope="col" className={th}>
                    {ts("seller.payouts.col.period")}
                  </th>
                  <th scope="col" className={cn(th, "text-right")}>
                    {ts("seller.payouts.col.sales")}
                  </th>
                  <th scope="col" className={cn(th, "text-right")}>
                    {ts("seller.payouts.col.feesAndTaxes")}
                  </th>
                  <th scope="col" className={cn(th, "text-right")}>
                    {ts("seller.payouts.col.adjustments")}
                  </th>
                  <th scope="col" className={cn(th, "text-right")}>
                    {ts("seller.payouts.col.paid")}
                  </th>
                  <th scope="col" className={th}>
                    {ts("seller.payouts.col.status")}
                  </th>
                  <th scope="col" className={th}>
                    {ts("seller.payouts.col.utr")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {p.history.map((h) => (
                  <tr key={h.id} className="text-ink hover:bg-canvas">
                    <th scope="row" className={cn(td, "font-medium whitespace-nowrap")}>
                      {ts("seller.payouts.history.period", {
                        from: formatDate(h.periodStart),
                        to: formatDate(h.periodEnd),
                      })}
                    </th>
                    <td className={cn(td, "text-right tabular-nums")}>{money(h.grossPaise)}</td>
                    <td className={cn(td, "text-right text-ink-2 tabular-nums")}>
                      −{money(h.commissionPaise + h.paymentFeePaise + h.taxesPaise)}
                    </td>
                    <td className={cn(td, "text-right text-ink-2 tabular-nums")}>
                      {signed(h.adjustmentsPaise)}
                    </td>
                    <td className={cn(td, "text-right font-semibold tabular-nums")}>
                      {money(h.netPaise)}
                    </td>
                    <td className={td}>
                      <Chip tone={PAYOUT_TONE[h.status]}>
                        {h.status === "paid" && h.paidAt
                          ? ts("seller.payouts.status.paidOn", { date: formatDate(h.paidAt) })
                          : PAYOUT_LABEL[h.status]}
                      </Chip>
                    </td>
                    <td className={cn(td, "text-ink-2 tabular-nums")}>{h.utr ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollRegion>
        )}
      </Panel>

      <p className="mt-3 text-caption text-ink-3">
        {ts("seller.payouts.footnote")}
      </p>
      <p className="mt-2 text-caption text-ink-3">
        {p.paymentFee.shopPays || t.paymentFee > 0
          ? ts("seller.payouts.paymentFeeNote", { line: feeLabel })
          : ts("seller.payouts.paymentFeeNoneNote")}
      </p>
    </div>
  );
}
