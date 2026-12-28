import type { ReactNode } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View, type PressableProps, type StyleProp, type ViewStyle } from "react-native";
import { Text } from "./text";
import { color, radius } from "./theme";

type Variant = "primary" | "secondary" | "ghost" | "danger";

export interface ButtonProps extends Omit<PressableProps, "children" | "style"> {
  /** Says what happens: "Send code", "Accept order". */
  title: string;
  variant?: Variant;
  size?: "md" | "sm";
  loading?: boolean;
  full?: boolean;
  icon?: ReactNode;
  style?: StyleProp<ViewStyle>;
}

const FILL: Record<Variant, { bg: string; pressed: string; text: "white" | "ink" | "danger"; border?: string }> = {
  primary: { bg: color.navy, pressed: color.navyPressed, text: "white" },
  secondary: { bg: color.surface, pressed: color.sunken, text: "ink", border: color.control },
  ghost: { bg: "transparent", pressed: color.sunken, text: "ink" },
  danger: { bg: color.danger, pressed: "#8E1B12", text: "white" },
};

export function Button({ title, variant = "primary", size = "md", loading, full, icon, disabled, style, accessibilityLabel, ...rest }: ButtonProps) {
  const off = Boolean(disabled) || Boolean(loading);
  const fill = FILL[variant];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      accessibilityState={{ disabled: off, busy: Boolean(loading) }}
      disabled={off}
      {...rest}
      style={({ pressed }) => [
        styles.base,
        size === "sm" ? styles.sm : styles.md,
        { backgroundColor: pressed ? fill.pressed : fill.bg },
        fill.border ? { borderWidth: 1, borderColor: fill.border } : null,
        full ? styles.full : null,
        disabled && !loading ? styles.disabled : null,
        style,
      ]}
    >
      {loading ? <ActivityIndicator size="small" color={fill.text === "white" ? color.white : color.ink} /> : icon ? <View>{icon}</View> : null}
      <Text variant="label" tone={fill.text} numberOfLines={1} style={size === "md" ? styles.mdText : null}>
        {title}
      </Text>
    </Pressable>
  );
}

export interface IconButtonProps extends Omit<PressableProps, "children" | "style"> {
  /** Required: icon-only buttons always say what they do. */
  label: string;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
}

export function IconButton({ label, children, disabled, style, ...rest }: IconButtonProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: Boolean(disabled) }}
      disabled={disabled}
      hitSlop={4}
      {...rest}
      style={({ pressed }) => [styles.icon, pressed ? { backgroundColor: color.sunken } : null, disabled ? styles.disabled : null, style]}
    >
      {children}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, borderRadius: radius.sm, paddingHorizontal: 20 },
  md: { minHeight: 48 },
  sm: { minHeight: 44, paddingHorizontal: 14 },
  mdText: { fontSize: 16, lineHeight: 24 },
  full: { alignSelf: "stretch" },
  disabled: { opacity: 0.45 },
  icon: { width: 48, height: 48, alignItems: "center", justifyContent: "center", borderRadius: radius.full },
});
