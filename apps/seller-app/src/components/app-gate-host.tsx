import Constants from "expo-constants";
import type { ReactNode } from "react";
import { Platform } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ts } from "@toumun/i18n/seller";
import { AppGate } from "@toumun/ui-native";
import { useAuth } from "../lib/auth-context";

/** Forced update + maintenance banner (admin Settings → Apps & maintenance), read from platform.config. */
export function AppGateHost({ children }: { children: ReactNode }) {
  const { api } = useAuth();
  const insets = useSafeAreaInsets();
  const version = Constants.expoConfig?.version ?? undefined;
  const platform = Platform.OS === "ios" ? "ios" : "android";
  return (
    <AppGate
      topInset={insets.top}
      load={() => api.platform.config({ app: "seller", platform, version })}
      labels={{
        updateTitle: ts("seller.update.title"),
        updateBody: ts("seller.update.body"),
        updateButton: ts("seller.update.button"),
        updateNoStore: ts("seller.update.noStore"),
        dismiss: ts("seller.notice.close"),
      }}
    >
      {children}
    </AppGate>
  );
}
