import type { ApiClient } from "@toumun/api-client";
import type { PaymentHandoff } from "@toumun/contracts";
import { NativeModules, Platform, TurboModuleRegistry } from "react-native";
import { errorMessage } from "./errors";
import { tNow } from "./i18n";

export type CashfreeResult =
  { status: "paid" } | { status: "dismissed" } | { status: "failed"; message: string };

/** react-native-cashfree-pg-sdk is native code: present in dev/release builds, missing in Expo Go. */
function nativeAvailable(): boolean {
  try {
    return Boolean(TurboModuleRegistry.get("CashfreePgApi") ?? NativeModules.CashfreePgApi);
  } catch {
    return false;
  }
}

type Outcome =
  { kind: "verify" } | { kind: "error"; code: string; message: string } | { kind: "closed" };

/** Native: Cashfree's web checkout inside the SDK (UPI apps, cards, net banking). One callback per payment. */
async function openNative(
  sessionId: string,
  orderId: string,
  mode: "sandbox" | "production",
): Promise<Outcome> {
  const [{ CFPaymentGatewayService }, { CFEnvironment, CFSession }] = await Promise.all([
    import("react-native-cashfree-pg-sdk"),
    import("cashfree-pg-api-contract"),
  ]);
  return new Promise<Outcome>((resolve) => {
    CFPaymentGatewayService.setCallback({
      onVerify() {
        CFPaymentGatewayService.removeCallback();
        resolve({ kind: "verify" });
      },
      onError(error) {
        CFPaymentGatewayService.removeCallback();
        resolve({
          kind: "error",
          code: error.getCode?.() ?? "",
          message: error.getMessage?.() ?? "",
        });
      },
    });
    try {
      CFPaymentGatewayService.doWebPayment(
        new CFSession(
          sessionId,
          orderId,
          mode === "production" ? CFEnvironment.PRODUCTION : CFEnvironment.SANDBOX,
        ),
      );
    } catch (e) {
      CFPaymentGatewayService.removeCallback();
      resolve({ kind: "error", code: "", message: errorMessage(e) });
    }
  });
}

/** Expo web: the same Cashfree JS SDK (v3) the website uses, as a popup. */
async function openOnWeb(sessionId: string, mode: "sandbox" | "production"): Promise<Outcome> {
  type Checkout = {
    checkout(o: {
      paymentSessionId: string;
      redirectTarget: string;
    }): Promise<{ error?: { message?: string }; redirect?: boolean; paymentDetails?: unknown }>;
  };
  const w = globalThis as unknown as {
    Cashfree?: (o: { mode: string }) => Checkout;
    document?: {
      createElement(t: string): Record<string, unknown>;
      head: { appendChild(n: unknown): void };
    };
  };
  if (!w.Cashfree)
    await new Promise<void>((resolve, reject) => {
      const s = w.document!.createElement("script");
      Object.assign(s, {
        src: "https://sdk.cashfree.com/js/v3/cashfree.js",
        async: true,
        onload: () => resolve(),
        onerror: () =>
          reject(
            new Error(tNow()("app.payment.windowFailed")),
          ),
      });
      w.document!.head.appendChild(s);
    });
  const r = await w.Cashfree!({ mode }).checkout({
    paymentSessionId: sessionId,
    redirectTarget: "_modal",
  });
  return r.paymentDetails ? { kind: "verify" } : { kind: "closed" };
}

/**
 * Real Cashfree checkout for the app. Native builds use react-native-cashfree-pg-sdk; Expo web loads the JS SDK.
 * Whatever the window reports, the API then asks Cashfree for the order's status; the webhook is the safety net.
 */
export async function payWithCashfree(
  api: ApiClient,
  handoff: PaymentHandoff,
  orderId: string,
): Promise<CashfreeResult> {
  if (!handoff.paymentSessionId || !handoff.mode)
    return {
      status: "failed",
      message: tNow()("app.payment.notSetUp"),
    };
  let outcome: Outcome;
  try {
    if (Platform.OS === "web") outcome = await openOnWeb(handoff.paymentSessionId, handoff.mode);
    else if (!nativeAvailable())
      return {
        status: "failed",
        message: tNow()("app.payment.buildUnsupported"),
      };
    else
      outcome = await openNative(handoff.paymentSessionId, handoff.providerOrderId, handoff.mode);
  } catch (e) {
    return { status: "failed", message: errorMessage(e) };
  }
  try {
    const res = await api.checkout.confirmPayment({
      orderId,
      providerOrderId: handoff.providerOrderId,
    });
    if (res.paid) return { status: "paid" };
  } catch (e) {
    return { status: "failed", message: errorMessage(e) };
  }
  // Not paid: closed by the customer (or a UPI payment still pending, which the webhook finishes).
  if (outcome.kind === "error" && !/cancel/i.test(`${outcome.code} ${outcome.message}`))
    return {
      status: "failed",
      message:
        outcome.message || tNow()("app.payment.failed"),
    };
  return { status: "dismissed" };
}
