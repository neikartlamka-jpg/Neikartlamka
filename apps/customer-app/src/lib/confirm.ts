import { Alert, Platform } from "react-native";
import { tNow } from "./i18n";

/**
 * A yes/no confirmation that works everywhere. React Native Web's Alert.alert does nothing,
 * so on web this falls back to the browser's confirm dialog.
 */
export function confirmAction(opts: { title: string; message: string; confirmText: string; destructive?: boolean; onConfirm: () => void }): void {
  if (Platform.OS === "web") {
    const ok = typeof window !== "undefined" && typeof window.confirm === "function" ? window.confirm(`${opts.title}\n\n${opts.message}`) : true;
    if (ok) opts.onConfirm();
    return;
  }
  Alert.alert(opts.title, opts.message, [
    { text: tNow()("common.cancel"), style: "cancel" },
    { text: opts.confirmText, style: opts.destructive ? "destructive" : "default", onPress: opts.onConfirm },
  ]);
}

/** A one-button message that also shows on web. */
export function notify(title: string, message: string): void {
  if (Platform.OS === "web") {
    if (typeof window !== "undefined" && typeof window.alert === "function") window.alert(`${title}\n\n${message}`);
    return;
  }
  Alert.alert(title, message);
}
