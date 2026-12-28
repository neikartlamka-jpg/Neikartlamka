import { useQuery } from "@tanstack/react-query";
import type { MyReturn } from "@toumun/contracts";
import { useAppT as useT } from "@toumun/i18n/app";
import { formatDate } from "@toumun/utils/date";
import { Badge, type BadgeTone, EmptyState, ErrorState, Loading, Text, color, gutter, s } from "@toumun/ui-native";
import { FlashList } from "@shopify/flash-list";
import { Image } from "expo-image";
import { router } from "expo-router";
import { CaretRight } from "phosphor-react-native/src/icons/CaretRight";
import { Pressable, View } from "react-native";
import { RequireAuth } from "../../src/components/require-auth";
import { useApi } from "../../src/lib/api";
import { errorMessage } from "../../src/lib/errors";
import { mediaUrl } from "../../src/lib/media";

export default function MyReturnsScreen() {
  return (
    <RequireAuth next="/account/returns">
      <ReturnsBody />
    </RequireAuth>
  );
}

const TONE: Record<MyReturn["status"], BadgeTone> = {
  requested: "info",
  approved: "navy",
  rejected: "danger",
  picked: "navy",
  received: "navy",
  refunded: "success",
};

function ReturnsBody() {
  const t = useT();
  const api = useApi();
  const query = useQuery({ queryKey: ["account.returns"], queryFn: () => api.account.returns({}) });

  if (query.isPending) return <Loading label={t("app.returns.loading")} />;
  if (query.isError) return <ErrorState message={errorMessage(query.error)} onRetry={() => query.refetch()} />;
  if (query.data.length === 0) return <EmptyState title={t("app.returns.emptyTitle")} body={t("app.returns.emptyBody")} />;

  return (
    <FlashList
      data={query.data}
      keyExtractor={(r) => r.id}
      contentContainerStyle={{ padding: gutter }}
      ItemSeparatorComponent={() => <View style={{ height: s(3) }} />}
      renderItem={({ item }) => (
        <Pressable
          onPress={() => router.push(`/order/${item.orderId}`)}
          accessibilityRole="button"
          style={({ pressed }) => [{ borderWidth: 1, borderColor: color.line, borderRadius: 12, padding: s(3), gap: s(2), backgroundColor: color.surface }, pressed ? { backgroundColor: color.sunken } : null]}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: s(2) }}>
            <View style={{ flex: 1 }}>
              <Text variant="label">{item.subOrderNo || item.orderNo}</Text>
              <Text variant="caption" tone="ink3">
                {item.storeName} · {t("app.returns.requestedOn", { date: formatDate(item.createdAt) })}
              </Text>
            </View>
            <CaretRight size={18} color={color.ink3} />
          </View>
          <View style={{ flexDirection: "row" }}>
            <Badge tone={TONE[item.status]}>{item.statusLabel}</Badge>
          </View>
          <View style={{ gap: s(1) }}>
            {item.items.map((it, i) => (
              <View key={`${it.title}-${i}`} style={{ flexDirection: "row", alignItems: "center", gap: s(2) }}>
                <View style={{ width: 36, height: 36, borderRadius: 6, backgroundColor: color.sunken, overflow: "hidden" }}>
                  {it.imageKey ? <Image source={{ uri: mediaUrl(it.imageKey, 200) ?? undefined }} style={{ width: "100%", height: "100%" }} contentFit="cover" /> : null}
                </View>
                <Text variant="bodySm" numberOfLines={1} style={{ flex: 1 }}>
                  {it.title}
                </Text>
                <Text variant="caption" tone="ink3">
                  {t("app.checkout.qty", { qty: it.qty })}
                </Text>
              </View>
            ))}
          </View>
          {item.note ? (
            <Text variant="bodySm" tone="ink2">
              {t("app.returns.yourNote", { note: item.note })}
            </Text>
          ) : null}
          {item.decisionNote ? (
            <Text variant="bodySm" tone="ink2">
              {t("app.returns.fromShop", { note: item.decisionNote })}
            </Text>
          ) : null}
        </Pressable>
      )}
    />
  );
}
