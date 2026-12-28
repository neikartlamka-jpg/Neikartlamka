import type { ReactNode } from "react";
import { ActivityIndicator, StyleSheet, View, type StyleProp, type ViewProps, type ViewStyle } from "react-native";
import { WarningCircle } from "phosphor-react-native/src/icons/WarningCircle";
import { Button } from "./button";
import { Text } from "./text";
import { color, gutter, radius } from "./theme";

/** White surface with a border. Cards never sit inside cards. */
export function Card({ style, ...rest }: ViewProps) {
  return <View {...rest} style={[styles.card, style]} />;
}

export function Divider({ style }: { style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.divider, style]} />;
}

export function SectionTitle({ title, action }: { title: string; action?: ReactNode }) {
  return (
    <View style={styles.sectionTitle}>
      <Text variant="h3" accessibilityRole="header" style={styles.flex}>
        {title}
      </Text>
      {action}
    </View>
  );
}

export function Loading({ label = "Loading" }: { label?: string }) {
  return (
    <View style={styles.center} accessibilityRole="progressbar" accessibilityLabel={label}>
      <ActivityIndicator size="large" color={color.navy} />
    </View>
  );
}

export function EmptyState({ title, body, action, icon }: { title: string; body?: string; action?: ReactNode; icon?: ReactNode }) {
  return (
    <View style={styles.center}>
      {icon}
      <Text variant="h3" align="center" accessibilityRole="header">
        {title}
      </Text>
      {body ? (
        <Text variant="bodySm" tone="ink2" align="center" style={styles.emptyBody}>
          {body}
        </Text>
      ) : null}
      {action ? <View style={styles.emptyAction}>{action}</View> : null}
    </View>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <EmptyState
      icon={<WarningCircle size={32} color={color.danger} />}
      title="That didn't load"
      body={message}
      action={onRetry ? <Button title="Try again" variant="secondary" onPress={onRetry} /> : undefined}
    />
  );
}

type NoticeTone = "info" | "warning" | "danger" | "success";
const NOTICE: Record<NoticeTone, { bg: string; fg: "ink" | "danger" | "success" | "warning" }> = {
  info: { bg: color.infoSubtle, fg: "ink" },
  warning: { bg: color.warningSubtle, fg: "ink" },
  danger: { bg: color.dangerSubtle, fg: "danger" },
  success: { bg: color.successSubtle, fg: "success" },
};

/** Inline message next to the thing it is about. Errors are announced. */
export function Notice({ children, tone = "info", action }: { children: string; tone?: NoticeTone; action?: ReactNode }) {
  const t = NOTICE[tone];
  return (
    <View style={[styles.notice, { backgroundColor: t.bg }]} accessibilityRole={tone === "danger" ? "alert" : undefined} accessibilityLiveRegion={tone === "danger" ? "assertive" : "polite"}>
      <Text variant="bodySm" tone={t.fg} style={styles.flex}>
        {children}
      </Text>
      {action}
    </View>
  );
}

/** Label on the left, right-aligned value: bills and summaries. */
export function KeyValue({ label, value, strong, tone }: { label: string; value: string; strong?: boolean; tone?: "ink" | "success" }) {
  return (
    <View style={styles.kv} accessible accessibilityLabel={`${label}: ${value}`}>
      <Text variant={strong ? "body" : "bodySm"} weight={strong ? "semibold" : undefined} tone={strong ? "ink" : "ink2"} style={styles.flex}>
        {label}
      </Text>
      <Text variant={strong ? "h3" : "bodySm"} tone={tone ?? "ink"} tabular align="right">
        {value}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  card: { backgroundColor: color.surface, borderWidth: 1, borderColor: color.line, borderRadius: radius.md, padding: 16 },
  divider: { height: 1, backgroundColor: color.line },
  sectionTitle: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: gutter, minHeight: 44 },
  center: { flexGrow: 1, alignItems: "center", justifyContent: "center", padding: 32, gap: 8, minHeight: 240 },
  emptyBody: { maxWidth: 320 },
  emptyAction: { marginTop: 12 },
  notice: { flexDirection: "row", alignItems: "center", gap: 12, borderRadius: radius.sm, paddingHorizontal: 12, paddingVertical: 10 },
  kv: { flexDirection: "row", alignItems: "baseline", gap: 16, paddingVertical: 4 },
});
