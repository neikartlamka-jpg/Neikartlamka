import { useState } from "react";
import { Alert, RefreshControl, StyleSheet, View } from "react-native";
import { FlashList } from "@shopify/flash-list";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { Tag } from "phosphor-react-native/src/icons/Tag";
import type { PromotionRow } from "@toumun/contracts";
import { ts } from "@toumun/i18n/seller";
import { formatDateTime } from "@toumun/utils/date";
import { formatINR } from "@toumun/utils/money";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  KeyValue,
  Loading,
  Notice,
  Text,
  color,
  gutter,
  s,
  type BadgeTone,
} from "@toumun/ui-native";
import { Gate, errorText } from "../../src/components/screen";
import { useAuth } from "../../src/lib/auth-context";

/** What the seller sees for each offer: waiting, live, scheduled, finished, not approved. */
function promoState(p: PromotionRow, now: number): { label: string; tone: BadgeTone } {
  if (p.status === "pending_review")
    return { label: ts("seller.promotions.status.pending"), tone: "warning" };
  if (p.status === "rejected") return { label: ts("seller.promotions.status.rejected"), tone: "danger" };
  if (p.status === "ended") return { label: ts("seller.promotions.status.ended"), tone: "neutral" };
  if (new Date(p.endsAt).getTime() <= now)
    return { label: ts("seller.promotions.status.finished"), tone: "neutral" };
  if (new Date(p.startsAt).getTime() > now)
    return { label: ts("seller.promotions.status.startsSoon"), tone: "info" };
  return { label: ts("seller.promotions.status.live"), tone: "success" };
}

const promoValue = (p: Pick<PromotionRow, "kind" | "value">) =>
  p.kind === "percent"
    ? ts("seller.promotions.percentOff", { pct: p.value / 100 })
    : ts("seller.promotions.amountOffEach", { amount: formatINR(p.value) });

export default function PromotionsScreen() {
  return (
    <Gate permission="catalog" title={ts("seller.promotions.app.title")}>
      <Promotions />
    </Gate>
  );
}

function Promotions() {
  const { api } = useAuth();
  const router = useRouter();
  const queryClient = useQueryClient();
  const promos = useQuery({
    queryKey: ["promotions", "list"],
    queryFn: () => api.promotions.list({}),
  });
  const [endError, setEndError] = useState<string | null>(null);
  // When the list was opened; pull to refresh to update "Live" and "Finished".
  const [now, setNow] = useState(() => Date.now());
  const end = useMutation({
    mutationFn: (id: string) => api.promotions.pause({ id }),
    onSuccess: (row) => {
      setEndError(null);
      queryClient.setQueryData<PromotionRow[]>(["promotions", "list"], (old) =>
        old?.map((p) => (p.id === row.id ? row : p)),
      );
    },
    onError: (e) => setEndError(errorText(e)),
  });

  if (promos.isPending) return <Loading label={ts("seller.promotions.app.loading")} />;
  if (promos.isError)
    return (
      <ErrorState
        message={ts("seller.promotions.app.loadFailed")}
        onRetry={() => void promos.refetch()}
      />
    );

  const confirmEnd = (p: PromotionRow) =>
    Alert.alert(
      ts("seller.promotions.app.endTitle"),
      ts("seller.promotions.app.endBody", { title: p.title }),
      [
        { text: ts("seller.promotions.app.keepIt"), style: "cancel" },
        {
          text: ts("seller.promotions.endOffer"),
          style: "destructive",
          onPress: () => end.mutate(p.id),
        },
      ],
    );

  return (
    <View style={styles.root}>
      <View style={styles.head}>
        <Text tone="ink2" style={styles.flex}>
          {ts("seller.promotions.app.intro")}
        </Text>
        <Button
          title={ts("seller.promotions.newOffer")}
          size="sm"
          onPress={() => router.push("/promotions/edit")}
        />
      </View>
      {endError ? (
        <View style={styles.pad}>
          <Notice tone="danger">{endError}</Notice>
        </View>
      ) : null}
      {promos.data.length === 0 ? (
        <EmptyState
          icon={<Tag size={32} color={color.ink3} />}
          title={ts("seller.promotions.emptyTitle")}
          body={ts("seller.promotions.app.emptyBody")}
        />
      ) : (
        <FlashList
          data={promos.data}
          keyExtractor={(p) => p.id}
          contentContainerStyle={styles.list}
          ItemSeparatorComponent={() => <View style={styles.gap} />}
          refreshControl={
            <RefreshControl
              refreshing={promos.isRefetching}
              tintColor={color.navy}
              colors={[color.navy]}
              onRefresh={() => {
                setNow(Date.now());
                void promos.refetch();
              }}
            />
          }
          renderItem={({ item: p }) => {
            const state = promoState(p, now);
            const editable = p.status === "pending_review" || p.status === "rejected";
            const endable =
              (p.status === "pending_review" || p.status === "approved") &&
              new Date(p.endsAt).getTime() > now;
            return (
              <Card style={styles.card}>
                <View style={styles.row}>
                  <Text variant="label" style={styles.flex} numberOfLines={2}>
                    {p.title}
                  </Text>
                  <Badge tone={state.tone}>{state.label}</Badge>
                </View>
                <Text variant="bodySm" tone="ink2">
                  {ts("seller.promotions.app.valueProducts", {
                    value: promoValue(p),
                    count: p.productCount,
                  })}
                </Text>
                <Text variant="caption" tone="ink3">
                  {ts("seller.common.dateRange", {
                    from: formatDateTime(p.startsAt),
                    to: formatDateTime(p.endsAt),
                  })}
                </Text>
                {p.rejectReason && p.status === "rejected" ? (
                  <Notice tone="danger">
                    {ts("seller.promotions.app.why", { reason: p.rejectReason })}
                  </Notice>
                ) : null}
                {p.status !== "pending_review" && p.status !== "rejected" ? (
                  <View style={styles.figures}>
                    <KeyValue
                      label={ts("seller.promotions.app.unitsSold")}
                      value={String(p.unitsSold)}
                    />
                    <KeyValue label={ts("seller.reports.sales")} value={formatINR(p.salesPaise)} />
                    <KeyValue
                      label={ts("seller.promotions.app.discountGiven")}
                      value={formatINR(p.discountPaise)}
                    />
                  </View>
                ) : null}
                {editable || endable ? (
                  <View style={styles.actions}>
                    {editable ? (
                      <Button
                        title={
                          p.status === "rejected"
                            ? ts("seller.promotions.app.fixAndResend")
                            : ts("seller.common.edit")
                        }
                        size="sm"
                        variant="secondary"
                        onPress={() =>
                          router.push({ pathname: "/promotions/edit", params: { id: p.id } })
                        }
                      />
                    ) : null}
                    {endable ? (
                      <Button
                        title={ts("seller.promotions.endOffer")}
                        size="sm"
                        variant="ghost"
                        loading={end.isPending && end.variables === p.id}
                        onPress={() => confirmEnd(p)}
                      />
                    ) : null}
                  </View>
                ) : null}
              </Card>
            );
          }}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  flex: { flex: 1 },
  head: { padding: gutter, flexDirection: "row", alignItems: "center", gap: 12 },
  pad: { paddingHorizontal: gutter, paddingBottom: s(3) },
  list: { paddingHorizontal: gutter, paddingBottom: gutter },
  gap: { height: s(3) },
  card: { gap: s(2) },
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  figures: { gap: 4, marginTop: 4 },
  actions: { flexDirection: "row", gap: 8, flexWrap: "wrap" },
});
