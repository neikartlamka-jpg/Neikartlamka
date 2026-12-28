/**
 * Design tokens as TypeScript values, mirrored from theme.css.
 * Use these only where a class name cannot be used (native props, charts, status bars).
 */
export const color = {
  canvas: "#F5F6F5",
  surface: "#FFFFFF",
  sunken: "#ECEEEC",
  ink: "#161A18",
  ink2: "#434A46",
  ink3: "#5F6762",
  disabled: "#9AA09C",
  line: "#DDE0DD",
  control: "#858B86",
  navy: "#022A6D",
  navyPressed: "#011D4D",
  navySubtle: "#E7EDF7",
  success: "#1D6B3A",
  successSubtle: "#E4F1E8",
  danger: "#B42318",
  dangerSubtle: "#FDECEA",
  warning: "#8F4F00",
  warningSubtle: "#FDF1DC",
  info: "#1F57A3",
  infoSubtle: "#E6EEF9",
  thread: "#9C3A24",
  /** "Made in Lamka" tag background. */
  threadSubtle: "#F4E6E1",
  /** Image placeholders and empty-state fields. */
  loom: "#E9E1D0",
  /** Status dot on ink surfaces only. */
  live: "#8FD6B0",
  /** Text and icons on a filled navy or status colour (white in light, ink in dark). */
  onFill: "#FFFFFF",
  white: "#FFFFFF",
} as const;

export type ColorToken = keyof typeof color;

/**
 * Dark theme (phase1plan.md §3.3): defined now, shipped in v1.1. Nothing switches it on yet: the web keeps
 * `color-scheme: light` and theme.css only applies these under an opt-in `data-theme` attribute.
 * Same names as `color`, so a component that uses tokens needs no change when dark mode ships.
 * Surfaces and text follow §3.3. The accent is a light navy instead of §3.3's green, which predates the navy
 * brand (21 Dec); on a light accent, button text is dark (`onFill`), never white.
 * Every pair a component uses is contrast-checked in index.test.ts.
 */
export const darkColor = {
  canvas: "#121513",
  surface: "#1B1F1D",
  /** §3.3 "raised": inputs, skeletons and zebra rows sit a step lighter than the canvas in the dark. */
  sunken: "#242927",
  ink: "#E8ECEA",
  ink2: "#AEB6B2",
  ink3: "#88908C",
  disabled: "#5F6762",
  line: "#2E3431",
  control: "#6B736F",
  navy: "#A9C1F0",
  navyPressed: "#C7D7F6",
  navySubtle: "#1C2B47",
  success: "#7DCB98",
  successSubtle: "#16301F",
  danger: "#F2877A",
  dangerSubtle: "#3A1A16",
  warning: "#F0B866",
  warningSubtle: "#35260F",
  info: "#8DB4EC",
  infoSubtle: "#172A44",
  thread: "#D9826B",
  threadSubtle: "#35201A",
  loom: "#2B2822",
  live: "#8FD6B0",
  onFill: "#121513",
  white: "#FFFFFF",
} as const satisfies Record<ColorToken, string>;

/** The colours for a scheme. Light is the only one shipped until v1.1. */
export const colorsFor = (scheme: "light" | "dark"): Record<ColorToken, string> =>
  scheme === "dark" ? darkColor : color;

/** Durations in milliseconds. Animate only transform and opacity. */
export const duration = { instant: 100, fast: 160, base: 240, slow: 320 } as const;

/** Cubic-bezier control points, for Reanimated `Easing.bezier(...)`. */
export const easing = {
  standard: [0.2, 0, 0, 1],
  enter: [0, 0, 0, 1],
  exit: [0.3, 0, 1, 1],
} as const;

/** Reanimated spring with ≤2% overshoot. */
export const spring = { damping: 20, stiffness: 300, mass: 1 } as const;

export const radius = { xs: 4, sm: 8, md: 12, lg: 20, full: 9999 } as const;

/** 4pt base, 8pt rhythm. */
export const space = [0, 2, 4, 8, 12, 16, 20, 24, 32, 40, 48, 64, 80] as const;

/** Minimum touch target sizes. */
export const target = { app: 48, web: 44, floor: 24 } as const;

/** App window size classes (dp). */
export const windowClass = { medium: 600, expanded: 840 } as const;

export const fontFamily = {
  regular: "IBMPlexSans_400Regular",
  medium: "IBMPlexSans_500Medium",
  semibold: "IBMPlexSans_600SemiBold",
} as const;

/** WCAG 2.x contrast ratio between two hex colours. */
export function contrastRatio(foreground: string, background: string): number {
  const luminance = (hex: string): number => {
    const value = hex.replace("#", "");
    const channels = [0, 2, 4].map((i) => parseInt(value.slice(i, i + 2), 16) / 255);
    const [r, g, b] = channels.map((c) =>
      c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4,
    ) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [lighter, darker] = [luminance(foreground), luminance(background)].sort(
    (a, b) => b - a,
  ) as [number, number];
  return (lighter + 0.05) / (darker + 0.05);
}
