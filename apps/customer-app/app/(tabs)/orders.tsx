import { OfflineBanner } from "../../src/components/offline-banner";
import { useQuery } from "@tanstack/react-query";
import { useAppT as useT } from "@toumun/i18n/app";
import { statusTone } from "@toumun/domain";
import { formatRelativeDay } from "@toumun/utils/date";
import { formatINR } from "@toumun/utils/money";
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  Loading,
  Text,
  color,
  gutter,
  s,
} from "@toumun/ui-native";
import { FlashList } from "@shopify/flash-list";
import { Image } from "expo-image";
import { router } from "expo-router";
import { CaretRight } from "phosphor-react-native/src/icons/CaretRight";
import { Pressable, View } from "react-native";
import { RequireAuth } from "../../src/components/require-auth";
import { useApi } from "../../src/lib/api";
import { useStatusLabel } from "../../src/lib/prefs";
import { errorMessage } from "../../src/lib/errors";
import { mediaUrl } from "../../src/lib/media";
import { usePullToRefresh } from "../../src/lib/refresh";
import { useIsWide } from "../../src/lib/layout";
import { OrderDetailBody } from "../order/[id]";
import { useState } from "react";

export default function OrdersScreen() {
  return (
    <RequireAuth next="/(tabs)/orders">
      <OrdersList />
    </RequireAuth>
  );
}

function OrdersList() {
  const t = useT();
  const statusLabel = useStatusLabel();
  const api = useApi();
  const query = useQuery({ queryKey: ["orders.list"], queryFn: () => api.orders.list({}) });
  const refreshControl = usePullToRefresh(query.refetch);
  const wide = useIsWide();
  const [selected, setSelected] = useState<string | null>(null);

  if (query.isPending) return <Loading label={t("app.orders.loading")} />;
  if (!query.data)
    return <ErrorState message={errorMessage(query.error)} onRetry={() => query.refetch()} />;

  if (query.data.length === 0) {
    return (
      <EmptyState
        title={t("app.orders.emptyTitle")}
        body={t("app.orders.emptyBody")}
        action={<Button title={t("cart.startShopping")} onPress={() => router.push("/(tabs)")} />}
      />
    );
  }

  const orders = query.data;
  const shown = wide ? (orders.find((o) => o.id === selected) ?? orders[0]) : undefined;

  const list = (
    <FlashList
      data={orders}
      keyExtractor={(o) => o.id}
      refreshControl={refreshControl}
      contentContainerStyle={{ padding: gutter, gap: s(3) }}
      ListHeaderComponent={<OfflineBanner style={{ marginBottom: s(3) }} />}
      renderItem={({ item }) => (
        <Pressable
          onPress={() => (wide ? setSelected(item.id) : router.push(`/order/${item.id}`))}
          accessibilityRole="button"
          accessibilityState={wide ? { selected: shown?.id === item.id } : undefined}
          style={({ pressed }) => [
            {
              borderWidth: 1,
              borderColor: color.line,
              borderRadius: 12,
              padding: s(3),
              gap: s(2),
              backgroundColor: color.surface,
            },
            wide && shown?.id === item.id ? { borderColor: color.navy, borderWidth: 2 } : null,
            pressed ? { backgroundColor: color.sunken } : null,
          ]}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: s(2) }}>
            <View style={{ flexDirection: "row" }}>
              {item.images.slice(0, 4).map((key, i) => (
                <View
                  key={`${key}-${i}`}
                  style={{
                    width: 44,
                    height: 44,
                    borderRadius: 8,
                    backgroundColor: color.sunken,
                    marginLeft: i > 0 ? -10 : 0,
                    borderWidth: 2,
                    borderColor: color.surface,
                    overflow: "hidden",
                  }}
                >
                  <Image
                    source={{ uri: mediaUrl(key, 200) ?? undefined }}
                    style={{ width: "100%", height: "100%" }}
                    contentFit="cover"
                  />
                </View>
              ))}
            </View>
            <View style={{ flex: 1 }}>
              <Text variant="label">{item.orderNo}</Text>
              <Text variant="caption" tone="ink3">
                {formatRelativeDay(item.placedAt)} · {item.stores.join(", ")}
              </Text>
            </View>
            <CaretRight size={18} color={color.ink3} />
          </View>
          <View
            style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}
          >
            <Badge tone={statusTone(item.status)}>
              {statusLabel(item.status, item.statusLabel)}
            </Badge>
            <Text variant="bodySm" weight="semibold" tabular>
              {formatINR(item.totalPaise)}
            </Text>
          </View>
        </Pressable>
      )}
    />
  );

  if (!wide || !shown) return list;
  // Tablet: list on the left, the chosen order beside it.
  return (
    <View style={{ flex: 1, flexDirection: "row" }}>
      <View style={{ width: 380, borderRightWidth: 1, borderRightColor: color.line }}>{list}</View>
      <View style={{ flex: 1 }}>
        <OrderDetailBody key={shown.id} orderId={shown.id} embedded />
      </View>
    </View>
  );
}
