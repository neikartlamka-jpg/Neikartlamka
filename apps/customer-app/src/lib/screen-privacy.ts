import { useEffect } from "react";
import { Platform } from "react-native";
import {
  allowScreenCaptureAsync,
  enableAppSwitcherProtectionAsync,
  preventScreenCaptureAsync,
} from "expo-screen-capture";

/**
 * Screens that show a sign-in or security code, payment details or a payout account (phase3plan.md section 6,
 * MASVS): no screenshots or screen recording while they are open (Android FLAG_SECURE; iOS hides the content
 * from recordings). Each screen uses its own key, so leaving one doesn't lift the block another still holds.
 * Nothing happens on the web build.
 */
export function useSensitiveScreen(key: string): void {
  useEffect(() => {
    if (Platform.OS === "web") return;
    void preventScreenCaptureAsync(key).catch(() => {});
    return () => {
      void allowScreenCaptureAsync(key).catch(() => {});
    };
  }, [key]);
}

/** iOS: blur the app's picture in the app switcher (Android's FLAG_SECURE already blanks it on the screens above). */
export function protectAppSwitcher(): void {
  if (Platform.OS !== "ios") return;
  void enableAppSwitcherProtectionAsync(0.9).catch(() => {});
}
