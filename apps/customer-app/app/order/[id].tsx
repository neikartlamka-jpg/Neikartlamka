import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type OrderView, type ReviewableItem } from "@toumun/contracts";
import { isTerminal, statusTone } from "@toumun/domain";
import type { AppMessageKey as MessageKey } from "@toumun/i18n/app";
import { useAppT as useT } from "@toumun/i18n/app";
import { formatDateTime } from "@toumun/utils/date";
import { formatINR } from "@toumun/utils/money";
import { whatsappLink } from "@toumun/utils/phone";
import {
  Badge,
  Button,
  Card,
  Chip,
  ErrorState,
  Field,
  KeyValue,
  Loading,
  Notice,
  OrderTimeline,
  Sheet,
  Text,
  color,
  gutter,
  haptic,
  s,
} from "@toumun/ui-native";
import { Image } from "expo-image";
import { Stack, router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { BellRinging } from "phosphor-react-native/src/icons/BellRinging";
import { FilePdf } from "phosphor-react-native/src/icons/FilePdf";
import { Lifebuoy } from "phosphor-react-native/src/icons/Lifebuoy";
import { Phone } from "phosphor-react-native/src/icons/Phone";
import { Star } from "phosphor-react-native/src/icons/Star";
import { WhatsappLogo } from "phosphor-react-native/src/icons/WhatsappLogo";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  AccessibilityInfo,
  Alert,
  Linking,
  Pressable,
  ScrollView,
  Share,
  View,
} from "react-native";
import { OfflineBanner } from "../../src/components/offline-banner";
import { OrderPlacedCard } from "../../src/components/order-placed";
import { PaymentSheet, type PayResult } from "../../src/components/payment-sheet";
import { RequireAuth } from "../../src/components/require-auth";
import { WriteReviewSheet } from "../../src/components/write-review-sheet";
import { ReturnBlock, ReturnSheet } from "../../src/components/return-sheet";
import { useApi } from "../../src/lib/api";
import { useStatusLabel } from "../../src/lib/prefs";
import { errorMessage } from "../../src/lib/errors";
import { mediaUrl } from "../../src/lib/media";
import { trackLink } from "../../src/lib/links";
import { NO_INVOICE, openInvoice } from "../../src/lib/invoice";
import { markPushOffered, registerForPush, shouldOfferPush } from "../../src/lib/push";
import { usePullToRefresh } from "../../src/lib/refresh";
import { useAuth } from "../../src/lib/auth-context";

const clock = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "numeric",
    minute: "2-digit",
  });

type SellerOrderView = OrderView["sellerOrders"][number];

/** `value` is what the shop sees (kept in English); `key` is the label shown to the customer. */
const CANCEL_REASONS: readonly { value: string; key: MessageKey }[] = [
  { value: "Ordered by mistake", key: "app.order.cancelReason.mistake" },
  { value: "Found it cheaper elsewhere", key: "app.order.cancelReason.cheaper" },
  { value: "Delivery is taking too long", key: "app.order.cancelReason.slow" },
  { value: "Want to change items or address", key: "app.order.cancelReason.change" },
  { value: "Other", key: "app.order.cancelReason.other" },
];
/**
 * Live updates: React Native's fetch can't read a Server-Sent Events stream as it arrives, so while this
 * screen is in front and a part is still moving, the order is re-read every 15 s (and on coming back to it).
 */
const LIVE_POLL_MS = 15_000;
const STOPPED_STATUSES = new Set([
  "rejected",
  "cancelled",
  "delivery_failed",
  "rto_initiated",
  "rto_delivered",
  "return_rejected",
]);

export default function OrderDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return (
    <RequireAuth next={`/order/${id}`}>
      <OrderDetailBody />
    </RequireAuth>
  );
}

/**
 * The order. On tablets the Orders tab also shows it beside the list (`orderId` + `embedded`), where it
 * must not retitle the tab.
 */
export function OrderDetailBody({
  orderId,
  embedded = false,
}: { orderId?: string; embedded?: boolean } = {}) {
  const t = useT();
  const statusLabel = useStatusLabel();
  const params = useLocalSearchParams<{ id: string; placed?: string; payment?: string }>();
  const id = orderId ?? params.id;
  const placed = embedded ? undefined : params.placed;
  const paymentParam = embedded ? undefined : params.payment;
  const api = useApi();
  const queryClient = useQueryClient();
  const [paymentOpen, setPaymentOpen] = useState(
    paymentParam === "pending" || paymentParam === "failed",
  );
  const [cancelTarget, setCancelTarget] = useState<SellerOrderView | null>(null);
  const [requestTarget, setRequestTarget] = useState<SellerOrderView | null>(null);
  const [returnTarget, setReturnTarget] = useState<SellerOrderView | null>(null);
  const [rating, setRating] = useState<ReviewableItem | null>(null);
  // Items from delivered parts of this order that can be (or have been) rated.
  const reviewableQuery = useQuery({
    queryKey: ["account.reviewable", id],
    queryFn: () => api.account.reviewable({ orderId: id }),
    enabled: Boolean(id),
  });
  const reviewable = new Map((reviewableQuery.data ?? []).map((r) => [r.orderItemId, r]));

  const [focused, setFocused] = useState(true);

  const query = useQuery({
    queryKey: ["orders.get", id],
    queryFn: () => api.orders.get({ id }),
    enabled: Boolean(id),
    refetchInterval: (q) => {
      const data = q.state.data;
      if (!data || !focused) return false;
      return data.sellerOrders.some((so) => !isTerminal(so.status)) ? LIVE_POLL_MS : false;
    },
  });

  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      void queryClient.invalidateQueries({ queryKey: ["orders.get", id] });
      void queryClient.invalidateQueries({ queryKey: ["account.reviewable", id] });
      return () => setFocused(false);
    }, [queryClient, id]),
  );

  const refreshControl = usePullToRefresh(query.refetch);
  const [invoiceBusy, setInvoiceBusy] = useState<string | null>(null);

  // The order-placed moment: one success buzz.
  useEffect(() => {
    if (placed === "1") haptic.success();
  }, [placed]);

  // Screen readers hear each change as it arrives.
  const lastStatuses = useRef<Map<string, string> | null>(null);
  useEffect(() => {
    const data = query.data;
    if (!data) return;
    const prev = lastStatuses.current;
    lastStatuses.current = new Map(data.sellerOrders.map((so) => [so.id, so.status]));
    if (!prev) return;
    for (const so of data.sellerOrders) {
      if (prev.get(so.id) && prev.get(so.id) !== so.status)
        AccessibilityInfo.announceForAccessibility(`${so.store.name}: ${so.statusLabel}`);
    }
  }, [query.data]);

  if (query.isPending) return <Loading label={t("app.order.loading")} />;
  if (!query.data)
    return <ErrorState message={errorMessage(query.error)} onRetry={() => query.refetch()} />;
  const order = query.data;

  function invalidate() {
    queryClient.invalidateQueries({ queryKey: ["orders.get", id] });
  }

  async function downloadInvoice(so: SellerOrderView) {
    setInvoiceBusy(so.id);
    try {
      await openInvoice(so.id, so.subOrderNo);
    } catch (e) {
      Alert.alert(
        t("app.order.invoiceTitle"),
        e instanceof Error ? e.message : t("app.order.invoiceFailed"),
      );
    } finally {
      setInvoiceBusy(null);
    }
  }

  return (
    <ScrollView
      style={{ backgroundColor: color.canvas }}
      refreshControl={refreshControl}
      contentContainerStyle={{ padding: gutter, gap: s(4), paddingBottom: s(10) }}
    >
      {embedded ? null : <Stack.Screen options={{ title: order.orderNo }} />}
      <OfflineBanner />
      {placed === "1" && !order.payment ? <OrderPlacedCard order={order} /> : null}
      {placed === "1" ? <PushOffer /> : null}

      {order.payment ? (
        <Notice
          tone="warning"
          action={<Button title={t("checkout.payNow")} size="sm" onPress={() => setPaymentOpen(true)} />}
        >
          {order.paymentLabel}
        </Notice>
      ) : null}

      <Card style={{ gap: 2 }}>
        <Text variant="h3">{order.orderNo}</Text>
        <Text variant="caption" tone="ink3">
          {formatDateTime(order.placedAt)}
        </Text>
        <Text variant="bodySm" tone="ink2">
          {order.paymentLabel}
        </Text>
        {order.trackToken ? (
          <Button
            title={t("app.order.shareTracking")}
            variant="secondary"
            size="sm"
            onPress={() => {
              const url = trackLink(order.trackToken!);
              void Share.share({
                message: t("app.order.shareMessage", { orderNo: order.orderNo, url }),
                url,
              });
            }}
          />
        ) : null}
      </Card>

      {order.sellerOrders.map((so) => (
        <Card key={so.id} style={{ gap: s(3) }}>
          <View
            style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}
          >
            <Text variant="label">{so.store.name}</Text>
            <Badge tone={statusTone(so.status)}>{statusLabel(so.status, so.statusLabel)}</Badge>
          </View>

          <OrderTimeline
            step={so.step}
            stopped={STOPPED_STATUSES.has(so.status)}
            stoppedLabel={so.rejectReason ?? so.cancelReason ?? undefined}
          />

          {so.promisedBy && !isTerminal(so.status) ? (
            <Notice tone="info">{t("app.order.expressBy", { time: clock(so.promisedBy) })}</Notice>
          ) : null}

          {so.rider ? (
            <Pressable
              disabled={!so.rider.phone}
              onPress={() => so.rider?.phone && Linking.openURL(`tel:${so.rider.phone}`)}
              accessibilityRole={so.rider.phone ? "button" : undefined}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: s(2),
                backgroundColor: color.sunken,
                borderRadius: 8,
                padding: s(3),
              }}
            >
              <Phone size={16} color={color.ink2} />
              <Text variant="bodySm" style={{ flex: 1 }}>
                {so.status === "delivery_failed"
                  ? t("app.order.riderMissed", { name: so.rider.name })
                  : t("app.order.riderBringing", { name: so.rider.name })}
              </Text>
              {so.rider.phone ? (
                <Text variant="bodySm" weight="semibold" style={{ color: color.navy }}>
                  {t("app.order.callRider")}
                </Text>
              ) : null}
            </Pressable>
          ) : null}

          {so.courier ? (
            <View style={{ gap: 2 }}>
              <KeyValue label={t("app.order.courier")} value={so.courier.name} />
              <KeyValue label={t("app.order.trackingNo")} value={so.courier.trackingNo} />
            </View>
          ) : null}

          {so.cancelRequest?.status === "pending" ? (
            <Notice tone="warning">
              {t("app.order.cancelPending")}
            </Notice>
          ) : null}
          {so.cancelRequest?.status === "rejected" ? (
            <Notice tone="info">
              {t("app.order.cancelRejected")}
            </Notice>
          ) : null}
          {so.cancelRequest?.status === "approved" ? (
            <Notice tone="success">{t("app.order.cancelApproved")}</Notice>
          ) : null}

          {so.deliveryOtp ? (
            <Notice tone="info">{t("app.order.deliveryOtp", { otp: so.deliveryOtp })}</Notice>
          ) : null}

          <View style={{ gap: s(2) }}>
            {so.items.map((item) => (
              <View key={item.id} style={{ gap: s(1) }}>
                <Pressable
                  accessibilityRole="link"
                  onPress={() => router.push(`/product/${item.productSlug}`)}
                  style={{ flexDirection: "row", alignItems: "center", gap: s(2) }}
                >
                  <View
                    style={{
                      width: 44,
                      height: 44,
                      borderRadius: 6,
                      backgroundColor: color.sunken,
                      overflow: "hidden",
                    }}
                  >
                    {item.imageKey ? (
                      <Image
                        source={{ uri: mediaUrl(item.imageKey, 200) ?? undefined }}
                        style={{ width: "100%", height: "100%" }}
                        contentFit="cover"
                      />
                    ) : null}
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text variant="bodySm" numberOfLines={1}>
                      {item.title}
                    </Text>
                    <Text variant="caption" tone="ink3">
                      {item.variantLabel ? `${item.variantLabel} · ` : ""}
                      {t("app.checkout.qty", { qty: item.qty })}
                    </Text>
                    {item.condition ? (
                      <Text variant="caption" tone="ink2">
                        {t("app.cart.secondHandCondition", { condition: t(`condition.${item.condition}`) })}
                      </Text>
                    ) : null}
                  </View>
                  <Text variant="bodySm" tabular>
                    {formatINR(item.lineTotalPaise)}
                  </Text>
                </Pressable>
                <RateRow item={reviewable.get(item.id)} onRate={setRating} />
              </View>
            ))}
          </View>

          <View style={{ gap: 2 }}>
            <KeyValue label={t("app.order.subtotal")} value={formatINR(so.subtotalPaise)} />
            {so.discountPaise > 0 ? (
              <KeyValue label={t("app.order.discount")} value={`-${formatINR(so.discountPaise)}`} tone="success" />
            ) : null}
            <KeyValue
              label={t("app.order.delivery")}
              value={so.deliveryFeePaise === 0 ? t("cart.free") : formatINR(so.deliveryFeePaise)}
            />
            <KeyValue label={t("app.order.total")} value={formatINR(so.totalPaise)} strong />
          </View>

          <Pressable
            accessibilityRole="link"
            onPress={() => Linking.openURL(`tel:${so.store.phone}`)}
            style={{ flexDirection: "row", alignItems: "center", gap: s(2), minHeight: 40 }}
          >
            <Phone size={16} color={color.ink2} />
            <Text variant="bodySm" tone="ink2">
              {t("app.order.callShop", { phone: so.store.phone })}
            </Text>
          </Pressable>
          {so.store.whatsappPhone && whatsappLink(so.store.whatsappPhone) ? (
            <Pressable
              onPress={() => {
                const url = whatsappLink(
                  so.store.whatsappPhone ?? "",
                  t("app.order.whatsappMessage", { shop: so.store.name, orderNo: so.subOrderNo }),
                );
                if (url) void Linking.openURL(url).catch(() => undefined);
              }}
              accessibilityRole="link"
              style={{ flexDirection: "row", alignItems: "center", gap: s(2), minHeight: 40 }}
            >
              <WhatsappLogo size={16} color={color.ink2} />
              <Text variant="bodySm" tone="ink2">
                {t("app.order.whatsappShop")}
              </Text>
            </Pressable>
          ) : null}
          {NO_INVOICE.has(so.status) ? null : (
            <Button
              title={t("app.order.downloadInvoice")}
              variant="secondary"
              size="sm"
              loading={invoiceBusy === so.id}
              icon={<FilePdf size={16} color={color.ink} />}
              onPress={() => void downloadInvoice(so)}
            />
          )}

          {so.canCancel ? (
            <Button
              title={t("app.order.cancelThis")}
              variant="secondary"
              onPress={() => setCancelTarget(so)}
            />
          ) : null}
          {so.canRequestCancel ? (
            <Button
              title={t("app.order.askCancel")}
              variant="secondary"
              onPress={() => setRequestTarget(so)}
            />
          ) : null}
          <ReturnBlock so={so} onRequest={() => setReturnTarget(so)} />
        </Card>
      ))}

      <Card style={{ gap: 2 }}>
        <Text variant="label">{t("checkout.address")}</Text>
        <Text variant="bodySm" tone="ink2">
          {order.address.name} · {order.address.phone}
        </Text>
        <Text variant="bodySm" tone="ink2">
          {[
            order.address.line1,
            order.address.line2,
            order.address.landmark,
            order.address.locality,
            order.address.city,
            order.address.pincode,
          ]
            .filter(Boolean)
            .join(", ")}
        </Text>
      </Card>

      <Button
        title={t("app.order.reportProblem")}
        variant="ghost"
        icon={<Lifebuoy size={18} color={color.ink} />}
        onPress={() => router.push({ pathname: "/account/report", params: { orderId: order.id } })}
      />

      {rating ? (
        <WriteReviewSheet key={rating.orderItemId} item={rating} onClose={() => setRating(null)} />
      ) : null}
      <CancelSheet
        target={cancelTarget}
        onClose={() => setCancelTarget(null)}
        onCancelled={invalidate}
      />
      <ReturnSheet
        target={returnTarget}
        onClose={() => setReturnTarget(null)}
        onDone={invalidate}
      />
      <CancelSheet
        request
        target={requestTarget}
        onClose={() => setRequestTarget(null)}
        onCancelled={invalidate}
      />

      <PaymentSheet
        visible={paymentOpen && Boolean(order.payment)}
        handoff={order.payment}
        orderId={order.id}
        onDone={(result: PayResult) => {
          setPaymentOpen(false);
          invalidate();
          if (result.status === "failed") Alert.alert(t("app.order.paymentFailed"), result.message);
        }}
      />
    </ScrollView>
  );
}

/** Under a delivered item: "Rate this item", or the stars already given. */
function RateRow({
  item,
  onRate,
}: {
  item: ReviewableItem | undefined;
  onRate: (item: ReviewableItem) => void;
}) {
  const t = useT();
  if (!item) return null;
  if (item.review)
    return (
      <Pressable
        onPress={() => router.push("/account/reviews")}
        accessibilityRole="link"
        accessibilityLabel={t("app.order.ratedLabel", { rating: item.review.rating })}
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 4,
          marginLeft: 52,
          minHeight: 32,
        }}
      >
        {[1, 2, 3, 4, 5].map((n) => (
          <Star
            key={n}
            size={14}
            weight={n <= item.review!.rating ? "fill" : "regular"}
            color={n <= item.review!.rating ? color.warning : color.ink3}
          />
        ))}
        <Text variant="caption" tone="ink3">
          {" "}
          {t("app.order.yourRating")}
        </Text>
      </Pressable>
    );
  return (
    <View style={{ marginLeft: 52, alignSelf: "flex-start" }}>
      <Button
        title={t("app.order.rateItem")}
        size="sm"
        variant="secondary"
        icon={<Star size={16} color={color.ink} />}
        onPress={() => onRate(item)}
      />
    </View>
  );
}

/** After an order: a calm, one-time offer to turn on order updates. The system prompt shows only on "Turn on". */
function PushOffer() {
  const t = useT();
  const { token } = useAuth();
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    void shouldOfferPush().then((v) => alive && setShow(v));
    return () => {
      alive = false;
    };
  }, []);
  if (!show || !token) return null;
  const answer = async (turnOn: boolean) => {
    setBusy(true);
    await markPushOffered();
    if (turnOn) await registerForPush(token, { ask: true });
    setBusy(false);
    setShow(false);
  };
  return (
    <Card style={{ gap: s(3) }}>
      <View style={{ flexDirection: "row", gap: s(2), alignItems: "flex-start" }}>
        <BellRinging size={22} color={color.navy} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="label">{t("app.order.pushTitle")}</Text>
          <Text variant="bodySm" tone="ink2">
            {t("app.order.pushBody")}
          </Text>
        </View>
      </View>
      <View style={{ flexDirection: "row", gap: s(3) }}>
        <View style={{ flex: 1 }}>
          <Button
            title={t("app.order.notNow")}
            variant="ghost"
            full
            disabled={busy}
            onPress={() => void answer(false)}
          />
        </View>
        <View style={{ flex: 1 }}>
          <Button title={t("app.order.turnOn")} full loading={busy} onPress={() => void answer(true)} />
        </View>
      </View>
    </Card>
  );
}

function CancelSheet({
  target,
  onClose,
  onCancelled,
  request = false,
}: {
  target: SellerOrderView | null;
  onClose: () => void;
  onCancelled: () => void;
  request?: boolean;
}) {
  const t = useT();
  const api = useApi();
  const [reason, setReason] = useState<string>(CANCEL_REASONS[0]?.value ?? "Other");
  const [other, setOther] = useState("");
  const [error, setError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: () => {
      const input = {
        sellerOrderId: target?.id ?? "",
        reason: reason === "Other" ? other.trim() : reason,
      };
      return request
        ? api.orders.requestCancel(input).then(() => undefined)
        : api.orders.cancel(input).then(() => undefined);
    },
    onSuccess: () => {
      onCancelled();
      onClose();
    },
    onError: (e: unknown) => setError(errorMessage(e)),
  });

  const finalReason = reason === "Other" ? other.trim() : reason;
  const canSubmit = Boolean(target) && finalReason.length >= 3;

  return (
    <Sheet
      visible={Boolean(target)}
      title={request ? t("app.order.askCancelTitle") : t("app.order.cancelTitle")}
      caption={
        request
          ? t("app.order.askCancelCaption", { shop: target?.store.name ?? "" })
          : target?.store.name
      }
      onClose={onClose}
      footer={
        <Button
          title={request ? t("app.order.sendRequest") : t("app.order.cancelOrder")}
          variant="danger"
          full
          loading={mutation.isPending}
          disabled={!canSubmit}
          onPress={() => mutation.mutate()}
        />
      }
    >
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: s(2) }}>
        {CANCEL_REASONS.map((r) => (
          <Chip
            key={r.value}
            label={t(r.key)}
            selected={reason === r.value}
            onPress={() => setReason(r.value)}
          />
        ))}
      </View>
      {reason === "Other" ? (
        <Field label={t("app.order.tellUsMore")} value={other} onChangeText={setOther} multiline />
      ) : null}
      {error ? (
        <Text variant="bodySm" tone="danger">
          {error}
        </Text>
      ) : null}
    </Sheet>
  );
}
