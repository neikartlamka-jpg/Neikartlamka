import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { CurrencyInr, Lightning } from "@phosphor-icons/react/ssr";
import { Chip, Empty, OrderChip, PageHeader, rowClass, Table } from "@/components/ui";
import { dateTime, money } from "@/lib/format";
import { userApi } from "@/lib/session";

export const metadata: Metadata = { title: ta("admin.nav.sales") };

/** Every order placed, newest first (phase1plan.md 9.6: "panel bell and Sales feed"). One row per shop. */
export default async function SalesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const before = typeof sp.before === "string" ? sp.before : undefined;
  const feed = await (await userApi()).admin.sales({ before, limit: 50 });
  return (
    <>
      <PageHeader title={ta("admin.nav.sales")} description={ta("admin.sales.description")} />
      <div className="md:max-w-md mb-5 grid grid-cols-2 gap-3">
        {[
          [ta("admin.overview.kpi.ordersToday"), String(feed.today.orders)],
          [ta("admin.overview.kpi.salesToday"), money(feed.today.gmvPaise)],
        ].map(([l, v]) => (
          <div key={l} className="rounded-md border border-line bg-surface px-4 py-3">
            <p className="text-caption text-ink-3">{l}</p>
            <p className="num mt-0.5 text-h2 font-semibold">{v}</p>
          </div>
        ))}
      </div>
      <div className="rounded-md border border-line bg-surface">
        {feed.items.length === 0 ? (
          <Empty
            icon={<CurrencyInr size={40} aria-hidden />}
            title={before ? ta("admin.sales.emptyOlder") : ta("admin.overview.topShopsEmpty")}
            body={ta("admin.sales.emptyBody")}
          />
        ) : (
          <Table
            caption={ta("admin.sales.caption")}
            head={
              <>
                <th scope="col">{ta("admin.orders.col.order")}</th>
                <th scope="col">{ta("admin.sellers.col.shop")}</th>
                <th scope="col" className="max-md:hidden">
                  {ta("admin.sales.col.area")}
                </th>
                <th scope="col">{ta("admin.orders.col.payment")}</th>
                <th scope="col">{ta("admin.orders.col.status")}</th>
                <th scope="col" className="text-right">
                  {ta("admin.refunds.col.amount")}
                </th>
              </>
            }
          >
            {feed.items.map((x) => (
              <tr key={x.sellerOrderId} className={rowClass}>
                <td className="whitespace-nowrap">
                  <Link
                    href={`/orders/${x.orderId}`}
                    className="num font-medium hover:text-navy hover:underline"
                  >
                    {x.subOrderNo}
                  </Link>
                  <p className="text-caption text-ink-3">{dateTime(x.placedAt)}</p>
                </td>
                <td>
                  <p className="font-medium">{x.storeName}</p>
                  <p className="text-caption text-ink-3">
                    {ta("admin.orders.itemCount", { count: x.itemCount })}
                  </p>
                </td>
                <td className="max-md:hidden">{x.locality}</td>
                <td>
                  <Chip tone={x.paymentMethod === "cod" ? "neutral" : "info"}>
                    {x.paymentMethod === "cod"
                      ? ta("admin.orders.pay.cod")
                      : ta("admin.sales.paidOnline")}
                  </Chip>
                </td>
                <td>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <OrderChip status={x.status} />
                    {x.express ? (
                      <span className="inline-flex items-center gap-0.5 text-caption font-medium text-navy">
                        <Lightning size={12} weight="fill" aria-hidden />{" "}
                        {ta("admin.sales.express")}
                      </span>
                    ) : null}
                  </div>
                </td>
                <td className="num text-right font-medium">{money(x.totalPaise)}</td>
              </tr>
            ))}
          </Table>
        )}
      </div>
      {feed.nextBefore || before ? (
        <nav aria-label={ta("admin.sales.more")} className="mt-4 flex gap-3">
          {before ? (
            <Link href="/sales" className="text-body-sm font-medium text-navy hover:underline">
              {ta("admin.sales.newest")}
            </Link>
          ) : null}
          {feed.nextBefore ? (
            <Link
              href={`/sales?before=${encodeURIComponent(feed.nextBefore)}`}
              className="text-body-sm font-medium text-navy hover:underline"
            >
              {ta("admin.sales.older")}
            </Link>
          ) : null}
        </nav>
      ) : null}
    </>
  );
}
