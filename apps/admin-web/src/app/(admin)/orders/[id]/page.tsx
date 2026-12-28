import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ArrowSquareOut,
  CaretDown,
  ChatCircleText,
  DownloadSimple,
  Motorcycle,
  Package,
  ShieldCheck,
  Storefront,
  Tag,
  WarningCircle,
} from "@phosphor-icons/react/ssr";
import { CONDITION_LABEL, type AdminAuditEntry, type AdminOrderDetail } from "@toumun/contracts";
import { feePercentLabel } from "@toumun/domain";
import { RefundDecision } from "@/components/decision-actions";
import { DetailLayout, DetailSection } from "@/components/detail-layout";
import { HelpLink } from "@/components/help-link";
import { MediaFrame } from "@/components/media-frame";
import { OrderTransitions } from "@/components/order-actions";
import { CancelRequestActions, DeadlineClock } from "@/components/order-flow";
import {
  CancelOrderButton,
  MarkDeliveredButton,
  RefundButton,
  ResendButton,
} from "@/components/order-ops";
import { Reveal } from "@/components/reveal";
import { RiderAssign } from "@/components/rider-assign";
import { Chip, Facts, OrderChip, PaymentChip, Thumb } from "@/components/ui";
import { withBase } from "@/lib/base-path";
import { dateTime, money, phone, titleCase } from "@/lib/format";
import { rich } from "@/lib/rich";
import { can, type Staff } from "@/lib/routes";
import { userApi } from "@/lib/session";
import { getStaff } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.orders.col.order") };

type Part = AdminOrderDetail["sellerOrders"][number];

const ACTOR: Record<string, string> = {
  customer: ta("admin.orders.actor.customer"),
  seller: ta("admin.orders.actor.seller"),
  rider: ta("admin.orders.actor.rider"),
  admin: ta("admin.orders.actor.admin"),
  system: ta("admin.orders.actor.system"),
};

const CARRIER: Record<string, string> = {
  platform_rider: ta("admin.orders.ship.platformRider"),
  seller: ta("admin.orders.ship.seller"),
  courier: ta("admin.orders.ship.courier"),
};

const CODE: Record<
  Part["deliveryCode"],
  { text: string; tone: "neutral" | "info" | "success" | "warning" }
> = {
  not_needed: { text: ta("admin.orders.code.notNeeded"), tone: "neutral" },
  waiting: { text: ta("admin.orders.code.waiting"), tone: "neutral" },
  sent: { text: ta("admin.orders.code.sent"), tone: "info" },
  checked: { text: ta("admin.orders.code.checked"), tone: "success" },
  skipped_by_staff: { text: ta("admin.orders.code.skipped"), tone: "warning" },
};

const REFUND_LABEL: Record<string, string> = {
  awaiting_approval: ta("admin.refunds.status.awaitingApproval"),
  pending: ta("admin.refunds.status.pending"),
  processed: ta("admin.refunds.status.processed"),
  failed: ta("admin.refunds.status.failed"),
  rejected: ta("admin.refunds.status.rejected"),
};
const REFUND_TONE = {
  awaiting_approval: "warning",
  pending: "info",
  processed: "success",
  failed: "danger",
  rejected: "neutral",
} as const;

const HISTORY: Record<string, string> = {
  "order.transition": ta("admin.orders.history.transition"),
  "order.cancel": ta("admin.orders.history.cancel"),
  "order.mark_delivered": ta("admin.orders.history.markDelivered"),
  "order.resend": ta("admin.orders.history.resend"),
  "order.rider_assign": ta("admin.orders.history.riderAssign"),
  "order.cancel_request.approve": ta("admin.orders.history.cancelRequestApprove"),
  "order.cancel_request.reject": ta("admin.orders.history.cancelRequestReject"),
  "refund.create": ta("admin.orders.history.refundCreate"),
  "refund.approve": ta("admin.orders.history.refundApprove"),
  "refund.reject": ta("admin.orders.history.refundReject"),
  "pii.reveal": ta("admin.orders.history.reveal"),
  "proof.view": ta("admin.orders.history.proofView"),
  "note.add": ta("admin.orders.history.note"),
};

const OPEN = ["confirmed", "accepted", "packed", "ready_for_pickup", "out_for_delivery"];

/** "Customer asked to cancel after packing (date): “reason”." with whichever parts are known. */
function cancelAsked(at: string | null | undefined, reason: string | null | undefined): string {
  const date = at ? dateTime(at) : "";
  if (date && reason) return ta("admin.orders.detail.cancelAskedAtReason", { date, reason });
  if (date) return ta("admin.orders.detail.cancelAskedAt", { date });
  if (reason) return ta("admin.orders.detail.cancelAskedReason", { reason });
  return ta("admin.orders.detail.cancelAsked");
}

const pct = (bps: number) =>
  `${(bps / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}%`;

/** Who did what to this order, newest first (the audit log), with order actions in words. */
function OrderHistory({ items }: { items: AdminAuditEntry[] }) {
  if (!items.length) return <p className="text-body-sm text-ink-3">{ta("admin.history.empty")}</p>;
  return (
    <ol className="relative flex max-h-[32rem] flex-col gap-4 overflow-y-auto pr-1 before:absolute before:top-2 before:bottom-2 before:left-[5px] before:w-px before:bg-line">
      {items.map((h) => (
        <li key={h.id} className="relative pl-6">
          <span
            aria-hidden="true"
            className="absolute top-1.5 left-0 size-[11px] rounded-full border-2 border-surface bg-control ring-1 ring-line"
          />
          <p className="text-body-sm text-ink">
            <span className="font-medium">{h.actorName ?? ta("admin.history.someone")}</span>{" "}
            {HISTORY[h.action] ?? h.action.replace(/[._]/g, " ")}
          </p>
          {h.reason ? (
            <p className="mt-0.5 text-body-sm break-words text-ink-2">“{h.reason}”</p>
          ) : null}
          <p className="mt-0.5 text-caption text-ink-3">{dateTime(h.createdAt)}</p>
        </li>
      ))}
    </ol>
  );
}

function ShopPart({ so, o, staff }: { so: Part; o: AdminOrderDetail; staff: Staff }) {
  const manage = can(staff, "orders.manage");
  const code = CODE[so.deliveryCode];
  // The payment fee on an online order (docs/adr/017-payment-fee.md) is its own line, with its GST.
  const paymentFee = so.paymentFeePaise + so.gstOnPaymentFeePaise;
  const otherDeductions =
    so.totalPaise - so.deliveryFeePaise - so.commissionPaise - paymentFee - so.payablePaise;
  // A shipment row only when it says something (a cancelled part's untouched delivery stays out of the way).
  const useful = so.shipments.filter(
    (s) =>
      s.trackingNo ||
      s.riderName ||
      s.pickedAt ||
      s.deliveredAt ||
      s.failedReason ||
      s.proofPhotoId,
  );
  const forward = useful.filter((s) => s.kind === "forward");
  const returns = useful.filter((s) => s.kind === "return");
  return (
    <section
      aria-labelledby={`so-${so.id}`}
      className="min-w-0 rounded-md border border-line bg-surface"
    >
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-sm bg-navy-subtle text-navy">
            <Storefront size={18} aria-hidden />
          </span>
          <div className="min-w-0">
            <h2 id={`so-${so.id}`} className="truncate text-body-sm font-semibold">
              <Link href={`/sellers/${so.store.sellerId}`} className="hover:underline">
                {so.store.name}
              </Link>
            </h2>
            <p className="num text-caption text-ink-3">
              {so.subOrderNo}
              {so.store.phone ? (
                <>
                  {" · "}
                  <a href={`tel:${so.store.phone}`} className="hover:text-navy hover:underline">
                    {phone(so.store.phone).replaceAll(" ", "\u00a0")}
                  </a>
                </>
              ) : null}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          {["payment_pending", "cancelled", "rejected"].includes(so.status) ? null : (
            <a
              href={withBase(`/invoice/${so.id}/pdf`)}
              download
              className="inline-flex h-9 items-center gap-1 rounded-sm px-2 text-caption font-medium text-navy hover:bg-navy-subtle"
            >
              <DownloadSimple size={14} aria-hidden /> {ta("admin.orders.detail.invoice")}
            </a>
          )}
          <OrderChip status={so.status} />
        </div>
      </header>

      {/* Items with the prices, offers, GST and commission as they were at checkout. */}
      <ul className="divide-y divide-line/70">
        {so.items.map((it, i) => (
          <li key={it.id ?? i} className="flex items-start gap-3 px-4 py-2.5">
            <Thumb imageKey={it.imageKey} size={44} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-body-sm font-medium">{it.title}</p>
              <p className="truncate text-caption text-ink-3">
                {it.variantLabel
                  ? ta("admin.orders.detail.skuVariant", { variant: it.variantLabel, sku: it.sku })
                  : ta("admin.orders.detail.sku", { sku: it.sku })}
              </p>
              <p className="num mt-0.5 flex flex-wrap gap-x-3 text-caption text-ink-3">
                {it.unitMrpPaise > it.unitPricePaise ? (
                  <span>{ta("admin.orders.part.mrp", { amount: money(it.unitMrpPaise) })}</span>
                ) : null}
                {it.gstRateBps ? (
                  <span>{ta("admin.orders.part.gst", { rate: pct(it.gstRateBps) })}</span>
                ) : null}
                {it.discountPaise ? (
                  <span>{ta("admin.orders.part.coupon", { amount: money(it.discountPaise) })}</span>
                ) : null}
                {it.commissionPaise ? (
                  <span>
                    {ta("admin.orders.part.commission", { amount: money(it.commissionPaise) })}
                  </span>
                ) : null}
              </p>
              {it.condition ? (
                <p className="mt-0.5 inline-flex items-center gap-1 rounded-xs bg-warning-subtle px-1.5 text-caption font-medium text-warning">
                  <Tag size={12} aria-hidden />{" "}
                  {ta("admin.orders.detail.secondHand", {
                    condition: CONDITION_LABEL[it.condition],
                  })}
                </p>
              ) : null}
            </div>
            <p className="num shrink-0 text-right text-body-sm">
              {it.qty} × {money(it.unitPricePaise)}
              <span className="block font-medium">{money(it.lineTotalPaise)}</span>
            </p>
          </li>
        ))}
      </ul>

      <div className="grid gap-4 border-t border-line px-4 py-3 md:grid-cols-[minmax(0,1fr)_16rem]">
        <div className="flex min-w-0 flex-col gap-3">
          {/* Delivery: who carries it, the customer's code (state only), deadlines. */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-caption text-ink-2">
            {so.rider ? (
              <span className="inline-flex items-center gap-1.5">
                <Motorcycle size={14} aria-hidden /> {so.rider.name}
                {so.rider.phone ? (
                  <a href={`tel:${so.rider.phone}`} className="num text-navy hover:underline">
                    {phone(so.rider.phone)}
                  </a>
                ) : null}
              </span>
            ) : null}
            {so.deliveredAt ? (
              <span>
                {ta("admin.orders.detail.deliveredAt", { date: dateTime(so.deliveredAt) })}
              </span>
            ) : null}
            {so.deliveryCode !== "not_needed" ? (
              <span className="inline-flex items-center gap-1.5">
                <ShieldCheck size={14} aria-hidden />
                <Chip tone={code.tone}>{code.text}</Chip>
              </span>
            ) : null}
          </div>
          {so.promisedBy ? (
            <div className="flex flex-wrap gap-1.5" aria-label={ta("admin.orders.detail.clock")}>
              {so.acceptBy ? (
                <DeadlineClock
                  label={ta("admin.orders.detail.acceptBy")}
                  at={so.acceptBy}
                  done={so.status !== "confirmed"}
                />
              ) : null}
              {so.packBy ? (
                <DeadlineClock
                  label={ta("admin.orders.detail.packBy")}
                  at={so.packBy}
                  done={!["confirmed", "accepted"].includes(so.status)}
                />
              ) : null}
              <DeadlineClock
                label={ta("admin.orders.detail.deliverBy")}
                at={so.promisedBy}
                done={!OPEN.includes(so.status)}
              />
            </div>
          ) : null}

          {forward.length || returns.length ? (
            <ul className="flex flex-col gap-2">
              {[...forward, ...returns].map((s) => (
                <li
                  key={s.id}
                  className="flex min-w-0 gap-3 rounded-sm border border-line px-3 py-2"
                >
                  <Package size={16} aria-hidden className="mt-0.5 shrink-0 text-ink-3" />
                  <div className="min-w-0 flex-1 text-caption text-ink-2">
                    <p className="text-body-sm font-medium text-ink">
                      {s.kind === "return"
                        ? ta("admin.orders.ship.returnPickup")
                        : CARRIER[s.carrier]}
                      {s.courierName ? ` · ${s.courierName}` : ""}
                      {s.riderName && s.carrier === "platform_rider" ? ` · ${s.riderName}` : ""}
                    </p>
                    {s.trackingNo ? (
                      <p className="num break-all">
                        {s.trackingUrl ? (
                          <a
                            href={s.trackingUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-navy hover:underline"
                          >
                            {ta("admin.orders.ship.track", { awb: s.trackingNo })}
                            <ArrowSquareOut size={12} aria-hidden />
                            <span className="sr-only">{ta("admin.orders.ship.newTab")}</span>
                          </a>
                        ) : (
                          ta("admin.orders.ship.awb", { awb: s.trackingNo })
                        )}
                      </p>
                    ) : null}
                    <p>
                      {[
                        s.pickedAt
                          ? ta("admin.orders.ship.picked", { date: dateTime(s.pickedAt) })
                          : null,
                        s.deliveredAt
                          ? ta("admin.orders.ship.delivered", { date: dateTime(s.deliveredAt) })
                          : null,
                        s.attempts > 1
                          ? ta("admin.orders.ship.attempts", { count: s.attempts })
                          : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                    {s.failedReason ? (
                      <p className="text-danger">
                        {ta("admin.orders.ship.failed", { reason: s.failedReason })}
                      </p>
                    ) : null}
                  </div>
                  {s.proofPhotoId ? (
                    <div className="w-20 shrink-0">
                      <MediaFrame
                        src={withBase(`/proof-photo/${s.proofPhotoId}`)}
                        unoptimized
                        alt={ta("admin.orders.ship.proofAlt", { subOrderNo: so.subOrderNo })}
                        ratio="1/1"
                        zoomable
                      />
                      <p className="mt-0.5 text-center text-micro text-ink-3">
                        {ta("admin.orders.ship.proof")}
                      </p>
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}

          {so.courier && !forward.some((s) => s.trackingNo) ? (
            <p className="inline-flex items-center gap-1.5 text-caption text-ink-2">
              <Package size={14} aria-hidden />
              {rich(ta("admin.orders.detail.courier", { courier: so.courier.name }), {
                trackingNo: (
                  <span className="num font-medium text-ink">{so.courier.trackingNo}</span>
                ),
              })}
            </p>
          ) : null}

          {so.cancelRequest ? (
            <div
              className={`rounded-sm px-3 py-2 text-body-sm ${so.cancelRequest.status === "pending" ? "bg-warning-subtle text-ink" : "bg-canvas text-ink-2"}`}
            >
              <p className="inline-flex items-start gap-1.5">
                <WarningCircle size={16} aria-hidden className="mt-0.5 shrink-0 text-warning" />
                <span>
                  {cancelAsked(so.cancelRequest.requestedAt, so.cancelRequest.reason)}{" "}
                  {so.cancelRequest.status === "pending"
                    ? ta("admin.orders.detail.cancelPending")
                    : so.cancelRequest.status === "approved"
                      ? ta("admin.orders.detail.cancelApproved")
                      : ta("admin.orders.detail.cancelRejected")}
                </span>
              </p>
              {so.cancelRequest.status === "pending" && manage ? (
                <div className="mt-2">
                  <CancelRequestActions sellerOrderId={so.id} subOrderNo={so.subOrderNo} />
                </div>
              ) : null}
            </div>
          ) : null}
          {so.rejectReason || so.cancelReason ? (
            <p className="rounded-sm bg-danger-subtle px-3 py-2 text-body-sm break-words text-danger">
              {so.cancelReason
                ? ta("admin.orders.detail.cancelledReason", { reason: so.cancelReason })
                : ta("admin.orders.detail.rejectedReason", { reason: so.rejectReason ?? "" })}
            </p>
          ) : null}
          {so.returnInfo ? (
            <p className="flex flex-wrap items-center gap-2 rounded-sm bg-info-subtle px-3 py-2 text-body-sm text-ink">
              {ta("admin.orders.part.returnStarted", { status: titleCase(so.returnInfo.status) })}
              <Link
                href={`/returns?status=${so.returnInfo.status}`}
                className="font-medium text-navy hover:underline"
              >
                {ta("admin.orders.part.openReturns")}
              </Link>
            </p>
          ) : null}

          {manage || (so.canRefund && can(staff, "refunds.create") && o.sellerOrders.length > 1) ? (
            <div>
              <p className="mb-2 text-caption font-medium text-ink-3">
                {ta("admin.common.actions")}
              </p>
              <div className="flex flex-col gap-2">
                {manage ? (
                  <OrderTransitions
                    sellerOrderId={so.id}
                    subOrderNo={so.subOrderNo}
                    // Cancelling has its own dialog on this page (whole order or one part, typed confirmation).
                    transitions={so.transitions.filter((t) => t.to !== "cancelled")}
                  />
                ) : null}
                <div className="flex flex-wrap gap-2">
                  {manage && so.canAssignRider ? (
                    <RiderAssign
                      sellerOrderId={so.id}
                      subOrderNo={so.subOrderNo}
                      currentRiderId={so.rider?.id ?? null}
                    />
                  ) : null}
                  {manage && so.canMarkDelivered ? (
                    <MarkDeliveredButton
                      sellerOrderId={so.id}
                      subOrderNo={so.subOrderNo}
                      cod={o.paymentMethod === "cod"}
                    />
                  ) : null}
                  {so.canRefund && can(staff, "refunds.create") && o.sellerOrders.length > 1 ? (
                    <RefundButton
                      size="sm"
                      label={ta("admin.orders.part.refundThis")}
                      parts={[
                        {
                          sellerOrderId: so.id,
                          subOrderNo: so.subOrderNo,
                          storeName: so.store.name,
                        },
                      ]}
                    />
                  ) : null}
                  {manage ? (
                    <ResendButton
                      sellerOrderId={so.id}
                      subOrderNo={so.subOrderNo}
                      hasRider={Boolean(so.rider?.id)}
                    />
                  ) : null}
                  {manage && so.canCancel && o.sellerOrders.length > 1 ? (
                    <CancelOrderButton
                      size="sm"
                      orderId={o.id}
                      orderNo={o.orderNo}
                      only={so.id}
                      parts={[
                        {
                          sellerOrderId: so.id,
                          subOrderNo: so.subOrderNo,
                          storeName: so.store.name,
                          canCancel: true,
                        },
                      ]}
                    />
                  ) : null}
                </div>
              </div>
            </div>
          ) : null}
        </div>

        <dl className="num grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 self-start rounded-sm bg-canvas px-3 py-2.5 text-caption">
          <dt className="text-ink-3">{ta("admin.orders.money.shopTotal")}</dt>
          <dd className="text-right font-medium">{money(so.totalPaise)}</dd>
          <dt className="text-ink-3">{ta("admin.orders.money.deliveryKept")}</dt>
          <dd className="text-right">−{money(so.deliveryFeePaise)}</dd>
          <dt className="text-ink-3">{ta("admin.orders.money.commission")}</dt>
          <dd className="text-right">−{money(so.commissionPaise)}</dd>
          {paymentFee > 0 ? (
            <>
              <dt className="text-ink-3">
                {ta("admin.orders.money.paymentFee", { rate: feePercentLabel(so.paymentFeeBps) })}
              </dt>
              <dd className="text-right">−{money(paymentFee)}</dd>
            </>
          ) : null}
          {otherDeductions > 0 ? (
            <>
              <dt className="text-ink-3">{ta("admin.orders.money.taxesHeld")}</dt>
              <dd className="text-right">−{money(otherDeductions)}</dd>
            </>
          ) : null}
          <dt className="border-t border-line pt-1 text-ink-3">
            {ta("admin.orders.money.owedToShop")}
          </dt>
          <dd className="border-t border-line pt-1 text-right font-medium">
            {money(so.payablePaise)}
          </dd>
        </dl>
      </div>

      {so.refunds.length ? (
        <div className="border-t border-line px-4 py-3">
          <p className="mb-2 text-caption font-medium text-ink-3">{ta("admin.nav.refunds")}</p>
          <ul className="flex flex-col gap-2.5">
            {so.refunds.map((r) => (
              <li key={r.id} className="flex flex-col gap-1.5 text-body-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="min-w-0">
                    <span className="num font-medium">{money(r.amountPaise)}</span>{" "}
                    <span className="break-words text-ink-3">{r.reason}</span>
                  </span>
                  <Chip tone={REFUND_TONE[r.status as keyof typeof REFUND_TONE] ?? "neutral"}>
                    {REFUND_LABEL[r.status] ?? titleCase(r.status)}
                  </Chip>
                </div>
                <p className="num text-caption break-all text-ink-3">
                  {[
                    dateTime(r.createdAt),
                    r.initiatedBy ? ta("admin.orders.refund.by", { name: r.initiatedBy }) : null,
                    r.decidedBy ? ta("admin.orders.refund.decidedBy", { name: r.decidedBy }) : null,
                    r.providerRefundId
                      ? ta("admin.orders.refund.cashfreeId", { id: r.providerRefundId })
                      : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
                {r.status === "awaiting_approval" ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-sm bg-warning-subtle px-3 py-2">
                    <span className="text-caption text-ink">
                      {ta("admin.orders.refund.waitingSecond")}
                    </span>
                    {can(staff, "refunds.approve") ? (
                      <span className="flex gap-1.5">
                        <RefundDecision
                          id={r.id}
                          amount={money(r.amountPaise)}
                          order={so.subOrderNo}
                          manual={o.paymentMethod === "cod"}
                          approveVariant="secondary"
                        />
                      </span>
                    ) : null}
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <details className="group border-t border-line">
        <summary className="hover:bg-row-hover flex min-h-11 cursor-pointer list-none items-center justify-between px-4 py-2.5 text-caption font-medium text-ink-2">
          {ta("admin.orders.detail.timeline", { count: so.timeline.length })}
          <CaretDown size={14} aria-hidden className="transition-transform group-open:rotate-180" />
        </summary>
        <ol className="relative mx-4 mb-4 flex flex-col gap-3 before:absolute before:top-1.5 before:bottom-1.5 before:left-[5px] before:w-px before:bg-line">
          {so.timeline.map((t, i) => (
            <li key={i} className="relative pl-6">
              <span
                aria-hidden="true"
                className={`absolute top-1 left-0 size-[11px] rounded-full border-2 border-surface ring-1 ring-line ${i === so.timeline.length - 1 ? "bg-navy" : "bg-control"}`}
              />
              <p className="text-body-sm">
                <span className="font-medium">{t.label}</span>{" "}
                <span className="text-ink-3">
                  {ta("admin.orders.detail.by", { actor: ACTOR[t.actor] ?? t.actor })}
                </span>
              </p>
              {t.note ? <p className="text-caption break-words text-ink-2">“{t.note}”</p> : null}
              <p className="text-caption text-ink-3">{dateTime(t.at)}</p>
            </li>
          ))}
        </ol>
      </details>
    </section>
  );
}

export default async function OrderPage({ params }: PageProps<"/orders/[id]">) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const [staff, o] = await Promise.all([
    getStaff(),
    (await userApi()).admin.order({ id }).catch(() => null),
  ]);
  if (!o) notFound();
  const m = o.money;
  const lines: [string, number, boolean?][] = [
    [ta("admin.orders.money.items"), m.subtotalPaise],
    [ta("admin.orders.money.discount"), -m.discountPaise],
    [ta("admin.orders.money.delivery"), m.deliveryFeePaise],
    [ta("admin.orders.money.codFee"), m.codFeePaise],
    [ta("admin.orders.money.tax"), m.taxPaise, true],
  ];
  const commission = o.sellerOrders.reduce((a, s) => a + s.commissionPaise, 0);
  const payable = o.sellerOrders.reduce((a, s) => a + s.payablePaise, 0);
  const paymentFees = o.sellerOrders.reduce((a, s) => a + s.paymentFeePaise + s.gstOnPaymentFeePaise, 0);
  const refundable = o.sellerOrders
    .filter((s) => s.canRefund)
    .map((s) => ({ sellerOrderId: s.id, subOrderNo: s.subOrderNo, storeName: s.store.name }));
  const cancellable = o.sellerOrders.map((s) => ({
    sellerOrderId: s.id,
    subOrderNo: s.subOrderNo,
    storeName: s.store.name,
    canCancel: s.canCancel,
  }));
  const closed = o.sellerOrders.every((s) => s.status === "cancelled" || s.status === "rejected");
  const canRefund = can(staff, "refunds.create") && refundable.length > 0;
  const canCancel = can(staff, "orders.manage") && cancellable.some((p) => p.canCancel);
  const disputes = o.tickets.filter(
    (t) => t.kind === "dispute" && t.status !== "closed" && t.status !== "resolved",
  );

  return (
    <DetailLayout
      crumbs={[{ href: "/orders", label: ta("admin.route.orders.title") }]}
      title={<span className="num">{o.orderNo}</span>}
      meta={
        <>
          <PaymentChip status={o.paymentStatus} closed={closed} />
          <span className="text-caption text-ink-3">
            {o.paymentMethod === "cod"
              ? ta("admin.orders.pay.cod")
              : ta("admin.orders.pay.onlinePayment")}
          </span>
          {disputes.length ? <Chip tone="danger">{ta("admin.orders.list.dispute")}</Chip> : null}
        </>
      }
      help={<HelpLink article="orders" topic={ta("admin.orders.col.order")} />}
      description={ta("admin.orders.detail.description", {
        date: dateTime(o.placedAt),
        name: o.customer.name || ta("admin.signin.aCustomer"),
        count: o.sellerOrders.length,
      })}
      primaryAction={canRefund ? <RefundButton variant="primary" parts={refundable} /> : undefined}
      actions={
        canCancel ? (
          <CancelOrderButton orderId={o.id} orderNo={o.orderNo} parts={cancellable} />
        ) : undefined
      }
      aside={
        <>
          <DetailSection title={ta("admin.orders.money.title")} id="money">
            <dl className="num grid grid-cols-[1fr_auto] gap-x-4 gap-y-1.5 text-body-sm">
              {lines
                .filter(([, v]) => v !== 0)
                .map(([label, v, muted]) => (
                  <div key={label} className="contents">
                    <dt className={muted ? "text-ink-3" : "text-ink-2"}>{label}</dt>
                    <dd className={`text-right ${muted ? "text-ink-3" : ""}`}>
                      {v < 0 ? `−${money(-v)}` : money(v)}
                    </dd>
                  </div>
                ))}
              <dt className="mt-1 border-t border-line pt-2 font-semibold">
                {ta("admin.orders.money.customerPaid")}
              </dt>
              <dd className="mt-1 border-t border-line pt-2 text-right font-semibold">
                {money(m.totalPaise)}
              </dd>
              <dt className="text-ink-3">{ta("admin.orders.money.commission")}</dt>
              <dd className="text-right text-ink-3">{money(commission)}</dd>
              {paymentFees > 0 ? (
                <>
                  <dt className="text-ink-3">{ta("admin.orders.money.paymentFees")}</dt>
                  <dd className="text-right text-ink-3">{money(paymentFees)}</dd>
                </>
              ) : null}
              <dt className="text-ink-3">{ta("admin.orders.money.owedToShops")}</dt>
              <dd className="text-right text-ink-3">{money(payable)}</dd>
            </dl>
            {o.couponCode ? (
              <p className="mt-3 text-caption text-ink-3">
                {ta("admin.orders.money.coupon", { code: o.couponCode })}
              </p>
            ) : null}
          </DetailSection>

          <DetailSection title={ta("admin.orders.col.customer")} id="customer">
            <Facts
              cols={1}
              items={[
                {
                  label: ta("admin.orders.customer.name"),
                  value: (
                    <Link
                      href={`/customers/${o.customer.id}`}
                      className="font-medium text-navy hover:underline"
                    >
                      {o.customer.name || ta("admin.orders.customer.noName")}
                    </Link>
                  ),
                  hint: ta("admin.orders.customer.orderCount", { count: o.customer.orderCount }),
                },
                {
                  label: ta("admin.orders.customer.phone"),
                  value: o.customer.phone ? (
                    <Reveal
                      masked={phone(o.customer.phone)}
                      entityType="customer"
                      entityId={o.customer.id}
                      field="phone"
                    />
                  ) : (
                    "—"
                  ),
                },
                {
                  label: ta("admin.orders.customer.deliverTo"),
                  value: (
                    <span className="block">
                      <span className="block font-medium">{o.address.name}</span>
                      <Reveal
                        masked={o.address.text}
                        entityType="order"
                        entityId={o.id}
                        field="address"
                        multiline
                      />
                    </span>
                  ),
                },
                {
                  label: ta("admin.orders.customer.deliveryPhone"),
                  value: o.address.phone ? (
                    <Reveal
                      masked={phone(o.address.phone)}
                      entityType="order"
                      entityId={o.id}
                      field="phone"
                    />
                  ) : (
                    "—"
                  ),
                },
              ]}
            />
          </DetailSection>

          <DetailSection title={ta("admin.orders.payments.title")} id="payments">
            {o.payments.length === 0 ? (
              <p className="text-body-sm text-ink-3">
                {o.paymentMethod === "cod"
                  ? ta("admin.orders.payments.codNote")
                  : ta("admin.orders.payments.none")}
              </p>
            ) : (
              <ul className="flex flex-col gap-3">
                {o.payments.map((p) => (
                  <li key={p.id} className="flex flex-col gap-1 text-body-sm">
                    <div className="flex items-start justify-between gap-2">
                      <span>
                        <span className="num font-medium">{money(p.amountPaise)}</span>
                        <span className="block text-caption text-ink-3">
                          {titleCase(p.provider)}
                          {p.method ? `, ${p.method}` : ""}, {dateTime(p.createdAt)}
                        </span>
                      </span>
                      <Chip
                        tone={
                          p.status === "captured"
                            ? "success"
                            : p.status === "failed"
                              ? "danger"
                              : "neutral"
                        }
                      >
                        {titleCase(p.status)}
                      </Chip>
                    </div>
                    {p.providerOrderId || p.providerPaymentId ? (
                      <dl className="font-mono grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 text-micro text-ink-3">
                        {p.providerOrderId ? (
                          <>
                            <dt>{ta("admin.orders.payments.orderId")}</dt>
                            <dd className="break-all text-ink-2">{p.providerOrderId}</dd>
                          </>
                        ) : null}
                        {p.providerPaymentId ? (
                          <>
                            <dt>{ta("admin.orders.payments.paymentId")}</dt>
                            <dd className="break-all text-ink-2">{p.providerPaymentId}</dd>
                          </>
                        ) : null}
                      </dl>
                    ) : null}
                    {p.failureReason ? (
                      <p className="text-caption text-danger">{p.failureReason}</p>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </DetailSection>

          {o.tickets.length ? (
            <DetailSection title={ta("admin.orders.tickets.title")} id="tickets">
              <ul className="flex flex-col gap-2">
                {o.tickets.map((t) => (
                  <li key={t.id}>
                    <Link
                      href={`/support/${t.id}`}
                      className="flex min-h-11 items-center justify-between gap-2 rounded-sm px-2 py-1.5 text-body-sm hover:bg-sunken"
                    >
                      <span className="flex min-w-0 items-start gap-2">
                        <ChatCircleText
                          size={16}
                          aria-hidden
                          className="mt-0.5 shrink-0 text-ink-3"
                        />
                        <span className="min-w-0">
                          <span className="num block font-medium break-all">{t.ticketNo}</span>
                          <span className="block text-caption text-ink-3">{titleCase(t.kind)}</span>
                        </span>
                      </span>
                      <Chip
                        tone={
                          t.status === "resolved" || t.status === "closed"
                            ? "neutral"
                            : t.kind === "dispute"
                              ? "danger"
                              : "info"
                        }
                      >
                        {titleCase(t.status)}
                      </Chip>
                    </Link>
                  </li>
                ))}
              </ul>
            </DetailSection>
          ) : null}
        </>
      }
      notes={{ entityType: "order", entityId: o.id }}
      history={<OrderHistory items={o.history} />}
    >
      {o.sellerOrders.map((so) => (
        <ShopPart key={so.id} so={so} o={o} staff={staff} />
      ))}
    </DetailLayout>
  );
}
