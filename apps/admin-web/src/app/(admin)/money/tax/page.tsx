import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { Receipt } from "@phosphor-icons/react/ssr";
import { DataTable, tableParams } from "@/components/data-table";
import { KpiRow, KpiTile } from "@/components/kpi";
import { kpiMoney, monthOr, recentMonths } from "@/components/money/books";
import { MoneyNav } from "@/components/money/money-nav";
import { Amount } from "@/components/money/shared";
import { Chip, FilterTabs, PageHeader, Panel, withParams } from "@/components/ui";
import { date, money } from "@/lib/format";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.money.tax.title") };

const PATH = "/money/tax";

const Shop = ({ id, name }: { id: string; name: string }) => (
  <Link
    href={`/money/payouts/sellers/${id}`}
    className="font-medium text-ink hover:text-navy hover:underline"
  >
    {name}
  </Link>
);
const Gstin = ({ v }: { v: string | null }) =>
  v ? (
    <span className="num font-mono text-caption">{v}</span>
  ) : (
    <span className="text-ink-3">—</span>
  );

export default async function TaxPage({ searchParams }: PageProps<"/money/tax">) {
  await requirePermission("money.view");
  const raw = tableParams(await searchParams);
  const months = recentMonths();
  const month = monthOr(raw.month);
  const r = await (await userApi()).admin.money.tax({ month });
  // Exports read the table's URL params: always pass the month shown.
  const params = { ...raw, month: r.month };
  const listed = months.some((m) => m.value === r.month)
    ? months
    : [{ value: r.month, label: r.month }, ...months];

  return (
    <>
      <PageHeader
        title={ta("admin.money.tax.title")}
        description={ta("admin.money.tax.desc")}
        crumbs={[{ label: ta("admin.route.money.title"), href: "/money" }]}
        meta={
          <span className="num text-body-sm text-ink-3">
            {ta("admin.money.tax.period", { from: date(r.from), to: date(r.to) })}
          </span>
        }
      />
      <MoneyNav current="tax" />

      <div className="mb-4">
        <FilterTabs
          label={ta("admin.money.tax.monthTabs")}
          tabs={listed.map((m, i) => ({
            href: withParams(
              PATH,
              {},
              { month: i === 0 && m.value === months[0]!.value ? undefined : m.value },
            ),
            label: m.label,
            current: m.value === r.month,
          }))}
        />
      </div>

      <KpiRow className="mb-3">
        <KpiTile
          label={ta("admin.money.tax.kpi.tcs")}
          value={kpiMoney(r.totals.tcsPaise)}
          hint={money(r.totals.tcsPaise)}
        />
        <KpiTile
          label={ta("admin.money.tax.kpi.tds")}
          value={kpiMoney(r.totals.tdsPaise)}
          hint={money(r.totals.tdsPaise)}
        />
        <KpiTile
          label={ta("admin.money.tax.kpi.commission")}
          value={kpiMoney(r.totals.commissionPaise)}
        />
        <KpiTile
          label={ta("admin.money.tax.kpi.gst")}
          value={kpiMoney(r.totals.gstOnCommissionPaise)}
        />
        <KpiTile
          label={ta("admin.money.tax.kpi.paymentFee")}
          value={kpiMoney(r.totals.paymentFeePaise)}
          hint={ta("admin.money.tax.kpi.paymentFeeHint", { gst: money(r.totals.gstOnPaymentFeePaise) })}
        />
      </KpiRow>
      <p className="num mb-5 rounded-md border border-line bg-surface px-4 py-3 text-body-sm text-ink-2">
        {ta("admin.money.tax.ledger", {
          tcs: money(r.ledger.tcsPayablePaise),
          tds: money(r.ledger.tdsPayablePaise),
          gst: money(r.ledger.gstOutputPaise),
        })}
        {r.ledger.paymentFeeGstPaise ? ` · ${ta("admin.money.tax.ledgerFeeGst", { gst: money(r.ledger.paymentFeeGstPaise) })}` : null}
      </p>

      <div className="flex flex-col gap-5">
        <Panel
          title={ta("admin.money.tax.tcs.title")}
          className="[&_[data-density]]:rounded-none [&_[data-density]]:border-0"
          bodyClassName="p-0"
        >
          <p className="border-b border-line px-4 py-2.5 text-caption text-ink-3">
            {ta("admin.money.tax.tcs.hint")}
          </p>
          <DataTable
            id="money-tax-tcs"
            caption={ta("admin.money.tax.tcs.caption")}
            path={PATH}
            params={params}
            views={false}
            exportKind="money_tcs"
            columns={[
              { key: "shop", header: ta("admin.money.tax.tcs.col.shop"), primary: true },
              { key: "gstin", header: ta("admin.money.tax.tcs.col.gstin") },
              { key: "gross", header: ta("admin.money.tax.tcs.col.gross"), numeric: true },
              { key: "returns", header: ta("admin.money.tax.tcs.col.returns"), numeric: true },
              { key: "net", header: ta("admin.money.tax.tcs.col.net"), numeric: true },
              { key: "tcs", header: ta("admin.money.tax.tcs.col.tcs"), numeric: true },
            ]}
            rows={r.tcs.map((x) => ({
              id: x.sellerId,
              label: x.shopName,
              cells: {
                shop: <Shop id={x.sellerId} name={x.shopName} />,
                gstin: <Gstin v={x.gstin} />,
                gross: <Amount paise={x.grossPaise} />,
                returns: <Amount paise={x.returnsPaise} />,
                net: <Amount paise={x.netPaise} />,
                tcs: <Amount paise={x.tcsPaise} strong />,
              },
            }))}
            empty={{
              icon: <Receipt size={40} aria-hidden />,
              title: ta("admin.money.tax.tcs.empty"),
              body: ta("admin.money.tax.tcs.emptyBody"),
            }}
          />
        </Panel>

        <Panel
          title={ta("admin.money.tax.tds.title")}
          className="[&_[data-density]]:rounded-none [&_[data-density]]:border-0"
          bodyClassName="p-0"
        >
          <p className="border-b border-line px-4 py-2.5 text-caption text-ink-3">
            {ta("admin.money.tax.tds.hint")}
          </p>
          <DataTable
            id="money-tax-tds"
            caption={ta("admin.money.tax.tds.caption")}
            path={PATH}
            params={params}
            views={false}
            exportKind="money_tds"
            columns={[
              { key: "shop", header: ta("admin.money.tax.tds.col.shop"), primary: true },
              { key: "pan", header: ta("admin.money.tax.tds.col.pan") },
              { key: "gross", header: ta("admin.money.tax.tds.col.gross"), numeric: true },
              { key: "tds", header: ta("admin.money.tax.tds.col.tds"), numeric: true },
            ]}
            rows={r.tds.map((x) => ({
              id: x.sellerId,
              label: x.shopName,
              cells: {
                shop: <Shop id={x.sellerId} name={x.shopName} />,
                pan: (
                  <span className="flex flex-wrap items-center gap-2">
                    {x.panLast4 ? (
                      <span className="num font-mono text-caption">••••••{x.panLast4}</span>
                    ) : (
                      <span className="text-ink-3">{ta("admin.money.tax.tds.noPan")}</span>
                    )}
                    {x.exempt ? <Chip tone="info">{ta("admin.money.tax.tds.exempt")}</Chip> : null}
                  </span>
                ),
                gross: <Amount paise={x.grossPaise} />,
                tds: <Amount paise={x.tdsPaise} strong />,
              },
            }))}
            empty={{ title: ta("admin.money.tax.tds.empty") }}
          />
        </Panel>

        <Panel
          title={ta("admin.money.tax.invoices.title")}
          className="[&_[data-density]]:rounded-none [&_[data-density]]:border-0"
          bodyClassName="p-0"
        >
          <p className="border-b border-line px-4 py-2.5 text-caption text-ink-3">
            {ta("admin.money.tax.invoices.hint")}
          </p>
          <DataTable
            id="money-tax-invoices"
            caption={ta("admin.money.tax.invoices.caption")}
            path={PATH}
            params={params}
            views={false}
            exportKind="money_commission_invoices"
            columns={[
              { key: "no", header: ta("admin.money.tax.invoices.col.no"), primary: true },
              { key: "shop", header: ta("admin.money.tax.invoices.col.shop") },
              { key: "gstin", header: ta("admin.money.tax.invoices.col.gstin"), hidden: true },
              { key: "orders", header: ta("admin.money.tax.invoices.col.orders"), numeric: true },
              {
                key: "commission",
                header: ta("admin.money.tax.invoices.col.commission"),
                numeric: true,
              },
              { key: "gst", header: ta("admin.money.tax.invoices.col.gst"), numeric: true },
              {
                key: "fee",
                header: ta("admin.money.tax.invoices.col.paymentFee"),
                numeric: true,
              },
              {
                key: "feeGst",
                header: ta("admin.money.tax.invoices.col.paymentFeeGst"),
                numeric: true,
              },
              { key: "total", header: ta("admin.money.tax.invoices.col.total"), numeric: true },
            ]}
            rows={r.commissionInvoices.map((x) => ({
              id: x.invoiceNo,
              label: x.invoiceNo,
              cells: {
                no: <span className="num font-mono text-body-sm font-medium">{x.invoiceNo}</span>,
                shop: <Shop id={x.sellerId} name={x.shopName} />,
                gstin: <Gstin v={x.gstin} />,
                orders: <span className="num">{x.orders}</span>,
                commission: <Amount paise={x.commissionPaise} />,
                gst: <Amount paise={x.gstPaise} />,
                fee: <Amount paise={x.paymentFeePaise} />,
                feeGst: <Amount paise={x.gstOnPaymentFeePaise} />,
                total: <Amount paise={x.totalPaise} strong />,
              },
            }))}
            empty={{ title: ta("admin.money.tax.invoices.empty") }}
          />
        </Panel>
      </div>
    </>
  );
}
