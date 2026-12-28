import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { DetailLayout, DetailSection } from "@/components/detail-layout";
import { KpiRow, KpiTile } from "@/components/kpi";
import {
  FailPayoutButton,
  RecordUtrButton,
  ReleasePayoutButton,
  RetryPayoutButton,
} from "@/components/money/payout-actions";
import { AccountCell, moneyHistory } from "@/components/money/payout-cells";
import { Amount, PayoutChip, providerLabel } from "@/components/money/shared";
import { Facts, rowClass, Table } from "@/components/ui";
import { dateShort, dateTime, moneyShort } from "@/lib/format";
import { uuidOr } from "@/lib/inventory";
import { can } from "@/lib/routes";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.money.payouts.title") };

export default async function PayoutPage({ params }: PageProps<"/money/payouts/[id]">) {
  const id = uuidOr((await params).id);
  if (!id) notFound();
  const staff = await requirePermission("money.view");
  const p = await (await userApi()).admin.money.payout({ id }).catch(() => null);
  if (!p) notFound();
  const manager = can(staff, "money.manage");
  const canUtr = manager && (p.status === "processing" || p.status === "failed");
  const sum = (k: "grossPaise" | "commissionPaise" | "taxesPaise" | "paymentFeePaise" | "netPaise") =>
    p.items.reduce((t, i) => t + i[k], 0);

  const primary = canUtr ? (
    <RecordUtrButton
      payoutId={p.id}
      shop={p.shopName}
      amountPaise={p.netPaise}
      size="md"
      variant="primary"
    />
  ) : undefined;
  const actions = manager ? (
    p.status === "processing" ? (
      <FailPayoutButton payoutId={p.id} size="md" />
    ) : p.status === "failed" ? (
      <>
        {p.provider !== "bank_file" ? <RetryPayoutButton payoutId={p.id} size="md" /> : null}
        <ReleasePayoutButton payoutId={p.id} size="md" />
      </>
    ) : undefined
  ) : undefined;

  return (
    <DetailLayout
      crumbs={[
        { label: ta("admin.money.overview.title"), href: "/money" },
        { label: ta("admin.money.payouts.title"), href: "/money/payouts?view=all" },
        ...(p.runId && p.runNo ? [{ label: p.runNo, href: `/money/payouts/runs/${p.runId}` }] : []),
      ]}
      title={ta("admin.money.payout.title", { shop: p.shopName })}
      meta={<PayoutChip status={p.status} />}
      description={ta("admin.money.payout.desc", { date: dateTime(p.createdAt) })}
      primaryAction={primary}
      actions={actions}
      summary={
        <KpiRow>
          <KpiTile label={ta("admin.money.payout.total")} value={moneyShort(p.netPaise)} />
          <KpiTile label={ta("admin.money.run.col.gross")} value={moneyShort(p.grossPaise)} />
          <KpiTile
            label={ta("admin.money.run.col.commission")}
            value={moneyShort(p.commissionPaise)}
          />
          <KpiTile
            label={ta("admin.money.run.col.adjustments")}
            value={moneyShort(p.adjustmentsPaise)}
            tone={p.adjustmentsPaise < 0 ? "danger" : "neutral"}
          />
        </KpiRow>
      }
      aside={
        <DetailSection title={ta("admin.money.payout.facts.title")}>
          <Facts
            cols={1}
            items={[
              {
                label: ta("admin.money.payout.facts.shop"),
                value: (
                  <Link
                    href={`/money/payouts/sellers/${p.sellerId}`}
                    className="text-navy hover:underline"
                  >
                    {p.shopName}
                  </Link>
                ),
              },
              {
                label: ta("admin.money.payout.facts.run"),
                value:
                  p.runId && p.runNo ? (
                    <Link
                      href={`/money/payouts/runs/${p.runId}`}
                      className="num text-navy hover:underline"
                    >
                      {p.runNo}
                    </Link>
                  ) : null,
              },
              {
                label: ta("admin.money.payout.facts.account"),
                value: <AccountCell account={p.account} />,
              },
              {
                label: ta("admin.money.payout.facts.provider"),
                value: p.provider ? providerLabel(p.provider) : null,
              },
              {
                label: ta("admin.money.payout.facts.utr"),
                value: p.utr ? <span className="num break-all">{p.utr}</span> : null,
              },
              {
                label: ta("admin.money.payout.facts.paidAt"),
                value: p.paidAt ? dateTime(p.paidAt) : null,
              },
              {
                label: ta("admin.money.payout.facts.providerRef"),
                value: p.providerRef ? (
                  <span className="num break-all">{p.providerRef}</span>
                ) : null,
              },
              ...(p.failureReason
                ? [
                    {
                      label: ta("admin.money.payout.facts.failure"),
                      value: <span className="text-danger">{p.failureReason}</span>,
                    },
                  ]
                : []),
            ]}
          />
        </DetailSection>
      }
      history={moneyHistory(p.history)}
    >
      <DetailSection
        title={ta("admin.money.payout.items")}
        flush
        className="[&_[data-density]]:rounded-none [&_[data-density]]:border-0"
      >
        {p.items.length === 0 ? (
          <p className="p-4 text-body-sm text-ink-3">{ta("admin.money.payout.noItems")}</p>
        ) : (
          <Table
            caption={ta("admin.money.payout.itemsCaption")}
            head={
              <>
                <th scope="col">{ta("admin.money.payout.col.order")}</th>
                <th scope="col" className="text-right">
                  {ta("admin.money.payout.col.gross")}
                </th>
                <th scope="col" className="text-right">
                  {ta("admin.money.payout.col.commission")}
                </th>
                <th scope="col" className="text-right">
                  {ta("admin.money.payout.col.taxes")}
                </th>
                <th scope="col" className="text-right">
                  {ta("admin.money.payout.col.paymentFee")}
                </th>
                <th scope="col" className="text-right">
                  {ta("admin.money.payout.col.net")}
                </th>
              </>
            }
          >
            {p.items.map((i) => (
              <tr key={i.sellerOrderId} className={rowClass}>
                <td>
                  <Link
                    href={`/orders/${i.orderId}`}
                    className="num font-medium text-navy hover:underline"
                  >
                    {i.subOrderNo}
                  </Link>
                  {i.deliveredAt ? (
                    <span className="block text-caption text-ink-3">
                      {ta("admin.money.payout.col.delivered")} {dateShort(i.deliveredAt)}
                    </span>
                  ) : null}
                </td>
                <td className="text-right">
                  <Amount paise={i.grossPaise} />
                </td>
                <td className="text-right">
                  <Amount paise={-i.commissionPaise} />
                </td>
                <td className="text-right">
                  <Amount paise={-i.taxesPaise} />
                </td>
                <td className="text-right">
                  <Amount paise={-i.paymentFeePaise} />
                </td>
                <td className="text-right">
                  <Amount paise={i.netPaise} strong />
                </td>
              </tr>
            ))}
            {p.adjustmentsPaise ? (
              <tr className={rowClass}>
                <td colSpan={5} className="text-ink-2">
                  {ta("admin.money.payout.adjustments")}
                </td>
                <td className="text-right">
                  <Amount paise={p.adjustmentsPaise} signed />
                </td>
              </tr>
            ) : null}
            <tr className={rowClass}>
              <td className="font-semibold text-ink">{ta("admin.money.common.total")}</td>
              <td className="text-right">
                <Amount paise={sum("grossPaise")} strong />
              </td>
              <td className="text-right">
                <Amount paise={-sum("commissionPaise")} strong />
              </td>
              <td className="text-right">
                <Amount paise={-sum("taxesPaise")} strong />
              </td>
              <td className="text-right">
                <Amount paise={-sum("paymentFeePaise")} strong />
              </td>
              <td className="text-right">
                <Amount paise={sum("netPaise") + p.adjustmentsPaise} strong />
              </td>
            </tr>
          </Table>
        )}
      </DetailSection>
    </DetailLayout>
  );
}
