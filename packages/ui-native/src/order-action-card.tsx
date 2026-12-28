import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { Clock } from "phosphor-react-native/src/icons/Clock";
import { Badge, type BadgeTone } from "./badge";
import { Button } from "./button";
import { Text } from "./text";
import { color, radius } from "./theme";

export interface OrderActionCardItem {
  title: string;
  variantLabel?: string | null;
  sku: string;
  qty: number;
}

export interface OrderActionCardAction {
  label: string;
  onPress: () => void;
  loading?: boolean;
  disabled?: boolean;
}

/**
 * Order summary with a primary action and an optional secondary (reject/cancel) action.
 * Used by the seller order list; the action handlers own any confirmation dialog.
 */
export function OrderActionCard({
  subOrderNo,
  statusLabel,
  statusTone = "neutral",
  placedAtText,
  items,
  customerName,
  locality,
  totalText,
  paymentText,
  acceptLeftText,
  reasonText,
  primary,
  negative,
  error,
  footer,
}: {
  subOrderNo: string;
  statusLabel: string;
  statusTone?: BadgeTone;
  placedAtText: string;
  items: OrderActionCardItem[];
  customerName: string;
  locality: string;
  totalText: string;
  paymentText: string;
  acceptLeftText?: string | null;
  reasonText?: string | null;
  primary?: OrderActionCardAction;
  negative?: OrderActionCardAction;
  error?: string | null;
  /** Extra content shown between the body and the action buttons, e.g. a countdown or a delivery address. */
  footer?: ReactNode;
}) {
  const units = items.reduce((n, i) => n + i.qty, 0);
  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <Text variant="body" weight="semibold" tabular>
          {subOrderNo}
        </Text>
        <Badge tone={statusTone}>{statusLabel}</Badge>
        <Text variant="caption" tone="ink3" style={styles.flex} align="right">
          {placedAtText}
        </Text>
      </View>

      <View style={styles.items}>
        {items.map((it, i) => (
          <View key={`${it.sku}-${i}`} style={styles.itemRow}>
            <View style={styles.flex}>
              <Text variant="bodySm" weight="medium" numberOfLines={1}>
                {it.title}
              </Text>
              <Text variant="caption" tone="ink3" numberOfLines={1}>
                {it.variantLabel ? `${it.variantLabel} · ` : ""}
                {it.sku}
              </Text>
            </View>
            <Text variant="body" weight="semibold" tabular>
              {`× ${it.qty}`}
            </Text>
          </View>
        ))}
      </View>

      <View style={styles.summary}>
        <View style={styles.flex}>
          <Text variant="caption" tone="ink3">
            Customer
          </Text>
          <Text numberOfLines={1}>{`${customerName}, ${locality}`}</Text>
        </View>
        <View>
          <Text variant="caption" tone="ink3" align="right">
            {`${units} ${units === 1 ? "item" : "items"}`}
          </Text>
          <Text variant="body" weight="semibold" tabular align="right">
            {totalText}
          </Text>
        </View>
      </View>

      <View style={styles.metaRow}>
        <Text variant="caption" tone="ink2" style={styles.flex}>
          {paymentText}
        </Text>
        {acceptLeftText ? (
          <View style={styles.accept}>
            <Clock size={14} color={color.warning} />
            <Text variant="caption" weight="medium" tone="warning">
              {acceptLeftText}
            </Text>
          </View>
        ) : null}
      </View>

      {reasonText ? (
        <Text variant="caption" tone="ink2">
          {`Reason: ${reasonText}`}
        </Text>
      ) : null}

      {footer}

      {error ? (
        <Text variant="bodySm" tone="danger" accessibilityLiveRegion="assertive">
          {error}
        </Text>
      ) : null}

      {primary || negative ? (
        <View style={styles.actions}>
          {primary ? (
            <Button title={primary.label} loading={primary.loading} disabled={primary.disabled} onPress={primary.onPress} style={styles.flex} />
          ) : null}
          {negative ? <Button title={negative.label} variant="ghost" disabled={negative.disabled} onPress={negative.onPress} /> : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { gap: 12, backgroundColor: color.surface, borderWidth: 1, borderColor: color.line, borderRadius: radius.md, padding: 16 },
  flex: { flex: 1 },
  header: { flexDirection: "row", alignItems: "center", gap: 8 },
  items: { gap: 8 },
  itemRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  summary: { flexDirection: "row", gap: 16, borderTopWidth: 1, borderTopColor: color.line, paddingTop: 10 },
  metaRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  accept: { flexDirection: "row", alignItems: "center", gap: 6 },
  actions: { flexDirection: "row", gap: 8 },
});
