import { expect, test, type Page } from "@playwright/test";
import { AUTH, SELLER, SHOP } from "./helpers";

/**
 * axe gate (phase1plan.md: zero violations on customer and seller web pages). Needs `@axe-core/playwright` in this package
 * (exact-pinned); until it is installed these tests are skipped. axe runs through the DevTools protocol, so
 * our CSP doesn't block it.
 */
const PAGES = [
  "/",
  "/categories",
  "/shops",
  "/c/grocery",
  "/p/dried-king-chilli",
  "/s/zuali-weaves",
  "/search?q=rice",
  "/help",
  "/cart",
];

type AxeModule = {
  default: new (opts: { page: import("@playwright/test").Page }) => {
    withTags(t: string[]): {
      analyze(): Promise<{
        violations: { id: string; help: string; nodes: { target: unknown[] }[] }[];
      }>;
    };
  };
};

let axe: AxeModule | null = null;
test.beforeAll(async () => {
  const name = "@axe-core/playwright";
  axe = (await import(/* @vite-ignore */ name).catch(() => null)) as AxeModule | null;
});

/** Seller Hub pages, signed in as the test shop owner. */
const SELLER_PAGES = [
  "/signin",
  "/",
  "/orders",
  "/products",
  "/products/new",
  "/stock",
  "/payouts",
  "/reports",
  "/promotions",
  "/reviews",
  "/store",
  "/settings",
  "/settings/staff",
  "/account",
  "/help",
  "/notifications",
];

async function audit(page: Page, url: string) {
  await page.goto(url);
  await page.waitForLoadState("networkidle");
  const results = await new axe!.default({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  return results.violations.map(
    (v) =>
      `${v.id} (${v.nodes.length}): ${v.help} — ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`,
  );
}

for (const path of PAGES) {
  test(`no axe violations on ${path}`, async ({ page }) => {
    test.skip(!axe, "Install @axe-core/playwright in e2e/web to run the axe gate.");
    expect(await audit(page, `${SHOP}${path}`)).toEqual([]);
  });
}

test.describe("Seller Hub", () => {
  test.use({ storageState: AUTH.seller });
  for (const path of SELLER_PAGES) {
    test(`no axe violations on seller ${path}`, async ({ page }) => {
      test.skip(!axe, "Install @axe-core/playwright in e2e/web to run the axe gate.");
      expect(await audit(page, `${SELLER}${path}`)).toEqual([]);
    });
  }
});
