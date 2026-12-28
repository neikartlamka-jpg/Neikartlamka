import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import { HandCoins, Moped } from "@phosphor-icons/react/ssr";
import { DataTable, tableParams } from "@/components/data-table";
import { KpiRow, KpiTile } from "@/components/kpi";
import { isoDateOr, kpiMoney } from "@/components/money/books";
import { CodDepositButton } from "@/components/money/cod-deposit";
import { MoneyNav } from "@/components/money/money-nav";
import { Amount, Stack } from "@/components/money/shared";
import { PageHeader, Panel } from "@/components/ui";
import { ago, date, dateTime } from "@/lib/format";
import { can } from "@/lib/routes";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.money.cod.title") };

const PATH = "/money/cod";

export default async function CodPage({ searchParams }: PageProps<"/money/cod">) {
  const staff = await requirePermission("money.view");
  const manage = can(staff, "money.manage");
  const params = tableParams(await searchParams);
  const r = await (
    await userApi()
  ).admin.money.cod({ from: isoDateOr(params.from), to: isoDateOr(params.to) });
  const t = r.totals;

  return (
    <>
      <PageHeader
        title={ta("admin.money.cod.title")}
        description={ta("admin.money.cod.desc")}
        crumbs={[{ label: ta("admin.route.money.title"), href: "/money" }]}
        meta={
          <span className="num text-body-sm text-ink-3">
            {ta("admin.money.cod.period", { from: date(r.from), to: date(r.to) })}
          </span>
        }
      />
      <MoneyNav current="cod" />

      <KpiRow className="mb-5">
        <KpiTile label={ta("admin.money.cod.kpi.collected")} value={kpiMoney(t.collectedPaise)} />
        <KpiTile label={ta("admin.money.cod.kpi.deposited")} value={kpiMoney(t.depositedPaise)} />
        <KpiTile
          label={ta("admin.money.cod.kpi.outstanding")}
          value={kpiMoney(t.outstandingPaise)}
          tone={t.outstandingPaise > 0 ? "warning" : "neutral"}
        />
        <KpiTile
          label={ta("admin.money.cod.kpi.difference")}
          value={kpiMoney(t.differencePaise)}
          tone={t.differencePaise < 0 ? "danger" : "neutral"}
        />
      </KpiRow>

      <Panel
        title={ta("admin.money.cod.riders.title")}
        className="mb-5 [&_[data-density]]:rounded-none [&_[data-density]]:border-0"
        bodyClassName="p-0"
      >
        <DataTable
          id="money-cod-riders"
          caption={ta("admin.money.cod.riders.caption")}
          path={PATH}
          params={params}
          views={false}
          columns={[
            { key: "rider", header: ta("admin.money.cod.riders.col.rider"), primary: true },
            { key: "orders", header: ta("admin.money.cod.riders.col.orders"), numeric: true },
            {
              key: "outstanding",
              header: ta("admin.money.cod.riders.col.outstanding"),
              numeric: true,
            },
            { key: "oldest", header: ta("admin.money.cod.riders.col.oldest") },
            ...(manage
              ? [
                  {
                    key: "actions",
                    header: ta("admin.money.cod.riders.col.actions"),
                    card: "full" as const,
                    srOnlyHeader: true,
                  },
                ]
              : []),
          ]}
          rows={r.riders.map((x) => ({
            id: x.riderId,
            label: x.riderName,
            cells: {
              rider: <span className="font-medium text-ink">{x.riderName}</span>,
              orders: <span className="num">{x.orders.toLocaleString("en-IN")}</span>,
              outstanding: <Amount paise={x.outstandingPaise} strong />,
              oldest: x.oldestAt ? (
                <Stack
                  main={<span className="num">{dateTime(x.oldestAt)}</span>}
                  sub={ago(x.oldestAt)}
                />
              ) : null,
              actions: manage ? (
                <CodDepositButton riderId={x.riderId} riderName={x.riderName} />
              ) : null,
            },
          }))}
          empty={{
            icon: <Moped size={40} aria-hidden />,
            title: ta("admin.money.cod.riders.empty"),
            body: ta("admin.money.cod.riders.emptyBody"),
          }}
        />
      </Panel>

      <Panel
        title={ta("admin.money.cod.days.title")}
        className="mb-5 [&_[data-density]]:rounded-none [&_[data-density]]:border-0"
        bodyClassName="p-0"
      >
        <DataTable
          id="money-cod-days"
          caption={ta("admin.money.cod.days.caption")}
          path={PATH}
          params={params}
          views={false}
          exportKind="money_cod"
          filters={[
            {
              type: "date-range",
              key: "dates",
              label: ta("admin.money.common.dates"),
              fromKey: "from",
              toKey: "to",
            },
          ]}
          columns={[
            { key: "date", header: ta("admin.money.cod.days.col.date"), primary: true },
            { key: "rider", header: ta("admin.money.cod.days.col.rider") },
            { key: "orders", header: ta("admin.money.cod.days.col.orders"), numeric: true },
            { key: "collected", header: ta("admin.money.cod.days.col.collected"), numeric: true },
            { key: "deposited", header: ta("admin.money.cod.days.col.deposited"), numeric: true },
            {
              key: "outstanding",
              header: ta("admin.money.cod.days.col.outstanding"),
              numeric: true,
            },
          ]}
          rows={r.days.map((d) => ({
            id: `${d.date}-${d.riderId}`,
            label: `${date(d.date)} · ${d.riderName}`,
            tone: d.outstandingPaise > 0 ? ("warning" as const) : undefined,
            cells: {
              date: <span className="num font-medium">{date(d.date)}</span>,
              rider: d.riderName,
              orders: <span className="num">{d.orders}</span>,
              collected: <Amount paise={d.collectedPaise} />,
              deposited: <Amount paise={d.depositedPaise} />,
              outstanding: d.outstandingPaise ? (
                <Amount paise={d.outstandingPaise} strong className="text-warning" />
              ) : (
                <Amount paise={0} className="text-ink-3" />
              ),
            },
          }))}
          empty={{
            icon: <HandCoins size={40} aria-hidden />,
            title: ta("admin.money.cod.days.empty"),
          }}
        />
      </Panel>

      <Panel
        title={ta("admin.money.cod.deposits.title")}
        className="[&_[data-density]]:rounded-none [&_[data-density]]:border-0"
        bodyClassName="p-0"
      >
        <DataTable
          id="money-cod-deposits"
          caption={ta("admin.money.cod.deposits.caption")}
          path={PATH}
          params={params}
          views={false}
          columns={[
            { key: "ref", header: ta("admin.money.cod.deposits.col.ref"), primary: true },
            { key: "rider", header: ta("admin.money.cod.deposits.col.rider") },
            { key: "orders", header: ta("admin.money.cod.deposits.col.orders"), numeric: true },
            { key: "expected", header: ta("admin.money.cod.deposits.col.expected"), numeric: true },
            { key: "counted", header: ta("admin.money.cod.deposits.col.counted"), numeric: true },
            {
              key: "difference",
              header: ta("admin.money.cod.deposits.col.difference"),
              numeric: true,
            },
            { key: "by", header: ta("admin.money.cod.deposits.col.by") },
          ]}
          rows={r.deposits.map((d) => ({
            id: d.id,
            label: d.ref,
            tone: d.differencePaise < 0 ? ("danger" as const) : undefined,
            cells: {
              ref: (
                <Stack
                  main={<span className="num font-medium text-ink">{d.ref}</span>}
                  sub={<span className="num">{dateTime(d.at)}</span>}
                />
              ),
              rider: d.riderName,
              orders: <span className="num">{d.orders}</span>,
              expected: <Amount paise={d.expectedPaise} />,
              counted: <Amount paise={d.countedPaise} strong />,
              difference:
                d.differencePaise === 0 ? (
                  <span className="text-ink-3">—</span>
                ) : (
                  <Amount paise={d.differencePaise} signed strong />
                ),
              by: d.recordedBy ?? ta("admin.money.common.system"),
            },
          }))}
          empty={{
            title: ta("admin.money.cod.deposits.empty"),
            body: ta("admin.money.cod.deposits.emptyBody"),
          }}
        />
      </Panel>
    </>
  );
}
