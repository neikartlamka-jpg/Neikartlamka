import { useEffect } from "react";
import { AccessibilityInfo, Platform, StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BellRinging } from "phosphor-react-native/src/icons/BellRinging";
import { Button, Text, color, gutter, radius, s } from "@toumun/ui-native";
import { ts } from "@toumun/i18n/seller";
import { acknowledgeNewOrders, usePendingNewOrders } from "../lib/new-order-ring";
import { notificationRoute } from "../lib/push";

/**
 * The bar that rings with a new order while the app is open (lib/new-order-ring.ts). "Open" goes to the order,
 * "Seen" just stops the ring; either one acknowledges every new order so far. Mounted once in the root layout.
 */
export function NewOrderAlert() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const pending = usePendingNewOrders();
  const heading = pending
    ? pending.count > 1
      ? ts("seller.orders.alert.newOrders", { count: pending.count })
      : pending.title || ts("seller.orders.alert.newOrderPlain")
    : "";

  // VoiceOver doesn't read a view that appears on its own; TalkBack uses the live region below.
  useEffect(() => {
    if (pending && Platform.OS === "ios")
      AccessibilityInfo.announceForAccessibility(`${heading}. ${pending.body}`);
  }, [pending, heading]);

  if (!pending) return null;
  return (
    <View
      style={[styles.wrap, { top: insets.top + s(2) }]}
      accessibilityRole="alert"
      accessibilityLiveRegion="assertive"
    >
      <View style={styles.row}>
        <BellRinging size={24} color={color.navy} weight="fill" />
        <View style={styles.text}>
          <Text variant="label" numberOfLines={1}>
            {heading}
          </Text>
          {pending.body ? (
            <Text variant="bodySm" tone="ink2" numberOfLines={2}>
              {pending.body}
            </Text>
          ) : null}
        </View>
      </View>
      <View style={styles.actions}>
        <Button
          title={ts("seller.orders.alert.seen")}
          variant="secondary"
          size="sm"
          accessibilityLabel={ts("seller.orders.alert.seenLabel")}
          onPress={acknowledgeNewOrders}
        />
        <Button
          title={ts("seller.common.open")}
          size="sm"
          accessibilityLabel={
            pending.count > 1 ? ts("seller.orders.alert.openMany") : ts("seller.orders.alert.openOne")
          }
          onPress={() => {
            const route = pending.count > 1 ? null : notificationRoute(pending.href);
            acknowledgeNewOrders();
            router.push((route ?? "/(tabs)/orders") as never);
          }}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: "absolute",
    left: gutter,
    right: gutter,
    zIndex: 10,
    gap: s(3),
    padding: s(4),
    borderRadius: radius.md,
    borderWidth: 2,
    borderColor: color.navy,
    backgroundColor: color.surface,
    boxShadow: "0 6px 20px rgba(2, 42, 109, 0.18)",
  },
  row: { flexDirection: "row", alignItems: "center", gap: s(3) },
  text: { flex: 1, gap: 2 },
  actions: { flexDirection: "row", justifyContent: "flex-end", gap: s(3) },
});
