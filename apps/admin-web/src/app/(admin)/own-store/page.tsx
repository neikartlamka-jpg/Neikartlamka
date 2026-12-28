import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import {
  ArrowSquareOut,
  CaretRight,
  ChartLineUp,
  Package,
  Plus,
  Stack,
  Truck,
} from "@phosphor-icons/react/ssr";
import { PACKING_TABS, type PackingTab } from "@toumun/contracts";
import { buttonClass, cn } from "@toumun/ui-web";
import { HelpLink } from "@/components/help-link";
import { KpiRow, KpiTile } from "@/components/kpi";
import { OwnStoreNav } from "@/components/own-store/own-store-nav";
import { Chip, PageHeader, Panel } from "@/components/ui";
import { moneyShort } from "@/lib/format";
import { routeHeader } from "@/lib/routes";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.route.ownStore.title") };

const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";
const pct = (x: number | null) => (x === null ? "" : `${Math.round(x * 1000) / 10}%`);

export default async function OwnStorePage() {
  await requirePermission("catalog.manage");
  const s = await (await userApi()).admin.ownStore.summary({});
  const open = s.packing.new + s.packing.preparing + s.packing.ready;
  const t = s.today;

  return (
    <>
      <PageHeader
        {...routeHeader("ownStore")}
        meta={<HelpLink article="own-store" topic={ta("admin.ownStore.help")} />}
        actions={
          <Link href="/own-store/new" className={buttonClass({ variant: "primary" })}>
            <Plus size={16} aria-hidden />
            {ta("admin.ownStore.addProduct")}
          </Link>
        }
      />
      <OwnStoreNav current="overview" packingCount={open} />

      <p className="mb-5 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-line bg-surface px-4 py-3 text-body-sm text-ink-2">
        <span className="min-w-0 flex-1 basis-64">
          {ta("admin.ownStore.overview.storeLine", { name: s.storeName })}
        </span>
        <Chip tone={s.isOpen ? "success" : "warning"}>
          {s.isOpen ? ta("admin.ownStore.overview.open") : ta("admin.ownStore.overview.closed")}
        </Chip>
      </p>

      <KpiRow className="mb-5">
        <KpiTile
          label={ta("admin.ownStore.overview.salesToday")}
          value={moneyShort(t.salesPaise)}
          hint={ta("admin.ownStore.overview.unitsHint", { count: t.units })}
          href="/own-store/sales"
        />
        <KpiTile
          label={ta("admin.ownStore.overview.ordersToday")}
          value={t.orders.toLocaleString("en-IN")}
        />
        <KpiTile
          label={ta("admin.ownStore.overview.marginToday")}
          value={
            t.marginPaise === null
              ? "—"
              : t.marginPaise < 0
                ? `−${moneyShort(-t.marginPaise)}`
                : moneyShort(t.marginPaise)
          }
          tone={t.marginPaise !== null && t.marginPaise < 0 ? "danger" : "neutral"}
          hint={
            t.marginPaise === null
              ? ta("admin.ownStore.overview.noCost")
              : ta("admin.ownStore.overview.marginHint", { pct: pct(t.marginPct) })
          }
        />
        <KpiTile
          label={ta("admin.ownStore.overview.stockValue")}
          value={moneyShort(s.stockValueAtCostPaise)}
          hint={ta("admin.ownStore.overview.stockValueHint")}
          href="/inventory"
        />
        <KpiTile
          label={ta("admin.ownStore.overview.live")}
          value={s.products.active.toLocaleString("en-IN")}
          hint={ta("admin.ownStore.overview.liveHint", {
            draft: s.products.draft,
            hidden: s.products.archived,
          })}
          href="/own-store/products"
        />
        <KpiTile
          label={ta("admin.ownStore.overview.lowStock")}
          value={(s.products.low + s.products.out).toLocaleString("en-IN")}
          tone={s.products.out > 0 ? "danger" : s.products.low > 0 ? "warning" : "neutral"}
          hint={ta("admin.ownStore.overview.lowHint", { low: s.products.low, out: s.products.out })}
          href="/own-store/products?filter=low"
        />
      </KpiRow>

      <div className="grid min-w-0 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,24rem)]">
        <Panel
          title={ta("admin.ownStore.overview.packingTitle")}
          id="packing"
          action={
            <Link
              href="/own-store/packing"
              className="inline-flex h-9 items-center gap-1 rounded-xs text-body-sm font-medium text-navy hover:underline"
            >
              {ta("admin.ownStore.overview.packingAll")}
              <CaretRight size={12} aria-hidden />
            </Link>
          }
          bodyClassName="p-0"
        >
          {open === 0 ? (
            <p className="px-4 py-6 text-body-sm text-ink-2">
              {ta("admin.ownStore.overview.packingNone")}
            </p>
          ) : null}
          <ul className="grid grid-cols-2 gap-px bg-line sm:grid-cols-4">
            {PACKING_TABS.map((tab: PackingTab) => (
              <li key={tab} className="bg-surface">
                <Link
                  href={tab === "new" ? "/own-store/packing" : `/own-store/packing?tab=${tab}`}
                  className="hover:bg-row-hover flex min-h-20 flex-col justify-center gap-0.5 px-4 py-3"
                >
                  <span className="text-caption text-ink-3">
                    {ta(`admin.ownStore.packing.tab.${tab}`)}
                  </span>
                  <span
                    className={cn(
                      "num text-h2 font-semibold",
                      tab === "new" && s.packing.new > 0 ? "text-navy" : "text-ink",
                    )}
                  >
                    {s.packing[tab].toLocaleString("en-IN")}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Panel>

        <Panel title={ta("admin.ownStore.overview.shortcuts")} id="shortcuts" bodyClassName="p-0">
          <ul className="divide-y divide-line">
            {[
              {
                href: "/inventory/stock-in/new",
                icon: Truck,
                label: ta("admin.ownStore.overview.receive"),
                hint: ta("admin.ownStore.overview.receiveHint"),
              },
              {
                href: "/inventory",
                icon: Stack,
                label: ta("admin.ownStore.overview.stock"),
                hint: ta("admin.ownStore.overview.stockHint"),
              },
              {
                href: "/own-store/sales",
                icon: ChartLineUp,
                label: ta("admin.ownStore.overview.salesLink"),
                hint: ta("admin.ownStore.overview.salesHint"),
              },
            ].map((l) => (
              <li key={l.href}>
                <Link
                  href={l.href}
                  className="hover:bg-row-hover flex min-h-14 items-center gap-3 px-4 py-2.5"
                >
                  <l.icon size={20} aria-hidden className="shrink-0 text-navy" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-body-sm font-medium text-ink">{l.label}</span>
                    <span className="block text-caption text-ink-3">{l.hint}</span>
                  </span>
                  <CaretRight size={14} aria-hidden className="shrink-0 text-ink-3" />
                </Link>
              </li>
            ))}
            <li>
              <a
                href={`${SITE}/s/${s.storeSlug}`}
                target="_blank"
                rel="noreferrer"
                className="hover:bg-row-hover flex min-h-14 items-center gap-3 px-4 py-2.5"
              >
                <Package size={20} aria-hidden className="shrink-0 text-navy" />
                <span className="min-w-0 flex-1">
                  <span className="block text-body-sm font-medium text-ink">
                    {ta("admin.ownStore.overview.viewShop")}
                  </span>
                  <span className="block text-caption text-ink-3">
                    {ta("admin.ownStore.overview.viewShopHint")}
                  </span>
                </span>
                <ArrowSquareOut size={14} aria-hidden className="shrink-0 text-ink-3" />
              </a>
            </li>
          </ul>
        </Panel>
      </div>
    </>
  );
}
