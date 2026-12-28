import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { Text } from "./text";
import { color, radius } from "./theme";

export type BadgeTone = "neutral" | "navy" | "success" | "warning" | "danger" | "info";

const TONES: Record<BadgeTone, { bg: string; fg: string }> = {
  neutral: { bg: color.sunken, fg: color.ink },
  navy: { bg: color.navySubtle, fg: color.navy },
  success: { bg: color.successSubtle, fg: color.success },
  warning: { bg: color.warningSubtle, fg: color.warning },
  danger: { bg: color.dangerSubtle, fg: color.danger },
  info: { bg: color.infoSubtle, fg: color.info },
};

/** Status always reads as text; the tint only supports it. */
export function Badge({ children, tone = "neutral", icon }: { children: string; tone?: BadgeTone; icon?: ReactNode }) {
  const t = TONES[tone];
  return (
    <View style={[styles.badge, { backgroundColor: t.bg }]}>
      {icon}
      <Text variant="caption" style={{ color: t.fg }} numberOfLines={1}>
        {children}
      </Text>
    </View>
  );
}

export const badgeColor = (tone: BadgeTone): string => TONES[tone].fg;

const styles = StyleSheet.create({
  badge: { flexDirection: "row", alignItems: "center", gap: 4, alignSelf: "flex-start", borderRadius: radius.xs, paddingHorizontal: 8, paddingVertical: 4 },
});
