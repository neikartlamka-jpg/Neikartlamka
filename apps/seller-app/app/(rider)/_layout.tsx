import { Redirect, Stack } from "expo-router";
import { ts } from "@toumun/i18n/seller";
import { Loading, color, fontFamily } from "@toumun/ui-native";
import { useAuth } from "../../src/lib/auth-context";
import { RiderQueueProvider } from "../../src/lib/rider-queue";

export default function RiderLayout() {
  const { me, loading } = useAuth();
  const isRider = me?.roles.includes("rider") ?? false;

  if (loading) return <Loading label={ts("seller.common.loadingYourAccount")} />;
  if (!me) return <Redirect href="/(auth)/sign-in" />;
  if (!isRider) return <Redirect href="/" />;

  return (
    <RiderQueueProvider>
      <Stack
        screenOptions={{
          headerShadowVisible: false,
          headerStyle: { backgroundColor: color.canvas },
          headerTitleStyle: { fontFamily: fontFamily.semibold, fontSize: 18, color: color.ink },
          headerTintColor: color.navy,
          contentStyle: { backgroundColor: color.canvas },
        }}
      >
        <Stack.Screen name="jobs" options={{ headerShown: false }} />
        <Stack.Screen name="deliver/[sellerOrderId]" options={{ title: ts("seller.rider.confirmDelivery") }} />
      </Stack>
    </RiderQueueProvider>
  );
}
