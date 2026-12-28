import "react-native-gesture-handler";
import { QueryClientProvider } from "@tanstack/react-query";
import { color } from "@toumun/ui-native";
import fontRegular from "../assets/fonts/IBMPlexSans_400Regular.ttf";
import fontMedium from "../assets/fonts/IBMPlexSans_500Medium.ttf";
import fontSemibold from "../assets/fonts/IBMPlexSans_600SemiBold.ttf";
import { useFonts } from "expo-font";
import { Stack } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useAppT as useT } from "@toumun/i18n/app";
import { useEffect } from "react";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AppGateHost } from "../src/components/app-gate-host";
import { ConsentHost } from "../src/components/consent-host";
import { ErrorBoundary } from "../src/components/error-boundary";
import { ApiProvider } from "../src/lib/api";
import { AuthProvider } from "../src/lib/auth-context";
import { CartProvider } from "../src/lib/cart";
import { CompareProvider } from "../src/lib/compare";
import { OfflineCacheProvider, queryClient } from "../src/lib/offline";
import { PlaceProvider } from "../src/lib/place";
import { PrefsProvider } from "../src/lib/prefs";
import { useOpenNotificationTaps } from "../src/lib/push";
import { protectAppSwitcher } from "../src/lib/screen-privacy";

// iOS: blur the app in the app switcher (account, orders and addresses are on screen).
protectAppSwitcher();

SplashScreen.preventAutoHideAsync().catch(() => undefined);

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    IBMPlexSans_400Regular: fontRegular as number,
    IBMPlexSans_500Medium: fontMedium as number,
    IBMPlexSans_600SemiBold: fontSemibold as number,
  });

  useEffect(() => {
    if (fontsLoaded || fontError) SplashScreen.hideAsync().catch(() => undefined);
  }, [fontsLoaded, fontError]);
  useOpenNotificationTaps(Boolean(fontsLoaded || fontError));

  if (!fontsLoaded && !fontError) return null;

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <ErrorBoundary>
          <PrefsProvider>
            <QueryClientProvider client={queryClient}>
              <AuthProvider>
                <OfflineCacheProvider>
                  <ApiProvider>
                    <PlaceProvider>
                      <CartProvider>
                        <CompareProvider>
                          <StatusBar style="dark" />
                          <AppGateHost>
                            <RootStack />
                          </AppGateHost>
                          <ConsentHost />
                        </CompareProvider>
                      </CartProvider>
                    </PlaceProvider>
                  </ApiProvider>
                </OfflineCacheProvider>
              </AuthProvider>
            </QueryClientProvider>
          </PrefsProvider>
        </ErrorBoundary>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

/** The screen stack. Its own component so headers read the chosen language (inside PrefsProvider). */
function RootStack() {
  const t = useT();
  return (
    <Stack
      screenOptions={{
        headerShown: true,
        headerStyle: { backgroundColor: color.surface },
        headerTintColor: color.ink,
        headerTitleStyle: { fontFamily: "IBMPlexSans_600SemiBold" },
        contentStyle: { backgroundColor: color.canvas },
      }}
    >
      <Stack.Screen name="(auth)" options={{ headerShown: false }} />
      <Stack.Screen name="reset-password" options={{ headerShown: false }} />
      <Stack.Screen name="auth" options={{ headerShown: false }} />
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="product/[slug]" options={{ title: "" }} />
      <Stack.Screen name="shop/[slug]" options={{ title: "" }} />
      <Stack.Screen name="category/[...path]" options={{ title: "" }} />
      <Stack.Screen name="search" options={{ title: t("nav.search") }} />
      <Stack.Screen name="compare" options={{ title: t("app.screens.compare") }} />
      <Stack.Screen name="checkout" options={{ title: t("checkout.title") }} />
      <Stack.Screen name="order/[id]" options={{ title: t("app.screens.order") }} />
      <Stack.Screen name="account/reviews" options={{ title: t("menu.reviews") }} />
      <Stack.Screen name="account/wishlist" options={{ title: t("menu.wishlist") }} />
      <Stack.Screen name="account/alerts" options={{ title: t("account.alerts") }} />
      <Stack.Screen name="account/returns" options={{ title: t("menu.returns") }} />
      <Stack.Screen name="account/refunds" options={{ title: t("menu.refunds") }} />
      <Stack.Screen name="account/payments" options={{ title: t("menu.payments") }} />
      <Stack.Screen name="account/coupons" options={{ title: t("menu.coupons") }} />
      <Stack.Screen name="account/notifications" options={{ title: t("account.notifications") }} />
      <Stack.Screen name="account/settings" options={{ title: t("account.settings") }} />
      <Stack.Screen name="account/report" options={{ title: t("footer.reportProblem") }} />
      <Stack.Screen name="account/support" options={{ title: t("menu.tickets") }} />
    </Stack>
  );
}
