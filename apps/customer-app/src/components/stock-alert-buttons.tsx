import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Text, color } from "@toumun/ui-native";
import { router } from "expo-router";
import { Bell } from "phosphor-react-native/src/icons/Bell";
import { TrendDown } from "phosphor-react-native/src/icons/TrendDown";
import { useState } from "react";
import { View } from "react-native";
import { useApi } from "../lib/api";
import { useAuth } from "../lib/auth-context";
import { errorMessage } from "../lib/errors";
import { useAppT as useT } from "@toumun/i18n/app";

type Kind = "back_in_stock" | "price_drop";

/** "Notify me when it's back" for an out-of-stock option, "Alert me if the price drops" otherwise. Needs an account. */
export function StockAlertButtons({
  productId,
  variantId,
  outOfStock,
  returnTo,
}: {
  productId: string;
  variantId: string;
  outOfStock: boolean;
  returnTo: string;
}) {
  const t = useT();
  const api = useApi();
  const { me } = useAuth();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const key = ["engagement.alertsForProduct", productId];
  const existing = useQuery({
    queryKey: key,
    queryFn: () => api.engagement.alertsForProduct({ productId }),
    enabled: Boolean(me),
  });
  const kind: Kind = outOfStock ? "back_in_stock" : "price_drop";
  const on = existing.data?.find((a) => a.variantId === variantId && a.kind === kind);

  async function toggle() {
    if (!me) {
      router.push({ pathname: "/(auth)/sign-in", params: { next: returnTo } });
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      if (on) {
        await api.engagement.removeAlert({ id: on.id });
        setMsg(t("app.alerts.removed"));
      } else {
        await api.engagement.createAlert({ variantId, kind });
        setMsg(
          kind === "back_in_stock" ? t("app.alerts.backInStockOn") : t("app.alerts.priceDropOn"),
        );
      }
      await qc.invalidateQueries({ queryKey: key });
    } catch (e) {
      setMsg(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const title =
    kind === "back_in_stock"
      ? on
        ? t("app.alerts.backInStockOff")
        : t("app.alerts.notifyBack")
      : on
        ? t("app.alerts.priceDropOff")
        : t("app.alerts.notifyPriceDrop");
  const Icon = kind === "back_in_stock" ? Bell : TrendDown;
  return (
    <View style={{ gap: 4 }}>
      <Button
        title={title}
        variant={outOfStock && !on ? "primary" : "secondary"}
        size="sm"
        loading={busy}
        icon={<Icon size={16} color={outOfStock && !on ? color.white : color.ink} />}
        onPress={toggle}
      />
      {msg ? (
        <Text variant="caption" tone="ink2" accessibilityLiveRegion="polite">
          {msg}
        </Text>
      ) : null}
    </View>
  );
}
