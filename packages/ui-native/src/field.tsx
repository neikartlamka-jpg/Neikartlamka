import { forwardRef, useEffect, useRef, type ComponentRef } from "react";
import { haptic } from "./haptics";
import {
  StyleSheet,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type ViewStyle,
} from "react-native";
import { Text } from "./text";
import { color, fontFamily, radius } from "./theme";

export interface FieldProps extends TextInputProps {
  /** Shown above the input. Never a placeholder. */
  label: string;
  help?: string;
  error?: string | null;
  /** Fixed text before the value, e.g. "+91" or "₹". */
  prefix?: string;
  containerStyle?: StyleProp<ViewStyle>;
}

export const Field = forwardRef<ComponentRef<typeof TextInput>, FieldProps>(function Field(
  { label, help, error, prefix, containerStyle, style, editable, ...rest },
  ref,
) {
  // A gentle warning buzz when an error first appears (not on every keystroke while it stays).
  const hadError = useRef(Boolean(error));
  useEffect(() => {
    if (error && !hadError.current) haptic.warning();
    hadError.current = Boolean(error);
  }, [error]);
  return (
    <View style={containerStyle}>
      <Text variant="label" style={styles.label}>
        {label}
      </Text>
      <View
        style={[styles.box, error ? styles.boxError : null, editable === false ? styles.off : null]}
      >
        {prefix ? (
          <Text
            tone="ink2"
            style={styles.prefix}
            accessibilityElementsHidden
            importantForAccessibility="no"
          >
            {prefix}
          </Text>
        ) : null}
        <TextInput
          ref={ref}
          accessibilityLabel={error ? `${label}. ${error}` : label}
          accessibilityHint={help}
          placeholderTextColor={color.ink3}
          editable={editable}
          maxFontSizeMultiplier={2}
          {...rest}
          style={[styles.input, style]}
        />
      </View>
      {error ? (
        <Text variant="bodySm" tone="danger" style={styles.note} accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : help ? (
        <Text variant="caption" tone="ink3" style={styles.note}>
          {help}
        </Text>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  label: { marginBottom: 6 },
  box: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 48,
    borderWidth: 1,
    borderColor: color.control,
    borderRadius: radius.sm,
    backgroundColor: color.surface,
  },
  boxError: { borderColor: color.danger, borderWidth: 2 },
  off: { backgroundColor: color.sunken },
  prefix: { paddingLeft: 12 },
  input: {
    flex: 1,
    minHeight: 46,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontFamily: fontFamily.regular,
    fontSize: 16,
    color: color.ink,
  },
  note: { marginTop: 6 },
});
