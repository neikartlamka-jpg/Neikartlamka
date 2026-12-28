import { Text as RNText, type TextProps as RNTextProps } from "react-native";
import { color, fontFamily, type, type TypeVariant } from "./theme";

/** Text is ink by default. Colour is only for status, so the tones are few. */
const TONE = {
  ink: color.ink,
  ink2: color.ink2,
  ink3: color.ink3,
  white: color.white,
  danger: color.danger,
  success: color.success,
  warning: color.warning,
  disabled: color.disabled,
} as const;

export interface TextProps extends RNTextProps {
  variant?: TypeVariant;
  weight?: keyof typeof fontFamily;
  tone?: keyof typeof TONE;
  align?: "left" | "center" | "right";
  /** Right-aligned money and counts line up when digits share a width. */
  tabular?: boolean;
}

export function Text({ variant = "body", weight, tone = "ink", align, tabular, style, ...rest }: TextProps) {
  return (
    <RNText
      maxFontSizeMultiplier={2}
      {...rest}
      style={[
        type[variant],
        { color: TONE[tone] },
        weight ? { fontFamily: fontFamily[weight] } : null,
        align ? { textAlign: align } : null,
        tabular ? { fontVariant: ["tabular-nums"] } : null,
        style,
      ]}
    />
  );
}
