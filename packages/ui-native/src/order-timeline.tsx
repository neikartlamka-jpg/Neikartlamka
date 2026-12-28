import { StyleSheet, View } from "react-native";
import { Check } from "phosphor-react-native/src/icons/Check";
import { X } from "phosphor-react-native/src/icons/X";
import { Text } from "./text";
import { color } from "./theme";

export type OrderTimelineStep = "placed" | "accepted" | "packed" | "on_the_way" | "delivered";

const STEPS: { key: OrderTimelineStep; label: string }[] = [
  { key: "placed", label: "Placed" },
  { key: "accepted", label: "Accepted" },
  { key: "packed", label: "Packed" },
  { key: "on_the_way", label: "On the way" },
  { key: "delivered", label: "Delivered" },
];

/**
 * Five-step delivery tracker. When `stopped` is set the order did not continue past
 * the current step (rejected, cancelled, delivery failed) and the dot turns red.
 */
export function OrderTimeline({ step, stopped, stoppedLabel }: { step: OrderTimelineStep; stopped?: boolean; stoppedLabel?: string }) {
  const idx = STEPS.findIndex((x) => x.key === step);
  const a11yLabel = stopped ? (stoppedLabel ?? `Stopped at ${STEPS[idx]?.label ?? step}`) : `Order status: ${STEPS[idx]?.label ?? step}`;
  return (
    <View>
      <View style={styles.row} accessibilityRole="progressbar" accessibilityLabel={a11yLabel}>
        {STEPS.map((st, i) => {
          const isCurrent = i === idx;
          const isDone = i < idx || (isCurrent && !stopped);
          return (
            <View key={st.key} style={styles.item}>
              <View style={[styles.dot, isDone ? styles.dotDone : null, isCurrent && stopped ? styles.dotStopped : null]}>
                {isDone ? <Check size={12} color={color.white} weight="bold" /> : isCurrent && stopped ? <X size={12} color={color.white} weight="bold" /> : null}
              </View>
              {i < STEPS.length - 1 ? <View style={[styles.connector, i < idx ? styles.connectorDone : null]} /> : null}
            </View>
          );
        })}
      </View>
      <View style={styles.labelRow}>
        {STEPS.map((st, i) => (
          <Text key={st.key} variant="caption" tone={i === idx ? "ink" : "ink3"} weight={i === idx ? "medium" : undefined} style={styles.labelItem} numberOfLines={1}>
            {st.label}
          </Text>
        ))}
      </View>
      {stopped && stoppedLabel ? (
        <Text variant="bodySm" tone="danger" style={styles.stoppedText}>
          {stoppedLabel}
        </Text>
      ) : null}
    </View>
  );
}

const DOT = 24;
const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center" },
  item: { flexDirection: "row", alignItems: "center", flex: 1 },
  dot: { width: DOT, height: DOT, borderRadius: DOT / 2, backgroundColor: color.sunken, borderWidth: 1, borderColor: color.control, alignItems: "center", justifyContent: "center" },
  dotDone: { backgroundColor: color.navy, borderColor: color.navy },
  dotStopped: { backgroundColor: color.danger, borderColor: color.danger },
  connector: { flex: 1, height: 2, backgroundColor: color.line },
  connectorDone: { backgroundColor: color.navy },
  labelRow: { flexDirection: "row", marginTop: 6 },
  labelItem: { flex: 1, textAlign: "center" },
  stoppedText: { marginTop: 10 },
});
