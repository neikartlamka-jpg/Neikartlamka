"use client";

import { usePathname, useRouter } from "next/navigation";
import { useSignedIn } from "@/components/session-hint";
import { useEffect, useState } from "react";
import { Bell, BellRinging, TrendDown } from "@/components/icons";
import { cn } from "@toumun/ui-web";
import { clientApi, errorMessage } from "@/lib/client-api";
import { isUnauthorized } from "@/lib/history";
import { useT } from "@toumun/i18n/react";

type Kind = "back_in_stock" | "price_drop";
type Existing = { id: string; variantId: string; kind: Kind };

/**
 * "Tell me when it's back" on an out-of-stock option and "Tell me if the price drops" otherwise.
 * Needs an account (alerts are sent by SMS / email); guests are sent to sign in and back.
 */
export function StockAlertButtons({
  productId,
  variantId,
  outOfStock,
}: {
  productId: string;
  variantId: string;
  outOfStock: boolean;
}) {
  const t = useT();
  const router = useRouter();
  const path = usePathname();
  const [existing, setExisting] = useState<Existing[]>([]);
  const [busy, setBusy] = useState<Kind | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const signedIn = useSignedIn();

  useEffect(() => {
    if (!signedIn) return;
    let live = true;
    clientApi.engagement
      .alertsForProduct({ productId })
      .then((r) => live && setExisting(r))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [productId, signedIn]);

  const kind: Kind = outOfStock ? "back_in_stock" : "price_drop";
  const on = existing.find((a) => a.variantId === variantId && a.kind === kind);

  const toggle = async () => {
    setBusy(kind);
    setMsg(null);
    try {
      if (on) {
        await clientApi.engagement.removeAlert({ id: on.id });
        setExisting((xs) => xs.filter((x) => x.id !== on.id));
        setMsg(t("web.alerts.removed"));
      } else {
        const { id } = await clientApi.engagement.createAlert({ variantId, kind });
        setExisting((xs) => [...xs, { id, variantId, kind }]);
        setMsg(
          kind === "back_in_stock"
            ? t("web.alerts.backInStockSet")
            : t("web.alerts.priceDropSet"),
        );
      }
    } catch (e) {
      if (isUnauthorized(e)) router.push(`/account?next=${encodeURIComponent(path)}`);
      else setMsg(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="flex flex-col gap-1">
      <button
        type="button"
        onClick={toggle}
        disabled={busy !== null}
        aria-pressed={Boolean(on)}
        className={cn(
          "inline-flex min-h-11 items-center gap-2 rounded-sm px-1 text-left text-body-sm font-medium transition-colors disabled:opacity-60",
          outOfStock && !on
            ? "justify-center border border-navy bg-navy-subtle px-4 text-navy hover:bg-navy hover:text-white"
            : "text-navy hover:underline",
        )}
      >
        {on ? (
          <BellRinging size={18} weight="fill" aria-hidden />
        ) : kind === "back_in_stock" ? (
          <Bell size={18} aria-hidden />
        ) : (
          <TrendDown size={18} aria-hidden />
        )}
        {kind === "back_in_stock"
          ? on
            ? t("web.alerts.backInStockOn")
            : t("web.alerts.backInStockOff")
          : on
            ? t("web.alerts.priceDropOn")
            : t("web.alerts.priceDropOff")}
      </button>
      <p aria-live="polite" className="text-caption text-ink-2 empty:hidden">
        {msg}
      </p>
    </div>
  );
}
