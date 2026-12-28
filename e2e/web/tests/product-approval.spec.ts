import { expect, test } from "@playwright/test";
import {
  ADMIN,
  ADMIN_EMAIL,
  ADMIN_PASSWORD,
  AUTH,
  SELLER,
  SHOP,
  adminSignIn,
  productPhoto,
} from "./helpers";

/**
 * A new listing's whole road: the shop saves a draft, sends it for approval, an admin approves it,
 * and customers can find and open it. Needs E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD for the admin step.
 */
test("seller drafts a product, sends it for approval, admin approves, customers see it", async ({
  browser,
}, info) => {
  test.skip(!ADMIN_EMAIL || !ADMIN_PASSWORD, "set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD to run");
  test.skip(info.project.name !== "desktop", "one run is enough: it creates a product each time");
  const title = `E2E steel tiffin ${Date.now().toString(36)}`;

  // Shop owner: save a draft
  const shop = await browser.newContext({ storageState: AUTH.seller });
  const s = await shop.newPage();
  // Wait for the page's scripts: a file picked before hydration has no change handler yet (slow dev server).
  await s.goto(`${SELLER}/products/new`, { waitUntil: "networkidle" });
  const photo = await productPhoto(s);
  await expect(async () => {
    await s.getByLabel("Choose photos").setInputFiles(photo);
    await expect(s.getByRole("button", { name: "Remove photo 1" })).toBeVisible({ timeout: 8_000 });
  }).toPass({ timeout: 45_000 });
  await s.getByLabel("Product name").fill(title);
  await s.getByLabel("Category").selectOption({ label: "Kitchen" });
  await s
    .getByLabel("Description")
    .fill("Three-tier stainless steel lunch box. Made for e2e tests.");
  await s.getByLabel("Country of origin").fill("India");
  await s.getByLabel("Selling price (₹)").fill("349");
  await s.getByLabel("MRP (₹)").fill("399");
  await s.getByLabel("How many do you have?").fill("5");
  await s.getByRole("button", { name: "Save draft" }).click();
  await expect(s).toHaveURL(/\/products\?draft=1/);

  // Still a draft: then send it for approval from the list
  const row = s.locator("li, tr, article").filter({ hasText: title }).last();
  await expect(row).toBeVisible();
  await expect(row.getByText("Draft")).toBeVisible();
  await row.getByRole("button", { name: `Send for approval ${title}` }).click();
  await expect(row.getByRole("button", { name: `Send for approval ${title}` })).toBeHidden();
  await shop.close();

  // Admin: approve it from the queue
  const staff = await browser.newContext();
  const a = await staff.newPage();
  await adminSignIn(a);
  // The approval queue (split view): open the product, check the listing, approve it.
  await a.goto(`${ADMIN}/products/approvals?kind=new&q=${encodeURIComponent(title)}`);
  await a.getByRole("link", { name: new RegExp(title) }).first().click();
  await expect(a).toHaveURL(/[?&]id=[0-9a-f-]+/);
  const pane = a.getByRole("region", { name: "Review" });
  await expect(pane.getByRole("heading", { level: 2, name: title })).toBeVisible();
  await pane.getByRole("button", { name: "Approve and publish" }).click();
  await expect(a.getByText(`“${title}” approved and live`)).toBeVisible();
  await staff.close();

  // Customer (signed out): finds it in search and opens it
  const guest = await browser.newContext();
  const c = await guest.newPage();
  await expect
    .poll(
      async () => {
        await c.goto(`${SHOP}/search?q=${encodeURIComponent(title)}`);
        return c.getByRole("link", { name: new RegExp(title) }).count();
      },
      { message: "approved product never showed in search", timeout: 30_000 },
    )
    .toBeGreaterThan(0);
  await c
    .getByRole("link", { name: new RegExp(title) })
    .first()
    .click();
  await expect(c).toHaveURL(/\/p\//);
  await expect(c.getByRole("heading", { level: 1, name: title })).toBeVisible();
  await expect(c.getByRole("button", { name: "Add to cart" }).first()).toBeVisible();
  await guest.close();
});
