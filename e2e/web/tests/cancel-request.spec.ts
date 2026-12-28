import { expect, test } from "@playwright/test";
import { AUTH, PRODUCT_SLUG, SELLER, SHOP } from "./helpers";

/**
 * After packing, a customer can only ask to cancel; the shop decides.
 * Customer orders (cash on delivery) → shop accepts and packs → customer asks → shop approves.
 */
test("customer asks to cancel a packed order and the shop approves", async ({ browser }) => {
  const customer = await browser.newContext({ storageState: AUTH.customer });
  const c = await customer.newPage();
  await c.goto(`${SHOP}/p/${PRODUCT_SLUG}`);
  await c.getByRole("button", { name: "Add to cart" }).first().click();
  await c.goto(`${SHOP}/cart`);
  await c.getByRole("link", { name: "Proceed to checkout" }).click();
  await c.getByRole("radio", { name: /Cash on delivery/ }).check();
  await c.getByRole("button", { name: /Place order/ }).click();
  await expect(c).toHaveURL(/\/orders\/[0-9a-f-]+\?placed=1/);
  const orderUrl = c.url().replace(/\?.*$/, "");
  const orderNo = (await c.getByRole("heading", { level: 1 }).textContent())!.replace(/^Order\s+/, "").trim();

  // Shop accepts and packs
  const shop = await browser.newContext({ storageState: AUTH.seller });
  const s = await shop.newPage();
  await s.goto(`${SELLER}/orders`);
  const card = s.locator("article").filter({ has: s.getByRole("heading", { name: `${orderNo}-1` }) });
  await card.getByRole("button", { name: "Accept order" }).click();
  await expect(card.getByRole("button", { name: "Accept order" })).toBeHidden();
  await s.goto(`${SELLER}/orders?tab=preparing`);
  const toPack = s.locator("article").filter({ has: s.getByRole("heading", { name: `${orderNo}-1` }) });
  await toPack.getByRole("button", { name: "Mark as packed" }).click();
  await expect(toPack.getByRole("button", { name: "Ready for pickup" })).toBeVisible();

  // Customer asks to cancel
  await c.goto(orderUrl);
  await c.getByRole("button", { name: "Ask to cancel" }).click();
  const dialog = c.getByRole("dialog");
  await dialog.getByRole("radio").first().check();
  await dialog.getByRole("button", { name: "Send request" }).click();
  await expect(dialog).toBeHidden();
  await expect(c.getByText(/asked .* to cancel|cancellation request/i).first()).toBeVisible();

  // Shop approves
  await s.goto(`${SELLER}/orders?tab=preparing`);
  const packed = s.locator("article").filter({ has: s.getByRole("heading", { name: `${orderNo}-1` }) });
  await packed.getByRole("button", { name: "Approve cancellation" }).click();
  await expect(packed.getByRole("button", { name: "Approve cancellation" })).toBeHidden();

  // Customer sees it cancelled
  await c.goto(orderUrl);
  await expect(c.getByText(/Cancelled/).first()).toBeVisible();
  await customer.close();
  await shop.close();
});
