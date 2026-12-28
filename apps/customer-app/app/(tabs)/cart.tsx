import { OfflineBanner } from "../../src/components/offline-banner";
import { formatINR } from "@toumun/utils/money";
import {
  Button,
  Card,
  EmptyState,
  Notice,
  Price,
  Stepper,
  Text,
  color,
  gutter,
  s,
} from "@toumun/ui-native";
import { Image } from "expo-image";
import { router } from "expo-router";
import { Storefront } from "phosphor-react-native/src/icons/Storefront";
import { Trash } from "phosphor-react-native/src/icons/Trash";
import { Fragment } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { Bill } from "../../src/components/bill";
import { useAuth } from "../../src/lib/auth-context";
import { fixCart, useCart, type CartLine } from "../../src/lib/cart";
import { arrival } from "../../src/lib/format";
import { mediaUrl } from "../../src/lib/media";
import { useQuote } from "../../src/lib/quote";
import { useAppT as useT } from "@toumun/i18n/app";

export default function CartScreen() {
  const t = useT();
  const cart = useCart();
  const auth = useAuth();
  const quoteResult = useQuote(
    cart.ready && cart.lines.length > 0
      ? {
          lines: cart.lines.map((l) => ({ variantId: l.variantId, qty: l.qty })),
          paymentMethod: "online",
        }
      : null,
  );
  const { quote, loading, error } = quoteResult;

  if (!cart.ready) return <EmptyState title={t("cart.loading")} />;

  if (cart.lines.length === 0) {
    return (
      <EmptyState
        title={t("cart.empty")}
        body={t("cart.emptyBodyApp")}
        action={<Button title={t("cart.startShopping")} onPress={() => router.push("/(tabs)")} />}
      />
    );
  }

  const byStore = new Map<string, CartLine[]>();
  for (const l of cart.lines) byStore.set(l.storeSlug, [...(byStore.get(l.storeSlug) ?? []), l]);
  const lineBySId = new Map(
    quote?.stores.flatMap((st) => st.lines.map((l) => [l.variantId, l] as const)) ?? [],
  );
  const storeQuote = new Map(quote?.stores.map((st) => [st.slug, st] as const) ?? []);
  const hasLineProblems = [...lineBySId.values()].some((l) => l.problem);
  const blocking = quote?.problems ?? [];
  const canCheckout = quote && blocking.length === 0 && !hasLineProblems;

  return (
    <ScrollView
      style={{ backgroundColor: color.canvas }}
      contentContainerStyle={{ padding: gutter, gap: s(4), paddingBottom: s(10) }}
    >
      <OfflineBanner message={t("app.cart.offline")} />
      {hasLineProblems && quote ? (
        <Notice
          tone="warning"
          action={
            <Button
              title={t("cart.updateShort")}
              variant="secondary"
              size="sm"
              onPress={() => fixCart(cart, quote)}
            />
          }
        >
          {t("cart.changed")}
        </Notice>
      ) : null}

      {[...byStore.entries()].map(([slug, lines]) => {
        const sq = storeQuote.get(slug);
        return (
          <Card key={slug} style={{ padding: 0, overflow: "hidden" }}>
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: s(2),
                padding: s(3),
                borderBottomWidth: 1,
                borderBottomColor: color.line,
              }}
            >
              <Storefront size={18} color={color.ink} />
              <Pressable
                accessibilityRole="link"
                onPress={() => router.push(`/shop/${slug}`)}
                style={{ flex: 1 }}
              >
                <Text variant="label">{lines[0]?.storeName}</Text>
              </Pressable>
              {sq ? (
                <Text variant="caption" tone="ink3">
                  {arrival(sq.etaShort)}
                </Text>
              ) : null}
            </View>
            {lines.map((l, i) => {
              const q = lineBySId.get(l.variantId);
              const unit = q?.unitPricePaise ?? l.pricePaise;
              const mrp = q?.unitMrpPaise ?? l.mrpPaise;
              return (
                <Fragment key={l.variantId}>
                  {i > 0 ? <View style={{ height: 1, backgroundColor: color.line }} /> : null}
                  <View style={{ flexDirection: "row", gap: s(3), padding: s(3) }}>
                    {/* Same link as the title next to it: one stop for screen readers. */}
                    <Pressable
                      accessible={false}
                      importantForAccessibility="no-hide-descendants"
                      accessibilityElementsHidden
                      onPress={() => router.push(`/product/${l.productSlug}`)}
                      style={{
                        width: 72,
                        height: 72,
                        borderRadius: 8,
                        overflow: "hidden",
                        backgroundColor: color.sunken,
                      }}
                    >
                      {l.imageKey ? (
                        <Image
                          source={{ uri: mediaUrl(l.imageKey, 200) ?? undefined }}
                          style={{ width: "100%", height: "100%" }}
                          contentFit="cover"
                        />
                      ) : null}
                    </Pressable>
                    <View style={{ flex: 1, gap: 4 }}>
                      <Pressable
                        accessibilityRole="link"
                        onPress={() => router.push(`/product/${l.productSlug}`)}
                      >
                        <Text variant="bodySm" numberOfLines={2}>
                          {l.title}
                        </Text>
                      </Pressable>
                      {l.variantLabel ? (
                        <Text variant="caption" tone="ink3">
                          {l.variantLabel}
                        </Text>
                      ) : null}
                      <Price pricePaise={unit} mrpPaise={mrp} size="sm" />
                      {q?.offer ? (
                        <Text variant="caption" tone="success">
                          {t("app.cart.offerUsually", { offer: q.offer.title, price: formatINR(q.offer.unitPriceBeforePaise) })}
                        </Text>
                      ) : null}
                      {q?.condition ? (
                        <Text variant="caption" tone="ink2">
                          {t("app.cart.secondHandCondition", { condition: t(`condition.${q.condition}`) })}
                        </Text>
                      ) : null}
                      {q?.problem ? (
                        <Text variant="caption" tone="danger">
                          {q.problem}
                        </Text>
                      ) : null}
                      <View
                        style={{
                          flexDirection: "row",
                          alignItems: "center",
                          justifyContent: "space-between",
                          marginTop: 4,
                        }}
                      >
                        <Stepper
                          value={l.qty}
                          max={Math.max(1, Math.min(l.maxQty, q?.available ?? l.maxQty))}
                          itemName={l.title}
                          onChange={(n) => cart.setQty(l.variantId, n)}
                        />
                        <Pressable
                          onPress={() => cart.remove(l.variantId)}
                          accessibilityRole="button"
                          accessibilityLabel={t("app.cart.removeItem", { title: l.title })}
                          style={{ flexDirection: "row", alignItems: "center", gap: 4, padding: 8 }}
                        >
                          <Trash size={16} color={color.ink2} />
                          <Text variant="bodySm" tone="ink2">
                            {t("cart.remove")}
                          </Text>
                        </Pressable>
                      </View>
                    </View>
                  </View>
                </Fragment>
              );
            })}
            {sq ? (
              <StoreFooter
                etaShort={sq.etaShort}
                deliveryFeePaise={sq.deliveryFeePaise}
                belowMinOrder={sq.belowMinOrder}
                minOrderPaise={sq.minOrderPaise}
                subtotalPaise={sq.subtotalPaise}
                freeDeliveryAbovePaise={sq.freeDeliveryAbovePaise}
              />
            ) : null}
          </Card>
        );
      })}

      <Card>
        <Text variant="h3" style={{ marginBottom: s(3) }}>
          {t("app.bill.title")}
        </Text>
        {quote ? (
          <Bill quote={quote} paymentMethod="online" stale={loading} />
        ) : (
          <Text variant="bodySm" tone="ink2">
            {t("app.bill.calculating")}
          </Text>
        )}
        {error ? (
          <Text variant="bodySm" tone="danger" style={{ marginTop: s(2) }}>
            {error}
          </Text>
        ) : null}
        {blocking.length > 0 ? (
          <View style={{ marginTop: s(2), gap: 4 }}>
            {blocking.map((p) => (
              <Text key={p} variant="bodySm" tone="danger">
                {p}
              </Text>
            ))}
          </View>
        ) : null}
        <Button
          title={auth.token ? t("cart.checkout") : t("cart.signInToCheckout")}
          full
          style={{ marginTop: s(4) }}
          disabled={!canCheckout}
          onPress={() =>
            auth.token
              ? router.push("/checkout")
              : router.push({ pathname: "/(auth)/sign-in", params: { next: "/checkout" } })
          }
        />
        <Text variant="caption" tone="ink3" align="center" style={{ marginTop: s(2) }}>
          {t("app.cart.payMethods")}
        </Text>
      </Card>
    </ScrollView>
  );
}

function StoreFooter({
  deliveryFeePaise,
  belowMinOrder,
  minOrderPaise,
  subtotalPaise,
  freeDeliveryAbovePaise,
}: {
  etaShort: string;
  deliveryFeePaise: number;
  belowMinOrder: boolean;
  minOrderPaise: number;
  subtotalPaise: number;
  freeDeliveryAbovePaise: number | null;
}) {
  const t = useT();
  const gap = freeDeliveryAbovePaise != null ? freeDeliveryAbovePaise - subtotalPaise : null;
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        backgroundColor: color.sunken,
        paddingHorizontal: s(3),
        paddingVertical: s(2),
      }}
    >
      <Text variant="caption" tone="ink2" style={{ flex: 1 }}>
        {belowMinOrder
          ? t("app.cart.belowMinOrder", { amount: formatINR(minOrderPaise - subtotalPaise), min: formatINR(minOrderPaise) })
          : gap != null && gap > 0
            ? t("app.cart.freeDeliveryGap", { amount: formatINR(gap) })
            : deliveryFeePaise === 0
              ? t("cart.freeDelivery")
              : t("cart.delivery")}
      </Text>
      <Text variant="caption" weight="medium">
        {deliveryFeePaise === 0 ? t("cart.free") : formatINR(deliveryFeePaise)}
      </Text>
    </View>
  );
}
