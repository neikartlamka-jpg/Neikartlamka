import { StyleSheet, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { Bell } from "phosphor-react-native/src/icons/Bell";
import { IconButton, Text, color } from "@toumun/ui-native";
import { ts } from "@toumun/i18n/seller";
import { useAuth } from "../lib/auth-context";

export const UNREAD_KEY = ["notifications", "unreadCount"] as const;

/** Unread in-app notifications for the signed-in member, refreshed every minute. */
export function useUnreadNotifications(enabled = true) {
  const { api } = useAuth();
  return useQuery({
    queryKey: UNREAD_KEY,
    queryFn: () => api.notifications.unreadCount({}),
    enabled,
    refetchInterval: enabled ? 60_000 : false,
  });
}

/** The bell on Today: opens Notifications and shows how many are unread. */
export function NotificationBell() {
  const router = useRouter();
  const unread = useUnreadNotifications().data?.unread ?? 0;
  return (
    <IconButton
      label={
        unread
          ? ts("seller.notifications.bellUnread", { count: unread })
          : ts("seller.notifications.title")
      }
      onPress={() => router.push("/notifications")}
    >
      <Bell size={24} color={color.ink} />
      {unread ? (
        <View style={styles.badge} pointerEvents="none">
          <Text variant="caption" weight="semibold" style={styles.badgeText} tabular>
            {unread > 99 ? "99+" : String(unread)}
          </Text>
        </View>
      ) : null}
    </IconButton>
  );
}

const styles = StyleSheet.create({
  badge: {
    position: "absolute",
    top: 6,
    right: 4,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 4,
    borderRadius: 9,
    backgroundColor: color.danger,
    borderWidth: 2,
    borderColor: color.canvas,
    alignItems: "center",
    justifyContent: "center",
  },
  badgeText: { color: color.surface, fontSize: 10, lineHeight: 12 },
});
