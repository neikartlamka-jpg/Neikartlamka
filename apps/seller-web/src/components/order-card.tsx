"use client";

import { useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Clock, Money, CreditCard, Printer, Receipt, WhatsappLogo } from "@phosphor-icons/react";
import type { SellerAction, SellerOrderRow } from "@toumun/contracts";
import { ts } from "@toumun/i18n/seller";
import { Button, buttonClass, cn, Field, inputClass } from "@toumun/ui-web";
import { Chip, type ChipTone } from "@/components/hub";
import { clientApi, errorMessage } from "@/lib/client-api";
import { ago, money } from "@/lib/format";
import {
  CancelRequestPanel,
  CourierPanel,
  ExpressClock,
  SecondHandTag,
} from "@/components/order-extras";

const ACTION_LABEL: Record<SellerAction, string> = {
  accept: ts("seller.orders.action.accept"),
  reject: ts("seller.orders.action.reject"),
  pack: ts("seller.orders.action.pack"),
  ready: ts("seller.orders.action.ready"),
  cancel: ts("seller.orders.action.cancel"),
};

const REASONS: Record<"reject" | "cancel", string[]> = {
  reject: [
    ts("seller.orders.reason.outOfStock"),
    ts("seller.orders.reason.closingEarly"),
    ts("seller.orders.reason.cantDeliverArea"),
    ts("seller.orders.reason.listingWrong"),
  ],
  cancel: [
    ts("seller.orders.reason.damaged"),
    ts("seller.orders.reason.outOfStockAfterAccept"),
    ts("seller.orders.reason.customerAsked"),
  ],
};

const TONE: Partial<Record<SellerOrderRow["status"], ChipTone>> = {
  confirmed: "navy",
  accepted: "info",
  packed: "info",
  ready_for_pickup: "warning",
  out_for_delivery: "warning",
  delivered: "success",
  cancelled: "danger",
  rejected: "danger",
  delivery_failed: "danger",
};

/** Minutes left to accept, shown from the server's deadline. */
function acceptLeft(acceptBy: string | null): string | null {
  if (!acceptBy) return null;
  const mins = Math.round((new Date(acceptBy).getTime() - Date.now()) / 60_000);
  if (mins <= 0) return ts("seller.orders.acceptNow");
  return ts("seller.orders.acceptWithin", { minutes: mins });
}

const SLIP = new Set(["accepted", "packed", "ready_for_pickup", "out_for_delivery", "delivered"]);

export function OrderCard({ order }: { order: SellerOrderRow }) {
  const router = useRouter();
  const [busy, setBusy] = useState<SellerAction | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState<"reject" | "cancel" | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);

  async function run(action: SellerAction, reason?: string) {
    setBusy(action);
    setError(null);
    try {
      await clientApi.seller.orderAction({ id: order.id, action, reason });
      dialog.current?.close();
      setAsking(null);
      router.refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  const primary = order.actions.find((a) => a === "accept" || a === "pack" || a === "ready");
  const negative = order.actions.find(
    (a): a is "reject" | "cancel" => a === "reject" || a === "cancel",
  );
  const left =
    order.status === "confirmed" && !order.promisedBy ? acceptLeft(order.acceptBy) : null;
  const units = order.items.reduce((n, i) => n + i.qty, 0);

  return (
    <article
      className={cn(
        "rounded-sm border bg-surface",
        order.status === "confirmed" ? "border-navy/40 shadow-e1" : "border-line",
      )}
    >
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-line px-4 py-2.5">
        <h3 className="text-body-sm font-semibold text-ink tabular-nums">{order.subOrderNo}</h3>
        <Chip tone={TONE[order.status] ?? "neutral"}>{order.statusLabel}</Chip>
        {/* Clock-based text: the server and the browser can be a minute apart, so don't treat that as a mismatch. */}
        <span className="text-caption text-ink-3" suppressHydrationWarning>
          <span className="sr-only">{ts("seller.orders.placed")} </span>
          {ago(order.placedAt)}
        </span>
        {left ? (
          <span
            className="inline-flex items-center gap-1 text-caption font-semibold text-warning"
            suppressHydrationWarning
          >
            <Clock size={14} weight="bold" aria-hidden /> {left}
          </span>
        ) : null}
        <ExpressClock order={order} />
        {order.cancelRequest?.status === "pending" ? (
          <Chip tone="danger">{ts("seller.orders.cancelRequested")}</Chip>
        ) : null}
        {SLIP.has(order.status) ? (
          <Link
            href={`/slip/${order.id}`}
            className="ml-auto inline-flex h-8 items-center gap-1.5 rounded-xs border border-line px-2.5 text-caption font-medium text-ink hover:border-ink hover:bg-sunken"
          >
            <Printer size={14} aria-hidden /> {ts("seller.orders.slip")}
            <span className="sr-only"> {ts("seller.orders.forOrder", { orderNo: order.subOrderNo })}</span>
          </Link>
        ) : null}
        {SLIP.has(order.status) ? (
          <Link
            href={`/invoice/${order.id}`}
            className="inline-flex h-8 items-center gap-1.5 rounded-xs border border-line px-2.5 text-caption font-medium text-ink hover:border-ink hover:bg-sunken"
          >
            <Receipt size={14} aria-hidden /> {ts("seller.orders.invoice")}
            <span className="sr-only"> {ts("seller.orders.forOrder", { orderNo: order.subOrderNo })}</span>
          </Link>
        ) : null}
      </header>

      <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_15rem] xl:grid-cols-[minmax(0,1fr)_15rem_auto]">
        <ul className="flex flex-col justify-center gap-2.5 px-4 py-3">
          {order.items.map((it) => (
            <li key={it.sku} className="flex items-center gap-3">
              <span className="relative size-11 shrink-0 overflow-hidden rounded-xs border border-line bg-sunken">
                {it.imageKey ? (
                  <Image src={it.imageKey} alt="" fill sizes="44px" className="object-cover" />
                ) : null}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-body-sm font-medium text-ink">{it.title}</span>
                <span className="block truncate text-caption text-ink-3">
                  {it.variantLabel ? `${it.variantLabel}, ` : ""}
                  {ts("seller.orders.sku", { sku: it.sku })}
                </span>
                <SecondHandTag condition={it.condition} />
              </span>
              <span className="shrink-0 rounded-xs bg-sunken px-2 py-0.5 text-body-sm font-semibold text-ink tabular-nums">
                <span className="sr-only">{ts("seller.orders.quantity")} </span>× {it.qty}
              </span>
            </li>
          ))}
        </ul>

        <dl className="grid grid-cols-[1fr_auto] content-center gap-x-4 gap-y-1 border-t border-line px-4 py-3 text-body-sm md:border-t-0 md:border-l">
          <dt className="sr-only">{ts("seller.orders.deliverTo")}</dt>
          <dd className="truncate text-ink">
            {order.customerName}, {order.locality}
          </dd>
          <dt className="sr-only">{ts("seller.orders.totalFor", { count: units })}</dt>
          <dd className="row-span-2 text-right font-semibold text-ink tabular-nums">
            {money(order.totalPaise)}
            <span className="font-normal block text-caption text-ink-3">
              {ts("seller.orders.itemCount", { count: units })}
            </span>
          </dd>
          <dt className="sr-only">{ts("seller.orders.payment")}</dt>
          <dd className="col-start-1 row-start-2 inline-flex items-start gap-1.5 text-caption text-ink-2">
            {order.paymentMethod === "cod" ? (
              <Money size={16} aria-hidden className="shrink-0" />
            ) : (
              <CreditCard size={16} aria-hidden className="shrink-0" />
            )}
            {order.paymentMethod === "online"
              ? ts("seller.orders.paidOnline")
              : order.status === "delivered"
                ? ts("seller.orders.paidInCashAmount", { amount: money(order.codAmountPaise) })
                : order.status === "cancelled" || order.status === "rejected"
                  ? ts("seller.orders.cashNothingCollected")
                  : ts("seller.orders.cashRiderCollectsShort", {
                      amount: money(order.codAmountPaise),
                    })}
          </dd>
          {order.rejectReason || order.cancelReason ? (
            <>
              <dt className="sr-only">{ts("seller.orders.reason")}</dt>
              <dd className="col-span-2 text-caption text-ink-2">
                {ts("seller.orders.reasonValue", {
                  reason: order.rejectReason ?? order.cancelReason ?? "",
                })}
              </dd>
            </>
          ) : null}
        </dl>

        {primary || negative || order.customerPhone ? (
          <div className="flex flex-wrap items-center gap-2 border-t border-line px-4 py-3 md:col-span-2 md:justify-end xl:col-span-1 xl:flex-nowrap xl:border-t-0 xl:border-l">
            {primary ? (
              <Button
                size="sm"
                // One-thumb use on phones: a 48 px primary action across the card.
                className="h-12 flex-1 text-body sm:h-10 sm:flex-none sm:text-body-sm"
                loading={busy === primary}
                disabled={busy !== null}
                onClick={() => run(primary)}
              >
                {ACTION_LABEL[primary]}
              </Button>
            ) : null}
            {order.customerPhone ? (
              <a
                href={`https://wa.me/${order.customerPhone.replace(/\D/g, "")}?text=${encodeURIComponent(ts("seller.orders.whatsappHello", { name: order.customerName, orderNo: order.subOrderNo }))}`}
                target="_blank"
                rel="noopener noreferrer"
                className={buttonClass({
                  variant: "secondary",
                  size: "sm",
                  className: "h-12 sm:h-10",
                })}
              >
                <WhatsappLogo size={16} aria-hidden /> {ts("seller.orders.chat")}
                <span className="sr-only"> {ts("seller.orders.chatWith", { name: order.customerName })}</span>
              </a>
            ) : null}
            {negative ? (
              <Button
                size="sm"
                variant="ghost"
                className="h-10 text-ink-2 max-sm:h-11 max-sm:w-full"
                disabled={busy !== null}
                onClick={() => {
                  setError(null);
                  setAsking(negative);
                  dialog.current?.showModal();
                }}
              >
                {ACTION_LABEL[negative]}
              </Button>
            ) : null}
            {error && !asking ? (
              <p role="alert" className="w-full text-body-sm text-danger">
                {error}
              </p>
            ) : null}
          </div>
        ) : null}
      </div>

      <CancelRequestPanel order={order} />
      <CourierPanel order={order} />

      <dialog
        ref={dialog}
        // Clear after the exit fade so the box does not collapse while it leaves.
        onClose={() => window.setTimeout(() => setAsking(null), 160)}
        aria-labelledby={`why-${order.id}`}
        data-sheet="bottom"
        className="m-auto w-[min(28rem,calc(100vw-2rem))] rounded-sm bg-surface p-0 shadow-e2 max-sm:mb-0 max-sm:w-full max-sm:max-w-none max-sm:rounded-b-none max-sm:pb-[env(safe-area-inset-bottom)]"
      >
        {asking ? (
          <form
            className="flex flex-col gap-5 p-6"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              const picked = String(f.get("reason") ?? "");
              const reason = (picked === "other" ? String(f.get("other") ?? "") : picked).trim();
              if (reason.length < 3) {
                setError(ts("seller.orders.tellWhy"));
                return;
              }
              void run(asking, reason);
            }}
          >
            <div>
              <h2 id={`why-${order.id}`} className="text-h2 font-semibold text-ink">
                {asking === "reject"
                  ? ts("seller.orders.whyReject")
                  : ts("seller.orders.whyCancel")}
              </h2>
              <p className="mt-1 text-body-sm text-ink-2">
                {ts("seller.orders.customerSeesReason")}{" "}
                {order.paymentMethod === "online"
                  ? ts("seller.orders.refundedInFull")
                  : ts("seller.orders.nothingCharged")}
              </p>
            </div>
            <fieldset className="flex flex-col gap-1">
              <legend className="sr-only">{ts("seller.orders.reason")}</legend>
              {[...REASONS[asking], "other"].map((r, i) => (
                <label
                  key={r}
                  className="flex min-h-11 cursor-pointer items-center gap-3 rounded-sm px-2 text-body-sm text-ink hover:bg-sunken"
                >
                  <input
                    type="radio"
                    name="reason"
                    value={r}
                    defaultChecked={i === 0}
                    className="size-4 accent-navy"
                  />
                  {r === "other" ? ts("seller.orders.somethingElse") : r}
                </label>
              ))}
            </fieldset>
            <Field
              id={`other-${order.id}`}
              label={ts("seller.orders.otherLabel")}
              hint={ts("seller.orders.otherHint")}
            >
              <input id={`other-${order.id}`} name="other" maxLength={200} className={inputClass} />
            </Field>
            {error ? (
              <p
                role="alert"
                className="rounded-sm bg-danger-subtle px-3 py-2.5 text-body-sm text-danger"
              >
                {error}
              </p>
            ) : null}
            <div className="flex justify-end gap-2">
              <Button
                variant="ghost"
                onClick={() => dialog.current?.close()}
                disabled={busy !== null}
              >
                {ts("seller.orders.keepOrder")}
              </Button>
              <Button type="submit" variant="danger" loading={busy === asking}>
                {asking === "reject" ? ts("seller.orders.rejectOrder") : ts("seller.orders.action.cancel")}
              </Button>
            </div>
          </form>
        ) : null}
      </dialog>
    </article>
  );
}
