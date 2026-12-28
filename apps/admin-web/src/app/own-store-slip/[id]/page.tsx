import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CaretLeft } from "@phosphor-icons/react/ssr";
import { CONDITION_LABEL } from "@toumun/contracts";
import { PrintButton } from "@/components/own-store/print-button";
import { dateTime, money } from "@/lib/format";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.ownStore.slip.print") };

/**
 * Printable packing slip for an own-store sub-order. Lives outside the (admin) shell so it prints on a clean
 * page (no sidebar or header); still behind sign-in and the own-store permission.
 */
export default async function OwnStoreSlipPage({ params }: PageProps<"/own-store-slip/[id]">) {
  await requirePermission("catalog.manage");
  const { id } = await params;
  const s = await (await userApi()).admin.ownStore.packingSlip({ id }).catch(() => null);
  if (!s) notFound();
  const units = s.items.reduce((n, i) => n + i.qty, 0);
  const codFee = s.paymentMethod === "cod" ? Math.max(0, s.codAmountPaise - s.totalPaise) : 0;

  return (
    <main
      id="main"
      className="max-w-3xl mx-auto w-full bg-canvas p-4 text-ink sm:p-8 print:max-w-none print:bg-white print:p-0"
    >
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3 print:hidden">
        <Link
          href="/own-store/packing"
          className="inline-flex min-h-11 items-center gap-1 text-body-sm font-medium text-navy hover:underline"
        >
          <CaretLeft size={14} aria-hidden />
          {ta("admin.ownStore.slip.back")}
        </Link>
        <PrintButton />
      </div>

      <article className="rounded-md border border-line bg-surface p-5 sm:p-6 print:border-0 print:p-0">
        <header className="flex flex-wrap items-start justify-between gap-4 border-b border-line pb-4">
          <div className="min-w-0">
            <p className="tracking-wide text-caption text-ink-3 uppercase">{s.shop.name}</p>
            <h1 className="mt-1 text-h2 font-semibold break-all tabular-nums">
              {ta("admin.ownStore.slip.title", { no: s.subOrderNo })}
            </h1>
            <p className="text-body-sm text-ink-2">
              {ta("admin.ownStore.slip.order")} {s.orderNo} · {ta("admin.ownStore.slip.placed")}{" "}
              {dateTime(s.placedAt)}
            </p>
            <p className="text-body-sm text-ink-2">
              {ta("admin.ownStore.slip.status", { status: s.statusLabel })}
            </p>
            {s.promisedBy ? (
              <p className="mt-1 text-body-sm font-semibold text-navy">
                {ta("admin.ownStore.slip.promised", { time: dateTime(s.promisedBy) })}
              </p>
            ) : null}
          </div>
          <p className="max-w-full rounded-sm border-2 border-ink px-3 py-2 text-body font-semibold tabular-nums sm:text-right">
            {s.paymentMethod === "cod"
              ? ta("admin.ownStore.slip.collect", { amount: money(s.codAmountPaise) })
              : ta("admin.ownStore.slip.paidOnline")}
          </p>
        </header>

        <div className="grid gap-6 border-b border-line py-4 sm:grid-cols-2">
          <section className="min-w-0">
            <h2 className="tracking-wide text-caption text-ink-3 uppercase">
              {ta("admin.ownStore.slip.deliverTo")}
            </h2>
            <p className="mt-1 text-body font-semibold break-words">{s.deliverTo.name}</p>
            <p className="text-body-sm break-words">{s.deliverTo.address}</p>
            {s.deliverTo.landmark ? (
              <p className="text-body-sm break-words text-ink-2">
                {ta("admin.ownStore.slip.landmark", { text: s.deliverTo.landmark })}
              </p>
            ) : null}
            <p className="mt-1 text-body-sm tabular-nums">{s.deliverTo.phone}</p>
          </section>
          <section className="min-w-0">
            <h2 className="tracking-wide text-caption text-ink-3 uppercase">
              {ta("admin.ownStore.slip.from")}
            </h2>
            <p className="mt-1 text-body font-semibold break-words">
              {s.shop.legalName || s.shop.name}
            </p>
            <p className="text-body-sm break-words">{s.shop.address}</p>
            {s.shop.phone ? <p className="text-body-sm tabular-nums">{s.shop.phone}</p> : null}
            {s.shop.gstin ? (
              <p className="text-body-sm tabular-nums">
                {ta("admin.ownStore.slip.gstin", { no: s.shop.gstin })}
              </p>
            ) : null}
          </section>
        </div>

        <div
          className="mt-4 overflow-x-auto focus-visible:outline-2 focus-visible:outline-navy"
          // A scroll box must be focusable for keyboard scrolling (axe scrollable-region-focusable).
          // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
          tabIndex={0}
          role="region"
          aria-label={ta("admin.ownStore.slip.caption")}
        >
          <table className="w-full min-w-[20rem] text-left text-body-sm">
            <caption className="sr-only">{ta("admin.ownStore.slip.caption")}</caption>
            <thead className="text-caption text-ink-3">
              <tr className="border-b border-line">
                <th scope="col" className="w-10 py-2 pr-2 font-medium">
                  <span className="sr-only">{ta("admin.ownStore.slip.check")}</span>
                </th>
                <th scope="col" className="py-2 font-medium">
                  {ta("admin.ownStore.slip.item")}
                </th>
                <th scope="col" className="py-2 pl-3 text-right font-medium">
                  {ta("admin.ownStore.slip.qty")}
                </th>
                <th scope="col" className="py-2 pl-3 text-right font-medium">
                  {ta("admin.ownStore.slip.amount")}
                </th>
              </tr>
            </thead>
            <tbody>
              {s.items.map((i, n) => (
                <tr key={`${i.sku}-${n}`} className="border-b border-line align-top">
                  <td className="py-2 pr-2">
                    <span
                      role="img"
                      aria-label={ta("admin.ownStore.slip.checkItem", { title: i.title })}
                      className="mt-0.5 inline-block size-5 rounded-xs border-2 border-ink"
                    />
                  </td>
                  <td className="min-w-0 py-2 pr-3">
                    <span className="block font-medium break-words">{i.title}</span>
                    <span className="block text-caption break-all text-ink-3">
                      {i.variantLabel ? `${i.variantLabel} · ` : ""}
                      {ta("admin.ownStore.slip.sku")} {i.sku}
                    </span>
                    {i.condition ? (
                      <span className="mt-0.5 inline-block rounded-xs border border-ink px-1.5 text-caption font-semibold">
                        {CONDITION_LABEL[i.condition]}
                      </span>
                    ) : null}
                  </td>
                  <td className="py-2 pl-3 text-right text-body font-semibold tabular-nums">
                    {i.qty}
                  </td>
                  <td className="py-2 pl-3 text-right tabular-nums">{money(i.lineTotalPaise)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <dl className="max-w-xs mt-4 ml-auto grid grid-cols-2 gap-y-1 text-body-sm tabular-nums">
          <dt className="text-ink-2">
            {ta("admin.ownStore.slip.items")} ({units})
          </dt>
          <dd className="text-right">{money(s.subtotalPaise)}</dd>
          {s.discountPaise > 0 ? (
            <>
              <dt className="text-ink-2">{ta("admin.ownStore.slip.discount")}</dt>
              <dd className="text-right">−{money(s.discountPaise)}</dd>
            </>
          ) : null}
          <dt className="text-ink-2">{ta("admin.ownStore.slip.delivery")}</dt>
          <dd className="text-right">{money(s.deliveryFeePaise + codFee)}</dd>
          <dt className="border-t border-line pt-1 font-semibold">
            {ta("admin.ownStore.slip.total")}
          </dt>
          <dd className="border-t border-line pt-1 text-right font-semibold">
            {money(s.totalPaise + codFee)}
          </dd>
        </dl>
      </article>
    </main>
  );
}
