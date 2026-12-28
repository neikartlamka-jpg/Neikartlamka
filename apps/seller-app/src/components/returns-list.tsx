import { useState } from "react";
import { Modal, Pressable, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { Image } from "expo-image";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ReturnStatus, SellerReturnRow } from "@toumun/contracts";
import { formatINR } from "@toumun/utils/money";
import { ts } from "@toumun/i18n/seller";
import {
  Badge,
  Button,
  Card,
  Chip,
  EmptyState,
  ErrorState,
  Loading,
  Text,
  color,
  gutter,
  haptic,
  s,
  type BadgeTone,
} from "@toumun/ui-native";
import { API_URL } from "../lib/api";
import { useAuth } from "../lib/auth-context";
import { ago } from "../lib/format";
import { ReasonSheet } from "./reason-sheet";

const STATUS: Record<ReturnStatus, [string, BadgeTone]> = {
  requested: [ts("seller.returns.status.requested"), "navy"],
  approved: [ts("seller.returns.status.approved"), "info"],
  picked: [ts("seller.returns.status.picked"), "warning"],
  received: [ts("seller.returns.status.received"), "success"],
  rejected: [ts("seller.returns.status.rejected"), "danger"],
  refunded: [ts("seller.returns.status.refunded"), "success"],
};

const REJECT_PRESETS = [
  ts("seller.returns.reason.used"),
  ts("seller.returns.reason.photosNoProblem"),
  ts("seller.returns.reason.mismatch"),
];

/**
 * Returns tab (phase1plan.md 8.2): the customer's reason and photos, approve or reject with a reason,
 * then "Mark received" when the rider brings the parcel back. NEIKart decides the refund.
 */
export function ReturnsList() {
  const { api, token } = useAuth();
  const queryClient = useQueryClient();
  const [view, setView] = useState<"open" | "done">("open");
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [zoom, setZoom] = useState<string | null>(null);
  const [pulling, setPulling] = useState(false);
  const returns = useQuery({
    queryKey: ["seller", "returns", view],
    queryFn: () => api.seller.returns({ tab: view }),
    refetchInterval: 30_000,
  });
  const done = () => void queryClient.invalidateQueries({ queryKey: ["seller", "returns"] });
  const decide = useMutation({
    mutationFn: (v: { id: string; decision: "approve" | "reject"; note?: string }) =>
      api.seller.returnDecision(v),
    onSuccess: (_d, v) => {
      if (v.decision === "approve") haptic.success();
      setRejecting(null);
      done();
    },
  });
  const received = useMutation({
    mutationFn: (id: string) => api.seller.returnReceived({ id }),
    onSuccess: () => {
      haptic.success();
      done();
    },
  });
  const photo = (id: string) => ({
    uri: `${API_URL}/returns/photo/${id}`,
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
  });

  function card(r: SellerReturnRow) {
    const [label, tone] = STATUS[r.status];
    const failed =
      (decide.isError && decide.variables?.id === r.id && !rejecting) ||
      (received.isError && received.variables === r.id);
    return (
      <Card key={r.id} style={styles.card}>
        <View style={styles.head}>
          <Text variant="label" tabular style={styles.flex}>
            {r.subOrderNo}
          </Text>
          <Badge tone={tone}>{label}</Badge>
        </View>
        <Text variant="caption" tone="ink3">
          {ts("seller.returns.askedLine", {
            name: r.customerName,
            locality: r.locality,
            ago: ago(r.requestedAt),
          })}
        </Text>
        {r.items.map((it, i) => (
          <Text key={`${it.title}-${i}`} variant="bodySm" numberOfLines={1}>
            {`${it.qty} × ${it.title}${it.variantLabel ? `, ${it.variantLabel}` : ""}`}
          </Text>
        ))}
        <View style={styles.reason}>
          <Text variant="label">{r.reasonLabel}</Text>
          {r.note ? (
            <Text variant="bodySm" tone="ink2">
              {`“${r.note}”`}
            </Text>
          ) : null}
          {r.decisionNote ? (
            <Text variant="caption" tone="ink2">
              {ts("seller.returns.yourReply", { note: r.decisionNote })}
            </Text>
          ) : null}
        </View>
        {r.photoIds.length ? (
          <View style={styles.photos}>
            {r.photoIds.map((id, i) => (
              <Pressable
                key={id}
                onPress={() => setZoom(id)}
                accessibilityRole="imagebutton"
                accessibilityLabel={ts("seller.returns.photoA11y", {
                  index: i + 1,
                  total: r.photoIds.length,
                })}
              >
                <Image
                  source={photo(id)}
                  style={styles.thumb}
                  contentFit="cover"
                  cachePolicy="none"
                />
              </Pressable>
            ))}
          </View>
        ) : (
          <Text variant="caption" tone="ink3">
            {ts("seller.returns.noPhotos")}
          </Text>
        )}
        <Text variant="caption" tone="ink3">
          {ts("seller.returns.summaryLine", {
            amount: formatINR(r.totalPaise),
            payment:
              r.paymentMethod === "cod"
                ? ts("seller.orders.paidInCash")
                : ts("seller.orders.paidOnline"),
          })}
        </Text>
        {r.canDecide ? (
          <View style={styles.actions}>
            <Button
              title={ts("seller.returns.approve")}
              style={styles.flex}
              loading={
                decide.isPending &&
                decide.variables?.decision === "approve" &&
                decide.variables.id === r.id
              }
              disabled={decide.isPending}
              onPress={() => decide.mutate({ id: r.id, decision: "approve" })}
            />
            <Button
              title={ts("seller.common.reject")}
              variant="ghost"
              disabled={decide.isPending}
              onPress={() => setRejecting(r.id)}
            />
          </View>
        ) : null}
        {r.canMarkReceived ? (
          <Button
            title={ts("seller.returns.markReceived")}
            full
            loading={received.isPending && received.variables === r.id}
            disabled={received.isPending}
            onPress={() => received.mutate(r.id)}
          />
        ) : null}
        {failed ? (
          <Text variant="caption" tone="danger" accessibilityLiveRegion="polite">
            {ts("seller.returns.failedPull")}
          </Text>
        ) : null}
      </Card>
    );
  }

  return (
    <View style={styles.flex}>
      <View style={styles.tabs}>
        <Chip
          label={ts("seller.returns.open")}
          selected={view === "open"}
          onPress={() => setView("open")}
        />
        <Chip
          label={ts("seller.returns.closed")}
          selected={view === "done"}
          onPress={() => setView("done")}
        />
      </View>
      {returns.isPending ? (
        <Loading label={ts("seller.returns.loading")} />
      ) : returns.isError ? (
        <ErrorState message={ts("seller.returns.loadFailed")} onRetry={() => void returns.refetch()} />
      ) : returns.data.length === 0 ? (
        <EmptyState
          title={view === "open" ? ts("seller.returns.noOpen") : ts("seller.returns.noClosed")}
          body={
            view === "open" ? ts("seller.returns.openBody") : ts("seller.returns.closedBodyShort")
          }
        />
      ) : (
        <ScrollView
          contentContainerStyle={styles.list}
          refreshControl={
            <RefreshControl
              refreshing={pulling}
              tintColor={color.navy}
              colors={[color.navy]}
              onRefresh={() => {
                setPulling(true);
                void returns.refetch().finally(() => setPulling(false));
              }}
            />
          }
        >
          {returns.data.map(card)}
        </ScrollView>
      )}

      <ReasonSheet
        visible={rejecting !== null}
        title={ts("seller.returns.whyReject")}
        caption={ts("seller.returns.customerSeesReason")}
        presets={REJECT_PRESETS}
        submitLabel={ts("seller.returns.reject")}
        loading={decide.isPending}
        error={decide.isError ? ts("seller.common.thatDidntWork") : null}
        onClose={() => setRejecting(null)}
        onSubmit={(note) => {
          if (rejecting) decide.mutate({ id: rejecting, decision: "reject", note });
        }}
      />

      <Modal
        visible={zoom !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setZoom(null)}
      >
        <Pressable
          style={styles.zoomBack}
          onPress={() => setZoom(null)}
          accessibilityRole="button"
          accessibilityLabel={ts("seller.returns.closePhoto")}
        >
          {zoom ? (
            <Image
              source={photo(zoom)}
              style={styles.zoom}
              contentFit="contain"
              cachePolicy="none"
            />
          ) : null}
        </Pressable>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  card: { gap: s(2) },
  head: { flexDirection: "row", alignItems: "center", gap: 8 },
  reason: { gap: 2, padding: s(3), borderRadius: 8, backgroundColor: color.sunken },
  photos: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  thumb: { width: 72, height: 72, borderRadius: 6, backgroundColor: color.sunken },
  actions: { flexDirection: "row", alignItems: "center", gap: 8 },
  tabs: { flexDirection: "row", gap: 8, paddingHorizontal: gutter, paddingBottom: s(2) },
  list: { padding: gutter, gap: s(3) },
  zoomBack: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.85)",
    justifyContent: "center",
    padding: s(4),
  },
  zoom: { width: "100%", height: "80%" },
});
