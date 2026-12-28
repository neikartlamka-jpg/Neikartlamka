import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ArrowLeft,
  Bell,
  Eye,
  LockKey,
  Package,
  Receipt,
  Star,
  Wallet,
  WarningCircle,
} from "@phosphor-icons/react/ssr";
import { statusTone, STATUS_LABEL, type OrderStatus } from "@toumun/domain";
import { buttonClass, cn } from "@toumun/ui-web";
import { MediaFrame } from "@/components/media-frame";
import { Chip, PRODUCT_STATUS, ProductChip, SellerChip } from "@/components/ui";
import { ago, dateTime, money, time, titleCase } from "@/lib/format";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.sel.view.metaTitle") };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const OrderStatusChip = ({ status }: { status: string }) =>
  status in STATUS_LABEL ? (
    <Chip tone={statusTone(status as OrderStatus)}>{STATUS_LABEL[status as OrderStatus]}</Chip>
  ) : (
    <Chip>{titleCase(status)}</Chip>
  );

/** A panel in the seller console's style (white surface, hairline border, small heading). */
function ConsolePanel({
  title,
  icon,
  children,
  className,
}: {
  title: string;
  icon: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("min-w-0 rounded-md border border-line bg-surface", className)}>
      <h2 className="flex min-h-12 items-center gap-2 border-b border-line px-4 text-body-sm font-semibold text-ink">
        {icon}
        {title}
      </h2>
      {children}
    </section>
  );
}

/**
 * "View as seller" (phase2plan.md 4.2): a read-only copy of the shop's seller console for support. Every open is
 * logged by the API (admin.sellerAdmin.viewAsSeller). Nothing here changes anything: no buttons that act,
 * only links back to the admin panel.
 */
export default async function ViewAsSellerPage({ params }: PageProps<"/sellers/[id]/view">) {
  await requirePermission("sellers.view");
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const v = await (await userApi()).admin.sellerAdmin.viewAsSeller({ id }).catch(() => null);
  if (!v) notFound();

  const stats = [
    { label: ta("admin.sel.view.ordersToday"), value: String(v.today.orders) },
    { label: ta("admin.sel.view.salesToday"), value: money(v.today.salesPaise) },
    { label: ta("admin.sel.view.openOrders"), value: String(v.today.openOrders) },
    {
      label: ta("admin.sel.view.lowStock"),
      value: String(v.today.lowStock),
      warn: v.today.lowStock > 0,
    },
  ];

  return (
    <>
      <nav aria-label={ta("admin.ui.breadcrumb")} className="mb-3">
        <Link
          href={`/sellers/${v.sellerId}`}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-sm text-body-sm font-medium text-ink-2 hover:text-ink hover:underline sm:min-h-8"
        >
          <ArrowLeft size={16} aria-hidden />
          {ta("admin.sel.view.back", { shop: v.storeName })}
        </Link>
      </nav>

      {/* The banner stays on top while scrolling: this is a preview, not the admin panel. */}
      <div
        role="note"
        className="sticky top-16 z-20 mb-4 flex items-start gap-3 rounded-md border border-navy/30 bg-navy px-4 py-3 text-body-sm text-white shadow-e1"
      >
        <Eye size={20} aria-hidden className="mt-px shrink-0" />
        <p className="min-w-0 break-words">
          {ta("admin.sel.view.banner", { shop: v.storeName, time: dateTime(v.viewedAt) })}
        </p>
      </div>

      <div className="rounded-lg border-2 border-dashed border-navy/25 bg-canvas p-3 sm:p-5">
        <div className="mb-4 flex min-w-0 flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="tracking-wide text-caption font-medium text-ink-3 uppercase">
              {ta("admin.sel.view.console")}
            </p>
            <h1 className="mt-0.5 text-h1 font-semibold break-words text-ink">{v.storeName}</h1>
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              <SellerChip status={v.status} />
              <Chip tone={v.isOpen ? "success" : "neutral"}>
                {v.isOpen ? ta("admin.sel.view.open") : ta("admin.sel.view.closed")}
              </Chip>
              <span className="inline-flex items-center gap-1 text-caption text-ink-2">
                <Star size={14} weight="fill" aria-hidden className="text-warning" />
                {v.rating.count
                  ? ta("admin.sel.view.rating", {
                      avg: v.rating.avg.toFixed(1),
                      count: v.rating.count,
                    })
                  : ta("admin.sellers.detail.noRatings")}
              </span>
            </div>
          </div>
          <p className="inline-flex items-center gap-1.5 rounded-full bg-surface px-3 py-1.5 text-caption font-medium text-ink-2 ring-1 ring-line">
            <LockKey size={14} aria-hidden />
            {ta("admin.sel.view.readOnly")}
          </p>
        </div>

        {!v.isOpen ? (
          <p className="mb-4 flex items-start gap-2.5 rounded-sm border border-warning/30 bg-warning-subtle px-4 py-3 text-body-sm text-warning">
            <WarningCircle size={20} aria-hidden className="mt-px shrink-0" />
            {ta("admin.sel.view.closedBanner")}
          </p>
        ) : null}

        <dl className="grid min-w-0 grid-cols-2 gap-3 lg:grid-cols-5">
          {stats.map((s) => (
            <div
              key={s.label}
              className="min-w-0 rounded-md border border-line bg-surface px-4 py-3"
            >
              <dt className="truncate text-caption text-ink-3">{s.label}</dt>
              <dd
                className={cn(
                  "num mt-1 truncate text-h2 font-semibold",
                  s.warn ? "text-warning" : "text-ink",
                )}
              >
                {s.value}
              </dd>
            </div>
          ))}
          <div className="col-span-2 min-w-0 rounded-md border border-navy/20 bg-navy-subtle/50 px-4 py-3 lg:col-span-1">
            <dt className="flex items-center gap-1.5 truncate text-caption text-ink-2">
              <Wallet size={14} aria-hidden />
              {ta("admin.sel.view.owed")}
            </dt>
            <dd className="num mt-1 truncate text-h2 font-semibold text-navy">
              {money(v.owedNowPaise)}
            </dd>
          </div>
        </dl>

        <div className="mt-4 grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
          <ConsolePanel
            title={ta("admin.sel.view.openOrdersTitle", { count: v.openOrders.length })}
            icon={<Receipt size={16} aria-hidden />}
          >
            {v.openOrders.length ? (
              <ul className="divide-y divide-line">
                {v.openOrders.map((o) => (
                  <li
                    key={o.subOrderNo}
                    className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 text-body-sm"
                  >
                    <span className="min-w-0 flex-1 basis-40">
                      <span className="num block font-medium break-all text-ink">
                        {o.subOrderNo}
                      </span>
                      <span className="block text-caption text-ink-3" suppressHydrationWarning>
                        {ta("admin.sel.view.orderLine", { count: o.items, ago: ago(o.placedAt) })}
                      </span>
                    </span>
                    <OrderStatusChip status={o.status} />
                    <span className="num w-20 text-right font-medium">{money(o.totalPaise)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-4 py-6 text-body-sm text-ink-3">
                {ta("admin.sel.view.noOpenOrders")}
              </p>
            )}
          </ConsolePanel>

          <ConsolePanel
            title={ta("admin.sel.view.notifications")}
            icon={<Bell size={16} aria-hidden />}
          >
            {v.notifications.length ? (
              <ul className="divide-y divide-line">
                {v.notifications.map((n, i) => (
                  <li key={`${n.createdAt}-${i}`} className="min-w-0 px-4 py-3">
                    <p className="text-body-sm font-medium break-words text-ink">{n.title}</p>
                    <p className="mt-0.5 text-caption break-words text-ink-2">{n.body}</p>
                    <p className="mt-0.5 text-caption text-ink-3">{dateTime(n.createdAt)}</p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-4 py-6 text-body-sm text-ink-3">
                {ta("admin.sel.view.noNotifications")}
              </p>
            )}
          </ConsolePanel>
        </div>

        <ConsolePanel
          title={ta("admin.sel.view.products", { count: v.products.length })}
          icon={<Package size={16} aria-hidden />}
          className="mt-4"
        >
          {v.products.length ? (
            <ul className="grid min-w-0 grid-cols-2 gap-3 p-4 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-6">
              {v.products.map((p) => (
                <li key={p.id} className="flex min-w-0 flex-col gap-1.5">
                  <MediaFrame
                    src={p.imageKey}
                    alt=""
                    ratio="1/1"
                    sizes="(max-width: 640px) 50vw, 220px"
                  />
                  <p className="line-clamp-2 text-body-sm font-medium break-words text-ink">
                    {p.title}
                  </p>
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    {p.status in PRODUCT_STATUS ? (
                      <ProductChip status={p.status} />
                    ) : (
                      <Chip>{titleCase(p.status)}</Chip>
                    )}
                  </span>
                  <p className="num flex flex-wrap gap-x-2 text-caption">
                    {p.pricePaise !== null ? (
                      <span className="text-ink-2">{money(p.pricePaise)}</span>
                    ) : null}
                    <span className={p.onHand === 0 ? "text-danger" : "text-ink-3"}>
                      {ta("admin.sel.detail.inStock", { count: p.onHand })}
                    </span>
                  </p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-4 py-6 text-body-sm text-ink-3">{ta("admin.sel.view.noProducts")}</p>
          )}
        </ConsolePanel>

        <p className="mt-4 text-center text-caption text-ink-3">
          {ta("admin.sel.view.footer", { time: time(v.viewedAt) })}
        </p>
      </div>

      <div className="mt-4">
        <Link href={`/sellers/${v.sellerId}`} className={buttonClass({ variant: "secondary" })}>
          <ArrowLeft size={18} aria-hidden />
          {ta("admin.sel.view.backShort")}
        </Link>
      </div>
    </>
  );
}
