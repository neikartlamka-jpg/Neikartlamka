import { expect, test, type Page } from "@playwright/test";
import { ADMIN, ADMIN_EMAIL, ADMIN_PASSWORD, adminSignIn } from "./helpers";

/**
 * Admin → System health (phase2plan.md 4.17): the owner sees whether everything is running, the background
 * jobs, connected services, payment webhooks and backups; Retry / Discard ask for a reason before doing anything.
 */
test.describe("System health", () => {
  test.skip(!ADMIN_EMAIL || !ADMIN_PASSWORD, "set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD to run");
  // One sign-in for both tests: staff sign-in is rate limited.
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

  test("shows the health summary, jobs, services and backups", async () => {
    const res = await page.goto(`${ADMIN}/system`);
    expect(res?.status()).toBeLessThan(400);
    await expect(page.getByRole("heading", { level: 1, name: "System health" })).toBeVisible();

    const summary = page.getByRole("region", { name: /Everything is running|needs? a look/ });
    await expect(summary).toBeVisible();
    for (const name of [
      "Background jobs",
      "Failed in the last 7 days",
      "Connected services",
      "Payment updates (webhooks)",
      "Backups",
      "Website server",
    ])
      await expect(page.getByRole("heading", { level: 2, name })).toBeVisible();
    await expect(page.getByText("Payments (Cashfree)")).toBeVisible();
    // The worker tile always says one of three plain states.
    await expect(page.getByText(/^(Running|Stopped|Not started)$/).first()).toBeVisible();

    // "Check again" re-reads without leaving the page.
    await page.getByRole("button", { name: "Check again" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "System health" })).toBeVisible();
  });

  test("retry and discard ask for a reason first", async () => {
    await page.goto(`${ADMIN}/system`);
    const failures = page.getByRole("region", { name: "Failed in the last 7 days" });
    const discard = failures.getByRole("button", { name: "Discard" }).first();
    test.skip(!(await discard.isVisible()), "nothing has failed on this server right now");
    await discard.click();
    const dialog = page.getByRole("dialog", { name: "Discard this failure?" });
    await expect(dialog).toBeVisible();
    await dialog.getByLabel("Reason").fill("x");
    await dialog.getByRole("button", { name: "Discard" }).click();
    await expect(dialog.getByRole("alert")).toContainText("at least 3 characters");
    await dialog.getByRole("button", { name: "Go back" }).click();
    await expect(dialog).toBeHidden();
  });
});
