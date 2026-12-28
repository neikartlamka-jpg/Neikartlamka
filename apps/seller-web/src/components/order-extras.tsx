"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Lightning, Package, Tag, WarningCircle } from "@phosphor-icons/react";
import type { SellerOrderRow } from "@toumun/contracts";
import { CONDITION_LABEL } from "@toumun/contracts/constants";
import { ts } from "@toumun/i18n/seller";
import { Button, cn, inputClass } from "@toumun/ui-web";
import { clientApi, errorMessage } from "@/lib/client-api";

/** Stable callback ref: focuses a field once, when it appears (not on every re-render). */
const focusOnMount = (el: HTMLElement | null) => el?.focus();

const time = (iso: string) =>
  new Intl.DateTimeFormat("en-IN", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZone: "Asia/Kolkata",
  })
    .format(new Date(iso))
    .toLowerCase();

/** Re-renders every 20 seconds so countdowns stay current between page refreshes. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 20_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

/** "Second hand · Good" for a used item; nothing for a new one. */
export function SecondHandTag({
  condition,
}: {
  condition: SellerOrderRow["items"][number]["condition"];
}) {
  if (!condition) return null;
  return (
    <span className="inline-flex items-center gap-1 rounded-xs bg-warning-subtle px-1.5 py-0.5 text-caption font-medium text-warning">
      <Tag size={12} aria-hidden />{" "}
      {ts("seller.orders.secondHandCondition", { condition: CONDITION_LABEL[condition] })}
    </span>
  );
}

/** The 1-hour clock (phase1plan.md 9.12): the next deadline for the shop, counted from the server's times. */
export function ExpressClock({ order }: { order: SellerOrderRow }) {
  const now = useNow();
  if (!order.promisedBy) return null;
  const step =
    order.status === "confirmed" && order.acceptBy
      ? {
          by: "seller.orders.express.acceptBy" as const,
          passed: "seller.orders.express.acceptPassed" as const,
          at: order.acceptBy,
        }
      : order.status === "accepted" && order.packBy
        ? {
            by: "seller.orders.express.packBy" as const,
            passed: "seller.orders.express.packPassed" as const,
            at: order.packBy,
          }
        : ["packed", "ready_for_pickup", "out_for_delivery"].includes(order.status)
          ? {
              by: "seller.orders.express.deliverBy" as const,
              passed: "seller.orders.express.deliverPassed" as const,
              at: order.promisedBy,
            }
          : null;
  if (!step) return null;
  const mins = Math.round((new Date(step.at).getTime() - now) / 60_000);
  const late = mins <= 0;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-xs px-1.5 py-0.5 text-caption font-semibold tabular-nums",
        late
          ? "bg-danger-subtle text-danger"
          : mins <= 3
            ? "bg-warning-subtle text-warning"
            : "bg-navy-subtle text-navy",
      )}
    >
      <Lightning size={12} weight="fill" aria-hidden />
      <span suppressHydrationWarning>
        {late
          ? ts(step.passed, { time: time(step.at) })
          : ts(step.by, { time: time(step.at), minutes: mins })}
      </span>
    </span>
  );
}

/** The customer's request to cancel after packing; the shop approves or rejects it. */
export function CancelRequestPanel({ order }: { order: SellerOrderRow }) {
  const router = useRouter();
  const [busy, setBusy] = useState<"approve" | "reject" | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const req = order.cancelRequest;
  if (!req) return null;

  if (req.status !== "pending") {
    return (
      <p className="border-t border-line px-4 py-2.5 text-caption text-ink-2">
        {req.reason
          ? ts("seller.orders.cancelReq.askedWithReason", { reason: req.reason })
          : ts("seller.orders.cancelReq.asked")}{" "}
        {req.status === "approved"
          ? ts("seller.orders.cancelReq.approvedDone")
          : ts("seller.orders.cancelReq.kept")}
      </p>
    );
  }

  async function decide(decision: "approve" | "reject") {
    if (decision === "reject" && note.trim().length < 3) {
      setError(ts("seller.orders.tellWhy"));
      return;
    }
    setBusy(decision);
    setError(null);
    try {
      await clientApi.seller.cancelRequestDecision({
        id: order.id,
        decision,
        note: decision === "reject" ? note.trim() : undefined,
      });
      router.refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <section
      aria-label={ts("seller.orders.cancelReq.regionLabel", { orderNo: order.subOrderNo })}
      className="flex flex-col gap-2 border-t border-warning/40 bg-warning-subtle px-4 py-3"
    >
      <p className="inline-flex items-start gap-2 text-body-sm text-ink">
        <WarningCircle
          size={18}
          weight="fill"
          aria-hidden
          className="mt-0.5 shrink-0 text-warning"
        />
        <span>
          <strong className="font-semibold">{ts("seller.orders.cancelReq.customerAsked")}</strong>{" "}
          {req.reason ? `${ts("seller.orders.cancelReq.reasonQuoted", { reason: req.reason })} ` : ""}
          {order.paymentMethod === "online"
            ? ts("seller.orders.cancelReq.approveNoteRefund")
            : ts("seller.orders.cancelReq.approveNote")}
        </span>
      </p>
      {rejecting ? (
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void decide("reject");
          }}
        >
          <label htmlFor={`keep-${order.id}`} className="sr-only">
            {ts("seller.orders.cancelReq.whyKeepLabel")}
          </label>
          <input
            id={`keep-${order.id}`}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={200}
            placeholder={ts("seller.orders.cancelReq.whyKeepPlaceholder")}
            ref={focusOnMount}
            className={cn(inputClass, "h-11 min-w-0 flex-1 basis-56 bg-surface")}
          />
          <Button
            type="submit"
            size="sm"
            className="h-11"
            loading={busy === "reject"}
            disabled={busy !== null}
          >
            {ts("seller.orders.cancelReq.sendAndKeep")}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="h-11"
            disabled={busy !== null}
            onClick={() => setRejecting(false)}
          >
            {ts("seller.common.back")}
          </Button>
        </form>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="danger"
            className="h-11"
            loading={busy === "approve"}
            disabled={busy !== null}
            onClick={() => decide("approve")}
          >
            {ts("seller.orders.cancelReq.approve")}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            className="h-11"
            disabled={busy !== null}
            onClick={() => setRejecting(true)}
          >
            {ts("seller.orders.keepOrder")}
          </Button>
        </div>
      )}
      {error ? (
        <p role="alert" className="text-body-sm text-danger">
          {error}
        </p>
      ) : null}
    </section>
  );
}

/** Courier company and tracking number, for parcels the shop sends by courier. */
export function CourierPanel({ order }: { order: SellerOrderRow }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!order.courier && !order.canSetCourier) return null;

  async function save(form: HTMLFormElement) {
    const f = new FormData(form);
    setBusy(true);
    setError(null);
    try {
      await clientApi.seller.setCourier({
        id: order.id,
        courierName: String(f.get("courierName") ?? "").trim(),
        trackingNo: String(f.get("trackingNo") ?? "").trim(),
      });
      setOpen(false);
      router.refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-2 border-t border-line px-4 py-2.5">
      <div className="flex flex-wrap items-center gap-2 text-caption text-ink-2">
        <Package size={14} aria-hidden />
        {order.courier ? (
          <span>
            {ts("seller.orders.courier.sentBy")}{" "}
            <strong className="font-semibold text-ink">{order.courier.name}</strong>,{" "}
            {ts("seller.orders.courier.trackingNo")}{" "}
            <span className="font-mono text-ink">{order.courier.trackingNo}</span>
          </span>
        ) : (
          <span>{ts("seller.orders.courier.ask")}</span>
        )}
        {order.canSetCourier && !open ? (
          <button
            type="button"
            onClick={() => setOpen(true)}
            // A 44 px tap area around a small text link, without making the row taller.
            className="-mx-1.5 -my-3 rounded-xs px-1.5 py-3 font-medium text-navy underline-offset-2 hover:underline"
          >
            {order.courier ? ts("seller.common.change") : ts("seller.orders.courier.add")}
          </button>
        ) : null}
      </div>
      {open ? (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void save(e.currentTarget);
          }}
        >
          <label className="flex min-w-40 flex-1 flex-col gap-1 text-caption text-ink-2">
            {ts("seller.orders.courier.company")}
            <input
              name="courierName"
              required
              minLength={2}
              maxLength={60}
              defaultValue={order.courier?.name ?? ""}
              placeholder={ts("seller.orders.courier.companyPlaceholder")}
              ref={focusOnMount}
              className={cn(inputClass, "h-10")}
            />
          </label>
          <label className="flex min-w-40 flex-1 flex-col gap-1 text-caption text-ink-2">
            {ts("seller.orders.courier.tracking")}
            <input
              name="trackingNo"
              required
              minLength={4}
              maxLength={40}
              pattern="[A-Za-z0-9-]+"
              title={ts("seller.orders.courier.trackingTitle")}
              defaultValue={order.courier?.trackingNo ?? ""}
              className={cn(inputClass, "font-mono h-10")}
            />
          </label>
          <Button type="submit" size="sm" className="h-10" loading={busy}>
            {ts("seller.common.save")}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="h-10"
            disabled={busy}
            onClick={() => setOpen(false)}
          >
            {ts("seller.common.close")}
          </Button>
          {error ? (
            <p role="alert" className="w-full text-body-sm text-danger">
              {error}
            </p>
          ) : null}
        </form>
      ) : null}
    </div>
  );
}
