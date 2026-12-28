import { useEffect, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { FlashList } from "@shopify/flash-list";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams } from "expo-router";
import { CONDITION_LABEL, SELLER_TABS, type SellerOrderRow } from "@toumun/contracts";
import { formatINR } from "@toumun/utils/money";
import { ts } from "@toumun/i18n/seller";
import {
  Badge,
  Chip,
  EmptyState,
  ErrorState,
  Loading,
  OrderActionCard,
  Text,
  color,
  gutter,
  haptic,
  s,
} from "@toumun/ui-native";
import { CourierSheet, OrderExtras } from "../../src/components/order-extras";
import { ReasonSheet } from "../../src/components/reason-sheet";
import { ReturnsList } from "../../src/components/returns-list";
import { useAuth } from "../../src/lib/auth-context";
import { ago } from "../../src/lib/format";
import {
  ACTION_LABEL,
  ORDER_STATUS_TONE,
  REASONS,
  deadlineLeft,
  negativeAction,
  paymentText,
  primaryAction,
} from "../../src/lib/order-ui";
import { useSellerOrders } from "../../src/lib/queries";
import { useIsWide } from "../../src/lib/layout";

const TAB_LABEL: Record<(typeof SELLER_TABS)[number], string> = {
  new: ts("seller.orders.tab.new"),
  preparing: ts("seller.orders.tab.preparing"),
  ready: ts("seller.orders.tab.ready"),
  history: ts("seller.orders.tab.history"),
};

type Tab = (typeof SELLER_TABS)[number] | "returns";
const isTab = (t: unknown): t is Tab =>
  t === "returns" || (SELLER_TABS as readonly unknown[]).includes(t);

export default function Orders() {
  const { api } = useAuth();
  const queryClient = useQueryClient();
  // A notification link like /orders?tab=returns opens on that chip.
  const params = useLocalSearchParams<{ tab?: string }>();
  const linked = isTab(params.tab) ? params.tab : null;
  const [tab, setTab] = useState<Tab>(linked ?? "new");
  const [seenLink, setSeenLink] = useState(linked);
  if (linked !== seenLink) {
    setSeenLink(linked);
    if (linked) setTab(linked);
  }
  const [asking, setAsking] = useState<{ id: string; kind: "reject" | "cancel" } | null>(null);
  const [rejectingRequest, setRejectingRequest] = useState<string | null>(null);
  const [courierFor, setCourierFor] = useState<SellerOrderRow | null>(null);
  const orders = useSellerOrders(tab === "returns" ? "history" : tab, tab !== "returns");
  const [pulling, setPulling] = useState(false);
  // Tablet: compact list on the left, the chosen order (with its actions) on the right.
  const wide = useIsWide();
  const [selected, setSelected] = useState<string | null>(null);
  // Re-render every 30 s so the accept and pack countdowns tick down between polls.
  const [, setTick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 30_000);
    return () => clearInterval(t);
  }, []);

  const action = useMutation({
    mutationFn: ({
      id,
      kind,
      reason,
    }: {
      id: string;
      kind: SellerOrderRow["actions"][number];
      reason?: string;
    }) => api.seller.orderAction({ id, action: kind, reason }),
    onSuccess: (_data, v) => {
      setAsking(null);
      if (v.kind === "accept" || v.kind === "pack" || v.kind === "ready") haptic.success();
      void queryClient.invalidateQueries({ queryKey: ["seller", "orders"] });
      void queryClient.invalidateQueries({ queryKey: ["seller", "home"] });
    },
  });

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["seller", "orders"] });
    void queryClient.invalidateQueries({ queryKey: ["seller", "home"] });
  };
  const decide = useMutation({
    mutationFn: (v: { id: string; decision: "approve" | "reject"; note?: string }) =>
      api.seller.cancelRequestDecision(v),
    onSuccess: () => {
      setRejectingRequest(null);
      refresh();
    },
  });
  const courier = useMutation({
    mutationFn: (v: { id: string; courierName: string; trackingNo: string }) =>
      api.seller.setCourier(v),
    onSuccess: () => {
      setCourierFor(null);
      refresh();
    },
  });

  function renderCard(order: SellerOrderRow) {
    const primary = primaryAction(order);
    const negative = negativeAction(order);
    const busy = action.isPending && action.variables?.id === order.id;
    return (
      <OrderActionCard
        subOrderNo={order.subOrderNo}
        statusLabel={order.statusLabel}
        statusTone={ORDER_STATUS_TONE[order.status] ?? "neutral"}
        placedAtText={ago(order.placedAt)}
        items={order.items.map((i) =>
          i.condition
            ? {
                ...i,
                variantLabel: [
                  i.variantLabel,
                  ts("seller.orders.secondHandCondition", {
                    condition: CONDITION_LABEL[i.condition],
                  }),
                ]
                  .filter(Boolean)
                  .join(" · "),
              }
            : i,
        )}
        footer={
          <OrderExtras
            order={order}
            busy={decide.isPending && decide.variables?.id === order.id}
            onApprove={() => decide.mutate({ id: order.id, decision: "approve" })}
            onReject={() => setRejectingRequest(order.id)}
            onCourier={() => setCourierFor(order)}
          />
        }
        customerName={order.customerName}
        locality={order.locality}
        totalText={formatINR(order.totalPaise)}
        paymentText={paymentText(order)}
        acceptLeftText={deadlineLeft(order)}
        reasonText={order.rejectReason ?? order.cancelReason}
        error={
          action.isError && action.variables?.id === order.id && !asking
            ? ts("seller.common.thatDidntWork")
            : null
        }
        primary={
          primary
            ? {
                label: ACTION_LABEL[primary],
                loading: busy && action.variables?.kind === primary,
                disabled: action.isPending,
                onPress: () => action.mutate({ id: order.id, kind: primary }),
              }
            : undefined
        }
        negative={
          negative
            ? {
                label: ACTION_LABEL[negative],
                disabled: action.isPending,
                onPress: () => setAsking({ id: order.id, kind: negative }),
              }
            : undefined
        }
      />
    );
  }

  const list = orders.data ?? [];
  const shown = wide ? (list.find((o) => o.id === selected) ?? list[0]) : undefined;

  return (
    <View style={styles.root}>
      <View style={styles.tabs}>
        {SELLER_TABS.map((t) => (
          <Chip key={t} label={TAB_LABEL[t]} selected={tab === t} onPress={() => setTab(t)} />
        ))}
        <Chip label={ts("seller.orders.tab.returns")} selected={tab === "returns"} onPress={() => setTab("returns")} />
      </View>

      {tab === "returns" ? (
        <ReturnsList />
      ) : orders.isPending ? (
        <Loading label={ts("seller.orders.loading")} />
      ) : orders.isError ? (
        <ErrorState message={ts("seller.orders.loadFailed")} onRetry={() => void orders.refetch()} />
      ) : orders.data.length === 0 ? (
        <EmptyState
          title={ts("seller.orders.emptyTitle")}
          body={ts("seller.orders.emptyBody")}
        />
      ) : (
        <View style={wide ? styles.split : styles.root}>
          <View style={wide ? styles.listPane : styles.root}>
            <FlashList
              data={orders.data}
              keyExtractor={(o) => o.id}
              contentContainerStyle={styles.list}
              refreshControl={
                <RefreshControl
                  refreshing={pulling}
                  tintColor={color.navy}
                  colors={[color.navy]}
                  onRefresh={() => {
                    setPulling(true);
                    void orders.refetch().finally(() => setPulling(false));
                  }}
                />
              }
              ItemSeparatorComponent={() => <View style={styles.gap} />}
              renderItem={({ item }) =>
                wide ? (
                  <OrderRow
                    order={item}
                    selected={shown?.id === item.id}
                    onPress={() => setSelected(item.id)}
                  />
                ) : (
                  renderCard(item)
                )
              }
            />
          </View>
          {wide && shown ? (
            <ScrollView style={styles.detailPane} contentContainerStyle={styles.list}>
              {renderCard(shown)}
            </ScrollView>
          ) : null}
        </View>
      )}

      <ReasonSheet
        visible={asking !== null}
        title={
          asking?.kind === "reject" ? ts("seller.orders.whyReject") : ts("seller.orders.whyCancel")
        }
        caption={
          asking
            ? asking.kind === "reject"
              ? ts("seller.orders.captionReject")
              : ts("seller.orders.captionCancel")
            : undefined
        }
        presets={asking ? REASONS[asking.kind] : []}
        submitLabel={
          asking?.kind === "reject"
            ? ts("seller.orders.rejectOrder")
            : ts("seller.orders.action.cancel")
        }
        loading={action.isPending}
        error={action.isError ? ts("seller.common.thatDidntWork") : null}
        onClose={() => setAsking(null)}
        onSubmit={(reason) => {
          if (asking) action.mutate({ id: asking.id, kind: asking.kind, reason });
        }}
      />

      <ReasonSheet
        visible={rejectingRequest !== null}
        title={ts("seller.orders.whyCantCancel")}
        presets={[ts("seller.orders.reason.handedToRider"), ts("seller.orders.reason.madeToOrder")]}
        submitLabel={ts("seller.orders.rejectRequest")}
        loading={decide.isPending}
        error={decide.isError ? ts("seller.common.thatDidntWork") : null}
        onClose={() => setRejectingRequest(null)}
        onSubmit={(note) => {
          if (rejectingRequest) decide.mutate({ id: rejectingRequest, decision: "reject", note });
        }}
      />

      <CourierSheet
        order={courierFor}
        loading={courier.isPending}
        error={courier.isError ? ts("seller.orders.couldntSaveCheck") : null}
        onClose={() => setCourierFor(null)}
        onSubmit={(v) => {
          if (courierFor) courier.mutate({ id: courierFor.id, ...v });
        }}
      />
    </View>
  );
}

/** One line per order in the tablet list: number, status, customer, total and the running countdown. */
function OrderRow({
  order,
  selected,
  onPress,
}: {
  order: SellerOrderRow;
  selected: boolean;
  onPress: () => void;
}) {
  const left = deadlineLeft(order);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={`${order.subOrderNo}, ${order.statusLabel}, ${order.customerName}${left ? `, ${left}` : ""}`}
      style={({ pressed }) => [
        styles.row,
        selected ? styles.rowOn : null,
        pressed ? styles.rowPressed : null,
      ]}
    >
      <View style={styles.rowTop}>
        <Text variant="label" tabular style={styles.root}>
          {order.subOrderNo}
        </Text>
        <Badge tone={ORDER_STATUS_TONE[order.status] ?? "neutral"}>{order.statusLabel}</Badge>
      </View>
      <Text variant="caption" tone="ink2" numberOfLines={1}>
        {`${order.customerName}, ${order.locality} · ${formatINR(order.totalPaise)} · ${ago(order.placedAt)}`}
      </Text>
      {left ? (
        <Text variant="caption" tone="warning" weight="medium">
          {left}
        </Text>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  split: { flex: 1, flexDirection: "row" },
  listPane: { width: 360, borderRightWidth: 1, borderRightColor: color.line },
  detailPane: { flex: 1 },
  row: {
    gap: 4,
    padding: s(3),
    borderRadius: 12,
    borderWidth: 1,
    borderColor: color.line,
    backgroundColor: color.surface,
  },
  rowOn: { borderColor: color.navy, borderWidth: 2 },
  rowPressed: { backgroundColor: color.sunken },
  rowTop: { flexDirection: "row", alignItems: "center", gap: 8 },
  tabs: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    paddingHorizontal: gutter,
    paddingTop: s(4),
    paddingBottom: s(2),
  },
  list: { padding: gutter, gap: s(3) },
  gap: { height: s(3) },
});
