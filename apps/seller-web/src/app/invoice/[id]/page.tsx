import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { DownloadSimple } from "@phosphor-icons/react/ssr";
import { CONDITION_LABEL } from "@toumun/contracts";
import { buttonClass } from "@toumun/ui-web";
import { formatDate } from "@toumun/utils/date";
import { ts } from "@toumun/i18n/seller";
import { PrintButton } from "@/components/print-button";
import { ScrollRegion } from "@/components/scroll-region";
import { money, phone } from "@/lib/format";
import { requirePermission, userApi } from "@/lib/session";

export const metadata: Metadata = { title: ts("seller.invoice.title") };

const pct = (bps: number) => `${(bps / 100).toFixed(bps % 100 === 0 ? 0 : 2)}%`;

/** Seller tax invoice for one order, laid out for A4 printing or "Save as PDF". */
export default async function InvoicePage({ params }: PageProps<"/invoice/[id]">) {
  await requirePermission("orders");
  const { id } = await params;
  const inv = await (await userApi()).seller.invoice({ id }).catch(() => null);
  if (!inv) notFound();
  const taxed = inv.kind === "tax_invoice";

  return (
    <main className="max-w-4xl mx-auto p-4 text-ink sm:p-8 print:max-w-none print:p-0">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3 print:hidden">
        <Link
          href="/orders"
          className="text-body-sm font-medium whitespace-nowrap text-navy hover:underline"
        >
          {ts("seller.slip.backToOrders")}
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          <PrintButton variant="secondary" />
          <a href={`/invoice/${id}/pdf`} download className={buttonClass()}>
            <DownloadSimple size={18} aria-hidden /> {ts("seller.invoice.downloadPdf")}
          </a>
        </div>
      </div>

      <article className="rounded-md border border-line bg-surface p-4 sm:p-6 print:border-0 print:p-0">
        <header className="flex flex-wrap items-start justify-between gap-4 border-b-2 border-navy pb-4">
          <div>
            <p className="tracking-wide text-caption font-semibold text-navy uppercase">
              {taxed ? ts("seller.invoice.title") : ts("seller.invoice.billOfSupply")}
            </p>
            <h1 className="mt-1 text-h1 font-semibold tabular-nums">{inv.invoiceNo}</h1>
            <p className="text-body-sm text-ink-2">
              {ts("seller.invoice.issued", {
                date: formatDate(inv.issuedAt),
                year: inv.financialYear,
              })}
            </p>
          </div>
          <dl className="grid w-full grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-right text-body-sm sm:w-auto sm:grid-cols-[auto_auto] [&>dt]:text-left sm:[&>dt]:text-right">
            <dt className="text-ink-3">{ts("seller.invoice.order")}</dt>
            <dd className="tabular-nums">{inv.orderNo}</dd>
            <dt className="text-ink-3">{ts("seller.invoice.shopOrder")}</dt>
            <dd className="tabular-nums">{inv.subOrderNo}</dd>
            <dt className="text-ink-3">{ts("seller.invoice.orderDate")}</dt>
            <dd>{formatDate(inv.placedAt)}</dd>
            <dt className="text-ink-3">{ts("seller.orders.payment")}</dt>
            <dd>
              {inv.paymentMethod === "cod"
                ? ts("seller.orders.cashOnDelivery")
                : ts("seller.orders.paidOnline")}
            </dd>
          </dl>
        </header>

        <div className="grid gap-6 border-b border-line py-4 sm:grid-cols-2 print:grid-cols-2">
          <section>
            <h2 className="tracking-wide text-caption text-ink-3 uppercase">
              {ts("seller.invoice.soldBy")}
            </h2>
            <p className="mt-1 text-body font-semibold">{inv.seller.legalName}</p>
            {inv.seller.shopName !== inv.seller.legalName ? (
              <p className="text-body-sm text-ink-2">
                {ts("seller.invoice.tradingAs", { name: inv.seller.shopName })}
              </p>
            ) : null}
            <p className="text-body-sm">{inv.seller.address}</p>
            <p className="text-body-sm">
              {ts("seller.invoice.stateCode", {
                state: inv.seller.stateName,
                code: inv.seller.stateCode,
              })}
            </p>
            <p className="text-body-sm tabular-nums">
              {inv.seller.gstin
                ? ts("seller.slip.gstin", { gstin: inv.seller.gstin })
                : ts("seller.invoice.notGst")}
            </p>
          </section>
          <section>
            <h2 className="tracking-wide text-caption text-ink-3 uppercase">
              {ts("seller.invoice.billedTo")}
            </h2>
            <p className="mt-1 text-body font-semibold">{inv.buyer.name}</p>
            <p className="text-body-sm">{inv.buyer.address}</p>
            {inv.buyer.phone ? (
              <p className="text-body-sm tabular-nums">{phone(inv.buyer.phone)}</p>
            ) : null}
            <p className="mt-1 text-body-sm">
              {ts("seller.invoice.placeOfSupply", { place: inv.placeOfSupply })}
            </p>
          </section>
        </div>

        <p className="mt-2 text-caption text-ink-3 sm:hidden print:hidden">
          {ts("seller.invoice.swipe")}
        </p>
        <ScrollRegion
          label={ts("seller.invoice.itemsCaption")}
          className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0"
        >
          <table className="mt-4 w-full min-w-[40rem] text-left text-body-sm">
            <caption className="sr-only">{ts("seller.invoice.itemsCaption")}</caption>
            <thead className="text-caption text-ink-3">
              <tr className="border-b border-line">
                <th scope="col" className="py-2 pr-2 font-medium">
                  {ts("seller.slip.item")}
                </th>
                <th scope="col" className="py-2 pr-2 font-medium">
                  {ts("seller.invoice.hsn")}
                </th>
                <th scope="col" className="py-2 text-right font-medium">
                  {ts("seller.slip.qty")}
                </th>
                <th scope="col" className="py-2 text-right font-medium">
                  {ts("seller.invoice.rate")}
                </th>
                <th scope="col" className="py-2 text-right font-medium">
                  {ts("seller.slip.discount")}
                </th>
                <th scope="col" className="py-2 text-right font-medium">
                  {ts("seller.invoice.taxable")}
                </th>
                {taxed ? (
                  <>
                    <th scope="col" className="py-2 text-right font-medium">
                      {ts("seller.invoice.cgst")}
                    </th>
                    <th scope="col" className="py-2 text-right font-medium">
                      {ts("seller.invoice.sgst")}
                    </th>
                  </>
                ) : null}
                <th scope="col" className="py-2 text-right font-medium">
                  {ts("seller.slip.amount")}
                </th>
              </tr>
            </thead>
            <tbody>
              {inv.items.map((i) => (
                <tr key={i.sku} className="border-b border-line align-top">
                  <td className="py-2 pr-2">
                    <span className="block font-medium">{i.title}</span>
                    <span className="block text-caption text-ink-3">
                      {i.variantLabel ? `${i.variantLabel} · ` : ""}
                      {i.sku}
                    </span>
                    {i.condition ? (
                      <span className="mt-0.5 inline-block rounded-xs border border-ink px-1.5 text-caption font-semibold">
                        {ts("seller.orders.secondHandCondition", {
                          condition: CONDITION_LABEL[i.condition],
                        })}
                      </span>
                    ) : i.secondHand ? (
                      <span className="block text-caption text-ink-3">
                        {ts("seller.orders.secondHand")}
                      </span>
                    ) : null}
                  </td>
                  <td className="py-2 pr-2 tabular-nums">{i.hsnCode ?? "—"}</td>
                  <td className="py-2 text-right tabular-nums">{i.qty}</td>
                  <td className="py-2 text-right tabular-nums">{money(i.unitPricePaise)}</td>
                  <td className="py-2 text-right tabular-nums">
                    {i.discountPaise > 0 ? `−${money(i.discountPaise)}` : "—"}
                  </td>
                  <td className="py-2 text-right tabular-nums">{money(i.taxablePaise)}</td>
                  {taxed ? (
                    <>
                      <td className="py-2 text-right tabular-nums">
                        {money(i.cgstPaise)}
                        <span className="block text-caption text-ink-3">
                          {pct(i.gstRateBps / 2)}
                        </span>
                      </td>
                      <td className="py-2 text-right tabular-nums">
                        {money(i.sgstPaise)}
                        <span className="block text-caption text-ink-3">
                          {pct(i.gstRateBps / 2)}
                        </span>
                      </td>
                    </>
                  ) : null}
                  <td className="py-2 text-right font-medium tabular-nums">
                    {money(i.totalPaise)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollRegion>

        <dl className="max-w-xs mt-4 ml-auto grid grid-cols-2 gap-y-1 text-body-sm tabular-nums">
          <dt className="text-ink-2">{ts("seller.invoice.taxableValue")}</dt>
          <dd className="text-right">{money(inv.taxablePaise)}</dd>
          {taxed ? (
            <>
              <dt className="text-ink-2">{ts("seller.invoice.cgst")}</dt>
              <dd className="text-right">{money(inv.cgstPaise)}</dd>
              <dt className="text-ink-2">{ts("seller.invoice.sgst")}</dt>
              <dd className="text-right">{money(inv.sgstPaise)}</dd>
            </>
          ) : null}
          <dt className="border-t border-line pt-1 font-semibold">{ts("seller.invoice.total")}</dt>
          <dd className="border-t border-line pt-1 text-right font-semibold">
            {money(inv.totalPaise)}
          </dd>
        </dl>

        <footer className="mt-8 grid gap-2 border-t border-line pt-4 text-caption text-ink-3">
          <p>
            {ts("seller.invoice.pricesIncludeGst")}{" "}
            {taxed ? ts("seller.invoice.noReverseCharge") : ts("seller.invoice.notRegistered")}{" "}
            {ts("seller.invoice.deliverySeparate")}
          </p>
          <p>
            {ts("seller.invoice.soldThrough")}
          </p>
        </footer>
      </article>
    </main>
  );
}
