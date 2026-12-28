import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { InAppNotification } from "@toumun/contracts";
import { useAppT as useT } from "@toumun/i18n/app";
import { formatRelativeDay, formatTime } from "@toumun/utils/date";
import { Button, EmptyState, ErrorState, Loading, Text, color, gutter, s } from "@toumun/ui-native";
import { FlashList } from "@shopify/flash-list";
import { router } from "expo-router";
import { Pressable, View } from "react-native";
import { RequireAuth } from "../../src/components/require-auth";
import { useApi } from "../../src/lib/api";
import { errorMessage } from "../../src/lib/errors";
import { resolveHref } from "../../src/lib/links";

export default function NotificationsScreen() {
  return (
    <RequireAuth next="/account/notifications">
      <NotificationsBody />
    </RequireAuth>
  );
}

/** Maps a website path from a notification to a route in this app, or null when there is nothing to open. */
function appRoute(href: string | null): string | null {
  if (!href) return null;
  const path = href.replace(/^https?:\/\/[^/]+/, "");
  const order = /^\/orders\/([0-9a-fA-F-]{8,})/.exec(path);
  if (order) return `/order/${order[1]}`;
  if (path === "/orders" || path.startsWith("/orders?")) return "/(tabs)/orders";
  if (path.startsWith("/account/")) return path.split("?")[0] ?? null;
  if (/^\/(p|s|c)\//.test(path) || path.startsWith("/search")) return resolveHref(path);
  return null;
}

function NotificationsBody() {
  const t = useT();
  const api = useApi();
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: ["notifications.list"], queryFn: () => api.notifications.list({ unreadOnly: false, limit: 50 }) });

  function refresh() {
    void queryClient.invalidateQueries({ queryKey: ["notifications.list"] });
    void queryClient.invalidateQueries({ queryKey: ["notifications.unreadCount"] });
  }

  const markRead = useMutation({ mutationFn: (id: string) => api.notifications.markRead({ ids: [id] }), onSuccess: refresh });
  const markAll = useMutation({ mutationFn: () => api.notifications.markAllRead({}), onSuccess: refresh });

  function open(n: InAppNotification) {
    if (!n.readAt) markRead.mutate(n.id);
    const route = appRoute(n.href);
    if (route) router.push(route);
  }

  if (query.isPending) return <Loading label={t("app.notifications.loading")} />;
  if (query.isError) return <ErrorState message={errorMessage(query.error)} onRetry={() => query.refetch()} />;
  const { items, unread } = query.data;

  return (
    <View style={{ flex: 1 }}>
      {items.length === 0 ? (
        <EmptyState title={t("app.notifications.emptyTitle")} body={t("app.notifications.emptyBody")} />
      ) : (
        <FlashList
          data={items}
          keyExtractor={(n) => n.id}
          contentContainerStyle={{ padding: gutter }}
          ListHeaderComponent={
            unread > 0 ? (
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: s(3) }}>
                <Text variant="bodySm" tone="ink2">
                  {t("app.notifications.unread", { count: unread })}
                </Text>
                <Button title={t("app.notifications.markAll")} size="sm" variant="secondary" loading={markAll.isPending} onPress={() => markAll.mutate()} />
              </View>
            ) : null
          }
          ItemSeparatorComponent={() => <View style={{ height: s(2) }} />}
          renderItem={({ item }) => {
            const isUnread = !item.readAt;
            return (
              <Pressable
                onPress={() => open(item)}
                accessibilityRole="button"
                accessibilityLabel={
                  isUnread
                    ? t("app.notifications.unreadItemA11y", { title: item.title, body: item.body })
                    : `${item.title}. ${item.body}`
                }
                style={({ pressed }) => [
                  {
                    flexDirection: "row",
                    gap: s(2),
                    borderWidth: 1,
                    borderColor: isUnread ? color.navy : color.line,
                    borderRadius: 12,
                    padding: s(3),
                    backgroundColor: isUnread ? color.navySubtle : color.surface,
                  },
                  pressed ? { backgroundColor: color.sunken } : null,
                ]}
              >
                <View style={{ width: 8, height: 8, borderRadius: 4, marginTop: 6, backgroundColor: isUnread ? color.navy : "transparent" }} />
                <View style={{ flex: 1, gap: 2 }}>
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
      {markAll.isError ? (
        <Text variant="bodySm" tone="danger" style={{ padding: gutter }}>
          {errorMessage(markAll.error)}
        </Text>
      ) : null}
    </View>
  );
}
