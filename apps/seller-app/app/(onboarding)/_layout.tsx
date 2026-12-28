import { Redirect, Stack } from "expo-router";
import { ts } from "@toumun/i18n/seller";
import { ErrorState, Loading, color, fontFamily } from "@toumun/ui-native";
import { useAuth } from "../../src/lib/auth-context";
import { useOnboardingState } from "../../src/lib/queries";

export default function OnboardingLayout() {
  const { me, loading } = useAuth();
  // Anyone signed in may apply for a shop; a new account starts here.
  const onboarding = useOnboardingState(!loading && Boolean(me));

  if (loading) return <Loading label={ts("seller.common.loadingYourAccount")} />;
  if (!me) return <Redirect href="/(auth)/sign-in" />;
  if (onboarding.isPending) return <Loading label={ts("seller.onboarding.checkingShop")} />;
  if (onboarding.isError) return <ErrorState message={ts("seller.onboarding.loadShopFailed")} onRetry={() => void onboarding.refetch()} />;
  if (onboarding.data.platformStore) return <Redirect href="/not-seller?reason=platform" />;
  if (onboarding.data.status === "active") return <Redirect href="/(tabs)" />;

  return (
    <Stack
      screenOptions={{
        headerShown: true,
        headerShadowVisible: false,
        headerStyle: { backgroundColor: color.canvas },
        headerTitleStyle: { fontFamily: fontFamily.semibold, fontSize: 18, color: color.ink },
        headerTintColor: color.navy,
        contentStyle: { backgroundColor: color.canvas },
      }}
    >
      <Stack.Screen name="index" options={{ headerShown: false }} />
      <Stack.Screen name="business" options={{ title: ts("seller.onboarding.businessDetails") }} />
      <Stack.Screen name="shop" options={{ title: ts("seller.onboarding.shopDetails") }} />
      <Stack.Screen name="payout" options={{ title: ts("seller.onboarding.payoutDetails") }} />
      <Stack.Screen name="documents" options={{ title: ts("seller.onboarding.documents") }} />
    </Stack>
  );
}
