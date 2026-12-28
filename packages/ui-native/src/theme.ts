import { color, fontFamily, radius, space, target } from "@toumun/tokens";
import type { TextStyle } from "react-native";

export { color, fontFamily, radius, space, target };

/** Spacing by step on the 4pt scale: s(5) = 16. */
export const s = (step: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12): number => space[step];

/** Screen gutter for phones. */
export const gutter = 16;

/** Type scale from the design system. Every line height is a multiple of 4. */
export const type = {
  h1: { fontFamily: fontFamily.semibold, fontSize: 24, lineHeight: 32 },
  h2: { fontFamily: fontFamily.semibold, fontSize: 20, lineHeight: 28 },
  h3: { fontFamily: fontFamily.semibold, fontSize: 18, lineHeight: 28 },
  body: { fontFamily: fontFamily.regular, fontSize: 16, lineHeight: 24 },
  bodySm: { fontFamily: fontFamily.regular, fontSize: 14, lineHeight: 20 },
  label: { fontFamily: fontFamily.medium, fontSize: 14, lineHeight: 20 },
  caption: { fontFamily: fontFamily.medium, fontSize: 12, lineHeight: 16 },
} as const satisfies Record<string, TextStyle>;

export type TypeVariant = keyof typeof type;

/** Hairline-free border used instead of shadows. */
export const border = { borderWidth: 1, borderColor: color.line } as const;
