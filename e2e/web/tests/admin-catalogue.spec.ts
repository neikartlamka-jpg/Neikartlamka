import { expect, test, type Page } from "@playwright/test";
import { ADMIN, ADMIN_EMAIL, ADMIN_PASSWORD, adminSignIn } from "./helpers";

/**
 * Admin catalogue (phase2plan.md 4.3): add a category, move it with the keyboard/touch alternative to dragging
 * (Move up, Move to…), then add a prohibited keyword and delete it. Needs E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD.
 * One sign-in for the whole file (staff sign-in is rate-limited).
 */
test.describe.configure({ mode: "serial" });

let page: Page;
const stamp = Date.now().toString(36);

test.beforeAll(async ({ browser }, info) => {
  test.skip(!ADMIN_EMAIL || !ADMIN_PASSWORD, "set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD to run");
  test.skip(info.project.name !== "desktop", "admin is a desktop tool; one run is enough");
  page = await browser.newPage();
  await adminSignIn(page);
});

test.afterAll(async () => {
  await page?.close();
});

test("adds a category and moves it without dragging", async () => {
  const name = `E2E category ${stamp}`;
  await page.goto(`${ADMIN}/catalogue`);
  await expect(
    page.getByRole("heading", { level: 1, name: "Categories & attributes" }),
  ).toBeVisible();

  // Add a top-level category: the web address name fills in from the name.
  await page.getByRole("button", { name: "Add category" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Add a top-level category" });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Name", { exact: true }).fill(name);
  await expect(dialog.getByLabel("Web address name")).toHaveValue(`e2e-category-${stamp}`);
  await dialog.getByLabel("Return window").fill("0");
  // Leave it hidden: test data never reaches the shop.
  await dialog.getByRole("switch", { name: "Active" }).uncheck();
  await dialog.getByRole("button", { name: "Add category" }).click();
  await expect(dialog).toBeHidden();
  const row = page.getByRole("button", { name: new RegExp(`^${name}`) });
  await expect(row).toBeVisible();

  // New categories go last among the top level, so "Move up" is available.
  await page.getByRole("button", { name: `Actions for ${name}` }).click();
  await page.getByRole("button", { name: "Move up" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: `${name} moved to position` }),
  ).toBeAttached();

  // Move to… → first among the top-level categories.
  await page.getByRole("button", { name: `Actions for ${name}` }).click();
  await page.getByRole("button", { name: "Move to…" }).click();
  const move = page.getByRole("dialog", { name: `Move ${name}` });
  await move.getByLabel("Put it inside").selectOption({ label: "Top level" });
  await move.getByLabel("Position").selectOption({ label: "First" });
  await move.getByRole("button", { name: "Move category" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: `${name} moved to position 1 in Top level` }),
  ).toBeAttached();
  // The tree shows it first now.
  await expect(
    page.getByRole("list", { name: "Category tree" }).locator(":scope > li").first(),
  ).toContainText(name);

  // Clean up: an empty category can be deleted from the same menu.
  await page.getByRole("button", { name: `Actions for ${name}` }).click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  const confirm = page.getByRole("dialog", { name: `Delete ${name}?` });
  await confirm.getByRole("button", { name: "Delete category" }).click();
  await expect(page.getByRole("button", { name: new RegExp(`^${name}`) })).toHaveCount(0);
});

test("adds a prohibited keyword and deletes it", async () => {
  const keyword = `e2e-kw-${stamp}`;
  await page.goto(`${ADMIN}/catalogue/prohibited`);
  await expect(page.getByRole("heading", { level: 1, name: "Prohibited items" })).toBeVisible();

  await page.getByRole("button", { name: "Add keyword" }).click();
  const dialog = page.getByRole("dialog", { name: "Add a prohibited keyword" });
  await dialog.getByLabel("Word or phrase").fill(keyword);
  await dialog.getByRole("radio", { name: /Not allowed second-hand/ }).check();
  await dialog.getByLabel(/^Why/).fill("Browser test");
  await dialog.getByRole("button", { name: "Add keyword" }).click();
  await expect(dialog).toBeHidden();

  const secondHand = page.getByRole("region", { name: /Not allowed second-hand/ });
  await expect(secondHand.getByText(keyword, { exact: true })).toBeVisible();

  await secondHand.getByRole("button", { name: `Delete: ${keyword}` }).click();
  const confirm = page.getByRole("dialog", { name: `Delete “${keyword}”?` });
  await confirm.getByRole("button", { name: "Delete keyword" }).click();
  await expect(page.getByText(keyword, { exact: true })).toHaveCount(0);
});
