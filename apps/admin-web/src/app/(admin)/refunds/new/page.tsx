import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { CaretRight, MagnifyingGlass } from "@phosphor-icons/react/ssr";
import { buttonClass } from "@toumun/ui-web";
import { RefundNew } from "@/components/refund-new";
import { Empty, OrderChip, PageHeader, Panel, PaymentChip } from "@/components/ui";
import { withBase } from "@/lib/base-path";
import { dateTime, money, phone } from "@/lib/format";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.quick.refundOrder") };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * "Refund an order" (shell quick action): find the order by number, name or phone, choose it, then refund
 * everything left, an amount or chosen items. Above the owner's limit it waits for a second person.
 */
export default async function RefundNewPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requirePermission("refunds.create");
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 80) : "";
  const orderId = typeof sp.order === "string" && UUID.test(sp.order) ? sp.order : null;
  const api = await userApi();
  const [found, order] = await Promise.all([
    q && !orderId ? api.admin.orders({ q, page: 1, pageSize: 10 }) : null,
    orderId ? api.admin.order({ id: orderId }).catch(() => null) : null,
  ]);
  const parts = order
    ? order.sellerOrders
        .filter((s) => s.canRefund)
        .map((s) => ({ sellerOrderId: s.id, subOrderNo: s.subOrderNo, storeName: s.store.name }))
    : [];

  return (
    <>
      <PageHeader
        crumbs={[{ href: "/refunds", label: ta("admin.route.refunds.title") }]}
        title={ta("admin.quick.refundOrder")}
        description={ta("admin.refundNew.description")}
      />
      <div className="max-w-2xl mx-auto flex flex-col gap-5">
        {order ? (
          <Panel
            title={
              <span className="flex flex-wrap items-center gap-2">
                <span className="num">{order.orderNo}</span>
                <PaymentChip status={order.paymentStatus} />
              </span>
            }
            action={
              <Link
                href="/refunds/new"
                className="text-body-sm font-medium text-navy hover:underline"
              >
                {ta("admin.refundNew.change")}
              </Link>
            }
            bodyClassName="p-0"
          >
            <p className="border-b border-line px-5 py-3 text-body-sm text-ink-2">
              {ta("admin.orders.detail.description", {
                date: dateTime(order.placedAt),
                name: order.customer.name || ta("admin.signin.aCustomer"),
                count: order.sellerOrders.length,
              })}
            </p>
            {parts.length ? (
              <RefundNew orderId={order.id} parts={parts} />
            ) : (
              <Empty
                title={ta("admin.refundNew.nothing")}
                body={ta("admin.refundNew.nothingBody")}
              />
            )}
          </Panel>
        ) : (
          <Panel title={ta("admin.refundNew.find")}>
            <form
              action={withBase("/refunds/new")}
              role="search"
              className="flex flex-col gap-2 sm:flex-row"
            >
              <label htmlFor="refund-q" className="sr-only">
                {ta("admin.refundNew.searchLabel")}
              </label>
              <input
                id="refund-q"
                name="q"
                type="search"
                defaultValue={q}
                autoComplete="off"
                placeholder={ta("admin.refundNew.searchLabel")}
                className="h-11 min-w-0 flex-1 rounded-sm border border-control bg-surface px-3 text-body text-ink placeholder:text-ink-3 hover:border-ink"
              />
              <button type="submit" className={buttonClass({ variant: "primary" })}>
                <MagnifyingGlass size={18} aria-hidden />
                {ta("admin.refundNew.search")}
              </button>
            </form>
            {found ? (
              found.items.length ? (
                <ul
                  className="mt-4 divide-y divide-line rounded-sm border border-line"
                  aria-label={ta("admin.refundNew.results")}
                >
                  {found.items.map((o) => (
                    <li key={o.id}>
                      <Link
                        href={`/refunds/new?order=${o.id}`}
                        className="flex min-h-14 items-center gap-3 px-3 py-2.5 hover:bg-sunken"
                      >
                        <span className="min-w-0 flex-1">
                          <span className="flex flex-wrap items-center gap-2">
                            <span className="num font-medium text-ink">{o.orderNo}</span>
                            {o.shops[0] ? <OrderChip status={o.shops[0].status} /> : null}
                          </span>
                          <span className="block truncate text-caption text-ink-3">
                            {[
                              o.customerName,
                              o.customerPhone ? phone(o.customerPhone) : null,
                              dateTime(o.placedAt),
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </span>
                        </span>
                        <span className="num shrink-0 text-body-sm font-medium">
                          {money(o.totalPaise)}
                        </span>
                        <CaretRight size={16} aria-hidden className="shrink-0 text-ink-3" />
                        <span className="sr-only">{ta("admin.refundNew.choose")}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <Empty
                  title={ta("admin.refundNew.noMatch")}
                  body={ta("admin.refundNew.noMatchBody")}
                />
              )
            ) : (
              <p className="mt-3 text-caption text-ink-3">{ta("admin.refundNew.hint")}</p>
            )}
            {orderId && !order ? (
              <p
                role="alert"
                className="mt-3 rounded-sm bg-danger-subtle px-3 py-2 text-body-sm text-danger"
              >
                {ta("admin.refundNew.notFound")}
              </p>
            ) : null}
          </Panel>
        )}
      </div>
    </>
  );
}
