import { describe, expect, it } from "vitest";
import { color, colorsFor, contrastRatio, darkColor, type ColorToken } from "./index";

// Read theme.css as text. Vitest stubs CSS imports (even ?raw), and this package has no Node types, so take fs
// from the runtime directly rather than adding @types/node for one line.
type Fs = { readFileSync(path: URL, encoding: "utf8"): string };
const fs = (
  globalThis as unknown as { process: { getBuiltinModule(id: "node:fs"): Fs } }
).process.getBuiltinModule("node:fs");
const css = fs.readFileSync(new URL("./theme.css", import.meta.url), "utf8");

describe("colour tokens meet WCAG 2.2 AA", () => {
  const text: Array<[string, string, string]> = [
    ["ink on canvas", color.ink, color.canvas],
    ["ink-2 on canvas", color.ink2, color.canvas],
    ["ink-3 on canvas", color.ink3, color.canvas],
    ["ink-3 on sunken", color.ink3, color.sunken],
    ["white on navy", color.white, color.navy],
    ["navy on navy-subtle", color.navy, color.navySubtle],
    ["navy on canvas", color.navy, color.canvas],
    ["white on danger", color.white, color.danger],
    ["danger on danger-subtle", color.danger, color.dangerSubtle],
    ["warning on warning-subtle", color.warning, color.warningSubtle],
    ["success on success-subtle", color.success, color.successSubtle],
    ["info on info-subtle", color.info, color.infoSubtle],
  ];

  it.each(text)("%s ≥ 4.5:1", (_label, fg, bg) => {
    expect(contrastRatio(fg, bg)).toBeGreaterThanOrEqual(4.5);
  });

  it("control borders ≥ 3:1 on white and canvas (SC 1.4.11)", () => {
    expect(contrastRatio(color.control, color.white)).toBeGreaterThanOrEqual(3);
    expect(contrastRatio(color.control, color.canvas)).toBeGreaterThanOrEqual(3);
  });

  it("focus ring ≥ 3:1 on canvas", () => {
    expect(contrastRatio(color.info, color.canvas)).toBeGreaterThanOrEqual(3);
  });
});

/** Pairs components use, by token name, so the same list checks both themes. */
const TEXT_PAIRS: Array<[ColorToken, ColorToken]> = [
  ["ink", "canvas"],
  ["ink", "surface"],
  ["ink", "sunken"],
  ["ink2", "canvas"],
  ["ink2", "surface"],
  ["ink3", "canvas"],
  ["ink3", "surface"],
  ["ink3", "sunken"],
  ["onFill", "navy"],
  ["onFill", "navyPressed"],
  ["onFill", "success"],
  ["onFill", "danger"],
  ["onFill", "warning"],
  ["navy", "canvas"],
  ["navy", "surface"],
  ["navy", "navySubtle"],
  ["ink", "navySubtle"],
  ["success", "successSubtle"],
  ["danger", "dangerSubtle"],
  ["warning", "warningSubtle"],
  ["info", "infoSubtle"],
  ["thread", "threadSubtle"],
  ["ink", "loom"],
];

describe.each(["light", "dark"] as const)("%s theme meets WCAG 2.2 AA", (scheme) => {
  const c = colorsFor(scheme);

  it.each(TEXT_PAIRS)("%s on %s ≥ 4.5:1", (fg, bg) => {
    expect(contrastRatio(c[fg], c[bg])).toBeGreaterThanOrEqual(4.5);
  });

  it("control borders ≥ 3:1 on canvas and surface (SC 1.4.11)", () => {
    expect(contrastRatio(c.control, c.canvas)).toBeGreaterThanOrEqual(3);
    expect(contrastRatio(c.control, c.surface)).toBeGreaterThanOrEqual(3);
  });

  it("focus ring (info) ≥ 3:1 on canvas and surface", () => {
    expect(contrastRatio(c.info, c.canvas)).toBeGreaterThanOrEqual(3);
    expect(contrastRatio(c.info, c.surface)).toBeGreaterThanOrEqual(3);
  });
});

describe("dark tokens in theme.css", () => {
  const cssName = (k: string) =>
    `--color-${k
      .replace(/([A-Z])/g, "-$1")
      .replace(/([a-z])(\d)/g, "$1-$2")
      .toLowerCase()}`;
  const block = (selector: string) => {
    const start = css.indexOf(`${selector} {`);
    expect(start).toBeGreaterThan(-1);
    return css.slice(start, css.indexOf("}", start));
  };
  const vars = (text: string) =>
    Object.fromEntries(
      [...text.matchAll(/(--color-[a-z0-9-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [
        m[1]!,
        m[2]!.toLowerCase(),
      ]),
    );

  it.each(['[data-theme="dark"]', '[data-theme="system"]'])(
    "%s matches darkColor and every light colour has a dark value",
    (selector) => {
      const dark = vars(block(selector));
      const light = vars(css.slice(css.indexOf("@theme"), css.indexOf("}", css.indexOf("@theme"))));
      for (const [k, v] of Object.entries(darkColor)) {
        if (k === "white") continue;
        expect(dark[cssName(k)], k).toBe(v.toLowerCase());
      }
      for (const name of Object.keys(light))
        if (name !== "--color-white") expect(dark[name], name).toBeDefined();
    },
  );

  it("is opt-in: the system block is gated on data-theme and nothing overrides :root", () => {
    expect(css).toMatch(/@media \(prefers-color-scheme: dark\) \{\s*\[data-theme="system"\]/);
    expect(css).not.toMatch(/:root\s*\{/);
    expect(css).not.toMatch(/html\s*\{[^}]*color-scheme:\s*dark/);
  });

  it("light TS tokens mirror the @theme values", () => {
    const light = vars(css.slice(css.indexOf("@theme"), css.indexOf("}", css.indexOf("@theme"))));
    for (const [k, v] of Object.entries(color)) expect(light[cssName(k)], k).toBe(v.toLowerCase());
  });
});
