import { Badge, color } from "@toumun/ui-native";
import { Tabs } from "expo-router";
import { House } from "phosphor-react-native/src/icons/House";
import { Receipt } from "phosphor-react-native/src/icons/Receipt";
import { ShoppingCart } from "phosphor-react-native/src/icons/ShoppingCart";
import { SquaresFour } from "phosphor-react-native/src/icons/SquaresFour";
import { User } from "phosphor-react-native/src/icons/User";
import { View } from "react-native";
import { useAppT as useT } from "@toumun/i18n/app";
import { useCart } from "../../src/lib/cart";
import { RAIL_WIDTH, useIsWide } from "../../src/lib/layout";

export default function TabsLayout() {
  const t = useT();
  const cart = useCart();
  // Tablets: the tab bar becomes a navigation rail on the left (phase1plan.md, window size classes).
  const wide = useIsWide();
  return (
    <Tabs
      screenOptions={{
        headerShown: true,
        headerStyle: { backgroundColor: color.surface },
        headerTintColor: color.ink,
        headerTitleStyle: { fontFamily: "IBMPlexSans_600SemiBold" },
        tabBarActiveTintColor: color.navy,
        tabBarInactiveTintColor: color.ink3,
        tabBarStyle: wide
          ? {
              backgroundColor: color.surface,
              borderRightColor: color.line,
              borderRightWidth: 1,
              minWidth: RAIL_WIDTH,
            }
          : { backgroundColor: color.surface, borderTopColor: color.line },
        tabBarPosition: wide ? "left" : "bottom",
        tabBarVariant: wide ? "material" : "uikit",
        tabBarLabelPosition: wide ? "below-icon" : undefined,
        tabBarLabelStyle: { fontFamily: "IBMPlexSans_500Medium", fontSize: 11 },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: "NEIKart",
          tabBarLabel: t("nav.home"),
          tabBarIcon: ({ color: c, size }) => <House size={size} color={c as string} />,
        }}
      />
      <Tabs.Screen
        name="categories"
        options={{
          title: t("nav.categories"),
          tabBarIcon: ({ color: c, size }) => <SquaresFour size={size} color={c as string} />,
        }}
      />
      <Tabs.Screen
        name="cart"
        options={{
          title: t("cart.title"),
          tabBarIcon: ({ color: c, size }) => (
            <View>
              <ShoppingCart size={size} color={c as string} />
              {cart.count > 0 ? (
                <View style={{ position: "absolute", top: -6, right: -10 }}>
                  <Badge tone="danger">{String(cart.count)}</Badge>
                </View>
              ) : null}
            </View>
          ),
        }}
      />
      <Tabs.Screen
        name="orders"
        options={{
          title: t("account.orders"),
          tabBarIcon: ({ color: c, size }) => <Receipt size={size} color={c as string} />,
        }}
      />
      <Tabs.Screen
        name="account"
        options={{
          title: t("nav.account"),
          tabBarIcon: ({ color: c, size }) => <User size={size} color={c as string} />,
        }}
      />
    </Tabs>
  );
}
