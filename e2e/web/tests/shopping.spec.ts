import { expect, test } from "@playwright/test";
import { PRODUCT_SLUG, SHOP } from "./helpers";

/** A guest (signed out) can browse, search, open a product and fill a cart. */
test("guest browses, searches and adds to the cart", async ({ page }) => {
  await page.goto(SHOP);
  await expect(page.getByRole("heading", { level: 1, name: /Your Lamka shops/ })).toBeVisible();
  // Inside the page content: while the page streams, Next keeps a hidden copy of a section until it swaps it in.
  await expect(page.locator("#main").getByText("From Lamka’s shops to Lamka’s homes.")).toBeVisible();

  // Search
  const search = page.getByRole("combobox", { name: "Search products and shops" }).locator("visible=true").first();
  await search.fill("rice");
  await search.press("Enter");
  await expect(page).toHaveURL(/\/search\?q=rice/);
  await expect(page.locator("a[href^='/p/']").first()).toBeVisible();

  // Product page and cart
  await page.goto(`${SHOP}/p/${PRODUCT_SLUG}`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.getByRole("button", { name: "Add to cart" }).first().click();
  await expect(page.getByText("In your cart")).toBeVisible();
  await page.goto(`${SHOP}/cart`);
  // Guests are asked to sign in at checkout, never sent there blind.
  await expect(
    page.getByRole("link", { name: "Sign in to check out" }).or(page.getByRole("button", { name: "Sign in to check out" })),
  ).toBeVisible();
});

test("signed-out account page offers phone and email sign-in", async ({ page }) => {
  await page.goto(`${SHOP}/account`);
  await expect(page.getByRole("heading", { name: "Welcome to NEIKart" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Mobile number" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Continue with Google" })).toBeVisible();
  await page.getByRole("tab", { name: "Email" }).click();
  await expect(page.getByRole("textbox", { name: "Email" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Forgot password?" })).toBeVisible();
});
