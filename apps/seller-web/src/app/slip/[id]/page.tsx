import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CONDITION_LABEL } from "@toumun/contracts";
import { formatDate } from "@toumun/utils/date";
import { packingSlipText } from "@toumun/utils/slip";
import { ts } from "@toumun/i18n/seller";
import { PrintButton } from "@/components/print-button";
import { SlipShare } from "@/components/slip-share";
import { money, phone } from "@/lib/format";
import { requireShop, userApi } from "@/lib/session";

export const metadata: Metadata = { title: ts("seller.slip.title") };

export default async function PackingSlipPage({ params }: PageProps<"/slip/[id]">) {
  await requireShop();
  const { id } = await params;
  const s = await (await userApi()).seller.packingSlip({ id }).catch(() => null);
  if (!s) notFound();
  const units = s.items.reduce((n, i) => n + i.qty, 0);
  const codFee = s.paymentMethod === "cod" ? Math.max(0, s.codAmountPaise - s.totalPaise) : 0;

  return (
    <main className="max-w-3xl mx-auto p-4 text-ink sm:p-8 print:max-w-none print:p-0">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3 print:hidden">
        <Link
          href="/orders"
          className="text-body-sm font-medium whitespace-nowrap text-navy hover:underline"
        >
          {ts("seller.slip.backToOrders")}
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          <SlipShare
            subOrderNo={s.subOrderNo}
            text={packingSlipText({
              ...s,
              items: s.items.map((i) => ({
                ...i,
                conditionLabel: i.condition ? CONDITION_LABEL[i.condition] : null,
              })),
            })}
          />
          <PrintButton />
        </div>
      </div>

      <article className="rounded-md border border-line bg-surface p-6 print:border-0 print:p-0">
        <header className="flex flex-wrap items-start justify-between gap-4 border-b border-line pb-4">
          <div>
            <p className="tracking-wide text-caption text-ink-3 uppercase">{ts("seller.slip.title")}</p>
            <h1 className="mt-1 text-h1 font-semibold tabular-nums">{s.subOrderNo}</h1>
            <p className="text-body-sm text-ink-2">
              {ts("seller.slip.orderLine", { orderNo: s.orderNo, date: formatDate(s.placedAt) })}
            </p>
            {s.promisedBy ? (
              <p className="mt-1 text-body-sm font-semibold text-navy">
                {ts("seller.slip.deliverBy", {
                  time: new Intl.DateTimeFormat("en-IN", {
                    hour: "numeric",
                    minute: "2-digit",
                    timeZone: "Asia/Kolkata",
                  }).format(new Date(s.promisedBy)),
                })}
              </p>
            ) : null}
          </div>
          <div className="sm:text-right">
            <p className="text-caption text-ink-3">
              {s.paymentMethod === "cod"
                ? ts("seller.orders.cashOnDelivery")
                : ts("seller.orders.paidOnline")}
            </p>
            <p className="text-h2 font-semibold tabular-nums">
              {s.paymentMethod === "cod"
                ? ts("seller.slip.collect", { amount: money(s.codAmountPaise) })
                : ts("seller.slip.nothingToCollect")}
            </p>
          </div>
        </header>

        <div className="grid gap-6 border-b border-line py-4 sm:grid-cols-2">
          <section>
            <h2 className="tracking-wide text-caption text-ink-3 uppercase">
              {ts("seller.orders.deliverTo")}
            </h2>
            <p className="mt-1 text-body font-semibold">{s.deliverTo.name}</p>
            <p className="text-body-sm">{s.deliverTo.address}</p>
            {s.deliverTo.landmark ? (
              <p className="text-body-sm text-ink-2">
                {/* Customers often type "Near the church" themselves: don't print "Near Near". */}
                {/^near\b/i.test(s.deliverTo.landmark)
                  ? s.deliverTo.landmark
                  : ts("seller.slip.near", { landmark: s.deliverTo.landmark })}
              </p>
            ) : null}
            <p className="mt-1 text-body-sm tabular-nums">{phone(s.deliverTo.phone)}</p>
          </section>
          <section>
            <h2 className="tracking-wide text-caption text-ink-3 uppercase">
              {ts("seller.slip.from")}
            </h2>
            <p className="mt-1 text-body font-semibold">{s.shop.name}</p>
            {s.shop.legalName !== s.shop.name ? (
              <p className="text-body-sm text-ink-2">{s.shop.legalName}</p>
            ) : null}
            <p className="text-body-sm">{s.shop.address}</p>
            {s.shop.phone ? (
              <p className="text-body-sm tabular-nums">{phone(s.shop.phone)}</p>
            ) : null}
            {s.shop.gstin ? (
              <p className="text-body-sm tabular-nums">
                {ts("seller.slip.gstin", { gstin: s.shop.gstin })}
              </p>
            ) : null}
          </section>
        </div>

        <table className="mt-4 w-full text-left text-body-sm">
          <caption className="sr-only">{ts("seller.slip.itemsCaption")}</caption>
          <thead className="text-caption text-ink-3">
            <tr className="border-b border-line">
              <th scope="col" className="py-2 font-medium">
                {ts("seller.slip.item")}
              </th>
              <th scope="col" className="py-2 pl-3 text-right font-medium">
                {ts("seller.slip.qty")}
              </th>
              <th scope="col" className="py-2 pl-3 text-right font-medium">
                {ts("seller.slip.price")}
              </th>
              <th scope="col" className="py-2 pl-3 text-right font-medium">
                {ts("seller.slip.amount")}
              </th>
            </tr>
          </thead>
          <tbody>
            {s.items.map((i) => (
              <tr key={i.sku} className="border-b border-line align-top">
                <td className="py-2 pr-3">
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
                  ) : null}
                </td>
                <td className="py-2 pl-3 text-right tabular-nums">{i.qty}</td>
                <td className="py-2 pl-3 text-right tabular-nums">{money(i.unitPricePaise)}</td>
                <td className="py-2 pl-3 text-right tabular-nums">{money(i.lineTotalPaise)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <dl className="max-w-xs mt-4 ml-auto grid grid-cols-2 gap-y-1 text-body-sm tabular-nums">
          <dt className="text-ink-2">{ts("seller.slip.itemsTotal", { count: units })}</dt>
          <dd className="text-right">{money(s.subtotalPaise)}</dd>
          {s.discountPaise > 0 ? (
            <>
              <dt className="text-ink-2">{ts("seller.slip.discount")}</dt>
              <dd className="text-right">−{money(s.discountPaise)}</dd>
            </>
          ) : null}
          <dt className="text-ink-2">{ts("seller.slip.delivery")}</dt>
          <dd className="text-right">
            {s.deliveryFeePaise > 0 ? money(s.deliveryFeePaise) : ts("seller.slip.free")}
          </dd>
          {codFee > 0 ? (
            <>
              <dt className="text-ink-2">{ts("seller.slip.codFee")}</dt>
              <dd className="text-right">{money(codFee)}</dd>
            </>
          ) : null}
          <dt className="border-t border-line pt-1 font-semibold">{ts("seller.slip.total")}</dt>
          <dd className="border-t border-line pt-1 text-right font-semibold">
            {money(s.totalPaise + codFee)}
          </dd>
        </dl>

        <p className="mt-6 text-caption text-ink-3">
          {ts("seller.slip.notInvoice")}
        </p>
      </article>
    </main>
  );
}
