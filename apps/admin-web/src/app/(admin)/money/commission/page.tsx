import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { Percent } from "@phosphor-icons/react/ssr";
import { COMMISSION_GROUPS } from "@toumun/contracts";
import { DataTable, tableParams } from "@/components/data-table";
import { KpiRow, KpiTile } from "@/components/kpi";
import { accountName, isoDateOr, kpiMoney } from "@/components/money/books";
import { MoneyNav } from "@/components/money/money-nav";
import { Amount, pageOf, signedMoney } from "@/components/money/shared";
import { Chip, FilterTabs, PageHeader, withParams } from "@/components/ui";
import { date, money } from "@/lib/format";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.money.commission.title") };

const PATH = "/money/commission";
const PAGE_SIZE = 50;

export default async function CommissionPage({ searchParams }: PageProps<"/money/commission">) {
  await requirePermission("money.view");
  const params = tableParams(await searchParams);
  const by = COMMISSION_GROUPS.find((g) => g === params.by) ?? "day";
  const page = pageOf(params.page);
  const r = await (
    await userApi()
  ).admin.money.commission({
    by,
    from: isoDateOr(params.from),
    to: isoDateOr(params.to),
    page,
    pageSize: PAGE_SIZE,
  });
  const diff = r.totals.commissionPaise - r.ledger.periodPaise;
  const keep = { from: params.from, to: params.to };

  return (
    <>
      <PageHeader
        title={ta("admin.money.commission.title")}
        description={ta("admin.money.commission.desc")}
        crumbs={[{ label: ta("admin.route.money.title"), href: "/money" }]}
        meta={
          <span className="num text-body-sm text-ink-3">
            {ta("admin.money.commission.period", { from: date(r.from), to: date(r.to) })}
          </span>
        }
      />
      <MoneyNav current="commission" />

      <KpiRow className="mb-4">
        <KpiTile
          label={ta("admin.money.commission.kpi.commission")}
          value={kpiMoney(r.totals.commissionPaise)}
          hint={money(r.totals.commissionPaise)}
        />
        <KpiTile label={ta("admin.money.commission.kpi.gst")} value={kpiMoney(r.totals.gstPaise)} />
        <KpiTile
          label={ta("admin.money.commission.kpi.gross")}
          value={kpiMoney(r.totals.grossPaise)}
        />
        <KpiTile
          label={ta("admin.money.commission.kpi.rate")}
          value={ta("admin.money.commission.rate", { rate: (r.totals.rateBps / 100).toFixed(2) })}
        />
        <KpiTile
          label={ta("admin.money.commission.kpi.orders")}
          value={r.totals.orders.toLocaleString("en-IN")}
        />
        <KpiTile
          label={ta("admin.money.commission.kpi.paymentFee")}
          value={kpiMoney(r.totals.paymentFeePaise)}
          hint={ta("admin.money.commission.kpi.paymentFeeHint", { gst: money(r.totals.paymentFeeGstPaise) })}
        />
      </KpiRow>

      <div className="mb-5 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-line bg-surface px-4 py-3 text-body-sm">
        {diff === 0 ? (
          <Chip tone="success">{ta("admin.money.commission.ledgerMatch")}</Chip>
        ) : (
          <>
            <Chip tone="warning">
              {ta("admin.money.commission.ledgerDiff", { amount: signedMoney(diff) })}
            </Chip>
            <span className="text-ink-2">{ta("admin.money.commission.ledgerDiffHint")}</span>
          </>
        )}
        <span className="min-w-0 text-ink-2">
          <Link
            href={withParams("/money/ledger", {}, { account: r.ledger.account })}
            className="text-navy underline underline-offset-2"
          >
            {accountName(r.ledger.account)}
          </Link>
          {" · "}
          <span className="num">
            {ta("admin.money.commission.ledgerBalance", { amount: money(r.ledger.balancePaise) })}
          </span>
        </span>
      </div>

      <DataTable
        id="money-commission"
        caption={ta("admin.money.commission.caption")}
        path={PATH}
        params={params}
        exportKind="money_commission"
        tabs={
          <FilterTabs
            label={ta("admin.money.commission.tabs")}
            tabs={COMMISSION_GROUPS.map((g) => ({
              href: withParams(PATH, keep, { by: g === "day" ? undefined : g }),
              label: ta(`admin.money.commission.by.${g}`),
              current: by === g,
            }))}
          />
        }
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
          { key: "label", header: ta(`admin.money.commission.by.${by}`), primary: true },
          { key: "orders", header: ta("admin.money.commission.col.orders"), numeric: true },
          { key: "gross", header: ta("admin.money.commission.col.gross"), numeric: true },
          {
            key: "commission",
            header: ta("admin.money.commission.col.commission"),
            numeric: true,
          },
          { key: "gst", header: ta("admin.money.commission.col.gst"), numeric: true },
          { key: "fee", header: ta("admin.money.commission.col.paymentFee"), numeric: true },
        ]}
        rows={r.rows.map((x) => ({
          id: x.key,
          href: x.href ?? undefined,
          label: x.label,
          cells: {
            label: x.href ? (
              <Link
                href={x.href}
                className={`font-medium text-ink hover:text-navy hover:underline ${by === "order" || by === "day" ? "num" : ""}`}
              >
                {by === "day" ? date(x.label) : x.label}
              </Link>
            ) : (
              <span className={by === "day" ? "num font-medium" : "font-medium"}>
                {by === "day" ? date(x.label) : x.label}
              </span>
            ),
            orders: <span className="num">{x.orders.toLocaleString("en-IN")}</span>,
            gross: <Amount paise={x.grossPaise} />,
            commission: <Amount paise={x.commissionPaise} strong />,
            gst: <Amount paise={x.gstPaise} />,
            fee: <Amount paise={x.paymentFeePaise} />,
          },
        }))}
        pagination={{ page, pageSize: PAGE_SIZE, total: r.total }}
        empty={{
          icon: <Percent size={40} aria-hidden />,
          title: ta("admin.money.commission.empty"),
          body: ta("admin.money.commission.emptyBody"),
        }}
      />
    </>
  );
}
