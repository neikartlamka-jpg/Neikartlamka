import { Linking, ScrollView, Share, StyleSheet, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useLocalSearchParams } from "expo-router";
import { ShareNetwork } from "phosphor-react-native/src/icons/ShareNetwork";
import { WhatsappLogo } from "phosphor-react-native/src/icons/WhatsappLogo";
import { CONDITION_LABEL, type PackingSlip } from "@toumun/contracts";
import { ts } from "@toumun/i18n/seller";
import { formatDate, formatTime } from "@toumun/utils/date";
import { formatINR } from "@toumun/utils/money";
import { formatPhone } from "@toumun/utils/phone";
import { packingSlipText, slipCodFee } from "@toumun/utils/slip";
import {
  Badge,
  Button,
  Card,
  Divider,
  ErrorState,
  KeyValue,
  Loading,
  Text,
  color,
  gutter,
  s,
} from "@toumun/ui-native";
import { Gate } from "../../src/components/screen";
import { useAuth } from "../../src/lib/auth-context";

/** The shared slip text (packages/utils/src/slip.ts), with second-hand conditions as labels. */
const textOf = (p: PackingSlip) =>
  packingSlipText({
    ...p,
    items: p.items.map((i) => ({
      ...i,
      conditionLabel: i.condition ? CONDITION_LABEL[i.condition] : null,
    })),
  });

export default function SlipScreen() {
  return (
    <Gate permission="orders" title={ts("seller.slip.title")}>
      <Slip />
    </Gate>
  );
}

function Slip() {
  const { api } = useAuth();
  const { id } = useLocalSearchParams<{ id: string }>();
  const slip = useQuery({
    queryKey: ["seller", "slip", id],
    queryFn: () => api.seller.packingSlip({ id }),
    enabled: Boolean(id),
  });

  if (slip.isPending) return <Loading label={ts("seller.slip.loading")} />;
  if (slip.isError)
    return (
      <ErrorState
        message={ts("seller.slip.loadFailed")}
        onRetry={() => void slip.refetch()}
      />
    );
  const p = slip.data;
  const units = p.items.reduce((n, i) => n + i.qty, 0);
  const fee = slipCodFee(p);
  const text = textOf(p);

  return (
    <ScrollView contentContainerStyle={styles.body}>
      <View style={styles.row}>
        <Button
          title={ts("seller.slip.sendOnWhatsapp")}
          icon={<WhatsappLogo size={18} color={color.white} />}
          onPress={() =>
            void Linking.openURL(`https://wa.me/?text=${encodeURIComponent(text)}`).catch(
              () => undefined,
            )
          }
          style={styles.flex}
        />
        <Button
          title={ts("seller.common.share")}
          variant="secondary"
          icon={<ShareNetwork size={18} color={color.ink} />}
          onPress={() =>
            void Share.share({
              message: text,
              title: ts("seller.slip.titleFor", { orderNo: p.subOrderNo }),
            })
          }
        />
      </View>

      <Card style={styles.card}>
        <View style={styles.row}>
          <View style={styles.flex}>
            <Text variant="caption" tone="ink3">
              {ts("seller.slip.titleCaps")}
            </Text>
            <Text variant="h2" tabular>
              {p.subOrderNo}
            </Text>
            <Text variant="bodySm" tone="ink2">
              {ts("seller.slip.orderLine", { orderNo: p.orderNo, date: formatDate(p.placedAt) })}
            </Text>
          </View>
          <Badge tone={p.paymentMethod === "cod" ? "warning" : "success"}>
            {p.paymentMethod === "cod"
              ? ts("seller.slip.collect", { amount: formatINR(p.codAmountPaise) })
              : ts("seller.orders.paidOnline")}
          </Badge>
        </View>
        {p.promisedBy ? (
          <Text variant="bodySm" weight="semibold" tone="warning">
            {ts("seller.slip.deliverBy", { time: formatTime(p.promisedBy) })}
          </Text>
        ) : null}
        <Divider />
        <Text variant="caption" tone="ink3">
          {ts("seller.slip.deliverToCaps")}
        </Text>
        <Text variant="label">{p.deliverTo.name}</Text>
        <Text variant="bodySm">{p.deliverTo.address}</Text>
        {p.deliverTo.landmark ? (
          <Text variant="bodySm" tone="ink2">
            {ts("seller.slip.near", { landmark: p.deliverTo.landmark })}
          </Text>
        ) : null}
        <Text variant="bodySm" tabular>
          {formatPhone(p.deliverTo.phone)}
        </Text>
        <Divider />
        {p.items.map((i) => (
          <View key={i.sku} style={styles.item}>
            <View style={styles.flex}>
              <Text variant="bodySm" weight="medium">{`${i.qty} × ${i.title}`}</Text>
              <Text variant="caption" tone="ink3">
                {[i.variantLabel, i.sku].filter(Boolean).join(" · ")}
              </Text>
              {i.condition ? (
                <Text variant="caption" weight="semibold">
                  {ts("seller.orders.secondHandCondition", {
                    condition: CONDITION_LABEL[i.condition],
                  })}
                </Text>
              ) : null}
            </View>
            <Text variant="bodySm" tabular>
              {formatINR(i.lineTotalPaise)}
            </Text>
          </View>
        ))}
        <Divider />
        <KeyValue label={ts("seller.slip.itemsTotal", { count: units })} value={formatINR(p.subtotalPaise)} />
        {p.discountPaise > 0 ? (
          <KeyValue label={ts("seller.slip.discount")} value={`−${formatINR(p.discountPaise)}`} />
        ) : null}
        <KeyValue
          label={ts("seller.slip.delivery")}
          value={p.deliveryFeePaise > 0 ? formatINR(p.deliveryFeePaise) : ts("seller.slip.free")}
        />
        {fee > 0 ? <KeyValue label={ts("seller.slip.codFee")} value={formatINR(fee)} /> : null}
        <KeyValue label={ts("seller.slip.total")} value={formatINR(p.totalPaise + fee)} strong />
      </Card>
      <Text variant="caption" tone="ink3">
        {ts("seller.slip.notInvoice")}
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  body: { padding: gutter, gap: s(5) },
  flex: { flex: 1 },
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  card: { gap: s(2) },
  item: { flexDirection: "row", alignItems: "flex-start", gap: 8 },
});
