"use client";

import { useRef, useState, type ReactNode } from "react";
import { ShieldCheck, X } from "@phosphor-icons/react";
import type { PaymentHandoff } from "@toumun/contracts";
import { Button } from "@toumun/ui-web";
import { formatINR } from "@toumun/utils/money";
import { useT } from "@toumun/i18n/react";
import { clientApi, errorMessageFor } from "@/lib/client-api";

type Handoff = PaymentHandoff;
export type PayResult =
  { status: "paid" } | { status: "dismissed" } | { status: "failed"; message: string };

interface CashfreeCheckoutResult {
  error?: { message?: string; code?: string };
  redirect?: boolean;
  paymentDetails?: { paymentMessage?: string };
}
interface CashfreeInstance {
  checkout: (opts: {
    paymentSessionId: string;
    redirectTarget?: "_self" | "_blank" | "_top" | "_modal" | HTMLElement;
  }) => Promise<CashfreeCheckoutResult>;
}
declare global {
  interface Window {
    Cashfree?: (opts: { mode: "sandbox" | "production" }) => CashfreeInstance;
  }
}

/** Cashfree's JS SDK (v3), loaded on first use. The CSP allows sdk.cashfree.com (packages/utils/src/csp.ts). */
let scriptPromise: Promise<void> | null = null;
function loadCashfree(failed: string): Promise<void> {
  if (window.Cashfree) return Promise.resolve();
  scriptPromise ??= new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://sdk.cashfree.com/js/v3/cashfree.js";
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => {
      scriptPromise = null;
      reject(new Error(failed));
    };
    document.head.appendChild(s);
  });
  return scriptPromise;
}

/**
 * Opens the payment window for an order. Cashfree Checkout (popup) when keys are set;
 * otherwise a clearly labelled test window, so the whole flow works locally.
 */
export function usePayment() {
  const t = useT();
  const errorMessage = errorMessageFor(t);
  const [sim, setSim] = useState<{ handoff: Handoff; orderId: string } | null>(null);
  const [simBusy, setSimBusy] = useState(false);
  const resolver = useRef<((r: PayResult) => void) | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);

  async function pay(handoff: Handoff, orderId: string): Promise<PayResult> {
    if (handoff.provider === "simulator") {
      setSim({ handoff, orderId });
      requestAnimationFrame(() => dialogRef.current?.showModal());
      return new Promise((resolve) => {
        resolver.current = resolve;
      });
    }
    if (!handoff.paymentSessionId || !handoff.mode) {
      return {
        status: "failed",
        message: t("web.pay.unavailable"),
      };
    }
    await loadCashfree(t("web.pay.windowError"));
    const cashfree = window.Cashfree!({ mode: handoff.mode });
    // The popup resolves when it closes, whatever happened inside; the server then asks Cashfree for the truth.
    const result = await cashfree.checkout({
      paymentSessionId: handoff.paymentSessionId,
      redirectTarget: "_modal",
    });
    if (result.redirect) return { status: "dismissed" }; // Cashfree took over the page; the return URL lands on the order.
    try {
      const res = await clientApi.checkout.confirmPayment({
        orderId,
        providerOrderId: handoff.providerOrderId,
      });
      if (res.paid) return { status: "paid" };
    } catch (e) {
      return { status: "failed", message: errorMessage(e) };
    }
    // Not paid (window closed, declined, or a UPI payment still pending: the webhook finishes that one).
    return result.paymentDetails
      ? {
          status: "failed",
          message: t("web.pay.incomplete"),
        }
      : { status: "dismissed" };
  }

  const finishSim = (r: PayResult) => {
    dialogRef.current?.close();
    setSim(null);
    resolver.current?.(r);
    resolver.current = null;
  };

  const dialog: ReactNode = (
    <dialog
      ref={dialogRef}
      aria-labelledby="sim-title"
      onCancel={(e) => {
        e.preventDefault();
        finishSim({ status: "dismissed" });
      }}
      className="m-auto w-[min(26rem,calc(100vw-2rem))] rounded-lg border border-line bg-surface p-0 text-ink backdrop:bg-ink/50"
    >
      {sim ? (
        <div className="p-6">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="text-caption font-medium text-ink-3">{t("web.pay.testTitle")}</p>
              <h2 id="sim-title" className="mt-1 text-h2 font-semibold text-ink tabular-nums">
                {formatINR(sim.handoff.amountPaise)}
              </h2>
            </div>
            <button
              type="button"
              aria-label={t("web.pay.close")}
              onClick={() => finishSim({ status: "dismissed" })}
              className="-mt-2 -mr-2 inline-flex size-11 items-center justify-center rounded-full text-ink-2 hover:bg-sunken"
            >
              <X size={20} aria-hidden />
            </button>
          </div>
          <p className="mt-3 text-body-sm text-ink-2">
            {t("web.pay.testBody")}
          </p>
          <div className="mt-6 flex flex-col gap-3">
            <Button
              size="lg"
              full
              loading={simBusy}
              onClick={async () => {
                setSimBusy(true);
                try {
                  await clientApi.checkout.simulatePayment({
                    orderId: sim.orderId,
                    outcome: "success",
                  });
                  finishSim({ status: "paid" });
                } catch (e) {
                  finishSim({ status: "failed", message: errorMessage(e) });
                } finally {
                  setSimBusy(false);
                }
              }}
            >
              <ShieldCheck size={18} aria-hidden />{" "}
              {t("checkout.payAmount", { amount: formatINR(sim.handoff.amountPaise) })}
            </Button>
            <Button
              variant="secondary"
              size="lg"
              full
              disabled={simBusy}
              onClick={async () => {
                await clientApi.checkout
                  .simulatePayment({ orderId: sim.orderId, outcome: "failure" })
                  .catch(() => null);
                finishSim({
                  status: "failed",
                  message: t("web.pay.declined"),
                });
              }}
            >
              {t("web.pay.decline")}
            </Button>
          </div>
        </div>
      ) : null}
    </dialog>
  );

  return { pay, dialog };
}
