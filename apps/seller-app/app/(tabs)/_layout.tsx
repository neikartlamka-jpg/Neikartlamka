import { Redirect, Tabs } from "expo-router";
import { ClipboardText } from "phosphor-react-native/src/icons/ClipboardText";
import { House } from "phosphor-react-native/src/icons/House";
import { Package } from "phosphor-react-native/src/icons/Package";
import { User } from "phosphor-react-native/src/icons/User";
import { ErrorState, Loading, color, fontFamily } from "@toumun/ui-native";
import { useT } from "@toumun/i18n/react";
import { useAuth } from "../../src/lib/auth-context";
import type { SellerPermission } from "@toumun/contracts";
import { errorStatus } from "../../src/lib/network";
import { RAIL_WIDTH, useIsWide } from "../../src/lib/layout";
import { useDisputesWaiting, useOnboardingState, useStaffMe } from "../../src/lib/queries";
import { ts } from "@toumun/i18n/seller";

export default function TabsLayout() {
  const t = useT();
  const { me, loading } = useAuth();
  const isSeller = me?.roles.includes("seller") ?? false;
  const isRider = me?.roles.includes("rider") ?? false;
  const onboarding = useOnboardingState(!loading && isSeller);
  // Owner or staff: the role decides which tabs show (packages/contracts/src/staff.ts).
  const staff = useStaffMe(!loading && Boolean(me));
  // Tablets: the tab bar becomes a navigation rail on the left.
  const wide = useIsWide();
  // Disputes waiting for the shop's reply: a count on Account, where the Disputes screen opens from.
  const disputesWaiting = useDisputesWaiting(Boolean(staff.data?.permissions.includes("orders")));

  if (loading) return <Loading label={ts("seller.common.loadingYourAccount")} />;
  if (!me) return <Redirect href="/(auth)/sign-in" />;
  if (staff.isPending) return <Loading label={ts("seller.auth.checkingShop")} />;
  if (!staff.data) {
    if (staff.isError && errorStatus(staff.error) !== 403)
      return (
        <ErrorState
          message={ts("seller.auth.couldntLoadShop")}
          onRetry={() => void staff.refetch()}
        />
      );
    if (!isSeller)
      return isRider ? <Redirect href="/(rider)/jobs" /> : <Redirect href="/(onboarding)" />;
    if (onboarding.isPending) return <Loading label={ts("seller.auth.checkingShop")} />;
    if (onboarding.isError)
      return (
        <ErrorState
          message={ts("seller.auth.couldntLoadShop")}
          onRetry={() => void onboarding.refetch()}
        />
      );
    if (onboarding.data.platformStore) return <Redirect href="/not-seller?reason=platform" />;
    return <Redirect href="/(onboarding)" />;
  }
  const can = (p: SellerPermission) => staff.data.permissions.includes(p);

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: color.navy,
        tabBarInactiveTintColor: color.ink3,
        tabBarLabelStyle: { fontFamily: fontFamily.medium, fontSize: 12 },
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
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: t("seller.today"),
          tabBarIcon: ({ color: c, size }) => <House size={size} color={String(c)} />,
        }}
      />
      <Tabs.Screen
        name="orders"
        options={{
          title: t("nav.orders"),
          href: can("orders") ? undefined : null,
          tabBarIcon: ({ color: c, size }) => <ClipboardText size={size} color={String(c)} />,
        }}
      />
      <Tabs.Screen
        name="products"
        options={{
          title: t("seller.products"),
          href: can("catalog") ? undefined : null,
          tabBarIcon: ({ color: c, size }) => <Package size={size} color={String(c)} />,
        }}
      />
      <Tabs.Screen
        name="account"
        options={{
          title: t("nav.account"),
          tabBarBadge: disputesWaiting > 0 ? disputesWaiting : undefined,
          tabBarBadgeStyle: { backgroundColor: color.navy, color: color.white, fontFamily: fontFamily.semibold },
          tabBarAccessibilityLabel:
            disputesWaiting > 0
              ? `${t("nav.account")}, ${ts("seller.shell.alertDisputes", { count: disputesWaiting })}`
              : undefined,
          tabBarIcon: ({ color: c, size }) => <User size={size} color={String(c)} />,
        }}
      />
    </Tabs>
  );
}
