import { useState } from "react";
import { Linking, StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";
import { Receipt } from "phosphor-react-native/src/icons/Receipt";
import { WhatsappLogo } from "phosphor-react-native/src/icons/WhatsappLogo";
import { whatsappLink } from "@toumun/utils/phone";
import { Button, Field, Notice, Sheet, Text, color } from "@toumun/ui-native";
import type { SellerOrderRow } from "@toumun/contracts";
import { ts } from "@toumun/i18n/seller";

const clock = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "numeric",
    minute: "2-digit",
  });
const SLIP = new Set(["accepted", "packed", "ready_for_pickup", "out_for_delivery", "delivered"]);
const minsLeft = (iso: string) => Math.round((new Date(iso).getTime() - Date.now()) / 60_000);

/** The 1-hour clock line: what the shop must do next, by when, counted from the server's deadline. */
export function expressText(order: SellerOrderRow): string | null {
  if (!order.promisedBy) return null;
  const open = ["confirmed", "accepted", "packed", "ready_for_pickup", "out_for_delivery"].includes(
    order.status,
  );
  if (!open) return null;
  const deadline = order.status === "accepted" && order.packBy ? order.packBy : order.promisedBy;
  const left = minsLeft(deadline);
  const pack = order.status === "accepted" && Boolean(order.packBy);
  return left > 0
    ? ts(pack ? "seller.orders.express.packByLeft" : "seller.orders.express.deliverByLeft", {
        time: clock(deadline),
        minutes: left,
      })
    : ts(
        pack
          ? "seller.orders.express.packDeadlinePassed"
          : "seller.orders.express.deliverDeadlinePassed",
        { time: clock(deadline) },
      );
}

/** Extra lines under an order: 1-hour clock, the customer's cancellation request, courier details and WhatsApp. */
export function OrderExtras({
  order,
  busy,
  onApprove,
  onReject,
  onCourier,
}: {
  order: SellerOrderRow;
  busy: boolean;
  onApprove: () => void;
  onReject: () => void;
  onCourier: () => void;
}) {
  const clockLine = expressText(order);
  const req = order.cancelRequest;
  // The API shares the customer's phone while the order is active and for 7 days after delivery.
  const wa = order.customerPhone
    ? whatsappLink(
        order.customerPhone,
        ts("seller.orders.whatsappHello", { name: order.customerName, orderNo: order.subOrderNo }),
      )
    : null;
  const router = useRouter();
  // Same statuses as the website's Slip link: once accepted, until delivered.
  const slip = SLIP.has(order.status);
  if (!clockLine && !req && !order.courier && !order.canSetCourier && !wa && !slip) return null;
  return (
    <View style={styles.wrap}>
      {clockLine ? (
        <Text variant="bodySm" weight="semibold" tone="warning">
          {clockLine}
        </Text>
      ) : null}
      {req?.status === "pending" ? (
        <Notice tone="warning">
          {req.reason
            ? ts("seller.orders.cancelReq.noticeWithReason", { reason: req.reason })
            : ts("seller.orders.cancelReq.notice")}
        </Notice>
      ) : null}
      {req?.status === "pending" ? (
        <View style={styles.row}>
          <Button
            title={ts("seller.orders.cancelReq.approveShort")}
            size="sm"
            variant="danger"
            loading={busy}
            disabled={busy}
            onPress={onApprove}
          />
          <Button title={ts("seller.common.reject")} size="sm" variant="secondary" disabled={busy} onPress={onReject} />
        </View>
      ) : req ? (
        <Text variant="caption" tone="ink3">
          {ts("seller.orders.cancelReq.status", { status: req.status })}
        </Text>
      ) : null}
      {order.courier ? (
        <Text variant="bodySm" tone="ink2">
          {ts("seller.orders.courier.line", {
            name: order.courier.name,
            trackingNo: order.courier.trackingNo,
          })}
        </Text>
      ) : null}
      {order.canSetCourier ? (
        <Button
          title={
            order.courier ? ts("seller.orders.courier.edit") : ts("seller.orders.courier.addTracking")
          }
          size="sm"
          variant="secondary"
          onPress={onCourier}
        />
      ) : null}
      {slip ? (
        <Button
          title={ts("seller.orders.slipShare")}
          size="sm"
          variant="secondary"
          icon={<Receipt size={16} color={color.ink} />}
          onPress={() => router.push({ pathname: "/slip/[id]", params: { id: order.id } })}
          accessibilityLabel={ts("seller.orders.slipFor", { orderNo: order.subOrderNo })}
        />
      ) : null}
      {wa ? (
        <Button
          title={ts("seller.orders.chatOnWhatsapp")}
          size="sm"
          variant="secondary"
          icon={<WhatsappLogo size={16} color={color.ink} />}
          onPress={() => void Linking.openURL(wa).catch(() => undefined)}
        />
      ) : null}
    </View>
  );
}

/** Courier company and tracking number. */
export function CourierSheet({
  order,
  loading,
  error,
  onClose,
  onSubmit,
}: {
  order: SellerOrderRow | null;
  loading: boolean;
  error: string | null;
  onClose: () => void;
  onSubmit: (v: { courierName: string; trackingNo: string }) => void;
}) {
  const [name, setName] = useState("");
  const [no, setNo] = useState("");
  const [openFor, setOpenFor] = useState<string | null>(null);
  // Prefill when the sheet opens for another order (adjust-state-during-render pattern, as in ReasonSheet).
  if ((order?.id ?? null) !== openFor) {
    setOpenFor(order?.id ?? null);
    setName(order?.courier?.name ?? "");
    setNo(order?.courier?.trackingNo ?? "");
  }
  const valid = name.trim().length >= 2 && /^[A-Za-z0-9-]{4,40}$/.test(no.trim());
  return (
    <Sheet
      visible={order !== null}
      title={ts("seller.orders.courier.details")}
      caption={order?.subOrderNo}
      onClose={onClose}
      footer={
        <Button
          title={ts("seller.common.save")}
          full
          loading={loading}
          disabled={!valid}
          onPress={() => onSubmit({ courierName: name.trim(), trackingNo: no.trim() })}
        />
      }
    >
      <Field
        label={ts("seller.orders.courier.company")}
        value={name}
        onChangeText={setName}
        placeholder={ts("seller.orders.courier.companyPlaceholderShort")}
      />
      <Field
        label={ts("seller.orders.courier.tracking")}
        value={no} onChangeText={setNo} autoCapitalize="characters" />
      {no.length > 0 && !/^[A-Za-z0-9-]{4,40}$/.test(no.trim()) ? (
        <Text variant="caption" tone="danger">
          {ts("seller.orders.courier.trackingInvalid")}
        </Text>
      ) : null}
      {error ? (
        <Text variant="bodySm" tone="danger">
          {error}
        </Text>
      ) : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 8 },
  row: { flexDirection: "row", gap: 8 },
});
