import Constants from "expo-constants";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import { router } from "expo-router";
import { useEffect } from "react";
import { Platform, Vibration } from "react-native";
import { ts } from "@toumun/i18n/seller";
import { createClient } from "./api";
import { acknowledgeNewOrders, ringForNewOrder } from "./new-order-ring";
import { routeForSellerWebPath } from "./web-links";

/**
 * Push notifications for order updates. After sign-in the app asks once for permission, gets its
 * Expo push token and saves it to the API (devices.register); on sign-out it removes it. Does
 * nothing on simulators, on the web, or when the EAS project id is not configured yet.
 *
 * A new order must be heard (phase1plan.md, SA5; gaps SAP1): it comes on the "new_order_ring" Android channel
 * (max importance, the NEIKart ringtone, long vibration) and with that sound on iOS (apps/api/src/lib/push.ts).
 * While the app is open it rings in the app until the seller taps "Seen" or opens it (lib/new-order-ring.ts,
 * components/new-order-alert.tsx). Other updates stay quiet in the foreground.
 */

const NEW_ORDER_TEMPLATES = new Set(["seller.new_order"]);
/** Three long pulses: hard to miss at a busy counter, short enough not to annoy. */
const NEW_ORDER_VIBRATION = [0, 600, 250, 600, 250, 600];
/** Same names as NEW_ORDER_PUSH in the API and the `sounds` entry in app.config.ts. */
const NEW_ORDER_CHANNEL = "new_order_ring";
const NEW_ORDER_SOUND = "new_order.wav";
/** The first builds' channel, with the default sound. Android can't change a channel's sound, so it goes. */
const OLD_NEW_ORDER_CHANNEL = "new_orders";

const isNewOrder = (n: Notifications.Notification) =>
  NEW_ORDER_TEMPLATES.has(String(n.request.content.data?.templateCode ?? ""));

Notifications.setNotificationHandler({
  handleNotification: async (n) => {
    const newOrder = isNewOrder(n);
    const content = n.request.content;
    // Rings (and vibrates) in the app until acknowledged; the notification's own sound only if that failed.
    const ringing = newOrder
      ? await ringForNewOrder({
          title: content.title ?? ts("seller.orders.alert.newOrderPlain"),
          body: content.body ?? "",
          href: typeof content.data?.href === "string" ? content.data.href : null,
        })
      : false;
    return {
      // The in-app "Seen" bar replaces the banner while the app rings.
      shouldShowBanner: !ringing,
      shouldShowList: true,
      shouldPlaySound: newOrder && !ringing,
      shouldSetBadge: false,
      priority: newOrder
        ? Notifications.AndroidNotificationPriority.MAX
        : Notifications.AndroidNotificationPriority.DEFAULT,
    };
  },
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

export async function registerForPush(authToken: string): Promise<void> {
  try {
    if (Platform.OS === "web" || !Device.isDevice) return;
    const id = projectId();
    if (!id) return;
    if (Platform.OS === "android") {
      await Notifications.setNotificationChannelAsync("orders", {
        name: ts("seller.orders.push.channelUpdates"),
        importance: Notifications.AndroidImportance.HIGH,
      });
      await Notifications.deleteNotificationChannelAsync(OLD_NEW_ORDER_CHANNEL).catch(
        () => undefined,
      );
      await Notifications.setNotificationChannelAsync(NEW_ORDER_CHANNEL, {
        name: ts("seller.orders.push.channelNew"),
        description: ts("seller.orders.push.channelNewDescription"),
        importance: Notifications.AndroidImportance.MAX,
        sound: NEW_ORDER_SOUND,
        vibrationPattern: NEW_ORDER_VIBRATION,
        enableVibrate: true,
        lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
        audioAttributes: { usage: Notifications.AndroidAudioUsage.NOTIFICATION_RINGTONE },
      });
    }
    let { status } = await Notifications.getPermissionsAsync();
    if (status !== "granted") status = (await Notifications.requestPermissionsAsync()).status;
    if (status !== "granted") return;
    const { data } = await Notifications.getExpoPushTokenAsync({ projectId: id });
    await createClient(authToken).devices.register({
      token: data,
      platform: Platform.OS === "ios" ? "ios" : "android",
      app: "seller",
      appVersion: Constants.expoConfig?.version,
    });
    current = data;
  } catch {
    // Push is a nice-to-have: never block sign-in on it.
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

/** Maps a seller-website path from a notification to a screen in this app. */
export function notificationRoute(href: unknown): string | null {
  if (typeof href !== "string" || !href) return null;
  return routeForSellerWebPath(href);
}

/** Tapping a notification opens the screen it is about — also when the tap launched the app from closed. */
export function useOpenNotificationTaps(ready: boolean): void {
  useEffect(() => {
    if (!ready || Platform.OS === "web") return;
    const open = (r: Notifications.NotificationResponse) => {
      if (r.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
      Vibration.cancel();
      // Opening a new-order notification counts as "Seen".
      if (isNewOrder(r.notification)) acknowledgeNewOrders();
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
