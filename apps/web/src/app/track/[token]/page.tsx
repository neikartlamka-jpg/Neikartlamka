import type { Metadata } from "next";
import Link from "@/components/link";
import { notFound } from "next/navigation";
import { Lightning, Storefront, Truck } from "@phosphor-icons/react/ssr";
import { statusTone } from "@toumun/domain";
import { Badge, cn } from "@toumun/ui-web";
import { PANEL } from "@/components/checkout/trust";
import { LiveOrder, StatusChange } from "@/components/orders/live-order";
import { OrderProgress } from "@/components/orders/progress";
import { api } from "@/lib/api";
import { StatusText } from "@/components/status-text";
import { getT } from "@/lib/prefs";

/** Private by design: the link is a secret, so search engines must never list it. */
export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: t("web.track.metaTitle"), robots: { index: false, follow: false } };
}

const dateFmt = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "Asia/Kolkata",
});
const clockFmt = new Intl.DateTimeFormat("en-IN", {
  hour: "numeric",
  minute: "2-digit",
  timeZone: "Asia/Kolkata",
});
const OPEN = new Set(["confirmed", "accepted", "packed", "ready_for_pickup", "out_for_delivery"]);
const HIDE_PROGRESS = new Set(["cancelled", "rejected", "rto_initiated", "rto_delivered", "refunded", "payment_pending"]);

/** Sign-in-free order tracking from the link in the order SMS and email. Status only: no name, phone or address. */
export default async function TrackPage({ params }: PageProps<"/track/[token]">) {
  const { token } = await params;
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) notFound();
  const [order, t] = await Promise.all([api.orders.track({ token }).catch(() => null), getT()]);
  if (!order) notFound();
  const live = order.parts.some((p) => OPEN.has(p.status) || p.status === "payment_pending");

  return (
    <div className="container-page max-w-3xl pt-3 pb-10 md:pt-6">
      <LiveOrder stream={`/track/${token}/events`} active={live} />
      <header className={cn(PANEL, "px-4 py-4 sm:px-5")}>
        <p className="text-caption text-ink-3">{t("web.track.eyebrow")}</p>
        <h1 className="text-h1 font-semibold text-ink tabular-nums">{t("web.track.title", { orderNo: order.orderNo })}</h1>
        <p className="mt-0.5 text-body-sm text-ink-2">
          {order.locality
            ? t("web.track.placedTo", {
                date: dateFmt.format(new Date(order.placedAt)),
                locality: order.locality,
              })
            : t("web.track.placed", { date: dateFmt.format(new Date(order.placedAt)) })}
        </p>
      </header>

      <div className="mt-3 flex flex-col gap-3">
        {order.parts.map((p) => (
          <section key={p.subOrderNo} aria-labelledby={`p-${p.subOrderNo}`} className={cn(PANEL, "overflow-hidden")}>
            <header className="flex flex-wrap items-center gap-3 border-b border-line bg-canvas/60 px-4 py-3 md:px-5">
              <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-navy-subtle text-navy">
                <Storefront size={16} aria-hidden />
              </span>
              <div className="min-w-0 flex-1">
                <h2 id={`p-${p.subOrderNo}`} className="text-body font-semibold text-ink">
                  {p.storeName}
                </h2>
                <p className="text-caption text-ink-3 tabular-nums">
                  {t("web.track.partMeta", { subOrderNo: p.subOrderNo, count: p.itemCount })}
                </p>
              </div>
              <StatusChange value={p.status} className="rounded-full">
                <Badge tone={statusTone(p.status)}><StatusText status={p.status} label={p.statusLabel} /></Badge>
              </StatusChange>
            </header>
            <div className="flex flex-col gap-4 p-4 md:p-5">
              {p.promisedBy && OPEN.has(p.status) ? (
                <p className="flex items-center gap-2 rounded-sm bg-navy-subtle px-3 py-2.5 text-body-sm text-ink">
                  <Lightning size={18} weight="fill" aria-hidden className="shrink-0 text-navy" />
                  <span>
                    <span className="font-semibold">{t("cart.express")}</span> · {t("web.track.arrivingBy")}{" "}
                    <span className="font-semibold tabular-nums">{clockFmt.format(new Date(p.promisedBy))}</span>
                  </span>
                </p>
              ) : null}
              {p.cancelRequest === "pending" ? (
                <p className="rounded-sm bg-warning-subtle px-3 py-2.5 text-body-sm text-ink">
                  {t("web.track.cancelAsked")}
                </p>
              ) : null}
              {p.courier ? (
                <p className="flex items-start gap-2 rounded-sm bg-sunken px-3 py-2.5 text-body-sm text-ink-2">
                  <Truck size={18} aria-hidden className="mt-0.5 shrink-0 text-navy" />
                  <span>
                    {t("web.track.courier")} <span className="font-medium text-ink">{p.courier.name}</span> ·{" "}
                    {t("web.track.trackingNo")}{" "}
                    <span className="font-mono font-semibold text-ink select-all">{p.courier.trackingNo}</span>
                  </span>
                </p>
              ) : null}
              {HIDE_PROGRESS.has(p.status) ? null : (
                <StatusChange value={p.status}>
                  <OrderProgress step={p.step} />
                </StatusChange>
              )}
              <p className="text-caption text-ink-3">{t("web.track.lastUpdate", { date: dateFmt.format(new Date(p.updatedAt)) })}</p>
            </div>
          </section>
        ))}
      </div>

      <p className="mt-4 text-body-sm text-ink-2">
        {t("web.track.placedThis")}{" "}
        <Link href="/orders" className="font-medium text-navy hover:underline">
          {t("web.track.signIn")}
        </Link>
        .
      </p>
    </div>
  );
}
