import { ta, type AdminKey } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowSquareOut, Package } from "@phosphor-icons/react/ssr";
import { DataTable, tableParams, type Row } from "@/components/data-table";
import { DetailLayout, DetailSection } from "@/components/detail-layout";
import { KpiRow, KpiTile } from "@/components/kpi";
import { NewAdjustmentButton } from "@/components/money/adjustment-actions";
import { HoldButton, ReleaseHoldButton } from "@/components/money/hold-actions";
import { Amount, BlockerChip, OrderStateChip, PayoutChip, Stack } from "@/components/money/shared";
import { Chip } from "@/components/ui";
import { dateShort, moneyShort } from "@/lib/format";
import { uuidOr } from "@/lib/inventory";
import { can } from "@/lib/routes";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.money.payouts.title") };

export default async function SellerPayoutsPage({
  params,
  searchParams,
}: PageProps<"/money/payouts/sellers/[sellerId]">) {
  const sellerId = uuidOr((await params).sellerId);
  if (!sellerId) notFound();
  const staff = await requirePermission("money.view");
  const d = await (await userApi()).admin.money.sellerUpcoming({ sellerId }).catch(() => null);
  if (!d) notFound();
  const manager = can(staff, "money.manage");
  const table = tableParams(await searchParams);
  const s = d.seller;
  const shop = { id: s.sellerId, name: s.shopName, status: s.sellerStatus };
  const sellerHeld = s.blockers.includes("seller_hold");
  const activeHolds = d.holds.filter((h) => !h.releasedAt);

  const orderRows: Row[] = d.orders.map((o) => ({
    id: o.sellerOrderId,
    href: `/orders/${o.orderId}`,
    label: o.subOrderNo,
    tone: o.state === "on_hold" ? "warning" : undefined,
    cells: {
      order: (
        <Link href={`/orders/${o.orderId}`} className="num font-medium text-navy hover:underline">
          {o.subOrderNo}
        </Link>
      ),
      state: (
        <span className="flex min-w-0 flex-col items-start gap-0.5">
          <OrderStateChip state={o.state} />
          {o.holdReason ? (
            <span className="line-clamp-2 text-caption break-words text-ink-3">{o.holdReason}</span>
          ) : null}
        </span>
      ),
      delivered: o.deliveredAt ? (
        <Stack
          main={<span className="num">{dateShort(o.deliveredAt)}</span>}
          sub={o.returnBy ? <span className="num">{dateShort(o.returnBy)}</span> : undefined}
        />
      ) : (
        <span className="text-ink-3">{ta("admin.money.sellerPay.notDelivered")}</span>
      ),
      gross: <Amount paise={o.grossPaise} />,
      fees: <Amount paise={-(o.commissionPaise + o.paymentFeePaise + o.taxesPaise)} />,
      refunded: o.refundedPaise ? (
        <Amount paise={-o.refundedPaise} />
      ) : (
        <span className="text-ink-3">—</span>
      ),
      net: <Amount paise={o.netPaise} strong />,
      actions: !manager ? null : o.holdId ? (
        <ReleaseHoldButton id={o.holdId} />
      ) : (o.state === "eligible" || o.state === "return_window") && !sellerHeld ? (
        <HoldButton
          seller={shop}
          sellerOrderId={o.sellerOrderId}
          orderNo={o.subOrderNo}
          size="sm"
          label={ta("admin.money.sellerPay.holdOrder")}
        />
      ) : null,
    },
  }));

  const payoutRows: Row[] = d.payouts.map((p) => ({
    id: p.id,
    href: `/money/payouts/${p.id}`,
    label: p.runNo ?? p.id,
    tone: p.status === "failed" ? "danger" : undefined,
    cells: {
      when: (
        <Link href={`/money/payouts/${p.id}`} className="num font-medium text-navy hover:underline">
          {dateShort(p.paidAt ?? p.createdAt)}
        </Link>
      ),
      run: p.runNo ? <span className="num">{p.runNo}</span> : <span className="text-ink-3">—</span>,
      orders: <span className="num">{p.orderCount}</span>,
      net: <Amount paise={p.netPaise} strong />,
      status: <PayoutChip status={p.status} />,
      utr: p.utr ? (
        <span className="num break-all">{p.utr}</span>
      ) : (
        <span className="text-ink-3">—</span>
      ),
    },
  }));

  return (
    <DetailLayout
      crumbs={[
        { label: ta("admin.money.overview.title"), href: "/money" },
        { label: ta("admin.money.payouts.title"), href: "/money/payouts" },
      ]}
      title={s.shopName}
      meta={
        <>
          {s.payable ? (
            <Chip tone="success">{ta("admin.money.payouts.payable")}</Chip>
          ) : (
            s.blockers.map((b) => <BlockerChip key={b} blocker={b} />)
          )}
        </>
      }
      description={
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="min-w-0 break-words">
            {s.account
              ? ta("admin.money.sellerPay.account", {
                  account: `${ta(`admin.money.payouts.method.${s.account.method}` as AdminKey)} · ${s.account.masked}`,
                })
              : ta("admin.money.sellerPay.noAccount")}
          </span>
          <Link
            href={`/sellers/${s.sellerId}`}
            className="inline-flex items-center gap-1 text-navy hover:underline"
          >
            {ta("admin.money.sellerPay.sellerPage")}
            <ArrowSquareOut size={14} aria-hidden />
          </Link>
        </span>
      }
      primaryAction={
        manager ? <NewAdjustmentButton seller={shop} variant="secondary" /> : undefined
      }
      actions={manager && !sellerHeld ? <HoldButton seller={shop} /> : undefined}
      summary={
        <div className="flex flex-col gap-3">
          <KpiRow>
            <KpiTile
              label={ta("admin.money.sellerPay.kpi.owed")}
              value={moneyShort(s.owedNowPaise)}
            />
            <KpiTile
              label={ta("admin.money.sellerPay.kpi.due")}
              value={moneyShort(s.eligiblePaise)}
              hint={ta("admin.money.payouts.orders", { count: s.eligibleOrders })}
              tone={s.payable ? "success" : "neutral"}
            />
            <KpiTile
              label={ta("admin.money.sellerPay.kpi.window")}
              value={moneyShort(s.inWindowPaise)}
              hint={ta("admin.money.payouts.orders", { count: s.inWindowOrders })}
            />
            <KpiTile
              label={ta("admin.money.sellerPay.kpi.held")}
              value={moneyShort(s.heldPaise)}
              tone={s.heldPaise > 0 ? "warning" : "neutral"}
            />
            <KpiTile
              label={ta("admin.money.sellerPay.kpi.adjustments")}
              value={moneyShort(s.adjustmentsPaise)}
              tone={s.adjustmentsPaise < 0 ? "danger" : "neutral"}
            />
          </KpiRow>
          {s.holdReason ? (
            <p className="rounded-md border border-warning/20 bg-warning-subtle px-4 py-3 text-body-sm break-words text-ink">
              {ta("admin.money.sellerPay.holdReason", { reason: s.holdReason })}
            </p>
          ) : null}
        </div>
      }
      aside={
        <>
          <DetailSection title={ta("admin.money.sellerPay.holds")}>
            {d.holds.length === 0 ? (
              <p className="text-body-sm text-ink-3">{ta("admin.money.sellerPay.holdsEmpty")}</p>
            ) : (
              <ul className="flex flex-col divide-y divide-line">
                {[...activeHolds, ...d.holds.filter((h) => h.releasedAt)].map((h) => (
                  <li key={h.id} className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-body-sm font-medium text-ink">
                        {h.subOrderNo
                          ? ta("admin.money.holds.scope.order", { orderNo: h.subOrderNo })
                          : ta("admin.money.sellerPay.holdWhole")}
                      </span>
                      {h.releasedAt ? (
                        <Chip>
                          {ta("admin.money.holds.released", { date: dateShort(h.releasedAt) })}
                        </Chip>
                      ) : (
                        <Chip tone="warning">{ta("admin.money.holds.status.active")}</Chip>
                      )}
                    </div>
                    <p className="text-body-sm break-words text-ink-2">{h.reason}</p>
                    <p className="text-caption text-ink-3">
                      <span className="num">{dateShort(h.createdAt)}</span>
                      {h.createdBy
                        ? ` · ${ta("admin.money.common.by", { name: h.createdBy })}`
                        : ""}
                      {!h.releasedAt ? (
                        <>
                          {" · "}
                          <Amount paise={h.amountPaise} />
                        </>
                      ) : null}
                    </p>
                    {manager && !h.releasedAt ? (
                      <div className="mt-1">
                        <ReleaseHoldButton id={h.id} />
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </DetailSection>
          <DetailSection title={ta("admin.money.sellerPay.adjustments")}>
            {d.adjustments.length === 0 ? (
              <p className="text-body-sm text-ink-3">
                {ta("admin.money.sellerPay.adjustmentsEmpty")}
              </p>
            ) : (
              <ul className="flex flex-col divide-y divide-line">
                {d.adjustments.map((a) => (
                  <li key={a.entryId} className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="flex items-center gap-2">
                        <Chip tone={a.direction === "credit" ? "success" : "warning"}>
                          {ta(`admin.money.directionShort.${a.direction}` as AdminKey)}
                        </Chip>
                        {a.reversedByEntryId ? <Chip>{ta("admin.money.adj.reversed")}</Chip> : null}
                        {a.reversesEntryId ? <Chip>{ta("admin.money.adj.reversal")}</Chip> : null}
                      </span>
                      <Amount
                        paise={a.direction === "credit" ? a.amountPaise : -a.amountPaise}
                        signed
                        strong
                      />
                    </div>
                    <p className="text-body-sm break-words text-ink-2">{a.reason}</p>
                    <p className="text-caption text-ink-3">
                      <Link
                        href={`/money/ledger/${a.entryId}`}
                        className="num text-navy hover:underline"
                      >
                        {dateShort(a.at)}
                      </Link>
                      {a.approvedBy
                        ? ` · ${ta("admin.money.common.by", { name: a.approvedBy })}`
                        : ""}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </DetailSection>
        </>
      }
    >
      <DetailSection
        title={ta("admin.money.sellerPay.orders")}
        flush
        className="[&_[data-density]]:rounded-none [&_[data-density]]:border-0"
      >
        <DataTable
          id="money-seller-orders"
          caption={ta("admin.money.sellerPay.ordersCaption")}
          path={`/money/payouts/sellers/${s.sellerId}`}
          params={table}
          views={false}
          columns={[
            { key: "order", header: ta("admin.money.sellerPay.col.order"), primary: true },
            { key: "state", header: ta("admin.money.sellerPay.col.state") },
            { key: "delivered", header: ta("admin.money.sellerPay.col.delivered") },
            {
              key: "gross",
              header: ta("admin.money.sellerPay.col.gross"),
              numeric: true,
              hidden: true,
            },
            {
              key: "fees",
              header: ta("admin.money.sellerPay.col.fees"),
              numeric: true,
              hidden: true,
            },
            {
              key: "refunded",
              header: ta("admin.money.sellerPay.col.refunded"),
              numeric: true,
              hidden: true,
            },
            { key: "net", header: ta("admin.money.sellerPay.col.net"), numeric: true },
            ...(manager
              ? [
                  {
                    key: "actions",
                    header: ta("admin.money.sellerPay.col.actions"),
                    srOnlyHeader: true,
                    card: "full" as const,
                    hideable: false,
                  },
                ]
              : []),
          ]}
          rows={orderRows}
          empty={{
            icon: <Package size={40} aria-hidden />,
            title: ta("admin.money.sellerPay.ordersEmpty"),
          }}
        />
      </DetailSection>
      <DetailSection
        title={ta("admin.money.sellerPay.payouts")}
        flush
        className="[&_[data-density]]:rounded-none [&_[data-density]]:border-0"
      >
        <DataTable
          id="money-seller-payouts"
          caption={ta("admin.money.sellerPay.payoutsCaption")}
          path={`/money/payouts/sellers/${s.sellerId}`}
          params={table}
          views={false}
          columns={[
            { key: "when", header: ta("admin.money.payouts.all.col.when"), primary: true },
            { key: "run", header: ta("admin.money.payouts.all.col.run") },
            { key: "orders", header: ta("admin.money.payouts.all.col.orders"), numeric: true },
            { key: "net", header: ta("admin.money.payouts.all.col.net"), numeric: true },
            { key: "status", header: ta("admin.money.payouts.all.col.status") },
            { key: "utr", header: ta("admin.money.payouts.all.col.utr"), hidden: true },
          ]}
          rows={payoutRows}
          empty={{ title: ta("admin.money.sellerPay.payoutsEmpty") }}
        />
      </DetailSection>
    </DetailLayout>
  );
}
