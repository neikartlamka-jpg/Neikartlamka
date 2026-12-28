import { expect, test, type Page } from "@playwright/test";
import { ADMIN, ADMIN_EMAIL, ADMIN_PASSWORD, adminSignIn } from "./helpers";

/**
 * Admin → Settings (phase2plan.md 4.15): the super admin changes a setting, saves it and still sees it after a
 * reload; feature switches can be added and removed (removing asks for a reason). Every value is put back.
 */
test.describe("Settings", () => {
  test.skip(!ADMIN_EMAIL || !ADMIN_PASSWORD, "set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD to run");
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

  const acceptBox = () =>
    page.locator("#orders").getByRole("spinbutton", { name: "Minutes a shop has to accept an order" });

  async function saveAccept(value: string) {
    const box = acceptBox();
    await box.fill(value);
    await page.locator("#orders").getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByText("Saved. The change is in the audit log.").first()).toBeVisible();
  }

  test("changes the seller accept time and sees it saved", async () => {
    const res = await page.goto(`${ADMIN}/settings`);
    expect(res?.status()).toBeLessThan(400);
    await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
    // The section menu jumps to each part of the page.
    for (const name of ["Business & support", "Money", "Orders", "Feature switches", "Apps & maintenance"])
      await expect(page.getByRole("navigation", { name: /settings/i }).getByRole("link", { name })).toBeVisible();

    const before = await acceptBox().inputValue();
    const next = before === "45" ? "50" : "45";
    try {
      await saveAccept(next);
      await page.reload();
      await expect(acceptBox()).toHaveValue(next);
      // Out of range is refused in the form, nothing is saved.
      await acceptBox().fill("5");
      await page.locator("#orders").getByRole("button", { name: "Save changes" }).click();
      await page.reload();
      await expect(acceptBox()).toHaveValue(next);
    } finally {
      await page.goto(`${ADMIN}/settings`);
      await saveAccept(before);
    }
  });

  test("adds a feature switch and removes it with a reason", async () => {
    await page.goto(`${ADMIN}/settings#flags`);
    const flags = page.locator("#flags");
    const key = `e2e_switch_${Date.now().toString(36)}`;
    await flags.getByRole("button", { name: "Add a switch" }).click();
    const dialog = page.getByRole("dialog", { name: "Add a feature switch" });
    await expect(dialog).toBeVisible();
    await dialog.getByLabel("Name in code").fill(key);
    await dialog.getByLabel("What it does").fill("End-to-end test switch");
    await dialog.getByLabel("Share of people (%)").fill("25");
    await dialog.getByRole("button", { name: "Add switch" }).click();
    await expect(page.getByText("Switch saved").first()).toBeVisible();

    const row = flags.getByRole("listitem").filter({ hasText: key });
    await expect(row).toBeVisible();
    await expect(row.getByText(/25% of people/)).toBeVisible();

    await row.getByRole("button", { name: "Remove" }).click();
    const confirm = page.getByRole("dialog", { name: `Remove the ${key} switch?` });
    await expect(confirm).toBeVisible();
    await confirm.getByRole("button", { name: "Remove" }).click();
    // A reason is required before anything happens.
    await expect(confirm).toBeVisible();
    await confirm.getByRole("textbox").fill("E2E clean up");
    await confirm.getByRole("button", { name: "Remove" }).click();
    await expect(flags.getByRole("listitem").filter({ hasText: key })).toHaveCount(0);
  });
});
