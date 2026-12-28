import { expect, test } from "@playwright/test";
import { AUTH, PRODUCT_SLUG, SELLER, SHOP } from "./helpers";

/**
 * The phase 1 happy path across both websites:
 * a customer buys with cash on delivery, the shop accepts and packs it, and prints the packing slip.
 */
test("customer orders with cash on delivery, the shop accepts and packs it", async ({ browser }) => {
  // Customer
  const customer = await browser.newContext({ storageState: AUTH.customer });
  const c = await customer.newPage();

  await c.goto(`${SHOP}/p/${PRODUCT_SLUG}`);
  await c.getByRole("button", { name: "Add to cart" }).first().click();
  await c.goto(`${SHOP}/cart`);
  await c.getByRole("link", { name: "Proceed to checkout" }).click();
  await expect(c).toHaveURL(/\/checkout/);

  await c.getByRole("radio", { name: /Cash on delivery/ }).check();
  await c.getByRole("button", { name: /Place order/ }).click();
  await expect(c).toHaveURL(/\/orders\/[0-9a-f-]+\?placed=1/);
  await expect(c.getByText("Order placed. Thank you!")).toBeVisible();
  const heading = await c.getByRole("heading", { level: 1 }).textContent();
  const orderNo = heading!.replace(/^Order\s+/, "").trim();
  expect(orderNo).toMatch(/^TB-/);
  await customer.close();

  // Shop owner
  const shop = await browser.newContext({ storageState: AUTH.seller });
  const s = await shop.newPage();
  await s.goto(`${SELLER}/orders`);
  const card = s.locator("article").filter({ has: s.getByRole("heading", { name: `${orderNo}-1` }) });
  await expect(card).toBeVisible();
  await card.getByRole("button", { name: "Accept order" }).click();
  // Accepted: the order leaves "To accept" (it may stay on screen when it is the only tab with orders).
  await expect(card.getByRole("button", { name: "Accept order" })).toBeHidden();

  await s.goto(`${SELLER}/orders?tab=preparing`);
  const preparing = s.locator("article").filter({ has: s.getByRole("heading", { name: `${orderNo}-1` }) });
  await expect(preparing).toBeVisible();
  await preparing.getByRole("button", { name: "Mark as packed" }).click();
  await expect(preparing.getByRole("button", { name: "Ready for pickup" })).toBeVisible();
  await preparing.getByRole("link", { name: /Slip/ }).click();
  await expect(s.getByRole("heading", { name: `${orderNo}-1` })).toBeVisible();
  await expect(s.getByText(/Collect ₹/)).toBeVisible();
  await shop.close();
});
