import { expect, test } from "@playwright/test";
import { AUTH, PRODUCT_SLUG, SHOP } from "./helpers";

/**
 * Online payment through the test payment window. With no payment-gateway keys on the API, checkout hands
 * off to the built-in simulator ("Test payment · no money moves"), so this runs fully locally.
 */
test.describe("online payment (simulator)", () => {
  test.beforeEach(({}, info) => {
    test.skip(info.project.name !== "desktop", "one run is enough");
  });

  async function toCheckout(c: import("@playwright/test").Page) {
    await c.goto(`${SHOP}/p/${PRODUCT_SLUG}`);
    await c.getByRole("button", { name: "Add to cart" }).first().click();
    await c.goto(`${SHOP}/cart`);
    await c.getByRole("link", { name: "Proceed to checkout" }).click();
    await expect(c).toHaveURL(/\/checkout/);
    await c.getByRole("radio", { name: /UPI, card or net banking/ }).check();
    await c.getByRole("button", { name: /^Pay (now|₹)/ }).locator("visible=true").first().click();
    const sim = c.getByRole("dialog");
    await expect(sim.getByText("Test payment · no money moves")).toBeVisible();
    return sim;
  }

  test("customer pays online and the order is placed", async ({ browser }) => {
    const ctx = await browser.newContext({ storageState: AUTH.customer });
    const c = await ctx.newPage();
    const sim = await toCheckout(c);
    await sim.getByRole("button", { name: /^Pay ₹/ }).click();
    await expect(c).toHaveURL(/\/orders\/[0-9a-f-]+\?placed=1/);
    await expect(c.getByText("Order placed. Thank you!").locator("visible=true").first()).toBeVisible();
    // Paid: no "pay now" banner, and nothing left to pay on delivery.
    await expect(c.getByText(/Payment not finished|Payment didn’t go through/)).toHaveCount(0);
    await expect(c.getByText("To pay on delivery")).toHaveCount(0);
    await ctx.close();
  });

  test("a declined payment leaves the order unpaid and says so", async ({ browser }) => {
    const ctx = await browser.newContext({ storageState: AUTH.customer });
    const c = await ctx.newPage();
    const sim = await toCheckout(c);
    await sim.getByRole("button", { name: "Decline payment" }).click();
    await expect(c).toHaveURL(/\/orders\/[0-9a-f-]+\?payment=failed/);
    await expect(c.getByText("Payment didn’t go through").locator("visible=true").first()).toBeVisible();
    await expect(c.getByText(/No money was taken/).locator("visible=true").first()).toBeVisible();
    await ctx.close();
  });
});
