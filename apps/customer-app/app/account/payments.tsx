import { useQuery } from "@tanstack/react-query";
import { useAppT as useT } from "@toumun/i18n/app";
import { formatDate, formatDateTime } from "@toumun/utils/date";
import { formatINR } from "@toumun/utils/money";
import { Badge, type BadgeTone, EmptyState, ErrorState, KeyValue, Loading, Text, color, gutter, s } from "@toumun/ui-native";
import { FlashList } from "@shopify/flash-list";
import { router } from "expo-router";
import { CaretRight } from "phosphor-react-native/src/icons/CaretRight";
import { Pressable, View } from "react-native";
import { RequireAuth } from "../../src/components/require-auth";
import { useApi } from "../../src/lib/api";
import { errorMessage } from "../../src/lib/errors";

export default function MyPaymentsScreen() {
  return (
    <RequireAuth next="/account/payments">
      <PaymentsBody />
    </RequireAuth>
  );
}

function toneFor(status: string): BadgeTone {
  if (/paid|captured|success|refunded|collected/i.test(status)) return "success";
  if (/fail|cancel/i.test(status)) return "danger";
  if (/pending|created|authori[sz]ed|due/i.test(status)) return "warning";
  return "neutral";
}

function PaymentsBody() {
  const t = useT();
  const api = useApi();
  const query = useQuery({ queryKey: ["account.payments"], queryFn: () => api.account.payments({}) });

  if (query.isPending) return <Loading label={t("app.payments.loading")} />;
  if (query.isError) return <ErrorState message={errorMessage(query.error)} onRetry={() => query.refetch()} />;
  if (query.data.length === 0) return <EmptyState title={t("app.payments.emptyTitle")} body={t("app.payments.emptyBody")} />;

  return (
    <FlashList
      data={query.data}
      keyExtractor={(p) => p.orderId}
      contentContainerStyle={{ padding: gutter }}
      ItemSeparatorComponent={() => <View style={{ height: s(3) }} />}
      renderItem={({ item }) => (
        <View style={{ borderWidth: 1, borderColor: color.line, borderRadius: 12, padding: s(3), gap: s(2), backgroundColor: color.surface }}>
          <Pressable onPress={() => router.push(`/order/${item.orderId}`)} accessibilityRole="link" style={{ flexDirection: "row", alignItems: "center", gap: s(2) }}>
            <View style={{ flex: 1 }}>
              <Text variant="label">{item.orderNo}</Text>
              <Text variant="caption" tone="ink3">
                {formatDate(item.placedAt)} · {item.method === "cod" ? t("checkout.cod") : t("app.payments.paidOnline")}
              </Text>
            </View>
            <CaretRight size={18} color={color.ink3} />
          </Pressable>
          <View style={{ flexDirection: "row" }}>
            <Badge tone={toneFor(item.status)}>{item.statusLabel}</Badge>
          </View>
          <View style={{ gap: 2 }}>
            <KeyValue label={t("app.payments.orderTotal")} value={formatINR(item.totalPaise)} strong />
            {item.refundedPaise > 0 ? <KeyValue label={t("orderStatus.refunded")} value={formatINR(item.refundedPaise)} tone="success" /> : null}
          </View>
          {item.attempts.length > 0 ? (
            <View style={{ gap: s(2), borderTopWidth: 1, borderTopColor: color.line, paddingTop: s(2) }}>
              <Text variant="caption" tone="ink3">
                {t("app.payments.attempts", { count: item.attempts.length })}
              </Text>
              {item.attempts.map((a) => (
                <View key={a.id} style={{ gap: 2 }}>
                  <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: s(2) }}>
                    <Text variant="bodySm" style={{ flex: 1 }}>
                      {[a.method ? a.method.toUpperCase() : null, a.provider].filter(Boolean).join(" · ")}
                    </Text>
                    <Text variant="bodySm" tabular>
                      {formatINR(a.amountPaise)}
                    </Text>
                  </View>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: s(2) }}>
                    <Badge tone={toneFor(a.status)}>{a.statusLabel}</Badge>
                    <Text variant="caption" tone="ink3">
                      {formatDateTime(a.capturedAt ?? a.createdAt)}
                    </Text>
                  </View>
                  {a.failureReason ? (
                    <Text variant="caption" tone="danger">
                      {a.failureReason}
                    </Text>
                  ) : null}
                </View>
              ))}
            </View>
          ) : null}
        </View>
      )}
    />
  );
}
