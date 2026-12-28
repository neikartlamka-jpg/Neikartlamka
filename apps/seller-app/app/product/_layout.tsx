import { Redirect, Stack } from "expo-router";
import { ErrorState, Loading, color, fontFamily } from "@toumun/ui-native";
import { useAuth } from "../../src/lib/auth-context";
import { useOnboardingState } from "../../src/lib/queries";
import { ts } from "@toumun/i18n/seller";

export default function ProductLayout() {
  const { me, loading } = useAuth();
  const isSeller = me?.roles.includes("seller") ?? false;
  const onboarding = useOnboardingState(!loading && isSeller);

  if (loading) return <Loading label={ts("seller.common.loadingYourAccount")} />;
  if (!me) return <Redirect href="/(auth)/sign-in" />;
  if (!isSeller) return <Redirect href="/not-seller" />;
  if (onboarding.isPending) return <Loading label={ts("seller.auth.checkingShop")} />;
  if (onboarding.isError) return <ErrorState message={ts("seller.auth.couldntLoadShop")} onRetry={() => void onboarding.refetch()} />;
  if (onboarding.data.status !== "active") return <Redirect href="/(onboarding)" />;

  return (
    <Stack
      screenOptions={{
        headerShadowVisible: false,
        headerStyle: { backgroundColor: color.canvas },
        headerTitleStyle: { fontFamily: fontFamily.semibold, fontSize: 18, color: color.ink },
        headerTintColor: color.navy,
        contentStyle: { backgroundColor: color.canvas },
      }}
    >
      <Stack.Screen name="[id]" options={{ title: ts("seller.products.editTitle") }} />
      <Stack.Screen name="new" options={{ title: ts("seller.products.addProduct") }} />
    </Stack>
  );
}
