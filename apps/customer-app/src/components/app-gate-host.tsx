import Constants from "expo-constants";
import type { ReactNode } from "react";
import { Platform } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAppT as useT } from "@toumun/i18n/app";
import { AppGate } from "@toumun/ui-native";
import { useApi } from "../lib/api";

/** Forced update + maintenance banner (admin Settings → Apps & maintenance), read from platform.config. */
export function AppGateHost({ children }: { children: ReactNode }) {
  const api = useApi();
  const t = useT();
  const insets = useSafeAreaInsets();
  const version = Constants.expoConfig?.version ?? undefined;
  const platform = Platform.OS === "ios" ? "ios" : "android";
  return (
    <AppGate
      topInset={insets.top}
      load={() => api.platform.config({ app: "customer", platform, version })}
      labels={{
        updateTitle: t("app.update.title"),
        updateBody: t("app.update.body"),
        updateButton: t("app.update.button"),
        updateNoStore: t("app.update.noStore"),
        dismiss: t("app.notice.close"),
      }}
    >
      {children}
    </AppGate>
  );
}
