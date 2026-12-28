import { expect, test, type Page } from "@playwright/test";
import { ADMIN, ADMIN_EMAIL, ADMIN_PASSWORD, adminSignIn } from "./helpers";

/**
 * Admin notifications (phase2plan.md 4.13): who is told about each sale (test alert to yourself), message wording
 * (discard, save, back to our wording), the broadcast composer's audience count, and the delivery log.
 * Sends nothing to customers. Needs E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD. One sign-in for the whole file.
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

test("shows who is told about each sale and sends a test alert to me", async () => {
  await page.goto(`${ADMIN}/marketing/notifications`);
  await expect(page.getByRole("heading", { level: 1, name: "Notifications" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Who is told about each sale" })).toBeVisible();

  await page.getByRole("button", { name: "Send me a test alert" }).click();
  await expect(page.getByText(/Test alert sent to you by/)).toBeVisible();
});

test("SMS kill switch: blocks a number range with a reason, then clears it", async () => {
  // A range no real customer is in (+91 60000…), so blocking it for a few seconds harms nobody.
  const range = "+9160000";
  const box = page.getByLabel("Blocked number ranges");
  await expect(page.getByRole("heading", { name: "SMS safety" })).toBeVisible();
  await expect(page.getByText(/SMS spend today: ₹/)).toBeVisible();

  await box.fill("+91123");
  await expect(page.getByText("Not a number range: +91123.", { exact: false })).toBeVisible();
  await expect(page.getByRole("button", { name: "Save SMS safety" })).toBeDisabled();

  await box.fill(range);
  await page.getByRole("button", { name: "Save SMS safety" }).click();
  let dialog = page.getByRole("dialog", { name: "Change SMS safety?" });
  await dialog.getByLabel("Reason").fill("E2E: practising the SMS pumping runbook");
  await dialog.getByRole("button", { name: "Save SMS safety" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(/Something is paused or blocked right now/)).toBeVisible();

  await box.fill("");
  await page.getByRole("button", { name: "Save SMS safety" }).click();
  dialog = page.getByRole("dialog", { name: "Change SMS safety?" });
  await dialog.getByLabel("Reason").fill("E2E: practice over");
  await dialog.getByRole("button", { name: "Save SMS safety" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(/Something is paused or blocked right now/)).toBeHidden();
});

test("edits a message's wording, discards, saves, then goes back to our wording", async () => {
  await page.getByRole("link", { name: "Messages", exact: true }).click();
  await expect(page).toHaveURL(/tab=messages/);

  await page
    .getByRole("navigation", { name: "Messages we send" })
    .getByRole("button", { name: /Price drop/ })
    .click();
  await page.getByRole("tab", { name: "Push", exact: true }).click();
  const title = page.getByLabel("Title", { exact: true });

  // Discard puts the field back.
  await title.fill(`E2E ${stamp}`);
  await expect(page.getByText("Unsaved changes")).toBeVisible();
  await page.getByRole("button", { name: "Discard" }).click();
  await expect(title).toHaveValue("");

  // Save keeps it after a reload.
  await title.fill(`E2E ${stamp} {{product}}`);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText(/^Saved: /)).toBeVisible();
  await expect(page.getByText(`E2E ${stamp}`).last()).toBeVisible(); // preview fills in the product
  await page.reload();
  await page
    .getByRole("navigation", { name: "Messages we send" })
    .getByRole("button", { name: /Price drop/ })
    .click();
  await page.getByRole("tab", { name: "Push", exact: true }).click();
  await expect(page.getByLabel("Title", { exact: true })).toHaveValue(`E2E ${stamp} {{product}}`);

  // Empty again = our wording; leave nothing behind.
  await page.getByLabel("Title", { exact: true }).fill("");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText(/^Saved: /).last()).toBeVisible();
  await page.reload();
  await page
    .getByRole("navigation", { name: "Messages we send" })
    .getByRole("button", { name: /Price drop/ })
    .click();
  await page.getByRole("tab", { name: "Push", exact: true }).click();
  await expect(page.getByLabel("Title", { exact: true })).toHaveValue("");
});

test("broadcast composer counts who would get it, without sending", async () => {
  await page.goto(`${ADMIN}/marketing/notifications?tab=broadcasts`);
  await expect(page.getByText("Broadcasts today")).toBeVisible();
  const composer = page.getByText("New broadcast").first();
  if (!(await page.getByLabel("Title", { exact: true }).isVisible())) await composer.click();
  await expect(page.getByText(/customers? will get it/)).toBeVisible();

  // Empty title is refused before anything is sent.
  await page.getByRole("button", { name: "Send broadcast" }).click();
  await expect(page.getByText("Write a title of at least 3 characters.")).toBeVisible();
});

test("delivery log lists messages without their text", async () => {
  await page.goto(`${ADMIN}/marketing/notifications?tab=log`);
  // The test alert above wrote at least one in-app row for me.
  await expect(page.getByRole("columnheader", { name: "To" })).toBeVisible();
  await expect(page.locator("tbody tr").first()).toBeVisible();
  // Recipients are masked: no full email address on the page.
  await expect(page.locator("table")).not.toContainText("@");
});
