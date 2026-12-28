import type { Metadata } from "next";
import Image from "@/components/img";
import Link from "@/components/link";
import { CaretRight, Package } from "@phosphor-icons/react/ssr";
import { statusTone } from "@toumun/domain";
import { Badge, EmptyState, buttonClass, cn } from "@toumun/ui-web";
import { formatINR } from "@toumun/utils/money";
import { PANEL } from "@/components/checkout/trust";
import { richMessage } from "@/lib/rich-text";

import { getT } from "@/lib/prefs";
import { requireMe, userApi } from "@/lib/session";
import { StatusText } from "@/components/status-text";
import { PageTransition } from "@/components/page-transition";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: t("account.orders"), robots: { index: false } };
}

const dateFmt = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "Asia/Kolkata",
});
const timeFmt = new Intl.DateTimeFormat("en-IN", {
  hour: "numeric",
  minute: "2-digit",
  timeZone: "Asia/Kolkata",
});

export default async function OrdersPage() {
  await requireMe("/orders");
  const [orders, t] = await Promise.all([(await userApi()).orders.list({}), getT()]);
  return (
    <PageTransition>
    <div className="container-page max-w-5xl pt-3 md:pt-4">
      <nav aria-label={t("web.orders.breadcrumb")} className="mb-2">
        <ol className="flex items-center gap-1 text-caption text-ink-3">
          <li>
            <Link href="/account" className="hover:text-ink hover:underline">
              {t("nav.account")}
            </Link>
          </li>
          <li className="flex items-center gap-1" aria-current="page">
            <CaretRight size={10} aria-hidden /> {t("account.orders")}
          </li>
        </ol>
      </nav>
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-h1 font-semibold text-ink">{t("account.orders")}</h1>
        {orders.length ? (
          <p className="text-body-sm text-ink-2 tabular-nums">
            {t("web.orders.count", { count: orders.length })}
          </p>
        ) : null}
      </div>
      {orders.length === 0 ? (
        <div className={PANEL}>
          <EmptyState
            title={t("web.orders.emptyTitle")}
            body={t("web.orders.emptyBody")}
            action={
              <Link href="/" className={buttonClass()}>
                {t("cart.startShopping")}
              </Link>
            }
          />
        </div>
      ) : (
        <ul className="flex flex-col gap-3">
          {orders.map((o) => (
            <li key={o.id} className={cn(PANEL, "overflow-hidden")}>
              <div className="flex flex-wrap items-center gap-x-6 gap-y-1 border-b border-line bg-canvas/60 px-4 py-2.5 text-caption sm:px-5">
                <p className="text-ink-3">
                  {richMessage(t, "web.orders.placedAt", {
                    date: (
                      <span className="font-medium text-ink tabular-nums">
                        {dateFmt.format(new Date(o.placedAt))}
                      </span>
                    ),
                    time: <span className="tabular-nums">{timeFmt.format(new Date(o.placedAt))}</span>,
                  })}
                </p>
                <p className="text-ink-3">
                  {richMessage(t, "web.orders.total", {
                    amount: (
                      <span className="font-medium text-ink tabular-nums">
                        {formatINR(o.totalPaise)}
                      </span>
                    ),
                  })}
                </p>
                <p className="ml-auto text-ink-3 tabular-nums">
                  {richMessage(t, "web.orders.orderNo", {
                    number: <span className="font-medium text-ink">{o.orderNo}</span>,
                  })}
                </p>
              </div>
              <Link
                href={`/orders/${o.id}`}
                className="group flex items-center gap-4 px-4 py-4 hover:bg-canvas/40 sm:px-5"
              >
                <span className="flex shrink-0 -space-x-4">
                  {o.images.length ? (
                    o.images.slice(0, 3).map((k) => (
                      <span
                        key={k}
                        className="relative size-16 overflow-hidden rounded-sm bg-canvas ring-2 ring-surface"
                      >
                        <Image src={k} alt="" fill sizes="64px" className="object-cover" />
                      </span>
                    ))
                  ) : (
                    <span className="inline-flex size-16 items-center justify-center rounded-sm bg-canvas">
                      <Package size={24} aria-hidden className="text-ink-2" />
                    </span>
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <Badge tone={statusTone(o.status)}><StatusText status={o.status} label={o.statusLabel} /></Badge>
                  <span className="mt-1.5 block truncate text-body-sm font-semibold text-ink group-hover:underline">
                    {o.stores.join(", ")}
                  </span>
                  <span className="block text-caption text-ink-3 tabular-nums">
                    {t("web.orders.itemCount", { count: o.itemCount })}
                  </span>
                </span>
                <span className="hidden shrink-0 items-center gap-1 text-body-sm font-medium text-navy sm:inline-flex">
                  {t("web.orders.view")} <CaretRight size={14} weight="bold" aria-hidden />
                </span>
                <CaretRight size={18} aria-hidden className="shrink-0 text-ink-3 sm:hidden" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
    </PageTransition>
  );
}
