import { expect, test, type Page } from "@playwright/test";
import { ADMIN, ADMIN_EMAIL, ADMIN_PASSWORD, adminSignIn } from "./helpers";

/**
 * Admin → Dashboard (phase2plan.md 4.1): the owner opens the panel and sees today's numbers, what needs them
 * (the exceptions queue) and quick actions; the same numbers read cleanly on a 360 px phone.
 */
test.describe("Dashboard", () => {
  test.skip(!ADMIN_EMAIL || !ADMIN_PASSWORD, "set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD to run");
  // One sign-in for the whole file: staff sign-in is rate limited.
  test.describe.configure({ mode: "serial" });
  let page: Page;
  test.beforeAll(async ({ browser }, info) => {
    test.skip(info.project.name !== "desktop", "one run is enough");
    page = await browser.newPage();
    await adminSignIn(page);
  });
  test.afterAll(async () => {
    await page?.close();
  });

  test("shows today's numbers, the exceptions queue and quick actions", async () => {
    const res = await page.goto(`${ADMIN}/`);
    expect(res?.status()).toBeLessThan(400);

    const today = page.getByRole("region", { name: "Today so far" });
    await expect(today).toBeVisible();
    for (const label of ["Sales today", "Revenue today", "Orders today", "Alerts"])
      await expect(today.getByText(label, { exact: true })).toBeVisible();

    // The queue: every waiting row links to the page where the work is done; the rest are listed as clear.
    const queue = page.getByRole("region", { name: "Needs you" });
    await expect(queue).toBeVisible();
    await expect(queue.getByText(/\d+ waiting|Nothing urgent right now/).first()).toBeVisible();
    const rows = queue.getByRole("link");
    if ((await rows.count()) > 0) {
      const href = await rows.first().getAttribute("href");
      expect(href).toMatch(/^\/adminowner\//);
    }

    // Quick actions: the owner sees the full set and each one is a real link.
    const quick = page.getByRole("region", { name: "Quick actions" });
    await expect(quick).toBeVisible();
    for (const name of ["Add product", "Register a seller", "Create coupon", "Run payouts"])
      await expect(quick.getByRole("link", { name })).toBeVisible();
    await quick.getByRole("link", { name: "Create coupon" }).click();
    await expect(page).toHaveURL(/\/adminowner\/marketing\/coupons/);
    await page.goBack();

    // Running late, compared row, charts and the live sales feed are all on the page.
    await expect(page.getByRole("heading", { level: 2, name: "Running late" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: /^Compared with last / })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Sales as they happen" })).toBeVisible();
  });

  test("reads today's sales on a 360 px phone without sideways scrolling", async () => {
    await page.setViewportSize({ width: 360, height: 780 });
    await page.goto(`${ADMIN}/`);
    const sales = page.getByRole("region", { name: "Today so far" });
    await expect(sales.getByText("Sales today", { exact: true })).toBeInViewport();
    // The amount sits next to its label and is fully on screen.
    const tile = sales.locator("div", { has: page.getByText("Sales today", { exact: true }) }).last();
    await expect(tile.getByText(/₹[\d,]+/).first()).toBeInViewport({ ratio: 1 });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(overflow).toBe(false);
    await expect(page.getByRole("region", { name: "Needs you" })).toBeVisible();
  });
});
