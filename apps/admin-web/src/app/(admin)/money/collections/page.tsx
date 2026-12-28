import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { Wallet } from "@phosphor-icons/react/ssr";
import { DataTable, tableParams } from "@/components/data-table";
import { MoneyNav } from "@/components/money/money-nav";
import { Amount, pageOf, Stack } from "@/components/money/shared";
import { Chip, FilterTabs, PageHeader, PaymentChip, withParams } from "@/components/ui";
import { dateTime, money, titleCase } from "@/lib/format";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.money.collections.title") };

const PATH = "/money/collections";
const KINDS = ["online", "cod"] as const;
const isDate = (v: string | undefined) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);

/** Every payment received: online through Cashfree and cash collected by riders (phase2plan.md 4.8). */
export default async function CollectionsPage({ searchParams }: PageProps<"/money/collections">) {
  await requirePermission("money.view");
  const params = tableParams(await searchParams);
  const kind = KINDS.find((k) => k === params.kind);
  const page = pageOf(params.page);
  const q = params.q?.trim().slice(0, 80) || undefined;
  const r = await (
    await userApi()
  ).admin.money.collections({
    kind,
    q,
    from: isDate(params.from),
    to: isDate(params.to),
    page,
    pageSize: 25,
  });

  return (
    <>
      <PageHeader
        title={ta("admin.money.collections.title")}
        description={ta("admin.money.collections.desc")}
        crumbs={[{ label: ta("admin.route.money.title"), href: "/money" }]}
      />
      <MoneyNav current="collections" />
      <p className="num mb-3 text-body-sm text-ink-2">
        {ta("admin.money.collections.totals", {
          count: r.totals.count,
          online: money(r.totals.onlinePaise),
          cod: money(r.totals.codPaise),
        })}
      </p>
      <DataTable
        id="money-collections"
        caption={ta("admin.money.collections.caption")}
        path={PATH}
        params={params}
        exportKind="money_collections"
        search={{ placeholder: ta("admin.money.common.search") }}
        filters={[
          {
            type: "date-range",
            key: "dates",
            label: ta("admin.money.common.dates"),
            fromKey: "from",
            toKey: "to",
          },
        ]}
        tabs={
          <FilterTabs
            label={ta("admin.money.collections.tabs")}
            tabs={[undefined, ...KINDS].map((k) => ({
              href: withParams(PATH, params, { kind: k, page: undefined }),
              label: ta(`admin.money.collections.tab.${k ?? "all"}`),
              current: kind === k,
            }))}
          />
        }
        columns={[
          { key: "order", header: ta("admin.money.collections.col.order"), primary: true },
          { key: "customer", header: ta("admin.money.collections.col.customer") },
          { key: "method", header: ta("admin.money.collections.col.method") },
          { key: "ref", header: ta("admin.money.collections.col.ref"), hidden: true },
          { key: "status", header: ta("admin.money.collections.col.status") },
          { key: "amount", header: ta("admin.money.collections.col.amount"), numeric: true },
        ]}
        rows={r.items.map((x) => ({
          id: `${x.kind}-${x.id}`,
          href: `/orders/${x.orderId}`,
          label: x.orderNo,
          cells: {
            order: (
              <Stack
                main={
                  <Link
                    href={`/orders/${x.orderId}`}
                    className="num font-medium hover:text-navy hover:underline"
                  >
                    {x.orderNo}
                  </Link>
                }
                sub={<span className="num">{dateTime(x.at)}</span>}
              />
            ),
            customer: <span className="block max-w-56 truncate">{x.customerName}</span>,
            method:
              x.kind === "cod"
                ? x.riderName
                  ? ta("admin.money.collections.cash", { rider: x.riderName })
                  : ta("admin.money.collections.cashNoRider")
                : titleCase(x.method ?? x.provider ?? "online"),
            ref: x.providerRef ? (
              <span className="font-mono text-caption break-all">{x.providerRef}</span>
            ) : (
              <span className="text-ink-3">—</span>
            ),
            status:
              x.kind === "cod" ? (
                <Chip tone={x.deposited ? "success" : "warning"}>
                  {x.deposited
                    ? ta("admin.money.collections.deposited")
                    : ta("admin.money.collections.withRider")}
                </Chip>
              ) : (
                <PaymentChip status={x.status} />
              ),
            amount: <Amount paise={x.amountPaise} strong />,
          },
        }))}
        pagination={{ page, pageSize: 25, total: r.total }}
        empty={{
          icon: <Wallet size={40} aria-hidden />,
          title: ta("admin.money.collections.empty"),
          body: ta("admin.money.collections.emptyBody"),
        }}
      />
    </>
  );
}
