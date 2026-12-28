import { expect, test, type Page } from "@playwright/test";
import {
  ADMIN,
  ADMIN_EMAIL,
  ADMIN_PASSWORD,
  adminSignIn,
  AUTH,
  PRODUCT_SLUG,
  SHOP,
} from "./helpers";

/**
 * Marketing (phase2plan.md 4.9), end to end: the admin creates a coupon, pauses and resumes it, finds it in the
 * list, and a customer applies the code at checkout and sees the discount. The coupon is archived at the end.
 * Needs E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD (and ADMIN_TOTP_SECRET in .env for the second step).
 */
test("admin creates a coupon, pauses and resumes it, and a customer uses it at checkout", async ({
  page,
  browser,
}, info) => {
  test.skip(!ADMIN_EMAIL || !ADMIN_PASSWORD, "set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD to run");
  test.skip(info.project.name !== "desktop", "one run is enough");
  test.setTimeout(120_000);
  const code = `E2E${Date.now().toString(36).toUpperCase().slice(-7)}`;

  await adminSignIn(page);

  // Create ------------------------------------------------------------------------------------------------
  await page.goto(`${ADMIN}/marketing/coupons/new`);
  await expect(page.getByRole("heading", { level: 1, name: "Create coupon" })).toBeVisible();
  await page.getByLabel("Coupon code").fill(code.toLowerCase());
  // Typed in lower case, shown in upper case.
  await expect(page.getByLabel("Coupon code")).toHaveValue(code);
  await page.getByLabel("Title").fill("E2E ₹25 off");
  await page.getByRole("radio", { name: /Amount off/ }).check();
  await page.getByLabel("Amount off", { exact: true }).fill("25");
  await expect(page.getByText(/On a ₹1,000 order the customer saves ₹25\./)).toBeVisible();
  await page.getByRole("button", { name: "Create coupon" }).click();

  await expect(page).toHaveURL(/\/marketing\/coupons\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(code);
  const header = page.locator("main");
  await expect(header.getByText("Active", { exact: true }).first()).toBeVisible();

  // Pause, then resume (instant, with an undo toast) ----------------------------------------------------------
  await page
    .getByRole("button", { name: `Pause coupon ${code}` })
    .first()
    .click();
  await expect(page.getByText(`${code} paused.`, { exact: false })).toBeVisible();
  await expect(header.getByText("Paused", { exact: true }).first()).toBeVisible();
  await page
    .getByRole("button", { name: `Resume coupon ${code}` })
    .first()
    .click();
  await expect(page.getByText(`${code} works again`)).toBeVisible();
  await expect(header.getByText("Active", { exact: true }).first()).toBeVisible();

  // In the list --------------------------------------------------------------------------------------------
  await page.goto(`${ADMIN}/marketing/coupons?q=${code}`);
  await expect(page.getByRole("link", { name: code })).toBeVisible();

  // The customer uses it at checkout ---------------------------------------------------------------------
  const customer = await browser.newContext({ storageState: AUTH.customer });
  const c = await customer.newPage();
  await c.goto(`${SHOP}/p/${PRODUCT_SLUG}`);
  await c.getByRole("button", { name: "Add to cart" }).first().click();
  await c.goto(`${SHOP}/cart`);
  await c.getByRole("link", { name: "Proceed to checkout" }).click();
  await expect(c).toHaveURL(/\/checkout/);
  await c.getByRole("button", { name: "Apply an offer code" }).click();
  await c.getByLabel("Offer code").fill(code);
  await c.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(c.getByText(`${code} applied`)).toBeVisible();
  await expect(c.getByText(`Offer code ${code}`)).toBeVisible();
  await expect(c.getByText("−₹25").first()).toBeVisible();
  await customer.close();

  // Clean up: archive it (it can be restored from the Archived tab) ----------------------------------------
  await archive(page, code);
});

async function archive(page: Page, code: string) {
  await page.goto(`${ADMIN}/marketing/coupons?q=${code}`);
  await page
    .getByRole("button", { name: `Archive coupon ${code}` })
    .first()
    .click();
  await expect(page.getByText(`${code} archived.`, { exact: false })).toBeVisible();
}
