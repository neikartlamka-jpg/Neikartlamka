import type { ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { haptic } from "./haptics";
import { Text } from "./text";
import { color, radius } from "./theme";

/** One option in a single-choice list. The whole row is the 48dp target. */
export function RadioRow({
  label,
  note,
  selected,
  disabled,
  onPress,
  right,
}: {
  label: string;
  note?: string;
  selected: boolean;
  disabled?: boolean;
  onPress: () => void;
  right?: ReactNode;
}) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={note ? `${label}. ${note}` : label}
      accessibilityState={{ selected, disabled: Boolean(disabled) }}
      disabled={disabled}
      onPress={() => {
        if (!selected) haptic.select();
        onPress();
      }}
      style={({ pressed }) => [
        styles.row,
        selected ? styles.rowOn : null,
        pressed ? styles.pressed : null,
        disabled ? styles.off : null,
      ]}
    >
      <View style={[styles.dot, selected ? styles.dotOn : null]}>
        {selected ? <View style={styles.dotIn} /> : null}
      </View>
      <View style={styles.flex}>
        <Text variant="bodySm" weight="medium">
          {label}
        </Text>
        {note ? (
          <Text variant="caption" tone="ink2">
            {note}
          </Text>
        ) : null}
      </View>
      {right}
    </Pressable>
  );
}

/** Filter or option chip. Selected chips are filled navy with white text. */
export function Chip({
  label,
  selected,
  disabled,
  onPress,
  accessibilityLabel,
}: {
  label: string;
  selected?: boolean;
  disabled?: boolean;
  onPress: () => void;
  accessibilityLabel?: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ selected: Boolean(selected), disabled: Boolean(disabled) }}
      disabled={disabled}
      onPress={() => {
        if (!selected) haptic.select();
        onPress();
      }}
      hitSlop={{ top: 4, bottom: 4 }}
      style={({ pressed }) => [
        styles.chip,
        selected ? styles.chipOn : null,
        pressed && !selected ? styles.pressed : null,
        disabled ? styles.off : null,
      ]}
    >
      <Text variant="label" tone={selected ? "white" : "ink"} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 48,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: color.line,
    backgroundColor: color.surface,
  },
  rowOn: { borderColor: color.ink },
  pressed: { backgroundColor: color.sunken },
  off: { opacity: 0.5 },
  dot: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: color.control,
    alignItems: "center",
    justifyContent: "center",
  },
  dotOn: { borderColor: color.navy },
  dotIn: { width: 10, height: 10, borderRadius: 5, backgroundColor: color.navy },
  chip: {
    minHeight: 40,
    justifyContent: "center",
    paddingHorizontal: 14,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: color.control,
    backgroundColor: color.surface,
  },
  chipOn: { backgroundColor: color.navy, borderColor: color.navy },
});
