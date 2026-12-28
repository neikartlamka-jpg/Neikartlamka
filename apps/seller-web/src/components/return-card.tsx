"use client";

import { useRef, useState } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { ArrowUUpLeft, Camera, CreditCard, Money } from "@phosphor-icons/react";
import type { ReturnStatus, SellerReturnRow } from "@toumun/contracts";
import { ts } from "@toumun/i18n/seller";
import { Button, Field, inputClass } from "@toumun/ui-web";
import { Chip, type ChipTone } from "@/components/hub";
import { API_URL, clientApi, errorMessage } from "@/lib/client-api";
import { ago, money } from "@/lib/format";

/** Short labels for the shop (the customer sees friendlier ones on their order page). */
const STATUS: Record<ReturnStatus, [string, ChipTone]> = {
  requested: [ts("seller.returns.status.requested"), "navy"],
  approved: [ts("seller.returns.status.approved"), "info"],
  picked: [ts("seller.returns.status.picked"), "warning"],
  received: [ts("seller.returns.status.received"), "success"],
  rejected: [ts("seller.returns.status.rejected"), "danger"],
  refunded: [ts("seller.returns.status.refunded"), "success"],
};

const REJECT_REASONS = [
  ts("seller.returns.reason.used"),
  ts("seller.returns.reason.photosNoProblem"),
  ts("seller.returns.reason.mismatch"),
];

const photoUrl = (id: string) => `${API_URL}/returns/photo/${id}`;

export function ReturnCard({ ret }: { ret: SellerReturnRow }) {
  const router = useRouter();
  const [busy, setBusy] = useState<"approve" | "reject" | "received" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [zoom, setZoom] = useState<string | null>(null);
  const rejectDialog = useRef<HTMLDialogElement>(null);
  const photoDialog = useRef<HTMLDialogElement>(null);
  const [label, tone] = STATUS[ret.status];

  async function act(kind: "approve" | "reject" | "received", note?: string) {
    setBusy(kind);
    setError(null);
    try {
      if (kind === "received") await clientApi.seller.returnReceived({ id: ret.id });
      else await clientApi.seller.returnDecision({ id: ret.id, decision: kind, note });
      rejectDialog.current?.close();
      router.refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <article
      className={
        ret.canDecide
          ? "rounded-sm border border-navy/40 bg-surface shadow-e1"
          : "rounded-sm border border-line bg-surface"
      }
    >
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-line px-4 py-2.5">
        <h3 className="text-body-sm font-semibold text-ink tabular-nums">{ret.subOrderNo}</h3>
        <Chip tone={tone}>{label}</Chip>
        <span className="text-caption text-ink-3" suppressHydrationWarning>
          <span className="sr-only">{ts("seller.returns.asked")} </span>
          {ago(ret.requestedAt)}
        </span>
        <span className="ml-auto text-caption text-ink-2">
          {ret.customerName}, {ret.locality}
        </span>
      </header>

      <div className="grid gap-4 px-4 py-3 md:grid-cols-[minmax(0,1fr)_15rem]">
        <div className="flex min-w-0 flex-col gap-3">
          <ul className="flex flex-col gap-2">
            {ret.items.map((it, i) => (
              <li key={`${it.title}-${i}`} className="flex items-center gap-3">
                <span className="relative size-10 shrink-0 overflow-hidden rounded-xs border border-line bg-sunken">
                  {it.imageKey ? (
                    <Image src={it.imageKey} alt="" fill sizes="40px" className="object-cover" />
                  ) : null}
                </span>
                <span className="min-w-0 flex-1 truncate text-body-sm text-ink">
                  {it.title}
                  {it.variantLabel ? <span className="text-ink-3">, {it.variantLabel}</span> : null}
                </span>
                <span className="shrink-0 text-body-sm font-semibold text-ink tabular-nums">
                  <span className="sr-only">{ts("seller.orders.quantity")} </span>× {it.qty}
                </span>
              </li>
            ))}
          </ul>

          <div className="rounded-sm bg-sunken px-3 py-2.5 text-body-sm">
            <p className="font-medium text-ink">
              <ArrowUUpLeft size={14} aria-hidden className="mr-1 inline" />
              {ret.reasonLabel}
            </p>
            {ret.note ? <p className="mt-1 text-ink-2">“{ret.note}”</p> : null}
            {ret.decisionNote ? (
              <p className="mt-1 text-caption text-ink-2">
                {ts("seller.returns.yourReply", { note: ret.decisionNote })}
              </p>
            ) : null}
          </div>

          {ret.photoIds.length ? (
            <ul className="flex flex-wrap gap-2" aria-label={ts("seller.returns.photosLabel")}>
              {ret.photoIds.map((id, i) => (
                <li key={id}>
                  <button
                    type="button"
                    onClick={() => {
                      setZoom(id);
                      photoDialog.current?.showModal();
                    }}
                    className="block size-20 overflow-hidden rounded-xs border border-line bg-sunken hover:border-ink focus-visible:outline-2 focus-visible:outline-navy"
                  >
                    {/* Private photo streamed by the API with the session cookie; next/image can't proxy it. */}
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={photoUrl(id)}
                      alt={ts("seller.returns.photoAlt", {
                        index: i + 1,
                        total: ret.photoIds.length,
                      })}
                      className="size-full object-cover"
                    />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="inline-flex items-center gap-1.5 text-caption text-ink-3">
              <Camera size={14} aria-hidden /> {ts("seller.returns.noPhotos")}
            </p>
          )}
        </div>

        <div className="flex flex-col gap-2 border-t border-line pt-3 text-body-sm md:border-t-0 md:border-l md:pt-0 md:pl-4">
          <p className="font-semibold text-ink tabular-nums">{money(ret.totalPaise)}</p>
          <p className="inline-flex items-center gap-1.5 text-caption text-ink-2">
            {ret.paymentMethod === "cod" ? (
              <Money size={16} aria-hidden />
            ) : (
              <CreditCard size={16} aria-hidden />
            )}
            {ret.paymentMethod === "cod"
              ? ts("seller.orders.paidInCash")
              : ts("seller.orders.paidOnline")}
          </p>
          <p className="text-caption text-ink-3">
            {ts("seller.returns.wholeOrderNote")}
          </p>
          {ret.canDecide ? (
            <div className="mt-1 flex flex-wrap gap-2">
              <Button
                size="sm"
                className="h-11 flex-1 sm:h-10"
                loading={busy === "approve"}
                disabled={busy !== null}
                onClick={() => act("approve")}
              >
                {ts("seller.returns.approve")}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="h-11 text-ink-2 sm:h-10"
                disabled={busy !== null}
                onClick={() => {
                  setError(null);
                  rejectDialog.current?.showModal();
                }}
              >
                {ts("seller.common.reject")}
              </Button>
            </div>
          ) : null}
          {ret.canMarkReceived ? (
            <Button
              size="sm"
              className="mt-1 h-11 sm:h-10"
              loading={busy === "received"}
              disabled={busy !== null}
              onClick={() => act("received")}
            >
              {ts("seller.returns.markReceived")}
            </Button>
          ) : null}
          {error ? (
            <p role="alert" className="text-body-sm text-danger">
              {error}
            </p>
          ) : null}
        </div>
      </div>

      <dialog
        ref={rejectDialog}
        aria-labelledby={`rej-${ret.id}`}
        data-sheet="bottom"
        className="m-auto w-[min(28rem,calc(100vw-2rem))] rounded-sm bg-surface p-0 shadow-e2 max-sm:mb-0 max-sm:w-full max-sm:max-w-none max-sm:rounded-b-none max-sm:pb-[env(safe-area-inset-bottom)]"
      >
        <form
          className="flex flex-col gap-5 p-6"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const picked = String(f.get("reason") ?? "");
            const note = (picked === "other" ? String(f.get("other") ?? "") : picked).trim();
            if (note.length < 3) {
              setError(ts("seller.orders.tellWhy"));
              return;
            }
            void act("reject", note);
          }}
        >
          <div>
            <h2 id={`rej-${ret.id}`} className="text-h2 font-semibold text-ink">
              {ts("seller.returns.whyReject")}
            </h2>
            <p className="mt-1 text-body-sm text-ink-2">
              {ts("seller.returns.rejectNote")}
            </p>
          </div>
          <fieldset className="flex flex-col gap-1">
            <legend className="sr-only">{ts("seller.orders.reason")}</legend>
            {[...REJECT_REASONS, "other"].map((r, i) => (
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
            id={`rej-other-${ret.id}`}
            label={ts("seller.orders.otherLabel")}
            hint={ts("seller.orders.otherHint")}
          >
            <input id={`rej-other-${ret.id}`} name="other" maxLength={300} className={inputClass} />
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
              onClick={() => rejectDialog.current?.close()}
              disabled={busy !== null}
            >
              {ts("seller.common.goBack")}
            </Button>
            <Button type="submit" variant="danger" loading={busy === "reject"}>
              {ts("seller.returns.reject")}
            </Button>
          </div>
        </form>
      </dialog>

      <dialog
        ref={photoDialog}
        aria-label={ts("seller.returns.photoDialog")}
        onClose={() => setZoom(null)}
        className="m-auto max-h-[90vh] max-w-[min(56rem,calc(100vw-2rem))] rounded-sm bg-surface p-0 shadow-e2"
      >
        {zoom ? (
          <div className="flex flex-col">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={photoUrl(zoom)}
              alt={ts("seller.returns.photoFullAlt")}
              className="max-h-[80vh] w-auto object-contain"
            />
            <div className="flex justify-end p-3">
              <Button variant="secondary" size="sm" onClick={() => photoDialog.current?.close()}>
                {ts("seller.common.close")}
              </Button>
            </div>
          </div>
        ) : null}
      </dialog>
    </article>
  );
}
