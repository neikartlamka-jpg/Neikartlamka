"use client";

import { useState } from "react";
import { CreditCard } from "@phosphor-icons/react";
import { Button } from "@toumun/ui-web";
import { useT } from "@toumun/i18n/react";
import { clientApi, errorMessageFor } from "@/lib/client-api";

/**
 * Cash-on-delivery order, not yet paid: pay online instead through the payment provider's hosted page.
 * Only rendered when the API says a provider is set up (OrderView.payOnlineInstead); otherwise the
 * order stays cash on delivery and nothing is shown.
 */
export function PayOnlineInstead({
  orderId,
  amountLabel,
  savesCodFee,
}: {
  orderId: string;
  amountLabel: string;
  savesCodFee: boolean;
}) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function go() {
    setBusy(true);
    setError(null);
    try {
      const { url } = await clientApi.orders.payOnlineLink({ id: orderId });
      window.location.assign(url);
    } catch (e) {
      setError(errorMessageFor(t)(e, t("web.pay.pageError")));
      setBusy(false);
    }
  }

  return (
    <div className="mt-3 border-t border-line pt-3">
      <p className="text-body-sm text-ink-2">
        {t("web.pay.instead", { amount: amountLabel })}
        {savesCodFee ? ` ${t("web.pay.insteadSavesFee")}` : ""}
      </p>
      <Button variant="secondary" size="md" full className="mt-2" loading={busy} onClick={go}>
        <CreditCard size={18} aria-hidden /> {t("web.pay.insteadButton")}
      </Button>
      {error ? (
        <p role="alert" className="mt-2 text-caption text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
