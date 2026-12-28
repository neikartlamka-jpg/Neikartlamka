import AsyncStorage from "@react-native-async-storage/async-storage";
import NetInfo, { type NetInfoState } from "@react-native-community/netinfo";
import { createPrefsStore, orderStatusLabel, slowNetwork } from "@toumun/i18n";
import { PrefsStoreProvider, useLocale, usePrefsState } from "@toumun/i18n/react";
import { useEffect, type ReactNode } from "react";
import { Platform } from "react-native";

const deviceLocale = (() => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().locale;
  } catch {
    return null;
  }
})();

/** Language and data saver, kept on the phone (same keys as the website's cookies). */
export const prefs = createPrefsStore(AsyncStorage, deviceLocale);
void prefs.load();

type WebConnection = { saveData?: boolean; effectiveType?: string };

function isSlow(state: NetInfoState): boolean {
  const web =
    Platform.OS === "web" && typeof navigator !== "undefined"
      ? (navigator as Navigator & { connection?: WebConnection }).connection
      : undefined;
  return slowNetwork({
    saveData: web?.saveData,
    effectiveType: web?.effectiveType,
    cellularGeneration: state.type === "cellular" ? state.details.cellularGeneration : null,
  });
}

/** Provides language and data saver to the app, and turns data saver on by itself on 2G / Save-Data. */
export function PrefsProvider({ children }: { children: ReactNode }) {
  useEffect(() => NetInfo.addEventListener((s) => prefs.setSlowNetwork(isSlow(s))), []);
  return <PrefsStoreProvider store={prefs}>{children}</PrefsStoreProvider>;
}

export const usePrefs = () => usePrefsState(prefs);

/** Order status in the chosen language (English keeps the server's wording). */
export function useStatusLabel() {
  const locale = useLocale();
  return (status: string, serverLabel: string) => orderStatusLabel(locale, status, serverLabel);
}
