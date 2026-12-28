import { useEffect } from "react";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useFonts } from "expo-font";
import { Stack } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { Button, EmptyState, color } from "@toumun/ui-native";
import fontRegular from "../assets/fonts/IBMPlexSans_400Regular.ttf";
import fontMedium from "../assets/fonts/IBMPlexSans_500Medium.ttf";
import fontSemibold from "../assets/fonts/IBMPlexSans_600SemiBold.ttf";
import { AppGateHost } from "../src/components/app-gate-host";
import { ConsentHost } from "../src/components/consent-host";
import { NewOrderAlert } from "../src/components/new-order-alert";
import { AuthProvider } from "../src/lib/auth-context";
import { PrefsProvider } from "../src/lib/prefs";
import { useOpenNotificationTaps } from "../src/lib/push";
import { StockQueueProvider } from "../src/lib/stock-queue";
import { ts } from "@toumun/i18n/seller";
import { protectAppSwitcher } from "../src/lib/screen-privacy";

// iOS: blur the app in the app switcher (account, orders and addresses are on screen).
protectAppSwitcher();

void SplashScreen.preventAutoHideAsync().catch(() => undefined);

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, staleTime: 15_000 } },
});

export function ErrorBoundary({ error, retry }: { error: Error; retry: () => void }) {
  return (
    <SafeAreaProvider>
      <EmptyState
        title={ts("seller.common.somethingWentWrong")}
        body={error.message}
        action={<Button title={ts("seller.common.tryAgain")} onPress={retry} />}
      />
    </SafeAreaProvider>
  );
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    IBMPlexSans_400Regular: fontRegular,
    IBMPlexSans_500Medium: fontMedium,
    IBMPlexSans_600SemiBold: fontSemibold,
  });

  useEffect(() => {
    if (fontsLoaded || fontError) void SplashScreen.hideAsync();
  }, [fontsLoaded, fontError]);
  useOpenNotificationTaps(Boolean(fontsLoaded || fontError));

  if (!fontsLoaded && !fontError) return null;

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <PrefsProvider>
          <QueryClientProvider client={queryClient}>
            <AuthProvider>
              <StockQueueProvider>
                <StatusBar style="dark" />
                <AppGateHost>
                  <Stack
                    screenOptions={{
                      headerShown: false,
                      contentStyle: { backgroundColor: color.canvas },
                    }}
                  />
                </AppGateHost>
                <ConsentHost />
                {/* Rings in the app for a new order until "Seen" (gaps SAP1). */}
                <NewOrderAlert />
              </StockQueueProvider>
            </AuthProvider>
          </QueryClientProvider>
        </PrefsProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
