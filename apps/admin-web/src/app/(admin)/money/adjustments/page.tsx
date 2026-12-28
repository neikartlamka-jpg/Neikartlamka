import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, LockSimple, Scales } from "@phosphor-icons/react/ssr";
import { DataTable, tableParams } from "@/components/data-table";
import {
  NewAdjustmentButton,
  ReverseAdjustmentButton,
} from "@/components/money/adjustment-actions";
import { HoldButton, ReleaseHoldButton } from "@/components/money/hold-actions";
import { MoneyNav } from "@/components/money/money-nav";
import { Amount, Notice, pageOf, Stack } from "@/components/money/shared";
import { Chip, FilterTabs, PageHeader, Panel, withParams } from "@/components/ui";
import { date, dateTime } from "@/lib/format";
import { can } from "@/lib/routes";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.money.adjustments.title") };

const PATH = "/money/adjustments";
const HOLD_STATUSES = ["active", "released", "all"] as const;

/**
 * Holds (money kept out of payouts until released) and manual adjustments (ledger entries with a reason and a second
 * approver; mistakes are reversed, never deleted). phase2plan.md 4.8.
 */
export default async function AdjustmentsPage({ searchParams }: PageProps<"/money/adjustments">) {
  const staff = await requirePermission("money.view");
  const manage = can(staff, "money.manage");
  const params = tableParams(await searchParams);
  const view = params.view === "adjustments" ? "adjustments" : "holds";
  const page = pageOf(params.page);
  const api = (await userApi()).admin.money;

  const viewTabs = (
    <FilterTabs
      label={ta("admin.money.adjustments.view")}
      tabs={(["holds", "adjustments"] as const).map((v) => ({
        href: withParams(PATH, {}, { view: v === "holds" ? undefined : v }),
        label: ta(`admin.money.adjustments.view.${v}`),
        current: view === v,
      }))}
    />
  );
  const header = (
    <>
      <PageHeader
        title={ta("admin.money.adjustments.title")}
        description={ta("admin.money.adjustments.desc")}
        crumbs={[{ label: ta("admin.route.money.title"), href: "/money" }]}
        actions={
          manage ? (
            view === "holds" ? (
              <HoldButton variant="primary" />
            ) : (
              <NewAdjustmentButton />
            )
          ) : null
        }
      />
      <MoneyNav current="adjustments" />
      {!manage ? <Notice>{ta("admin.money.common.readOnly")}</Notice> : null}
      <div className="mb-4">{viewTabs}</div>
    </>
  );

  if (view === "holds") {
    const status = HOLD_STATUSES.find((s) => s === params.status) ?? "active";
    const q = params.q?.trim().slice(0, 80) || undefined;
    const r = await api.holds({ status, q, page, pageSize: 25 });
    return (
      <>
        {header}
        <DataTable
          id="money-holds"
          caption={ta("admin.money.holds.caption")}
          path={PATH}
          params={params}
          search={{ placeholder: ta("admin.money.common.search") }}
          tabs={
            <FilterTabs
              label={ta("admin.money.holds.tabs")}
              tabs={HOLD_STATUSES.map((s) => ({
                href: withParams(PATH, params, {
                  status: s === "active" ? undefined : s,
                  page: undefined,
                }),
                label: ta(`admin.money.holds.status.${s}`),
                current: status === s,
              }))}
            />
          }
          columns={[
            { key: "shop", header: ta("admin.money.holds.col.shop"), primary: true },
            { key: "scope", header: ta("admin.money.holds.col.scope") },
            { key: "reason", header: ta("admin.money.holds.col.reason") },
            { key: "placed", header: ta("admin.money.holds.col.placed") },
            { key: "amount", header: ta("admin.money.holds.col.amount"), numeric: true },
            ...(manage
              ? [
                  {
                    key: "actions",
                    header: ta("admin.money.holds.col.actions"),
                    srOnlyHeader: true,
                    card: "full" as const,
                    hideable: false,
                  },
                ]
              : []),
          ]}
          rows={r.items.map((h) => ({
            id: h.id,
            href: `/money/payouts/sellers/${h.sellerId}`,
            label: h.shopName,
            tone: h.releasedAt ? undefined : "warning",
            cells: {
              shop: (
                <Link
                  href={`/money/payouts/sellers/${h.sellerId}`}
                  className="block max-w-56 truncate font-medium hover:text-navy hover:underline"
                >
                  {h.shopName}
                </Link>
              ),
              scope:
                h.sellerOrderId && h.orderId ? (
                  <Link
                    href={`/orders/${h.orderId}`}
                    className="num hover:text-navy hover:underline"
                  >
                    {ta("admin.money.holds.scope.order", { orderNo: h.subOrderNo ?? "" })}
                  </Link>
                ) : (
                  ta("admin.money.holds.scope.seller")
                ),
              reason: (
                <span className="block max-w-72">
                  <span className="line-clamp-2 break-words">{h.reason}</span>
                  {h.releasedAt ? (
                    <span className="mt-0.5 block text-caption text-ink-3">
                      {ta("admin.money.holds.released", { date: date(h.releasedAt) })}
                      {h.releaseNote ? ` · ${h.releaseNote}` : ""}
                    </span>
                  ) : null}
                </span>
              ),
              placed: (
                <Stack
                  main={<span className="num">{dateTime(h.createdAt)}</span>}
                  sub={h.createdBy ?? undefined}
                />
              ),
              amount: h.releasedAt ? (
                <span className="text-ink-3">—</span>
              ) : (
                <Amount paise={h.amountPaise} strong />
              ),
              actions: !h.releasedAt ? <ReleaseHoldButton id={h.id} /> : null,
            },
          }))}
          pagination={{ page, pageSize: 25, total: r.total }}
          empty={{
            icon: <LockSimple size={40} aria-hidden />,
            title: ta("admin.money.holds.empty"),
            body: ta("admin.money.holds.emptyBody"),
            action: manage ? <HoldButton /> : undefined,
          }}
        />
      </>
    );
  }

  const r = await api.adjustments({ page, pageSize: 25 });
  return (
    <>
      {header}
      {r.pending.length ? (
        <Panel
          title={ta("admin.money.adj.pendingTitle")}
          id="pending-adjustments"
          className="mb-5"
          bodyClassName="p-0"
          action={
            can(staff, "approvals.decide") ? (
              <Link
                href="/approvals"
                className="inline-flex min-h-11 items-center gap-1 text-body-sm font-medium text-navy hover:underline"
              >
                {ta("admin.money.common.approvalsInbox")}
                <ArrowRight size={14} aria-hidden />
              </Link>
            ) : undefined
          }
        >
          <p className="border-b border-line px-4 py-2.5 text-caption text-ink-3">
            {ta("admin.money.adj.pendingHint")}
          </p>
          <ul className="divide-y divide-line">
            {r.pending.map((p) => (
              <li
                key={p.approvalId}
                className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 px-4 py-3"
              >
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 text-body-sm">
                    <span className="font-medium text-ink">{p.shopName}</span>
                    <Chip tone={p.direction === "credit" ? "success" : "warning"}>
                      {ta(`admin.money.directionShort.${p.direction}`)}
                    </Chip>
                    {p.reversesEntryId ? <Chip>{ta("admin.money.adj.pendingReverse")}</Chip> : null}
                  </p>
                  <p className="mt-0.5 line-clamp-2 text-body-sm break-words text-ink-2">
                    {p.reason}
                  </p>
                  <p className="mt-0.5 text-caption text-ink-3">
                    {ta("admin.money.adj.pendingMeta", {
                      name: p.requestedBy ?? "—",
                      date: dateTime(p.requestedAt),
                    })}
                  </p>
                </div>
                <Amount
                  paise={p.direction === "credit" ? p.amountPaise : -p.amountPaise}
                  signed
                  strong
                  className="text-body"
                />
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}
      <DataTable
        id="money-adjustments"
        caption={ta("admin.money.adj.caption")}
        path={PATH}
        params={params}
        columns={[
          { key: "shop", header: ta("admin.money.adj.col.shop"), primary: true },
          { key: "direction", header: ta("admin.money.adj.col.direction") },
          { key: "reason", header: ta("admin.money.adj.col.reason") },
          { key: "people", header: ta("admin.money.adj.col.people"), hidden: true },
          { key: "when", header: ta("admin.money.adj.col.when") },
          { key: "amount", header: ta("admin.money.adj.col.amount"), numeric: true },
          ...(manage
            ? [
                {
                  key: "actions",
                  header: ta("admin.money.adj.col.actions"),
                  srOnlyHeader: true,
                  card: "full" as const,
                  hideable: false,
                },
              ]
            : []),
        ]}
        rows={r.items.map((a) => ({
          id: a.entryId,
          href: `/money/ledger/${a.entryId}`,
          label: a.shopName,
          cells: {
            shop: (
              <Link
                href={`/money/payouts/sellers/${a.sellerId}`}
                className="block max-w-56 truncate font-medium hover:text-navy hover:underline"
              >
                {a.shopName}
              </Link>
            ),
            direction: (
              <span className="flex flex-wrap gap-1.5">
                <Chip tone={a.direction === "credit" ? "success" : "warning"}>
                  {ta(`admin.money.directionShort.${a.direction}`)}
                </Chip>
                {a.reversesEntryId ? (
                  <Chip tone="info">{ta("admin.money.adj.reversal")}</Chip>
                ) : null}
                {a.reversedByEntryId ? <Chip>{ta("admin.money.adj.reversed")}</Chip> : null}
              </span>
            ),
            reason: <span className="line-clamp-2 max-w-72 break-words">{a.reason}</span>,
            people: <Stack main={a.requestedBy ?? "—"} sub={a.approvedBy ?? undefined} />,
            when: (
              <Link
                href={`/money/ledger/${a.entryId}`}
                className="num whitespace-nowrap hover:text-navy hover:underline"
              >
                {dateTime(a.at)}
              </Link>
            ),
            amount: (
              <Amount
                paise={a.direction === "credit" ? a.amountPaise : -a.amountPaise}
                signed
                strong
              />
            ),
            actions:
              !a.reversedByEntryId && !a.reversesEntryId ? (
                <ReverseAdjustmentButton entryId={a.entryId} />
              ) : null,
          },
        }))}
        pagination={{ page, pageSize: 25, total: r.total }}
        empty={{
          icon: <Scales size={40} aria-hidden />,
          title: ta("admin.money.adj.empty"),
          body: ta("admin.money.adj.emptyBody"),
          action: manage ? <NewAdjustmentButton variant="secondary" /> : undefined,
        }}
      />
    </>
  );
}
