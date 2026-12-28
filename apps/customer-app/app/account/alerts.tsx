import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { StockAlert } from "@toumun/contracts";
import { formatDate } from "@toumun/utils/date";
import { formatINR } from "@toumun/utils/money";
import { Badge, EmptyState, ErrorState, Loading, Text, color, gutter, s } from "@toumun/ui-native";
import { FlashList } from "@shopify/flash-list";
import { Image } from "expo-image";
import { router } from "expo-router";
import { Bell } from "phosphor-react-native/src/icons/Bell";
import { TrendDown } from "phosphor-react-native/src/icons/TrendDown";
import { X } from "phosphor-react-native/src/icons/X";
import { Pressable, View } from "react-native";
import { RequireAuth } from "../../src/components/require-auth";
import { useApi } from "../../src/lib/api";
import { errorMessage } from "../../src/lib/errors";
import { mediaUrl } from "../../src/lib/media";
import { usePullToRefresh } from "../../src/lib/refresh";
import type { AppTranslate as Translate } from "@toumun/i18n/app";
import { useAppT as useT } from "@toumun/i18n/app";

export default function AlertsScreen() {
  return (
    <RequireAuth next="/account/alerts">
      <AlertsBody />
    </RequireAuth>
  );
}

/** What the alert is waiting for, or what already happened, in one line. */
function statusLine(a: StockAlert, t: Translate): { text: string; tone: "success" | "neutral" } {
  if (a.notifiedAt)
    return {
      text:
        a.kind === "back_in_stock"
          ? t("app.alerts.backToldOn", { date: formatDate(a.notifiedAt) })
          : t("app.alerts.droppedToldOn", { date: formatDate(a.notifiedAt) }),
      tone: "success",
    };
  if (a.kind === "back_in_stock")
    return {
      text: a.available > 0 ? t("app.alerts.inStockNow") : t("app.alerts.waitingBack"),
      tone: a.available > 0 ? "success" : "neutral",
    };
  const target = a.targetPricePaise ?? a.pricePaise;
  return a.pricePaise < target
    ? {
        text: t("app.alerts.nowDown", { price: formatINR(a.pricePaise), target: formatINR(target) }),
        tone: "success",
      }
    : { text: t("app.alerts.tellBelow", { target: formatINR(target) }), tone: "neutral" };
}

function AlertsBody() {
  const t = useT();
  const api = useApi();
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ["engagement.alerts"],
    queryFn: () => api.engagement.alerts({}),
  });
  const refresh = usePullToRefresh(() => query.refetch());
  const remove = useMutation({
    mutationFn: (id: string) => api.engagement.removeAlert({ id }),
    onMutate: async (id) => {
      await qc.cancelQueries({ queryKey: ["engagement.alerts"] });
      const before = qc.getQueryData<StockAlert[]>(["engagement.alerts"]);
      qc.setQueryData<StockAlert[]>(["engagement.alerts"], (old = []) =>
        old.filter((a) => a.id !== id),
      );
      return { before };
    },
    onError: (_e, _id, ctx) => qc.setQueryData(["engagement.alerts"], ctx?.before),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["engagement.alerts"] });
      void qc.invalidateQueries({ queryKey: ["engagement.alertsForProduct"] });
    },
  });

  if (query.isPending) return <Loading label={t("app.alerts.loading")} />;
  if (query.isError)
    return <ErrorState message={errorMessage(query.error)} onRetry={() => query.refetch()} />;
  if (query.data.length === 0)
    return (
      <EmptyState
        title={t("app.alerts.emptyTitle")}
        body={t("app.alerts.emptyBody")}
      />
    );

  return (
    <View style={{ flex: 1 }}>
      {remove.isError ? (
        <Text
          variant="bodySm"
          tone="danger"
          style={{ paddingHorizontal: gutter, paddingTop: s(3) }}
          accessibilityLiveRegion="polite"
        >
          {errorMessage(remove.error)}
        </Text>
      ) : null}
      <FlashList
        data={query.data}
        keyExtractor={(a) => a.id}
        refreshControl={refresh}
        contentContainerStyle={{ padding: gutter, paddingBottom: s(10) }}
        ItemSeparatorComponent={() => <View style={{ height: s(3) }} />}
        renderItem={({ item }) => {
          const st = statusLine(item, t);
          const Icon = item.kind === "back_in_stock" ? Bell : TrendDown;
          return (
            <View
              style={{
                flexDirection: "row",
                gap: s(3),
                borderWidth: 1,
                borderColor: color.line,
                borderRadius: 12,
                padding: s(3),
                backgroundColor: color.surface,
              }}
            >
              <Pressable
                onPress={() => router.push(`/product/${item.product.slug}`)}
                accessibilityRole="link"
                accessibilityLabel={`${item.product.title}. ${st.text}`}
                style={{ flex: 1, flexDirection: "row", gap: s(3) }}
              >
                <View
                  style={{
                    width: 56,
                    height: 56,
                    borderRadius: 6,
                    backgroundColor: color.sunken,
                    overflow: "hidden",
                  }}
                >
                  {item.product.image ? (
                    <Image
                      source={{ uri: mediaUrl(item.product.image.key, 200) ?? undefined }}
                      style={{ width: "100%", height: "100%" }}
                      contentFit="cover"
                    />
                  ) : null}
                </View>
                <View style={{ flex: 1, gap: 4 }}>
                  <Text variant="label" numberOfLines={2}>
                    {item.product.title}
                  </Text>
                  {item.variantLabel ? (
                    <Text variant="caption" tone="ink3">
                      {item.variantLabel}
                    </Text>
                  ) : null}
                  <Badge tone="navy" icon={<Icon size={12} color={color.navy} />}>
                    {item.kind === "back_in_stock" ? t("app.alerts.backInStock") : t("app.alerts.priceDrop")}
                  </Badge>
                  <Text variant="bodySm" tone={st.tone === "success" ? "success" : "ink2"}>
                    {st.text}
                  </Text>
                </View>
              </Pressable>
              <Pressable
                onPress={() => remove.mutate(item.id)}
                accessibilityRole="button"
                accessibilityLabel={t("app.alerts.removeFor", { title: item.product.title })}
                hitSlop={10}
                style={{ padding: 4, alignSelf: "flex-start" }}
              >
                <X size={18} color={color.ink2} />
              </Pressable>
            </View>
          );
        }}
      />
    </View>
  );
}
