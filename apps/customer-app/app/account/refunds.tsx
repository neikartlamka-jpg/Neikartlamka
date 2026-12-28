import { useQuery } from "@tanstack/react-query";
import type { MyRefund } from "@toumun/contracts";
import { useAppT as useT } from "@toumun/i18n/app";
import { formatDate } from "@toumun/utils/date";
import { formatINR } from "@toumun/utils/money";
import { Badge, type BadgeTone, Card, EmptyState, ErrorState, Loading, Text, color, gutter, s } from "@toumun/ui-native";
import { FlashList } from "@shopify/flash-list";
import { router } from "expo-router";
import { Pressable, View } from "react-native";
import { RequireAuth } from "../../src/components/require-auth";
import { useApi } from "../../src/lib/api";
import { errorMessage } from "../../src/lib/errors";

export default function MyRefundsScreen() {
  return (
    <RequireAuth next="/account/refunds">
      <RefundsBody />
    </RequireAuth>
  );
}

const TONE: Record<MyRefund["status"], BadgeTone> = {
  awaiting_approval: "info",
  pending: "warning",
  processed: "success",
  failed: "danger",
  rejected: "danger",
};

function RefundsBody() {
  const t = useT();
  const api = useApi();
  const query = useQuery({ queryKey: ["account.refunds"], queryFn: () => api.account.refunds({}) });

  if (query.isPending) return <Loading label={t("app.refunds.loading")} />;
  if (query.isError) return <ErrorState message={errorMessage(query.error)} onRetry={() => query.refetch()} />;
  const { items, pendingPaise, refundedPaise } = query.data;

  const totals = (
    <View style={{ flexDirection: "row", gap: s(3), marginBottom: s(3) }}>
      <Card style={{ flex: 1, gap: 2 }}>
        <Text variant="caption" tone="ink3">
          {t("app.refunds.onTheWay")}
        </Text>
        <Text variant="h3" tabular>
          {formatINR(pendingPaise)}
        </Text>
      </Card>
      <Card style={{ flex: 1, gap: 2 }}>
        <Text variant="caption" tone="ink3">
          {t("orderStatus.refunded")}
        </Text>
        <Text variant="h3" tone="success" tabular>
          {formatINR(refundedPaise)}
        </Text>
      </Card>
    </View>
  );

  if (items.length === 0) {
    return (
      <View style={{ flex: 1, padding: gutter }}>
        {totals}
        <EmptyState title={t("app.refunds.emptyTitle")} body={t("app.refunds.emptyBody")} />
      </View>
    );
  }

  return (
    <FlashList
      data={items}
      keyExtractor={(r) => r.id}
      contentContainerStyle={{ padding: gutter }}
      ListHeaderComponent={totals}
      ItemSeparatorComponent={() => <View style={{ height: s(3) }} />}
      renderItem={({ item }) => (
        <Pressable
          onPress={() => router.push(`/order/${item.orderId}`)}
          accessibilityRole="button"
          style={({ pressed }) => [{ borderWidth: 1, borderColor: color.line, borderRadius: 12, padding: s(3), gap: s(2), backgroundColor: color.surface }, pressed ? { backgroundColor: color.sunken } : null]}
        >
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: s(2) }}>
            <View style={{ flex: 1 }}>
              <Text variant="label">{item.subOrderNo || item.orderNo}</Text>
              <Text variant="caption" tone="ink3">
                {item.storeName} · {formatDate(item.createdAt)}
              </Text>
            </View>
            <Text variant="body" weight="semibold" tabular>
              {formatINR(item.amountPaise)}
            </Text>
          </View>
          <View style={{ flexDirection: "row" }}>
            <Badge tone={TONE[item.status]}>{item.statusLabel}</Badge>
          </View>
          <Text variant="bodySm" tone="ink2">
            {item.note}
          </Text>
          {item.reason ? (
            <Text variant="caption" tone="ink3">
              {t("app.return.reason", { reason: item.reason })}
            </Text>
          ) : null}
        </Pressable>
      )}
    />
  );
}
