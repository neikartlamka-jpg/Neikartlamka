import type { Metadata } from "next";
import Link from "next/link";
import { DownloadSimple } from "@phosphor-icons/react/ssr";
import { feeRateForLabel, STATUS_LABEL } from "@toumun/domain";
import { paymentFeeLabel, ts } from "@toumun/i18n/seller";
import { buttonClass, inputClass } from "@toumun/ui-web";
import { formatDate } from "@toumun/utils/date";
import { PrintButton } from "@/components/print-button";
import { ScrollRegion } from "@/components/scroll-region";
import { money } from "@/lib/format";
import { requirePermission, userApi } from "@/lib/session";
import { LOST, linesFor, monthLabel, monthParam, netOf, totalsOf } from "@/lib/statement";

export const metadata: Metadata = { title: ts("seller.statement.title") };

/** "2026-12-25" for an ISO time, in India time. */
const istDate = (iso: string) =>
  new Date(new Date(iso).getTime() + 330 * 60_000).toISOString().slice(0, 10);
const lastDay = (month: string) => {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};

const minus = (p: number) => (p > 0 ? `−${money(p)}` : "—");

/** Earnings statement laid out for A4. "Download PDF" opens the print dialog (Save as PDF). */
export default async function StatementPage({ searchParams }: PageProps<"/statement">) {
  await requirePermission("payouts");
  const month = monthParam((await searchParams).month);
  const p = await (await userApi()).seller.payouts({});
  const lines = linesFor(p.lines, month);
  const t = totalsOf(lines);
  const feeLabel = paymentFeeLabel(
    feeRateForLabel(
      lines.map((l) => l.paymentFeeBps),
      p.paymentFee.bps,
    ),
  );
  const history = month
    ? p.history.filter(
        (h) => h.periodEnd.slice(0, 7) === month || h.periodStart.slice(0, 7) === month,
      )
    : p.history;
  const period = month
    ? monthLabel(month)
    : lines.length
      ? ts("seller.common.dateRange", {
          from: formatDate(lines[lines.length - 1]!.date),
          to: formatDate(lines[0]!.date),
        })
      : ts("seller.statement.noOrdersYet");
  const xls = `/payouts/statement.xls${month ? `?month=${month}` : ""}`;
  // The server-made PDF covers a date range (India dates): this month's view, or first order to today.
  const today = istDate(new Date().toISOString());
  const pdfFrom = month
    ? `${month}-01`
    : lines.length
      ? istDate(lines[lines.length - 1]!.date)
      : today.slice(0, 8) + "01";
  const pdfTo = month ? lastDay(month) : today;

  return (
    <main className="max-w-5xl mx-auto p-4 text-ink sm:p-8 print:max-w-none print:p-0">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3 print:hidden">
        <Link href="/payouts" className="text-body-sm font-medium text-navy hover:underline">
          {ts("seller.statement.backToPayments")}
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          <a
            href={xls}
            download
            className="inline-flex h-11 items-center rounded-sm border border-line bg-surface px-4 text-body-sm font-medium transition-colors duration-150 hover:border-ink active:scale-[0.98]"
          >
            {ts("seller.reports.excel")}
          </a>
          <a
            href="/payouts/statement"
            download
            className="inline-flex h-11 items-center rounded-sm border border-line bg-surface px-4 text-body-sm font-medium transition-colors duration-150 hover:border-ink active:scale-[0.98]"
          >
            {ts("seller.reports.csv")}
          </a>
          <PrintButton variant="secondary" />
          <a href={`/statement/pdf?from=${pdfFrom}&to=${pdfTo}`} download className={buttonClass()}>
            <DownloadSimple size={18} aria-hidden /> {ts("seller.statement.downloadPdf")}
          </a>
        </div>
      </div>
      <form
        action="/statement/pdf"
        method="get"
        className="mb-6 flex flex-wrap items-end gap-3 rounded-sm border border-line bg-surface p-3 print:hidden"
      >
        <p className="w-full text-body-sm font-medium text-ink">
          {ts("seller.statement.otherDates")}
        </p>
        <label className="flex flex-col gap-1 text-caption text-ink-2">
          {ts("seller.statement.from")}
          <input
            type="date"
            name="from"
            required
            defaultValue={pdfFrom}
            max={today}
            className={`${inputClass} h-10 w-auto`}
          />
        </label>
        <label className="flex flex-col gap-1 text-caption text-ink-2">
          {ts("seller.statement.to")}
          <input
            type="date"
            name="to"
            required
            defaultValue={pdfTo}
            max={today}
            className={`${inputClass} h-10 w-auto`}
          />
        </label>
        <button type="submit" className={buttonClass({ variant: "secondary", size: "sm" })}>
          {ts("seller.statement.downloadPdf")}
        </button>
      </form>

      <article className="rounded-md border border-line bg-surface p-4 sm:p-6 print:border-0 print:p-0">
        <header className="flex flex-wrap items-start justify-between gap-4 border-b-2 border-navy pb-4">
          <div>
            <p className="tracking-wide text-caption font-semibold text-navy uppercase">
              {ts("seller.statement.heading")}
            </p>
            <h1 className="mt-1 text-h1 font-semibold">{p.account.shopName}</h1>
            {p.account.legalName !== p.account.shopName ? (
              <p className="text-body-sm text-ink-2">{p.account.legalName}</p>
            ) : null}
            <p className="text-body-sm text-ink-2">{p.account.address}</p>
            <p className="text-body-sm text-ink-2 tabular-nums">
              {p.account.gstin ? ts("seller.statement.gstin", { gstin: p.account.gstin }) : null}
              {p.account.gstin && p.account.panLast4 ? " · " : null}
              {p.account.panLast4
                ? ts("seller.statement.panEnding", { last4: p.account.panLast4 })
                : null}
            </p>
          </div>
          <dl className="grid w-full grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-right text-body-sm sm:w-auto sm:grid-cols-[auto_auto] [&>dt]:text-left sm:[&>dt]:text-right">
            <dt className="text-ink-3">{ts("seller.payouts.col.period")}</dt>
            <dd>{period}</dd>
            <dt className="text-ink-3">{ts("seller.statement.printed")}</dt>
            <dd>{formatDate(new Date().toISOString())}</dd>
            <dt className="text-ink-3">{ts("seller.payouts.owedNow")}</dt>
            <dd className="font-semibold tabular-nums">{money(p.balancePaise)}</dd>
          </dl>
        </header>

        <section aria-labelledby="summary" className="print-keep border-b border-line py-4">
          <h2 id="summary" className="text-body font-semibold">
            {ts("seller.statement.summary")}
          </h2>
          <dl className="max-w-md mt-2 grid grid-cols-2 gap-y-1 text-body-sm tabular-nums">
            <dt className="text-ink-2">{ts("seller.payouts.col.sales")}</dt>
            <dd className="text-right">{money(t.sale)}</dd>
            <dt className="text-ink-2">{ts("seller.statement.discountsFunded")}</dt>
            <dd className="text-right">{minus(t.discountFunded)}</dd>
            <dt className="text-ink-2">{ts("seller.payouts.col.commission")}</dt>
            <dd className="text-right">{minus(t.commission)}</dd>
            <dt className="text-ink-2">{ts("seller.statement.taxesFull")}</dt>
            <dd className="text-right">{minus(t.taxes)}</dd>
            <dt className="text-ink-2">{feeLabel}</dt>
            <dd className="text-right">{minus(t.paymentFee)}</dd>
            <dt className="text-ink-2">{ts("seller.statement.refundAdjustments")}</dt>
            <dd className="text-right">{minus(t.refunds)}</dd>
            <dt className="border-t border-line pt-1 font-semibold">
              {ts("seller.statement.youEarned")}
            </dt>
            <dd className="border-t border-line pt-1 text-right font-semibold">{money(t.net)}</dd>
          </dl>
        </section>

        <section aria-labelledby="orders" className="py-4">
          <h2 id="orders" className="text-body font-semibold">
            {ts("seller.statement.ordersCount", { count: lines.length })}
          </h2>
          {lines.length === 0 ? (
            <p className="mt-2 text-body-sm text-ink-3">
              {ts("seller.statement.noOrdersInPeriod")}
            </p>
          ) : (
            <>
              <p className="mt-2 text-caption text-ink-3 sm:hidden print:hidden">
                {ts("seller.statement.swipe")}
              </p>
              <ScrollRegion
                label={ts("seller.statement.ordersCount", { count: lines.length })}
                className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0"
              >
                <table className="mt-2 w-full min-w-[54rem] text-left text-caption">
                  <thead className="text-ink-3">
                    <tr className="border-b border-line">
                      <th scope="col" className="py-1.5 pr-3 font-medium">
                        {ts("seller.payouts.col.order")}
                      </th>
                      <th scope="col" className="py-1.5 pr-3 font-medium">
                        {ts("seller.payouts.col.date")}
                      </th>
                      <th scope="col" className="py-1.5 pr-3 font-medium">
                        {ts("seller.payouts.col.status")}
                      </th>
                      <th scope="col" className="py-1.5 pl-3 text-right font-medium">
                        {ts("seller.payouts.col.sale")}
                      </th>
                      <th scope="col" className="py-1.5 pl-3 text-right font-medium">
                        {ts("seller.statement.col.discountFundedShort")}
                      </th>
                      <th scope="col" className="py-1.5 pl-3 text-right font-medium">
                        {ts("seller.payouts.col.commission")}
                      </th>
                      <th scope="col" className="py-1.5 pl-3 text-right font-medium">
                        {ts("seller.payouts.col.taxes")}
                      </th>
                      <th scope="col" className="py-1.5 pl-3 text-right font-medium">
                        {ts("seller.payouts.col.paymentFee")}
                      </th>
                      <th scope="col" className="py-1.5 pl-3 text-right font-medium">
                        {ts("seller.statement.col.refundAdjShort")}
                      </th>
                      <th scope="col" className="py-1.5 pl-3 text-right font-medium">
                        {ts("seller.payouts.col.youGet")}
                      </th>
                      <th scope="col" className="py-1.5 pl-5 font-medium">
                        {ts("seller.statement.col.paidOut")}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {lines.map((l) => (
                      <tr
                        key={l.subOrderNo}
                        className={
                          LOST.has(l.status)
                            ? "border-b border-line text-ink-3"
                            : "border-b border-line"
                        }
                      >
                        <td className="py-1.5 pr-3 tabular-nums">{l.subOrderNo}</td>
                        <td className="py-1.5 pr-3 whitespace-nowrap">{formatDate(l.date)}</td>
                        <td className="py-1.5 pr-3">{STATUS_LABEL[l.status]}</td>
                        <td className="py-1.5 pl-3 text-right tabular-nums">
                          {money(l.grossPaise)}
                        </td>
                        <td className="py-1.5 pl-3 text-right tabular-nums">
                          {minus(l.discountFundedPaise)}
                        </td>
                        <td className="py-1.5 pl-3 text-right tabular-nums">
                          {minus(l.commissionPaise)}
                        </td>
                        <td className="py-1.5 pl-3 text-right tabular-nums">
                          {minus(l.taxesPaise)}
                        </td>
                        <td className="py-1.5 pl-3 text-right tabular-nums">
                          {minus(l.paymentFeePaise)}
                        </td>
                        <td className="py-1.5 pl-3 text-right tabular-nums">
                          {minus(l.refundAdjustmentPaise)}
                        </td>
                        <td className="py-1.5 pl-3 text-right font-medium tabular-nums">
                          {money(netOf(l))}
                        </td>
                        <td className="py-1.5 pl-5">
                          {l.settled ? ts("seller.common.yes") : ts("seller.common.no")}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </ScrollRegion>
            </>
          )}
        </section>

        <section aria-labelledby="payouts" className="border-t border-line py-4">
          <h2 id="payouts" className="text-body font-semibold">
            {ts("seller.statement.payoutsToBank")}
          </h2>
          {history.length === 0 ? (
            <p className="mt-2 text-body-sm text-ink-3">
              {ts("seller.statement.noPayoutsInPeriod")}
            </p>
          ) : (
            // Scrolls sideways on a narrow phone instead of widening the page.
            <ScrollRegion
              label={ts("seller.statement.payoutsToBank")}
              className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0"
            >
              <table className="mt-2 w-full text-left text-caption">
                <thead className="text-ink-3">
                  <tr className="border-b border-line">
                    <th scope="col" className="py-1.5 pr-3 font-medium">
                      {ts("seller.payouts.col.period")}
                    </th>
                    <th scope="col" className="py-1.5 pr-3 font-medium">
                      {ts("seller.payouts.col.status")}
                    </th>
                    <th scope="col" className="py-1.5 pl-3 text-right font-medium">
                      {ts("seller.payouts.col.adjustments")}
                    </th>
                    <th scope="col" className="py-1.5 pl-3 text-right font-medium">
                      {ts("seller.statement.col.amount")}
                    </th>
                    <th scope="col" className="py-1.5 pl-5 font-medium">
                      {ts("seller.statement.col.reference")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {history.map((h) => (
                    <tr key={h.id} className="border-b border-line">
                      <td className="py-1.5 pr-3 whitespace-nowrap">
                        {ts("seller.common.dateRange", {
                          from: formatDate(h.periodStart),
                          to: formatDate(h.periodEnd),
                        })}
                      </td>
                      <td className="py-1.5 pr-3 capitalize">
                        {h.status === "paid" && h.paidAt
                          ? ts("seller.payouts.status.paidOn", { date: formatDate(h.paidAt) })
                          : h.status.replace("_", " ")}
                      </td>
                      <td className="py-1.5 pl-3 text-right tabular-nums">
                        {h.adjustmentsPaise === 0
                          ? "—"
                          : `${h.adjustmentsPaise < 0 ? "−" : "+"}${money(Math.abs(h.adjustmentsPaise))}`}
                      </td>
                      <td className="py-1.5 pl-3 text-right font-medium tabular-nums">
                        {money(h.netPaise)}
                      </td>
                      <td className="py-1.5 pl-5 tabular-nums">{h.utr ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </ScrollRegion>
          )}
        </section>

        <p className="mt-4 text-caption text-ink-3">{ts("seller.statement.footnote")}</p>
        {p.paymentFee.shopPays || t.paymentFee > 0 ? (
          <p className="mt-2 text-caption text-ink-3">
            {ts("seller.payouts.paymentFeeNote", { line: feeLabel })}
          </p>
        ) : null}
      </article>
    </main>
  );
}
