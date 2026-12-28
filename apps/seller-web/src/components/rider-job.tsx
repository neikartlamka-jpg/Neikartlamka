"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowUUpLeft, Lightning, MapPin, Phone, Storefront, User } from "@phosphor-icons/react";
import type { RiderJob } from "@toumun/contracts";
import { MAX_DELIVERY_ATTEMPTS } from "@toumun/contracts/constants";
import { Badge, Button, Field, inputClass } from "@toumun/ui-web";
import { ts } from "@toumun/i18n/seller";
import { clientApi, errorMessage } from "@/lib/client-api";
import { money } from "@/lib/format";

const mapsUrl = (p: { lat: number; lng: number }) =>
  `https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lng}`;
const FAIL_REASONS = [
  ts("seller.rider.failReason.notAnswering"),
  ts("seller.rider.failReason.notHome"),
  ts("seller.rider.failReason.wrongAddress"),
  ts("seller.rider.failReason.refused"),
];

const clock = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

/**
 * The 1-hour promise, counted down on the phone itself (every 15 s) from the server's deadline,
 * so "min left" never sits stale between page refreshes.
 */
function TimeLeft({ promisedBy }: { promisedBy: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(t);
  }, []);
  const mins = Math.ceil((new Date(promisedBy).getTime() - now) / 60_000);
  const late = mins < 0;
  return (
    <p
      className={`flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded-sm px-3 py-2 text-body-sm font-medium ${
        late
          ? "bg-danger-subtle text-danger"
          : mins <= 15
            ? "bg-warning-subtle text-ink"
            : "bg-navy-subtle text-ink"
      }`}
    >
      <Lightning size={16} weight="fill" aria-hidden className="shrink-0" />
      <span>
        {ts("seller.rider.deliverBy", { time: clock.format(new Date(promisedBy)).toLowerCase() })}
      </span>
      <span className="ml-auto tabular-nums" suppressHydrationWarning>
        {late
          ? ts("seller.rider.minLate", { minutes: -mins })
          : mins === 0
            ? ts("seller.rider.dueNow")
            : ts("seller.rider.minLeft", { minutes: mins })}
      </span>
    </p>
  );
}

function Stop({
  label,
  icon,
  stop,
}: {
  label: string;
  icon: React.ReactNode;
  stop: RiderJob["pickup"];
}) {
  // A job nobody has taken shows only the customer's locality: name, phone and address come once it's yours.
  if (!stop.phone)
    return (
      <div className="flex gap-3">
        <span className="mt-0.5 text-ink-2">{icon}</span>
        <div className="min-w-0 flex-1">
          <p className="text-caption text-ink-3">{label}</p>
          <p className="text-body font-semibold text-ink">{stop.address}</p>
          <p className="text-body-sm text-ink-2">{ts("seller.rider.detailsAfterTaking")}</p>
        </div>
      </div>
    );
  return (
    <div className="flex gap-3">
      <span className="mt-0.5 text-ink-2">{icon}</span>
      <div className="min-w-0 flex-1">
        <p className="text-caption text-ink-3">{label}</p>
        <p className="text-body font-semibold text-ink">{stop.name}</p>
        <p className="text-body-sm text-ink-2">{stop.address}</p>
        <div className="mt-2 flex flex-wrap gap-2">
          <a
            href={`tel:${stop.phone}`}
            className="inline-flex h-10 items-center gap-1.5 rounded-sm border border-control px-3 text-body-sm font-medium text-ink hover:border-ink"
          >
            <Phone size={16} aria-hidden /> {ts("seller.rider.call")}<span className="sr-only"> {stop.name}</span>
          </a>
          <a
            href={mapsUrl(stop.point)}
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-10 items-center gap-1.5 rounded-sm border border-control px-3 text-body-sm font-medium text-ink hover:border-ink"
          >
            <MapPin size={16} aria-hidden /> {ts("seller.rider.openInMaps")}
            <span className="sr-only"> {ts("seller.common.opensNewTab")}</span>
          </a>
        </div>
      </div>
    </div>
  );
}

export function RiderJobCard({ job, mine }: { job: RiderJob; mine: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const failDialog = useRef<HTMLDialogElement>(null);
  const out = job.status === "out_for_delivery";
  const cod = job.codAmountPaise > 0;
  const failed = job.kind === "delivery" && job.status === "delivery_failed";
  const canRetry = failed && job.attempts < MAX_DELIVERY_ATTEMPTS;
  // Offered from the moment the shop accepts (phase1plan.md 9.12): take it now, pick it up once it's packed.
  const packing = job.kind === "delivery" && (job.status === "accepted" || job.status === "packed");
  const ready = job.kind === "delivery" && job.status === "ready_for_pickup";
  const id = { sellerOrderId: job.sellerOrderId };
  // "Collect {amount} in cash": the amount is shown bold, so split the message around its placeholder.
  const [collectBefore = "", collectAfter = ""] = ts("seller.rider.collectInCash").split("{amount}");
  const badge: [string, "warning" | "navy" | "danger" | "info"] =
    job.kind === "return"
      ? [
          mine ? ts("seller.rider.badge.returnWithYou") : ts("seller.rider.badge.returnToCollect"),
          "info",
        ]
      : job.kind === "rto"
        ? [ts("seller.rider.badge.goingBackToShop"), "warning"]
        : failed
          ? [ts("seller.rider.badge.deliveryMissed"), "danger"]
          : out
            ? [ts("seller.rider.badge.onTheWay"), "warning"]
            : packing
              ? [
                  job.status === "packed"
                    ? ts("seller.rider.badge.packed")
                    : ts("seller.rider.badge.shopIsPacking"),
                  "info",
                ]
              : [ts("seller.rider.badge.readyForPickup"), "navy"];

  async function act(kind: string, fn: () => Promise<unknown>) {
    setBusy(kind);
    setError(null);
    try {
      await fn();
      failDialog.current?.close();
      router.refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <article className="rounded-sm border border-line bg-surface">
      <header className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
        <h3 className="text-body font-semibold text-ink tabular-nums">{job.subOrderNo}</h3>
        <Badge tone={badge[1]}>{badge[0]}</Badge>
        <span className="ml-auto text-caption text-ink-3">
          {job.distanceText
            ? ts("seller.rider.itemCountDistance", {
                count: job.itemCount,
                distance: job.distanceText,
              })
            : ts("seller.rider.itemCount", { count: job.itemCount })}
        </span>
      </header>
      <div className="flex flex-col gap-4 px-4 py-4">
        {job.promisedBy && job.minutesLeft !== null ? (
          <TimeLeft promisedBy={job.promisedBy} />
        ) : null}
        {mine && packing ? (
          <p className="rounded-sm bg-navy-subtle px-3 py-2 text-body-sm text-ink">
            {ts("seller.rider.shopPackingThisOrder")}{" "}
            {job.promisedBy
              ? ts("seller.rider.beAtCounterBy", {
                  time: clock
                    .format(new Date(new Date(job.promisedBy).getTime() - 30 * 60_000))
                    .toLowerCase(),
                })
              : ts("seller.rider.headToShop")}
          </p>
        ) : null}
        {job.kind === "delivery" ? (
          <>
            <Stop
              label={ts("seller.rider.pickUpFrom")}
              icon={<Storefront size={20} aria-hidden />}
              stop={job.pickup}
            />
            <Stop label={ts("seller.rider.deliverTo")} icon={<MapPin size={20} aria-hidden />} stop={job.drop} />
          </>
        ) : job.kind === "return" ? (
          <>
            <Stop
              label={ts("seller.rider.collectReturnFrom")}
              icon={<User size={20} aria-hidden />}
              stop={job.pickup}
            />
            <Stop
              label={ts("seller.rider.takeItToShop")}
              icon={<Storefront size={20} aria-hidden />}
              stop={job.drop}
            />
          </>
        ) : (
          <Stop
            label={ts("seller.rider.takeParcelBackTo")}
            icon={<Storefront size={20} aria-hidden />}
            stop={job.drop}
          />
        )}
        <p className="rounded-sm bg-sunken px-3 py-2 text-body-sm text-ink">
          {job.kind === "return" ? (
            <>
              <ArrowUUpLeft size={14} aria-hidden className="mr-1 inline" />
              {ts("seller.rider.returnNote")}
            </>
          ) : job.kind === "rto" ? (
            ts("seller.rider.rtoNote")
          ) : failed ? (
            ts("seller.rider.attemptMissed", { attempt: job.attempts, max: MAX_DELIVERY_ATTEMPTS })
          ) : cod ? (
            <>
              {collectBefore}
              <strong className="tabular-nums">{money(job.codAmountPaise)}</strong>
              {collectAfter}
            </>
          ) : (
            ts("seller.rider.alreadyPaid")
          )}
        </p>
      </div>
      <footer className="border-t border-line px-4 py-3">
        {!mine && job.kind === "return" ? (
          <Button
            full
            size="lg"
            loading={busy === "returnPickup"}
            onClick={() => act("returnPickup", () => clientApi.rider.returnPickup(id))}
          >
            {ts("seller.rider.collectedTheReturnWeb")}
          </Button>
        ) : !mine && packing ? (
          <Button
            full
            size="lg"
            loading={busy === "claim"}
            onClick={() => act("claim", () => clientApi.rider.claim(id))}
          >
            {ts("seller.rider.takeJob")}
          </Button>
        ) : mine && packing ? (
          <p className="text-center text-body-sm text-ink-3">
            {ts("seller.rider.pickUpOnceReady")}
          </p>
        ) : !mine || ready ? (
          <Button
            full
            size="lg"
            loading={busy === "pickup"}
            onClick={() =>
              act("pickup", () => clientApi.rider.pickup({ sellerOrderId: job.sellerOrderId }))
            }
          >
            {ts("seller.rider.pickedItUp")}
          </Button>
        ) : job.kind === "return" ? (
          <Button
            full
            size="lg"
            loading={busy === "returnDropped"}
            onClick={() => act("returnDropped", () => clientApi.rider.returnDropped(id))}
          >
            {ts("seller.rider.handedToShop")}
          </Button>
        ) : job.kind === "rto" ? (
          <Button
            full
            size="lg"
            loading={busy === "finishRto"}
            onClick={() => act("finishRto", () => clientApi.rider.finishRto(id))}
          >
            {ts("seller.rider.handedBackToShop")}
          </Button>
        ) : failed ? (
          <div className="flex flex-wrap gap-2">
            {canRetry ? (
              <Button
                size="lg"
                className="flex-1"
                loading={busy === "reattempt"}
                disabled={busy !== null}
                onClick={() => act("reattempt", () => clientApi.rider.reattempt(id))}
              >
                {ts("seller.common.tryAgain")}
              </Button>
            ) : null}
            <Button
              size="lg"
              variant={canRetry ? "secondary" : "primary"}
              className="flex-1"
              loading={busy === "startRto"}
              disabled={busy !== null}
              onClick={() => act("startRto", () => clientApi.rider.startRto(id))}
            >
              {ts("seller.rider.takeBackToShop")}
            </Button>
          </div>
        ) : (
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              const otp = String(f.get("otp") ?? "").replace(/\D/g, "");
              if (otp.length !== 4)
                return setError(ts("seller.rider.otpRequired"));
              if (cod && !f.get("cash"))
                return setError(ts("seller.rider.collectAndTick", { amount: money(job.codAmountPaise) }));
              void act("deliver", () =>
                clientApi.rider.deliver({
                  sellerOrderId: job.sellerOrderId,
                  otp,
                  cashCollected: cod,
                }),
              );
            }}
            noValidate
          >
            <Field id={`otp-${job.sellerOrderId}`} label={ts("seller.rider.deliveryCode")}>
              <input
                id={`otp-${job.sellerOrderId}`}
                name="otp"
                inputMode="numeric"
                autoComplete="off"
                maxLength={4}
                pattern="[0-9]{4}"
                className={`${inputClass} h-13 text-center text-h2 tracking-[0.4em] tabular-nums`}
              />
            </Field>
            {cod ? (
              <label className="flex min-h-11 items-center gap-3 text-body-sm text-ink">
                <input type="checkbox" name="cash" className="size-5 accent-navy" />
                {ts("seller.rider.haveCollectedInCash", { amount: money(job.codAmountPaise) })}
              </label>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <Button type="submit" size="lg" className="flex-1" loading={busy === "deliver"}>
                {ts("seller.rider.markAsDelivered")}
              </Button>
              <Button variant="ghost" size="lg" onClick={() => failDialog.current?.showModal()}>
                {ts("seller.rider.couldntDeliver")}
              </Button>
            </div>
          </form>
        )}
        {error ? (
          <p role="alert" className="mt-2 text-body-sm text-danger">
            {error}
          </p>
        ) : null}
      </footer>
      <dialog
        ref={failDialog}
        aria-labelledby={`fail-${job.sellerOrderId}`}
        data-sheet="bottom"
        className="m-auto w-[min(28rem,calc(100vw-2rem))] rounded-sm bg-surface p-0 shadow-e2 max-sm:mb-0 max-sm:w-full max-sm:max-w-none max-sm:rounded-b-none max-sm:pb-[env(safe-area-inset-bottom)]"
      >
        <form
          className="flex flex-col gap-4 p-6"
          onSubmit={(e) => {
            e.preventDefault();
            const reason = String(new FormData(e.currentTarget).get("reason") ?? "");
            void act("fail", () =>
              clientApi.rider.fail({ sellerOrderId: job.sellerOrderId, reason }),
            );
          }}
        >
          <h2 id={`fail-${job.sellerOrderId}`} className="text-h2 font-semibold text-ink">
            {ts("seller.rider.whyCouldntDeliver")}
          </h2>
          <fieldset className="flex flex-col gap-1">
            <legend className="sr-only">{ts("seller.rider.reason")}</legend>
            {FAIL_REASONS.map((r, i) => (
              <label
                key={r}
                className="flex min-h-11 items-center gap-3 rounded-sm px-2 text-body-sm text-ink hover:bg-sunken"
              >
                <input
                  type="radio"
                  name="reason"
                  value={r}
                  defaultChecked={i === 0}
                  className="size-4 accent-navy"
                />
                {r}
              </label>
            ))}
          </fieldset>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => failDialog.current?.close()}>
              {ts("seller.common.goBack")}
            </Button>
            <Button type="submit" variant="danger" loading={busy === "fail"}>
              {ts("seller.rider.reportIt")}
            </Button>
          </div>
        </form>
      </dialog>
    </article>
  );
}
