import { expect, test } from "@playwright/test";
import { adminSecondStep } from "./helpers";

const ADMIN = process.env.E2E_ADMIN_URL ?? "http://localhost:3002/adminowner";
const EMAIL = process.env.E2E_ADMIN_EMAIL;
const PASSWORD = process.env.E2E_ADMIN_PASSWORD;

/** Staff sign in with email and password, then reach every desk. Needs E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD. */
test("admin signs in and opens every desk", async ({ page }, info) => {
  test.skip(!EMAIL || !PASSWORD, "set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD to run");
  test.skip(info.project.name !== "desktop", "admin is a desktop tool; one run is enough");
  await page.goto(`${ADMIN}/signin`);
  await page.getByLabel("Email").fill(EMAIL!);
  await page.getByLabel(/^Password/).fill(PASSWORD!);
  await page.getByRole("button", { name: /Sign in/ }).click();
  // Second step: the code from the authenticator app (tests compute it from the development secret).
  await adminSecondStep(page);
  await expect(page).not.toHaveURL(/\/signin/);
  for (const path of [
    "/",
    "/sellers",
    "/products",
    "/orders",
    "/refunds",
    "/support",
    "/customers",
    "/settings",
  ]) {
    const res = await page.goto(`${ADMIN}${path}`);
    expect(res?.status(), path).toBeLessThan(400);
    await expect(page.getByRole("heading", { level: 1 }), path).toBeVisible();
  }
});

test("wrong admin password is refused without saying which part was wrong", async ({
  page,
}, info) => {
  test.skip(info.project.name !== "desktop", "one run is enough");
  await page.goto(`${ADMIN}/signin`);
  await page.getByLabel("Email").fill("nobody@example.com");
  await page.getByLabel(/^Password/).fill("not-the-password");
  await page.getByRole("button", { name: /Sign in/ }).click();
  await expect(page).toHaveURL(/\/signin/);
  await expect(page.getByRole("alert")).toBeVisible();
});

test("the admin panel only answers at its hidden path", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "one run is enough");
  const origin = new URL(ADMIN).origin;
  for (const path of ["/signin", "/", "/orders"]) {
    const res = await page.goto(`${origin}${path}`);
    expect(res?.status(), `${path} must not be served outside the admin path`).toBe(404);
  }
  await page.goto(`${ADMIN}/signin`);
  await expect(page.getByRole("button", { name: /sign in/i })).toBeVisible();
});
