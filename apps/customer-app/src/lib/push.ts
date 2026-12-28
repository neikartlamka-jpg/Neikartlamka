import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import { router } from "expo-router";
import { useEffect } from "react";
import { Platform } from "react-native";
import { createClient } from "./api-client-factory";
import { tNow } from "./i18n";
import { routeForWebPath } from "./links";

/**
 * Push notifications for order updates. The app never asks at launch or sign-in: the order-placed
 * screen offers "Get updates" once, after the first order (phase1plan.md, A12). Once allowed, every
 * sign-in quietly saves the Expo push token to the API (devices.register); sign-out removes it.
 * Tapping a notification opens what it is about (usually the order). Does nothing on simulators, on
 * the web, or when the EAS project id is not configured yet.
 */

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: false,
    shouldSetBadge: false,
  }),
});

let current: string | null = null;

function projectId(): string | undefined {
  const extra = Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined;
  return (
    extra?.eas?.projectId ??
    Constants.easConfig?.projectId ??
    process.env.EXPO_PUBLIC_EAS_PROJECT_ID
  );
}

const ASKED_KEY = "tb_push_asked";

/** True when the "Get updates" offer should show: a real phone, never asked before, not yet allowed. */
export async function shouldOfferPush(): Promise<boolean> {
  if (Platform.OS === "web" || !Device.isDevice || !projectId()) return false;
  try {
    if (await AsyncStorage.getItem(ASKED_KEY)) return false;
    const { status, canAskAgain } = await Notifications.getPermissionsAsync();
    return status !== "granted" && canAskAgain;
  } catch {
    return false;
  }
}

/** Remembers the offer was answered (either way), so it never shows again. */
export async function markPushOffered(): Promise<void> {
  await AsyncStorage.setItem(ASKED_KEY, "1").catch(() => undefined);
}

/**
 * Saves this phone's push token for the signed-in customer. With `ask`, shows the system prompt if needed
 * (only from the order-placed screen); without it, registers only when permission was already given.
 * Returns whether notifications are on.
 */
export async function registerForPush(
  authToken: string,
  { ask = false }: { ask?: boolean } = {},
): Promise<boolean> {
  try {
    if (Platform.OS === "web" || !Device.isDevice) return false;
    const id = projectId();
    if (!id) return false;
    if (Platform.OS === "android") {
      await Notifications.setNotificationChannelAsync("orders", {
        name: tNow()("app.push.channelName"),
        importance: Notifications.AndroidImportance.HIGH,
      });
    }
    let { status } = await Notifications.getPermissionsAsync();
    if (status !== "granted" && ask)
      status = (await Notifications.requestPermissionsAsync()).status;
    if (status !== "granted") return false;
    const { data } = await Notifications.getExpoPushTokenAsync({ projectId: id });
    await createClient(authToken).devices.register({
      token: data,
      platform: Platform.OS === "ios" ? "ios" : "android",
      app: "customer",
      appVersion: Constants.expoConfig?.version,
    });
    current = data;
    return true;
  } catch {
    // Push is a nice-to-have: never block sign-in on it.
    return false;
  }
}

export async function unregisterPush(authToken: string): Promise<void> {
  if (!current) return;
  try {
    await createClient(authToken).devices.unregister({ token: current });
  } catch {
    // The worker also removes tokens Expo reports as no longer registered.
  }
  current = null;
}

/** Maps a website path from a notification ("/orders/<id>", "/account/returns", "/p/slug") to a route in this app. */
export function notificationRoute(href: unknown): string | null {
  if (typeof href !== "string" || !href) return null;
  return routeForWebPath(href);
}

/**
 * Tapping a notification opens what it is about — also when the tap launched the app from closed.
 * Mount once in the root layout, after the navigator renders.
 */
export function useOpenNotificationTaps(ready: boolean): void {
  useEffect(() => {
    if (!ready || Platform.OS === "web") return;
    const open = (r: Notifications.NotificationResponse) => {
      if (r.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
      const route = notificationRoute(r.notification.request.content.data?.href);
      Notifications.clearLastNotificationResponse();
      if (route) router.push(route as never);
    };
    const last = Notifications.getLastNotificationResponse();
    if (last) open(last);
    const sub = Notifications.addNotificationResponseReceivedListener(open);
    return () => sub.remove();
  }, [ready]);
}
