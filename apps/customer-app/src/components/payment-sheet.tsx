import type { PaymentHandoff } from "@toumun/contracts";
import { useAppT as useT } from "@toumun/i18n/app";
import { formatINR } from "@toumun/utils/money";
import { useEffect, useRef, useState } from "react";
import { Button, Sheet, Text } from "@toumun/ui-native";
import { useApi } from "../lib/api";
import { errorMessage } from "../lib/errors";
import { payWithCashfree } from "../lib/cashfree";

export type PayResult =
  { status: "paid" } | { status: "dismissed" } | { status: "failed"; message: string };

/**
 * Online payment. With Cashfree keys on the API the real Cashfree checkout opens (react-native-cashfree-pg-sdk in
 * app builds, Cashfree's JS SDK on Expo web; see lib/cashfree.ts). Without keys this sheet stands in for it and
 * completes the payment through checkout.simulatePayment.
 */
export function PaymentSheet({
  visible,
  handoff,
  orderId,
  onDone,
}: {
  visible: boolean;
  handoff: PaymentHandoff | null;
  orderId: string | null;
  onDone: (r: PayResult) => void;
}) {
  const t = useT();
  const api = useApi();
  const [busy, setBusy] = useState<"success" | "failure" | null>(null);
  const opened = useRef<string | null>(null);
  const live = handoff?.provider === "cashfree";

  useEffect(() => {
    if (!visible || !live || !handoff || !orderId || opened.current === handoff.providerOrderId)
      return;
    opened.current = handoff.providerOrderId;
    void payWithCashfree(api, handoff, orderId).then((r) => {
      opened.current = null;
      onDone(r);
    });
  }, [visible, live, handoff, orderId, api, onDone]);

  async function resolve(outcome: "success" | "failure") {
    if (!orderId) return;
    setBusy(outcome);
    try {
      const r = await api.checkout.simulatePayment({ orderId, outcome });
      if (outcome === "success") onDone(r.paid ? { status: "paid" } : { status: "dismissed" });
      else
        onDone({
          status: "failed",
          message: t("app.payment.declined"),
        });
    } catch (e) {
      onDone({ status: "failed", message: errorMessage(e) });
    } finally {
      setBusy(null);
    }
  }

  if (live) return null;

  return (
    <Sheet
      visible={visible && Boolean(handoff)}
      title={handoff ? formatINR(handoff.amountPaise) : t("app.payment.title")}
      caption={t("app.payment.testCaption")}
      onClose={() => onDone({ status: "dismissed" })}
      footer={
        <>
          <Button
            title={handoff ? t("checkout.payAmount", { amount: formatINR(handoff.amountPaise) }) : t("app.payment.pay")}
            loading={busy === "success"}
            disabled={busy !== null}
            full
            onPress={() => resolve("success")}
          />
          <Button
            title={t("app.payment.decline")}
            variant="secondary"
            loading={busy === "failure"}
            disabled={busy !== null}
            full
            onPress={() => resolve("failure")}
          />
        </>
      }
    >
      <Text variant="bodySm" tone="ink2">
        {t("app.payment.testBody")}
      </Text>
    </Sheet>
  );
}
