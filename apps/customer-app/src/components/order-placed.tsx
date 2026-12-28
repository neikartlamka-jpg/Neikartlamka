import type { OrderView } from "@toumun/contracts";
import type { AppTranslate as Translate } from "@toumun/i18n/app";
import { useAppT as useT } from "@toumun/i18n/app";
import { Card, SelvedgeStripe, Text, color, s } from "@toumun/ui-native";
import { duration } from "@toumun/tokens";
import { CheckCircle } from "phosphor-react-native/src/icons/CheckCircle";
import { useEffect } from "react";
import { View } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withTiming,
} from "react-native-reanimated";

const EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1);

/**
 * "Lalmuanpuii's Store is preparing your order" (phase1plan.md 3.8). Uses the shop owner's name when the
 * order carries one, else the shop's name. Several shops: "<A> and <B> are preparing your order".
 */
export function preparingLine(t: Translate, stores: { name: string; ownerName?: string | null }[]): string {
  const names = [
    ...new Set(
      stores.map((st) => {
        const first = st.ownerName?.trim().split(/\s+/)[0];
        return first ? t("app.orderPlaced.ownersStore", { name: first }) : st.name;
      }),
    ),
  ];
  if (names.length === 0) return t("app.orderPlaced.preparingNone");
  if (names.length === 1) return t("app.orderPlaced.preparingOne", { name: names[0]! });
  const last = names[names.length - 1]!;
  return t("app.orderPlaced.preparingMany", { names: names.slice(0, -1).join(", "), last });
}

/**
 * The selvedge stripe weaving in once from the left (320 ms), the one delight of the order-placed moment.
 * A mask wipe made of two opposite translations, so only transforms animate and the band itself never
 * stretches. Reduced motion: shown fully drawn.
 */
function WeavingSelvedge() {
  const reduced = useReducedMotion();
  const width = useSharedValue(0);
  const progress = useSharedValue(reduced ? 1 : 0);

  useEffect(() => {
    if (reduced) progress.set(1);
    else progress.set(withTiming(1, { duration: duration.slow, easing: EASE_OUT }));
  }, [reduced, progress]);

  const mask = useAnimatedStyle(() => ({
    transform: [{ translateX: (progress.get() - 1) * width.get() }],
  }));
  const band = useAnimatedStyle(() => ({
    transform: [{ translateX: (1 - progress.get()) * width.get() }],
  }));

  return (
    <View
      style={{ overflow: "hidden" }}
      onLayout={(e) => width.set(e.nativeEvent.layout.width)}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Animated.View style={[{ overflow: "hidden" }, mask]}>
        <Animated.View style={band}>
          <SelvedgeStripe />
        </Animated.View>
      </Animated.View>
    </View>
  );
}

/** The quiet confirmation at the top of the order after checkout: stripe, tick, who is preparing it. */
export function OrderPlacedCard({ order }: { order: OrderView }) {
  const t = useT();
  const reduced = useReducedMotion();
  // The words arrive just after the weave (opacity only, so reduced motion keeps it as a fade).
  const shown = useSharedValue(0);
  useEffect(() => {
    shown.set(withDelay(reduced ? 0 : duration.slow, withTiming(1, { duration: duration.base })));
  }, [reduced, shown]);
  const words = useAnimatedStyle(() => ({ opacity: shown.get() }));

  const allExpress =
    order.sellerOrders.length > 0 && order.sellerOrders.every((so) => so.promisedBy);
  const line = preparingLine(t, order.sellerOrders.map((so) => so.store));

  return (
    <Card style={{ padding: 0, overflow: "hidden" }} accessibilityRole="summary">
      <WeavingSelvedge />
      <View style={{ flexDirection: "row", gap: s(3), padding: s(4) }}>
        <CheckCircle size={28} weight="fill" color={color.success} />
        <Animated.View style={[{ flex: 1, gap: 2 }, words]}>
          <Text variant="body" weight="semibold" accessibilityRole="header">
            {t("app.orderPlaced.title")}
          </Text>
          <Text variant="bodySm" tone="ink2">
            {t(allExpress ? "app.orderPlaced.bodyExpress" : "app.orderPlaced.body", { line })}
          </Text>
        </Animated.View>
      </View>
    </Card>
  );
}
