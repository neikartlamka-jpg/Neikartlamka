import { expect, test } from "@playwright/test";
import { ADMIN, ADMIN_EMAIL, ADMIN_PASSWORD, adminSignIn } from "./helpers";

/**
 * Delivery & riders (phase2plan.md 4.11): set a delivery charge from a 360 px phone and see it in the list and in
 * the customer preview; the live one-hour board opens. Needs E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD.
 *
 * The test uses a shop exception rule for the first shop in the preview and switches it off again at the end, so
 * the demo data keeps charging what it did (re-runs reuse the same rule instead of adding new ones).
 */

test.describe.configure({ mode: "serial" });
test.use({ viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true });

test.beforeEach(async ({ page }, info) => {
  test.skip(!ADMIN_EMAIL || !ADMIN_PASSWORD, "set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD to run");
  test.skip(info.project.name !== "desktop", "one run is enough");
  await adminSignIn(page);
});

test("set a shop's delivery charge from a phone, see it in the list and the preview", async ({
  page,
}) => {
  await page.goto(`${ADMIN}/delivery#fees`);
  await expect(page.getByRole("heading", { level: 1, name: "Delivery & riders" })).toBeVisible();
  const fees = page.locator("#fees");
  await expect(fees.getByRole("heading", { name: "Delivery charges" })).toBeVisible();

  // The shop the preview starts with.
  const shopSelect = fees.getByRole("combobox", { name: "Shop 1" });
  const shopName = (await shopSelect.locator("option:checked").textContent())!.trim();
  const fee = String(40 + (Date.now() % 9)); // ₹40–48, different each run

  const existing = fees.getByRole("button", { name: `Change the rule for ${shopName}` });
  if (await existing.count()) {
    await existing.first().click();
  } else {
    await fees.getByRole("button", { name: "Add rule" }).click();
    await fees.getByLabel("Applies to").selectOption("store");
    await fees.getByLabel("Shop", { exact: true }).selectOption({ label: shopName });
  }
  await fees.getByLabel("Delivery charge per shop in the order").fill(fee);
  await fees.getByLabel("Free delivery above").fill("");
  await fees.getByLabel("Extra per km").fill("");
  await fees.getByLabel("Use this rule now").check();
  await fees
    .locator("form")
    .getByRole("button", { name: /^(Add|Save) rule$/ })
    .click();
  await expect(page.getByText(/Delivery rule (added|saved)/)).toBeVisible();

  // In the list, in use, with the new charge.
  const row = fees
    .locator("li")
    .filter({ hasText: shopName })
    .filter({ hasText: "In use" })
    .first();
  await expect(row).toContainText(`₹${fee}`);

  // The preview uses the shop's own rule.
  const preview = page.getByTestId("fee-preview");
  await preview.scrollIntoViewIfNeeded();
  await expect(preview).toContainText("This shop's own rule");
  await expect(page.getByTestId("fee-preview-total")).toHaveText(`₹${fee}`);

  // No sideways scrolling on the phone.
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
  ).toBe(true);

  // Put things back: switch the exception off again.
  await fees
    .getByRole("button", { name: `Change the rule for ${shopName}` })
    .first()
    .click();
  await fees.getByLabel("Use this rule now").uncheck();
  await fees.locator("form").getByRole("button", { name: "Save rule" }).click();
  await expect(page.getByText("Delivery rule saved")).toBeVisible();
  await expect(page.getByTestId("fee-preview")).not.toContainText("This shop's own rule");
});

test("the live one-hour board opens and explains itself", async ({ page }) => {
  await page.goto(`${ADMIN}/delivery/live`);
  await expect(page.getByRole("heading", { level: 1, name: "Live delivery board" })).toBeVisible();
  await expect(page.getByText(/^Updated \d/)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Riders on duty" })).toBeVisible();
  // Either orders with their clock, or the empty state.
  await expect(page.getByText(/min left|Late by|No open 1-hour orders/).first()).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
  ).toBe(true);
});
