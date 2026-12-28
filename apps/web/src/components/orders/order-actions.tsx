"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { PaymentHandoff } from "@toumun/contracts";
import { Button, Field, inputClass } from "@toumun/ui-web";
import type { MessageKey } from "@toumun/i18n";
import { useT } from "@toumun/i18n/react";
import { clientApi, errorMessageFor } from "@/lib/client-api";
import { usePayment } from "../checkout/use-payment";

/** Re-reads the order every 20 s while a shop order is still moving. Pauses when the tab is hidden. */
export function LiveRefresh({ active }: { active: boolean }) {
  const router = useRouter();
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, 20_000);
    return () => clearInterval(id);
  }, [active, router]);
  return null;
}

export function PayNow({
  handoff,
  orderId,
  label,
}: {
  handoff: PaymentHandoff;
  orderId: string;
  label: string;
}) {
  const t = useT();
  const router = useRouter();
  const { pay, dialog } = usePayment();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div>
      {dialog}
      <Button
        loading={busy}
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            const r = await pay(handoff, orderId);
            if (r.status === "failed") setError(r.message);
            if (r.status === "paid") router.replace(`/orders/${orderId}?placed=1`);
            router.refresh();
          } catch (e) {
            setError(errorMessageFor(t)(e));
          } finally {
            setBusy(false);
          }
        }}
      >
        {label}
      </Button>
      {error ? (
        <p role="alert" className="mt-2 text-body-sm text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** The English reason goes to the shop (sellers read English); the shopper sees it in their language. */
const REASONS: { value: string; label: MessageKey }[] = [
  { value: "Ordered by mistake", label: "web.order.cancel.reasonMistake" },
  { value: "Found it cheaper elsewhere", label: "web.order.cancel.reasonCheaper" },
  { value: "Delivery is taking too long", label: "web.order.cancel.reasonSlow" },
  { value: "Want to change items or address", label: "web.order.cancel.reasonChange" },
  { value: "Other", label: "web.order.cancel.reasonOther" },
];

/**
 * Cancel straight away (before packing), or, once packed, ask the shop to cancel (`mode="request"`):
 * the shop or NEIKart decides and the customer sees the answer on this page.
 */
export function CancelOrder({
  sellerOrderId,
  storeName,
  mode = "cancel",
}: {
  sellerOrderId: string;
  storeName: string;
  mode?: "cancel" | "request";
}) {
  const asking = mode === "request";
  const t = useT();
  const router = useRouter();
  const ref = useRef<HTMLDialogElement>(null);
  const [reason, setReason] = useState(REASONS[0]!.value);
  const [other, setOther] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <>
      <Button variant="secondary" size="sm" onClick={() => ref.current?.showModal()}>
        {asking ? t("web.order.cancel.ask") : t("web.order.cancel.button")}
      </Button>
      <dialog
        ref={ref}
        aria-labelledby={`cancel-${sellerOrderId}`}
        className="m-auto w-[min(28rem,calc(100vw-2rem))] rounded-lg border border-line bg-surface p-0 text-ink backdrop:bg-ink/50"
      >
        <form
          method="dialog"
          className="p-6"
          onSubmit={async (e) => {
            e.preventDefault();
            const text = reason === "Other" ? other.trim() : reason;
            if (text.length < 3) {
              setError(t("web.order.cancel.whyRequired"));
              return;
            }
            setBusy(true);
            setError(null);
            try {
              if (asking) await clientApi.orders.requestCancel({ sellerOrderId, reason: text });
              else await clientApi.orders.cancel({ sellerOrderId, reason: text });
              ref.current?.close();
              router.refresh();
            } catch (err) {
              setError(errorMessageFor(t)(err));
            } finally {
              setBusy(false);
            }
          }}
        >
          <h2 id={`cancel-${sellerOrderId}`} className="text-h2 font-semibold text-ink">
            {asking
              ? t("web.order.cancel.askTitle", { shop: storeName })
              : t("web.order.cancel.title", { shop: storeName })}
          </h2>
          <p className="mt-2 text-body-sm text-ink-2">
            {asking ? t("web.order.cancel.askBody") : t("web.order.cancel.body")}
          </p>
          <fieldset className="mt-5">
            <legend className="text-body-sm font-medium text-ink">{t("web.order.cancel.reason")}</legend>
            <div className="mt-2 flex flex-col gap-1">
              {REASONS.map((r) => (
                <label
                  key={r.value}
                  className="flex min-h-11 cursor-pointer items-center gap-3 rounded-sm px-2 text-body-sm text-ink hover:bg-sunken"
                >
                  <input
                    type="radio"
                    name="reason"
                    value={r.value}
                    checked={reason === r.value}
                    onChange={() => setReason(r.value)}
                    className="size-4 accent-navy"
                  />
                  {t(r.label)}
                </label>
              ))}
            </div>
          </fieldset>
          {reason === "Other" ? (
            <Field id={`other-${sellerOrderId}`} label={t("web.order.cancel.tellMore")} className="mt-3">
              <input
                id={`other-${sellerOrderId}`}
                value={other}
                onChange={(e) => setOther(e.target.value)}
                maxLength={200}
                className={inputClass}
              />
            </Field>
          ) : null}
          {error ? (
            <p
              role="alert"
              className="mt-4 rounded-sm bg-danger-subtle px-3 py-2.5 text-body-sm text-danger"
            >
              {error}
            </p>
          ) : null}
          <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
            <Button variant="ghost" onClick={() => ref.current?.close()}>
              {t("web.order.cancel.keep")}
            </Button>
            <Button type="submit" variant="danger" loading={busy}>
              {asking ? t("web.order.cancel.send") : t("web.order.cancel.button")}
            </Button>
          </div>
        </form>
      </dialog>
    </>
  );
}

/** Copies the sign-in-free tracking link, or opens the share sheet on phones that have one. */
export function ShareTrackLink({ path }: { path: string }) {
  const t = useT();
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  return (
    <Button
      variant="secondary"
      size="sm"
      onClick={async () => {
        const url = `${window.location.origin}${path}`;
        try {
          if (typeof navigator.share === "function") {
            await navigator.share({ title: t("web.order.shareTitle"), url });
            return;
          }
          await navigator.clipboard.writeText(url);
          setState("copied");
          setTimeout(() => setState("idle"), 1800);
        } catch (e) {
          if ((e as Error).name !== "AbortError") setState("failed");
        }
      }}
    >
      {state === "copied"
        ? t("web.order.linkCopied")
        : state === "failed"
          ? t("web.order.copyFailed")
          : t("web.order.shareLink")}
      <span className="sr-only" aria-live="polite">
        {state === "copied" ? t("web.order.linkCopiedAnnounce") : ""}
      </span>
    </Button>
  );
}
