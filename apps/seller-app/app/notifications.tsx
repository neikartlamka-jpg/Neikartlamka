import { Pressable, RefreshControl, StyleSheet, View } from "react-native";
import { FlashList } from "@shopify/flash-list";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Redirect, router } from "expo-router";
import type { InAppNotification } from "@toumun/contracts";
import { formatRelativeDay, formatTime } from "@toumun/utils/date";
import { ts } from "@toumun/i18n/seller";
import { Button, EmptyState, ErrorState, Loading, Text, color, gutter, s } from "@toumun/ui-native";
import { UNREAD_KEY } from "../src/components/notification-bell";
import { ScreenHeader } from "../src/components/screen";
import { useAuth } from "../src/lib/auth-context";
import { notificationRoute } from "../src/lib/push";

const LIST_KEY = ["notifications", "list"] as const;

/** Seller notification centre (S8): new orders, returns, stock and payouts, newest first. */
export default function NotificationsScreen() {
  const { api, me, loading } = useAuth();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: LIST_KEY,
    queryFn: () => api.notifications.list({ unreadOnly: false, limit: 50 }),
    enabled: Boolean(me),
  });

  function refresh() {
    void queryClient.invalidateQueries({ queryKey: LIST_KEY });
    void queryClient.invalidateQueries({ queryKey: UNREAD_KEY });
  }

  const markRead = useMutation({
    mutationFn: (id: string) => api.notifications.markRead({ ids: [id] }),
    onSuccess: refresh,
  });
  const markAll = useMutation({
    mutationFn: () => api.notifications.markAllRead({}),
    onSuccess: refresh,
  });

  function open(n: InAppNotification) {
    if (!n.readAt) markRead.mutate(n.id);
    const route = notificationRoute(n.href);
    if (route) router.push(route as never);
  }

  if (loading) return <Loading label={ts("seller.common.loading")} />;
  if (!me) return <Redirect href="/" />;

  return (
    <View style={styles.flex}>
      <ScreenHeader title={ts("seller.notifications.title")} />
      {query.isPending ? (
        <Loading label={ts("seller.notifications.loading")} />
      ) : query.isError ? (
        <ErrorState
          message={ts("seller.notifications.loadFailed")}
          onRetry={() => void query.refetch()}
        />
      ) : query.data.items.length === 0 ? (
        <EmptyState
          title={ts("seller.notifications.empty")}
          body={ts("seller.notifications.emptyBody")}
        />
      ) : (
        <FlashList
          data={query.data.items}
          keyExtractor={(n) => n.id}
          contentContainerStyle={styles.list}
          refreshControl={
            <RefreshControl
              refreshing={query.isRefetching}
              onRefresh={() => void query.refetch()}
            />
          }
          ListHeaderComponent={
            <View style={styles.header}>
              <Text variant="bodySm" tone="ink2" accessibilityLiveRegion="polite">
                {query.data.unread === 0
                  ? ts("seller.notifications.allCaughtUp")
                  : ts("seller.notifications.unreadCount", { count: query.data.unread })}
              </Text>
              {query.data.unread > 0 ? (
                <Button
                  title={ts("seller.notifications.markAllRead")}
                  size="sm"
                  variant="secondary"
                  loading={markAll.isPending}
                  onPress={() => markAll.mutate()}
                />
              ) : null}
            </View>
          }
          ListFooterComponent={
            markAll.isError ? (
              <Text variant="bodySm" tone="danger" style={styles.footer}>
                {ts("seller.notifications.markFailed")}
              </Text>
            ) : null
          }
          ItemSeparatorComponent={() => <View style={styles.separator} />}
          renderItem={({ item }) => {
            const isUnread = !item.readAt;
            return (
              <Pressable
                onPress={() => open(item)}
                accessibilityRole="button"
                accessibilityLabel={`${isUnread ? `${ts("seller.notifications.unreadPrefix")} ` : ""}${item.title}. ${item.body}`}
                style={({ pressed }) => [
                  styles.item,
                  isUnread ? styles.itemUnread : null,
                  pressed ? styles.itemPressed : null,
                ]}
              >
                <View style={[styles.dot, isUnread ? styles.dotUnread : null]} />
                <View style={styles.itemBody}>
                  <Text variant="label">{item.title}</Text>
                  <Text variant="bodySm" tone="ink2">
                    {item.body}
                  </Text>
                  <Text variant="caption" tone="ink3">
                    {formatRelativeDay(item.createdAt)}, {formatTime(item.createdAt)}
                  </Text>
                </View>
              </Pressable>
            );
          }}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  list: { padding: gutter, paddingBottom: s(10) },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: 44,
    marginBottom: s(3),
  },
  footer: { marginTop: s(3) },
  separator: { height: s(2) },
  item: {
    flexDirection: "row",
    gap: s(2),
    borderWidth: 1,
    borderColor: color.line,
    borderRadius: 12,
    padding: s(3),
    backgroundColor: color.surface,
  },
  itemUnread: { borderColor: color.navy, backgroundColor: color.navySubtle },
  itemPressed: { backgroundColor: color.sunken },
  dot: { width: 8, height: 8, borderRadius: 4, marginTop: 6, backgroundColor: "transparent" },
  dotUnread: { backgroundColor: color.navy },
  itemBody: { flex: 1, gap: 2 },
});
