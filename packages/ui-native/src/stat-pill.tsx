import { StyleSheet, View } from "react-native";
import type { BadgeTone } from "./badge";
import { badgeColor } from "./badge";
import { Text } from "./text";
import { color, radius } from "./theme";

/** Small metric tile for dashboards: a label and a big number, optionally tinted by status. */
export function StatPill({ label, value, tone = "neutral" }: { label: string; value: string | number; tone?: BadgeTone }) {
  return (
    <View style={styles.pill}>
      <Text variant="caption" tone="ink2">
        {label}
      </Text>
      <Text variant="h1" tabular weight="semibold" style={tone !== "neutral" ? { color: badgeColor(tone) } : undefined}>
        {value}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: { flexGrow: 1, flexBasis: "45%", gap: 4, borderWidth: 1, borderColor: color.line, borderRadius: radius.md, backgroundColor: color.surface, padding: 14 },
});
