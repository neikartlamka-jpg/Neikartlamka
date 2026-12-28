import { useQuery } from "@tanstack/react-query";
import { useAppT as useT } from "@toumun/i18n/app";
import { formatDate } from "@toumun/utils/date";
import { Badge, EmptyState, ErrorState, Loading, Text, color, gutter, s } from "@toumun/ui-native";
import { FlashList } from "@shopify/flash-list";
import { router } from "expo-router";
import { View } from "react-native";
import { RequireAuth } from "../../src/components/require-auth";
import { useApi } from "../../src/lib/api";
import { errorMessage } from "../../src/lib/errors";

export default function MyCouponsScreen() {
  return (
    <RequireAuth next="/account/coupons">
      <CouponsBody />
    </RequireAuth>
  );
}

function CouponsBody() {
  const t = useT();
  const api = useApi();
  const query = useQuery({ queryKey: ["account.coupons"], queryFn: () => api.account.coupons({}) });

  if (query.isPending) return <Loading label={t("app.coupons.loading")} />;
  if (query.isError) return <ErrorState message={errorMessage(query.error)} onRetry={() => query.refetch()} />;
  if (query.data.length === 0) return <EmptyState title={t("app.coupons.emptyTitle")} body={t("app.coupons.emptyBody")} />;

  return (
    <FlashList
      data={query.data}
      keyExtractor={(c) => c.code}
      contentContainerStyle={{ padding: gutter }}
      ListHeaderComponent={
        <Text variant="bodySm" tone="ink2" style={{ marginBottom: s(3) }}>
          {t("app.coupons.howTo")}
        </Text>
      }
      ItemSeparatorComponent={() => <View style={{ height: s(3) }} />}
      renderItem={({ item }) => (
        <View style={{ borderWidth: 1, borderColor: color.line, borderRadius: 12, padding: s(3), gap: s(2), backgroundColor: color.surface }}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: s(2) }}>
            <View
              style={{ borderWidth: 1, borderStyle: "dashed", borderColor: color.navy, backgroundColor: color.navySubtle, borderRadius: 8, paddingHorizontal: s(3), paddingVertical: s(1) }}
            >
              <Text variant="label" weight="semibold" selectable accessibilityLabel={t("app.coupons.codeA11y", { code: item.code })} style={{ color: color.navy, letterSpacing: 1 }}>
                {item.code}
              </Text>
            </View>
            {item.firstOrderOnly ? <Badge tone="info">{t("app.coupons.firstOrderOnly")}</Badge> : null}
          </View>
          <Text variant="label">{item.title}</Text>
          <Text variant="bodySm" tone="ink2">
            {item.summary}
          </Text>
          <Text variant="caption" tone="ink3">
            {[
              item.validTo ? t("app.coupons.validTill", { date: formatDate(item.validTo) }) : t("app.coupons.noExpiry"),
              t("app.coupons.usesLeft", { count: item.usesLeft }),
            ].join(" · ")}
          </Text>
          {item.store ? (
            <Text variant="caption" tone="ink2" onPress={() => router.push(`/shop/${item.store?.slug ?? ""}`)} accessibilityRole="link">
              {t("app.coupons.onlyAt", { name: item.store.name })}
            </Text>
          ) : null}
        </View>
      )}
    />
  );
}
