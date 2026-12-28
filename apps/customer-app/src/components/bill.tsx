import type { Quote } from "@toumun/contracts";
import { useAppT as useT } from "@toumun/i18n/app";
import { formatINR } from "@toumun/utils/money";
import { View } from "react-native";
import { KeyValue, Notice, Text, color, s } from "@toumun/ui-native";

/** The bill, line by line, exactly as the server priced it. */
export function Bill({ quote, paymentMethod, stale }: { quote: Quote; paymentMethod: "online" | "cod"; stale?: boolean }) {
  const t = useT();
  const offers = quote.offerDiscountPaise;
  const mrpSaving = quote.mrpTotalPaise - quote.subtotalPaise - offers;
  const shops = quote.stores.length;
  return (
    <View style={{ opacity: stale ? 0.6 : 1, gap: s(2) }} accessibilityLiveRegion="polite">
      <KeyValue label={t("app.bill.itemTotal", { count: quote.itemCount })} value={formatINR(quote.mrpTotalPaise)} />
      {mrpSaving > 0 ? <KeyValue label={t("app.bill.mrpDiscount")} value={`-${formatINR(mrpSaving)}`} tone="success" /> : null}
      {offers > 0 ? <KeyValue label={t("app.bill.shopOffers")} value={`-${formatINR(offers)}`} tone="success" /> : null}
      {quote.couponDiscountPaise > 0 ? <KeyValue label={t("app.bill.code", { code: quote.couponCode ?? "" })} value={`-${formatINR(quote.couponDiscountPaise)}`} tone="success" /> : null}
      <KeyValue
        label={shops > 1 ? t("app.bill.deliveryShops", { count: shops }) : t("app.order.delivery")}
        value={quote.deliveryFeePaise === 0 ? t("cart.free") : formatINR(quote.deliveryFeePaise)}
        tone={quote.deliveryFeePaise === 0 ? "success" : undefined}
      />
      {paymentMethod === "cod" && quote.codFeePaise > 0 ? <KeyValue label={t("app.bill.codFee")} value={formatINR(quote.codFeePaise)} /> : null}
      <View style={{ height: 1, backgroundColor: color.line, marginVertical: 2 }} />
      <KeyValue label={t("app.bill.toPay")} value={formatINR(quote.totalPaise)} strong />
      <Text variant="caption" tone="ink3">
        {t("app.bill.gstIncluded")}
      </Text>
      {quote.savingsPaise > 0 ? <Notice tone="success">{t("app.bill.youSave", { amount: formatINR(quote.savingsPaise) })}</Notice> : null}
    </View>
  );
}
