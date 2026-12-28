import type { Metadata } from "next";
import Image from "@/components/img";
import Link from "@/components/link";
import { notFound } from "next/navigation";
import {
  ArrowCounterClockwise,
  CaretRight,
  Lifebuoy,
  Lightning,
  LinkSimple,
  MapPin,
  Phone,
  ShieldCheck,
  Storefront,
  Tag,
  Truck,
  Warning,
  WhatsappLogo,
} from "@phosphor-icons/react/ssr";
import { statusTone } from "@toumun/domain";
import { Badge, cn } from "@toumun/ui-web";
import { PANEL } from "@/components/checkout/trust";
import { formatINR } from "@toumun/utils/money";
import { formatPhone } from "@toumun/utils/phone";
import { CancelOrder, PayNow, ShareTrackLink } from "@/components/orders/order-actions";
import { LiveOrder, StatusChange } from "@/components/orders/live-order";
import { OrderProgress } from "@/components/orders/progress";
import { PayOnlineInstead } from "@/components/orders/pay-online-instead";
import { RateItem } from "@/components/orders/rate-item";
import { ReturnSection } from "@/components/orders/return-request";
import { richMessage } from "@/lib/rich-text";
import { bareLandmark } from "@/lib/format";
import type { MessageKey } from "@toumun/i18n";

/** Payment state in the visitor's language; the server's English label for anything new. */
const PAY_LABEL: Record<string, MessageKey> = {
  pending: "web.order.pay.pending",
  paid: "web.order.pay.paid",
  failed: "web.order.pay.failed",
  refunded: "web.order.pay.refunded",
  partially_refunded: "web.order.pay.partially_refunded",
  cod_pending: "web.order.pay.cod_pending",
  cod_collected: "web.order.pay.cod_collected",
};

import { getT } from "@/lib/prefs";
import { requireMe, userApi } from "@/lib/session";
import { StatusText } from "@/components/status-text";
import { PageTransition } from "@/components/page-transition";
import { SelvedgeStripe } from "@toumun/ui-web";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: t("web.order.metaTitle"), robots: { index: false } };
}

const dateFmt = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "Asia/Kolkata",
});
const timeFmt = new Intl.DateTimeFormat("en-IN", {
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
const OPEN_STATUSES = new Set([
  "confirmed",
  "accepted",
  "packed",
  "ready_for_pickup",
  "out_for_delivery",
]);
const HIDE_PROGRESS = new Set([
  "cancelled",
  "rejected",
  "rto_initiated",
  "rto_delivered",
  "refunded",
  "payment_pending",
]);
const showProgress = (status: string) => !HIDE_PROGRESS.has(status);

export default async function OrderPage({ params, searchParams }: PageProps<"/orders/[id]">) {
  const { id } = await params;
  const sp = await searchParams;
  await requireMe(`/orders/${id}`);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const order = await (await userApi()).orders.get({ id }).catch(() => null);
  if (!order) notFound();
  // Delivered items the customer can rate (or has rated). Empty until something is delivered.
  const reviewable = new Map(
    (await (await userApi()).account.reviewable({ orderId: order.id }).catch(() => [])).map((r) => [
      r.orderItemId,
      r,
    ]),
  );

  const t = await getT();
  const live = order.sellerOrders.some(
    (s) => !["delivered", "cancelled", "rejected", "refunded", "rto_delivered"].includes(s.status),
  );
  const a = order.address;

  return (
    <PageTransition>
      <div className="container-page pt-3 md:pt-4">
        <LiveOrder stream={`/orders/${order.id}/events`} active={live} />
        <nav aria-label={t("web.orders.breadcrumb")}>
          <ol className="flex flex-wrap items-center gap-1 text-caption text-ink-3">
            <li>
              <Link href="/account" className="hover:text-ink hover:underline">
                {t("nav.account")}
              </Link>
            </li>
            <li className="flex items-center gap-1">
              <CaretRight size={10} aria-hidden />
              <Link href="/orders" className="hover:text-ink hover:underline">
                {t("account.orders")}
              </Link>
            </li>
            <li className="flex items-center gap-1 tabular-nums" aria-current="page">
              <CaretRight size={10} aria-hidden /> {order.orderNo}
            </li>
          </ol>
        </nav>

        {sp.placed === "1" && !order.payment ? (
          <div
            role="status"
            className="mt-3 overflow-hidden rounded-md bg-surface shadow-e1 ring-1 ring-line/70"
          >
            {/* The one delight: the selvedge weaves across, the tick draws, then the words arrive. */}
            <SelvedgeStripe height={6} animate />
            <div className="flex gap-3 p-4 sm:p-5">
              <svg aria-hidden="true" viewBox="0 0 28 28" className="size-7 shrink-0">
                <circle cx="14" cy="14" r="14" className="fill-success" />
                <path
                  d="M8.5 14.5l3.8 3.8 7.4-8"
                  pathLength={40}
                  className="check-draw fill-none stroke-white"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              <div className="after-weave">
                <p className="text-body font-semibold text-ink">{t("web.order.placedTitle")}</p>
                <p className="mt-0.5 text-body-sm text-ink-2">
                  {order.sellerOrders.every((so) => so.promisedBy)
                    ? t("web.order.placedExpress")
                    : order.sellerOrders.length > 1
                      ? t("web.order.placedMulti")
                      : t("web.order.placedOne", { shop: order.sellerOrders[0]?.store.name ?? "" })}
                </p>
              </div>
            </div>
          </div>
        ) : null}

        {order.payment ? (
          <div
            role="status"
            className="mt-3 flex flex-col gap-4 rounded-md bg-warning-subtle p-4 ring-1 ring-warning/30 sm:flex-row sm:items-center"
          >
            <Warning size={24} aria-hidden className="shrink-0 text-warning" />
            <div className="flex-1">
              <p className="text-body font-semibold text-ink">
                {sp.payment === "failed" || order.paymentStatus === "failed" ? t("web.order.payFailedTitle") : t("web.order.payPendingTitle")}
              </p>
              <p className="mt-0.5 text-body-sm text-ink-2">
                {sp.payment === "failed" || order.paymentStatus === "failed" ? t("web.order.payFailedBody") : t("web.order.payPendingBody")}
              </p>
            </div>
            <PayNow
              handoff={order.payment}
              orderId={order.id}
              label={t("checkout.payAmount", { amount: formatINR(order.payment.amountPaise) })}
            />
          </div>
        ) : null}

        <header
          className={cn(
            PANEL,
            "mt-3 flex flex-wrap items-end justify-between gap-x-8 gap-y-3 px-4 py-4 sm:px-5",
          )}
        >
          <div>
            <h1 className="text-h1 font-semibold text-ink tabular-nums">
              {/* The order number never breaks at its hyphens; it moves to the next line whole. */}
              {t("web.order.title", { number: "\u0000" })
                .split("\u0000")
                .flatMap((part, i) =>
                  i === 0
                    ? [part]
                    : [<span key={i} className="whitespace-nowrap">{order.orderNo}</span>, part],
                )}
            </h1>
            <p className="mt-0.5 text-body-sm text-ink-2">
              {t("web.order.placedOn", { date: dateFmt.format(new Date(order.placedAt)) })}
            </p>
          </div>
          <dl className="flex flex-wrap gap-x-8 gap-y-2 text-body-sm">
            <div>
              <dt className="text-caption text-ink-3">{t("web.order.payment")}</dt>
              <dd className="font-medium text-ink">
                {PAY_LABEL[order.paymentStatus] ? t(PAY_LABEL[order.paymentStatus]!) : order.paymentLabel}
              </dd>
            </div>
            <div>
              <dt className="text-caption text-ink-3">
                {order.sellerOrders.length > 1 ? t("web.order.shops") : t("web.order.shop")}
              </dt>
              <dd className="font-medium text-ink tabular-nums">{order.sellerOrders.length}</dd>
            </div>
            <div>
              <dt className="text-caption text-ink-3">{t("web.order.total")}</dt>
              <dd className="font-semibold text-ink tabular-nums">{formatINR(order.totalPaise)}</dd>
            </div>
          </dl>
        </header>

        <div className="mt-3 grid items-start gap-3 lg:grid-cols-[minmax(0,1fr)_22rem] lg:gap-4">
          <div className="flex min-w-0 flex-col gap-3">
            {order.sellerOrders.map((so) => (
              <section
                key={so.id}
                aria-labelledby={`so-${so.id}`}
                className={cn(PANEL, "overflow-hidden")}
              >
                <header className="flex flex-wrap items-center gap-3 border-b border-line bg-canvas/60 px-4 py-3 md:px-5">
                  <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-navy-subtle text-navy">
                    <Storefront size={16} aria-hidden />
                  </span>
                  {/* basis-48: on phones the status wraps under the shop instead of squeezing it. */}
                  <div className="min-w-0 flex-1 basis-48">
                    <h2 id={`so-${so.id}`} className="text-body font-semibold text-ink">
                      <Link href={`/s/${so.store.slug}`} className="hover:underline">
                        {so.store.name}
                      </Link>
                    </h2>
                    <p className="text-caption text-ink-3 tabular-nums">
                      {so.store.locality} · <span className="whitespace-nowrap">{so.subOrderNo}</span>
                      {["payment_pending", "cancelled", "rejected"].includes(so.status) ? null : (
                        <>
                          {" · "}
                          <a
                            href={`/invoice/${so.id}/pdf`}
                            download
                            className="font-medium whitespace-nowrap text-navy hover:underline"
                          >
                            {t("web.order.invoicePdf")}
                          </a>
                        </>
                      )}
                    </p>
                  </div>
                  <StatusChange value={so.status} className="rounded-full">
                    <Badge tone={statusTone(so.status)}><StatusText status={so.status} label={so.statusLabel} /></Badge>
                  </StatusChange>
                </header>

                <div
                  className={cn(
                    "grid gap-5 p-4 md:p-5",
                    showProgress(so.status) && "md:grid-cols-[15rem_minmax(0,1fr)] md:gap-8",
                  )}
                >
                  {showProgress(so.status) ? (
                    <StatusChange value={so.status} className="md:border-r md:border-line md:pr-6">
                      <OrderProgress step={so.step} events={so.timeline} />
                    </StatusChange>
                  ) : null}
                  <div className="flex min-w-0 flex-col gap-5">
                    {so.rejectReason && so.status === "rejected" ? (
                      <p className="rounded-sm bg-sunken px-3 py-2.5 text-body-sm text-ink-2">
                        {t("web.order.rejected", { reason: so.rejectReason })}{" "}
                        {order.paymentMethod === "online" ? t("web.order.refundOnWay") : ""}
                      </p>
                    ) : null}
                    {so.cancelReason && so.status === "cancelled" ? (
                      <p className="rounded-sm bg-sunken px-3 py-2.5 text-body-sm text-ink-2">
                        {t("web.order.cancelledReason", { reason: so.cancelReason })}{" "}
                        {order.paymentMethod === "online" && order.paymentStatus !== "pending"
                          ? t("web.order.refundOnWay")
                          : ""}
                      </p>
                    ) : null}

                    {so.promisedBy && OPEN_STATUSES.has(so.status) ? (
                      <p className="flex items-center gap-2 rounded-sm bg-navy-subtle px-3 py-2.5 text-body-sm text-ink">
                        <Lightning
                          size={18}
                          weight="fill"
                          aria-hidden
                          className="shrink-0 text-navy"
                        />
                        <span>
                          {richMessage(t, "web.order.expressBy", {
                            express: <span className="font-semibold">{t("cart.express")}</span>,
                            time: (
                              <span className="font-semibold tabular-nums">
                                {clockFmt.format(new Date(so.promisedBy))}
                              </span>
                            ),
                          })}
                        </span>
                      </p>
                    ) : null}

                    {so.rider ? (
                      <StatusChange
                        value={`${so.status}:${so.rider.name}`}
                        className="flex flex-wrap items-center gap-3 rounded-sm bg-sunken px-3 py-2.5 text-body-sm"
                      >
                        <Truck size={18} aria-hidden className="shrink-0 text-navy" />
                        <p className="min-w-0 flex-1 text-ink-2">
                          {richMessage(
                            t,
                            so.status === "delivery_failed"
                              ? "web.order.riderFailed"
                              : "web.order.riderBringing",
                            { rider: <span className="font-medium text-ink">{so.rider.name}</span> },
                          )}
                        </p>
                        {so.rider.phone ? (
                          <a
                            href={`tel:${so.rider.phone}`}
                            className="inline-flex h-11 items-center gap-1.5 rounded-sm border border-control px-3 text-body-sm font-medium text-ink hover:border-ink hover:bg-surface lg:h-9"
                          >
                            <Phone size={16} aria-hidden /> {t("web.order.callRider")}
                          </a>
                        ) : null}
                      </StatusChange>
                    ) : null}

                    {so.cancelRequest ? (
                      <p
                        role="status"
                        className={cn(
                          "rounded-sm px-3 py-2.5 text-body-sm",
                          so.cancelRequest.status === "pending"
                            ? "bg-warning-subtle text-ink"
                            : "bg-sunken text-ink-2",
                        )}
                      >
                        {so.cancelRequest.status === "pending"
                          ? t("web.order.cancelPending", { reason: so.cancelRequest.reason ?? "" })
                          : so.cancelRequest.status === "approved"
                            ? t("web.order.cancelApproved")
                            : t("web.order.cancelDeclined")}
                      </p>
                    ) : null}

                    {so.courier ? (
                      <div className="flex items-start gap-3 rounded-sm bg-sunken px-3 py-2.5 text-body-sm">
                        <Truck size={18} aria-hidden className="mt-0.5 shrink-0 text-navy" />
                        <p className="text-ink-2">
                          {richMessage(t, "web.order.courier", {
                            courier: <span className="font-medium text-ink">{so.courier.name}</span>,
                          })}
                          <span className="block">
                            {richMessage(t, "web.order.trackingNo", {
                              number: (
                                <span className="font-mono font-semibold text-ink select-all">
                                  {so.courier.trackingNo}
                                </span>
                              ),
                            })}
                          </span>
                        </p>
                      </div>
                    ) : null}

                    {so.deliveryOtp ? (
                      <div className="flex items-center gap-4 rounded-sm bg-navy-subtle p-4">
                        <ShieldCheck size={28} aria-hidden className="shrink-0 text-navy" />
                        <div className="flex-1">
                          <p className="text-body-sm font-semibold text-ink">{t("web.order.deliveryCode")}</p>
                          <p className="text-caption text-ink-2">{t("web.order.deliveryCodeNote")}</p>
                        </div>
                        <p
                          className="text-h1 font-semibold tracking-[0.2em] text-ink tabular-nums"
                          aria-label={t("web.order.deliveryCodeAria", { digits: so.deliveryOtp.split("").join(" ") })}
                        >
                          {so.deliveryOtp}
                        </p>
                      </div>
                    ) : null}

                    <ul className="divide-y divide-line">
                      {so.items.map((it) => (
                        <li
                          key={it.id}
                          className="flex flex-wrap items-center gap-3 py-3 first:pt-0"
                        >
                          <Link
                            href={`/p/${it.productSlug}`}
                            className="relative size-16 shrink-0 overflow-hidden rounded-sm bg-canvas"
                            tabIndex={-1}
                            aria-hidden="true"
                          >
                            {it.imageKey ? (
                              <Image
                                src={it.imageKey}
                                alt=""
                                fill
                                sizes="56px"
                                className="object-cover"
                              />
                            ) : null}
                          </Link>
                          <span className="min-w-0 flex-1 text-body-sm">
                            <Link
                              href={`/p/${it.productSlug}`}
                              className="line-clamp-1 text-ink hover:underline"
                            >
                              {it.title}
                            </Link>
                            <span className="block text-caption text-ink-3">
                              {it.variantLabel ? `${it.variantLabel} · ` : ""}
                              {t("web.order.qty", { qty: it.qty })}
                            </span>
                            {it.condition ? (
                              <span className="mt-1 inline-flex items-center gap-1 rounded-xs bg-sunken px-1.5 py-0.5 text-caption font-medium text-ink-2">
                                <Tag size={12} aria-hidden />{" "}
                                {t("web.cart.secondHandCondition", {
                                  condition: t(`condition.${it.condition}`),
                                })}
                              </span>
                            ) : null}
                          </span>
                          <span className="text-body-sm font-medium text-ink tabular-nums">
                            {formatINR(it.lineTotalPaise)}
                          </span>
                          {reviewable.get(it.id) ? (
                            <div className="basis-full pl-19">
                              <RateItem item={reviewable.get(it.id)!} />
                            </div>
                          ) : null}
                        </li>
                      ))}
                    </ul>

                    <ReturnSection
                      sellerOrderId={so.id}
                      storeName={so.store.name}
                      offer={so.returnOffer}
                      ret={so.return}
                    />

                    <div className="flex flex-wrap items-center gap-3">
                      {so.canCancel ? (
                        <CancelOrder sellerOrderId={so.id} storeName={so.store.name} />
                      ) : so.canRequestCancel ? (
                        <CancelOrder
                          sellerOrderId={so.id}
                          storeName={so.store.name}
                          mode="request"
                        />
                      ) : null}
                      <a
                        href={`tel:${so.store.phone}`}
                        className="inline-flex h-11 items-center gap-1.5 rounded-sm border border-control px-3 text-body-sm font-medium text-ink hover:border-ink hover:bg-sunken lg:h-9"
                      >
                        <Phone size={16} aria-hidden /> {t("web.order.callShop")}
                      </a>
                      {so.store.whatsappPhone ? (
                        <a
                          href={`https://wa.me/${so.store.whatsappPhone.replace(/[^0-9]/g, "")}?text=${encodeURIComponent(t("web.order.whatsappText", { shop: so.store.name, number: so.subOrderNo }))}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex h-11 items-center gap-1.5 rounded-sm border border-control px-3 text-body-sm font-medium text-ink hover:border-ink hover:bg-sunken lg:h-9"
                        >
                          <WhatsappLogo size={16} aria-hidden className="text-success" />{" "}
                          {t("web.order.whatsappShop")}
                          <span className="sr-only">{t("web.order.opensWhatsapp")}</span>
                        </a>
                      ) : null}
                    </div>

                    {so.timeline.length ? (
                      <details className="group border-t border-line pt-3">
                        <summary className="inline-flex min-h-11 cursor-pointer list-none items-center text-body-sm font-medium text-navy hover:underline lg:min-h-9">
                          <span className="group-open:hidden">{t("web.order.showHistory")}</span>
                          <span className="hidden group-open:inline">{t("web.order.hideHistory")}</span>
                        </summary>
                        <ol className="mt-3 space-y-2.5 border-l border-line pl-4">
                          {so.timeline.map((ev) => (
                            <li key={`${ev.status}-${ev.at}`} className="text-body-sm">
                              <span className="font-medium text-ink">{ev.label}</span>
                              <span className="ml-2 text-caption text-ink-3 tabular-nums">
                                {timeFmt.format(new Date(ev.at))}
                              </span>
                              {ev.note && ev.note !== ev.label ? (
                                <span className="block text-caption text-ink-2">{ev.note}</span>
                              ) : null}
                            </li>
                          ))}
                        </ol>
                      </details>
                    ) : null}
                  </div>
                </div>
              </section>
            ))}
          </div>

          <aside className="flex flex-col gap-3 lg:sticky lg:top-32">
            <section aria-labelledby="deliver-to" className={cn(PANEL, "p-5")}>
              <h2
                id="deliver-to"
                className="mb-2 flex items-center gap-2 text-body-sm font-semibold text-ink"
              >
                <MapPin size={16} aria-hidden className="text-navy" />
                {t("web.cart.deliveringTo")}
              </h2>
              <p className="text-body-sm">
                <span className="block font-medium text-ink">{a.name}</span>
                <span className="block text-ink-2">
                  {[a.line1, a.line2, a.landmark ? t("web.order.nearLandmark", { landmark: bareLandmark(a.landmark) }) : null]
                    .filter(Boolean)
                    .join(", ")}
                </span>
                <span className="block text-ink-2">
                  {a.locality}, {a.city} {a.pincode}
                </span>
                <span className="block text-ink-3 tabular-nums">{formatPhone(a.phone)}</span>
              </p>
            </section>
            {order.trackToken ? (
              <section aria-labelledby="track" className={cn(PANEL, "p-5")}>
                <h2
                  id="track"
                  className="mb-1 flex items-center gap-2 text-body-sm font-semibold text-ink"
                >
                  <LinkSimple size={16} aria-hidden className="text-navy" />
                  {t("web.order.trackingLink")}
                </h2>
                <p className="mb-3 text-caption text-ink-3">
                  {t("web.order.trackingLinkNote")}
                </p>
                <ShareTrackLink path={`/track/${order.trackToken}`} />
              </section>
            ) : null}
            <section aria-labelledby="bill" className={cn(PANEL, "p-5")}>
              <h2 id="bill" className="mb-3 text-body-sm font-semibold text-ink">
                {t("web.cart.priceDetails")}
              </h2>
              <dl className="space-y-2 text-body-sm">
                <Row label={t("web.order.items")} value={formatINR(order.subtotalPaise)} />
                {order.discountPaise > 0 ? (
                  <Row
                    label={
                      order.couponCode
                        ? t("web.order.code", { code: order.couponCode })
                        : t("web.order.discount")
                    }
                    value={`−${formatINR(order.discountPaise)}`}
                  />
                ) : null}
                <Row
                  label={t("web.cart.billDelivery")}
                  value={order.deliveryFeePaise ? formatINR(order.deliveryFeePaise) : t("cart.free")}
                />
                {order.codFeePaise > 0 ? (
                  <Row label={t("web.cart.billCodFee")} value={formatINR(order.codFeePaise)} />
                ) : null}
                <div className="flex justify-between border-t border-line pt-2.5 font-semibold text-ink">
                  <dt>
                    {order.paymentMethod === "cod" && order.paymentStatus === "cod_pending"
                      ? t("web.order.toPayOnDelivery")
                      : t("web.order.total")}
                  </dt>
                  <dd className="tabular-nums">{formatINR(order.totalPaise)}</dd>
                </div>
              </dl>
              <p className="mt-1 text-caption text-ink-3">
                {t("web.order.gstNote")}
              </p>
              {order.payOnlineInstead ? (
                <PayOnlineInstead
                  orderId={order.id}
                  amountLabel={formatINR(
                    order.sellerOrders
                      .filter(
                        (so) => OPEN_STATUSES.has(so.status) || so.status === "delivery_failed",
                      )
                      .reduce((n, so) => n + so.totalPaise, 0),
                  )}
                  savesCodFee={order.codFeePaise > 0}
                />
              ) : null}
            </section>
            <section aria-labelledby="help" className={cn(PANEL, "p-2")}>
              <h2 id="help" className="px-3 pt-2 pb-1 text-body-sm font-semibold text-ink">
                {t("web.order.needHelp")}
              </h2>
              <ul>
                <li>
                  <Link
                    href="/legal/returns"
                    className="flex min-h-11 items-center gap-3 rounded-sm px-3 text-body-sm text-ink hover:bg-sunken"
                  >
                    <ArrowCounterClockwise size={18} aria-hidden className="text-navy" />{" "}
                    {t("footer.returnsRefunds")}
                  </Link>
                </li>
                <li>
                  <Link
                    href={`/help?order=${order.id}#report`}
                    className="flex min-h-11 items-center gap-3 rounded-sm px-3 text-body-sm text-ink hover:bg-sunken"
                  >
                    <Lifebuoy size={18} aria-hidden className="text-navy" /> {t("footer.reportProblem")}
                    <span className="ml-auto text-caption text-ink-3">{t("web.order.answeredIn")}</span>
                  </Link>
                </li>
              </ul>
            </section>
          </aside>
        </div>
      </div>
    </PageTransition>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="text-ink-2">{label}</dt>
      <dd className="text-ink tabular-nums">{value}</dd>
    </div>
  );
}
