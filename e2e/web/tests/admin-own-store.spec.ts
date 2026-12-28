import { expect, test, type Page } from "@playwright/test";
import { ADMIN, ADMIN_EMAIL, ADMIN_PASSWORD, AUTH, PRODUCT_SLUG, SHOP, adminSignIn, productPhoto } from "./helpers";

/**
 * Own store and inventory (phase2plan.md 4.18, 4.19), the exit criterion end to end:
 * staff add an own-store product, receive stock for it from a supplier, a customer buys it in the same checkout as a
 * seller's product, and the own-store part shows up in the packing queue, where staff accept it, pack it and mark it
 * ready for pickup.
 * Needs E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD. One staff sign-in for the whole file (staff sign-in is rate-limited).
 */
test.describe.configure({ mode: "serial" });

let page: Page;
const stamp = Date.now().toString(36);
const title = `E2E own-store mug ${stamp}`;
let productUrl = "";
let orderNo = "";

test.beforeAll(async ({ browser }, info) => {
  test.skip(!ADMIN_EMAIL || !ADMIN_PASSWORD, "set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD to run");
  test.skip(info.project.name !== "desktop", "admin is a desktop tool; one run is enough");
  page = await browser.newPage();
  await adminSignIn(page);
});

test.afterAll(async () => {
  await page?.close();
});

test("adds an own-store product and puts it on sale", async () => {
  await page.goto(`${ADMIN}/own-store/new`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

  await page.locator('input[type="file"]').setInputFiles(await productPhoto(page));
  await expect(page.getByRole("img", { name: "Photo 1 of the product" })).toBeVisible({ timeout: 30_000 });

  await page.getByLabel("Product name").fill(title);
  await page.getByLabel("Category").selectOption({ label: "Kitchen" });
  await page.getByLabel("Selling price (₹)").fill("249");
  await page.getByLabel("MRP (₹)").fill("299");
  await page.getByLabel(/Purchase cost/).fill("150");
  await page.getByLabel("Opening stock").fill("2");
  await page.getByRole("button", { name: "Publish", exact: true }).click();

  await expect(page).toHaveURL(/\/own-store\/products\/[0-9a-f-]+$/, { timeout: 20_000 });
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
  productUrl = page.url();
});

test("receives stock for it from a supplier", async () => {
  await page.getByRole("link", { name: "Receive stock" }).first().click();
  await expect(page).toHaveURL(/\/inventory\/stock-in\/new\?variant=/);

  // The supplier list always has the seeded suppliers; pick the first real one.
  const supplier = page.getByLabel("Supplier", { exact: true });
  const first = await supplier.locator("option").nth(1).getAttribute("value");
  await supplier.selectOption(first!);
  await page.getByLabel("Bill number").fill(`E2E-${stamp}`);
  await page.getByLabel(new RegExp(`^Quantity, ${title}`)).fill("10");
  await page.getByLabel(new RegExp(`^Cost per unit, ${title}`)).fill("150");

  await page.getByRole("button", { name: "Receive stock" }).last().click();
  const confirm = page.getByRole("dialog", { name: "Receive 10 units now?" });
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: "Receive stock" }).click();
  await expect(page.getByText("Stock received. 10 units added.")).toBeVisible();

  // The product page now shows 12 on hand (2 opening + 10 received).
  await page.goto(productUrl);
  await expect(page.getByText(/12 on hand/).first()).toBeVisible();
});

test("a customer buys it in the same checkout as a seller's product", async ({ browser }) => {
  const href = await page.getByRole("link", { name: "View on website" }).getAttribute("href");
  const slug = href!.split("/p/")[1]!;

  const customer = await browser.newContext({ storageState: AUTH.customer });
  const c = await customer.newPage();
  await c.goto(`${SHOP}/p/${slug}`);
  await expect(c.getByRole("heading", { level: 1, name: title })).toBeVisible();
  await c.getByRole("button", { name: "Add to cart" }).first().click();
  await c.goto(`${SHOP}/p/${PRODUCT_SLUG}`);
  await c.getByRole("button", { name: "Add to cart" }).first().click();

  await c.goto(`${SHOP}/cart`);
  await expect(c.getByText(title).first()).toBeVisible();
  await c.getByRole("link", { name: "Proceed to checkout" }).click();
  await expect(c).toHaveURL(/\/checkout/);
  await c.getByRole("radio", { name: /Cash on delivery/ }).check();
  await c.getByRole("button", { name: /Place order/ }).click();
  await expect(c).toHaveURL(/\/orders\/[0-9a-f-]+\?placed=1/);
  const heading = await c.getByRole("heading", { level: 1 }).textContent();
  orderNo = heading!.replace(/^Order\s+/, "").trim();
  expect(orderNo).toMatch(/^TB-/);
  // One order, two parts: the platform's own store and the seller.
  await expect(c.getByText(title).first()).toBeVisible();
  await customer.close();
});

test("the own-store part reaches the packing queue and is packed", async () => {
  await page.goto(`${ADMIN}/own-store/packing`);
  const card = page.getByRole("article", { name: new RegExp(`^${orderNo}`) });
  await expect(card).toBeVisible();
  await expect(card.getByText(title)).toBeVisible();

  await card.getByRole("button", { name: "Accept" }).click();
  await expect(page.getByText("Order accepted").first()).toBeVisible();

  await page.goto(`${ADMIN}/own-store/packing?tab=preparing`);
  const preparing = page.getByRole("article", { name: new RegExp(`^${orderNo}`) });
  await preparing.getByRole("button", { name: "Mark packed" }).click();
  await expect(page.getByText("Marked packed").first()).toBeVisible();

  // Packing reduced the stock and wrote a sale into the stock history.
  await page.goto(productUrl);
  await expect(page.getByText(/11 on hand/).first()).toBeVisible();
});

test("the packed part is handed to riders with Ready for pickup", async () => {
  // A packed order stays under "Being packed" until staff say it's ready for a rider.
  await page.goto(`${ADMIN}/own-store/packing?tab=preparing`);
  const packed = page.getByRole("article", { name: new RegExp(`^${orderNo}`) });
  await expect(packed).toBeVisible();
  await packed.getByRole("button", { name: "Ready for pickup" }).click();
  await expect(page.getByText("Ready for pickup. Riders have been told.").first()).toBeVisible();

  // It leaves the packing tab and waits under "Ready for pickup", with no forward step left.
  await expect(page.getByRole("article", { name: new RegExp(`^${orderNo}`) })).toHaveCount(0);
  await page.goto(`${ADMIN}/own-store/packing?tab=ready`);
  const ready = page.getByRole("article", { name: new RegExp(`^${orderNo}`) });
  await expect(ready).toBeVisible();
  await expect(ready.getByRole("button", { name: "Ready for pickup" })).toHaveCount(0);
  await expect(ready.getByRole("button", { name: "Mark packed" })).toHaveCount(0);
});

test("hides the test product again", async () => {
  await page.goto(productUrl);
  await page.getByRole("button", { name: "Hide from website" }).click();
  const dialog = page.getByRole("dialog", { name: `Hide “${title}”?` });
  await dialog.getByRole("button", { name: "Hide from website" }).click();
  await expect(page.getByText("Product hidden").first()).toBeVisible();
});
