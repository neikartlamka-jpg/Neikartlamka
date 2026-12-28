import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { ArrowCounterClockwise } from "@phosphor-icons/react/ssr";
import { RETURN_STATUSES, type ReturnStatus } from "@toumun/contracts";
import { ReturnOverride } from "@/components/return-override";
import { Chip, Empty, FilterTabs, PageHeader, rowClass, Table, withParams } from "@/components/ui";
import { dateTime, money } from "@/lib/format";
import { userApi } from "@/lib/session";
import { withBase } from "@/lib/base-path";
import { rich } from "@/lib/rich";

export const metadata: Metadata = { title: ta("admin.nav.returns") };

const LABEL: Record<ReturnStatus, string> = {
  requested: ta("admin.returns.status.requested"),
  approved: ta("admin.returns.status.approved"),
  rejected: ta("admin.returns.status.rejected"),
  picked: ta("admin.returns.status.picked"),
  received: ta("admin.returns.status.received"),
  refunded: ta("admin.returns.status.refunded"),
};
const TONE = {
  requested: "info",
  approved: "navy",
  rejected: "danger",
  picked: "navy",
  received: "warning",
  refunded: "success",
} as const;
const REFUND_LABEL: Record<string, string> = {
  awaiting_approval: ta("admin.returns.refund.awaitingApproval"),
  pending: ta("admin.returns.refund.pending"),
  processed: ta("admin.returns.refund.processed"),
  failed: ta("admin.returns.refund.failed"),
  rejected: ta("admin.returns.refund.rejected"),
};

/** "Rejected (Shop name): “note”", with whichever parts are known. */
function decisionLine(rejected: boolean, by: string | null, note: string | null): string {
  const head = rejected
    ? ta("admin.returns.decision.rejected")
    : ta("admin.returns.decision.shopView");
  const who = by ? ta("admin.returns.decision.by", { head, by }) : head;
  return note ? ta("admin.returns.decision.note", { head: who, note }) : who;
}

export default async function ReturnsPage({ searchParams }: PageProps<"/returns">) {
  const sp = await searchParams;
  const status = RETURN_STATUSES.find((s) => s === sp.status);
  const r = await (await userApi()).admin.returns({ status });
  const total = RETURN_STATUSES.reduce((n, s) => n + (r.counts[s] ?? 0), 0);
  return (
    <>
      <PageHeader
        title={ta("admin.nav.returns")}
        description={ta("admin.returns.description")}
        meta={
          r.counts.received ? (
            <Chip tone="warning">
              {ta("admin.returns.receivedCount", { count: r.counts.received })}
            </Chip>
          ) : null
        }
      />
      <div className="rounded-md border border-line bg-surface">
        <div className="px-4 pt-3">
          <FilterTabs
            label={ta("admin.returns.statusFilter")}
            tabs={[undefined, ...RETURN_STATUSES].map((t) => ({
              href: withParams("/returns", {}, { status: t }),
              label: t ? LABEL[t] : ta("admin.orders.quick.all"),
              count: t ? (r.counts[t] ?? 0) : total,
              current: status === t,
              urgent: t === "received",
            }))}
          />
        </div>
        {r.items.length === 0 ? (
          <Empty
            icon={<ArrowCounterClockwise size={40} aria-hidden />}
            title={ta("admin.returns.empty")}
            body={ta("admin.returns.emptyBody")}
          />
        ) : (
          <Table
            caption={ta("admin.nav.returns")}
            head={
              <>
                <th scope="col">{ta("admin.orders.col.order")}</th>
                <th scope="col">{ta("admin.orders.col.customer")}</th>
                <th scope="col" className="max-md:hidden">
                  {ta("admin.sellers.col.shop")}
                </th>
                <th scope="col">{ta("admin.returns.col.reason")}</th>
                <th scope="col">{ta("admin.orders.col.status")}</th>
                <th scope="col" className="text-right">
                  {ta("admin.returns.col.refund")}
                </th>
              </>
            }
          >
            {r.items.map((x) => (
              <tr key={x.id} className={rowClass}>
                <td className="align-top">
                  <Link
                    href={`/orders/${x.orderId}`}
                    className="num font-medium whitespace-nowrap hover:text-navy hover:underline"
                  >
                    {x.subOrderNo}
                  </Link>
                  <p className="text-caption text-ink-3">
                    {ta("admin.returns.asked", { date: dateTime(x.requestedAt) })}
                  </p>
                  <p className="text-caption text-ink-3">
                    {x.items.map((i) => `${i.qty} × ${i.title}`).join(", ")}
                  </p>
                </td>
                <td className="align-top">
                  {x.customerName}
                  <p className="text-caption text-ink-3">{x.locality}</p>
                </td>
                <td className="align-top text-ink-2 max-md:hidden">{x.storeName}</td>
                <td className="max-w-72 align-top">
                  <p className="font-medium">{x.reasonLabel}</p>
                  {x.note ? (
                    <p className="line-clamp-3 text-caption text-ink-2">“{x.note}”</p>
                  ) : null}
                  {x.photoIds.length ? (
                    <ul
                      className="mt-1.5 flex flex-wrap gap-1.5"
                      aria-label={ta("admin.returns.photos")}
                    >
                      {x.photoIds.map((p, i) => (
                        <li key={p}>
                          <a
                            href={withBase(`/return-photo/${p}`)}
                            target="_blank"
                            rel="noreferrer"
                            className="block overflow-hidden rounded-sm border border-line hover:border-navy"
                          >
                            {/* Private photo, streamed through our own route; not for the image optimiser. */}
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={withBase(`/return-photo/${p}`)}
                              alt={ta("admin.returns.photoAlt", {
                                n: i + 1,
                                total: x.photoIds.length,
                              })}
                              width={56}
                              height={56}
                              loading="lazy"
                              className="size-14 object-cover"
                            />
                          </a>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-caption text-ink-3">{ta("admin.returns.noPhotos")}</p>
                  )}
                </td>
                <td className="align-top">
                  <Chip tone={TONE[x.status]}>{LABEL[x.status]}</Chip>
                  {x.decisionNote || x.decidedBy ? (
                    <p className="mt-1 max-w-56 text-caption text-ink-2">
                      {decisionLine(
                        x.status === "rejected",
                        x.decidedBy ?? null,
                        x.decisionNote ?? null,
                      )}
                    </p>
                  ) : null}
                  {x.status === "rejected" ? (
                    <div className="mt-2">
                      <ReturnOverride id={x.id} subOrderNo={x.subOrderNo} />
                    </div>
                  ) : null}
                  {x.pickedAt ? (
                    <p className="text-caption text-ink-3">
                      {ta("admin.returns.pickedAt", { date: dateTime(x.pickedAt) })}
                    </p>
                  ) : null}
                  {x.receivedAt ? (
                    <p className="text-caption text-ink-3">
                      {ta("admin.returns.receivedAt", { date: dateTime(x.receivedAt) })}
                    </p>
                  ) : null}
                </td>
                <td className="text-right align-top">
                  {x.refund ? (
                    <>
                      <p className="num font-medium">{money(x.refund.amountPaise)}</p>
                      <Link
                        href={
                          x.refund.status === "awaiting_approval"
                            ? "/refunds?status=awaiting_approval"
                            : `/refunds?status=${x.refund.status}`
                        }
                        className="text-caption text-ink-2 underline hover:text-navy"
                      >
                        {REFUND_LABEL[x.refund.status] ?? x.refund.status}
                      </Link>
                    </>
                  ) : (
                    <p className="num text-ink-3">{money(x.totalPaise)}</p>
                  )}
                  {x.paymentMethod === "cod" ? (
                    <p className="mt-1 text-caption text-ink-3">
                      {x.refundUpi
                        ? rich(ta("admin.returns.cashRefundTo"), {
                            upi: <span className="num text-ink">{x.refundUpi}</span>,
                          })
                        : ta("admin.returns.cashOrder")}
                    </p>
                  ) : null}
                </td>
              </tr>
            ))}
          </Table>
        )}
      </div>
    </>
  );
}
