import { expect, type Page } from "@playwright/test";
import { adminTotpSecret, totp } from "./totp";

export const API = process.env.E2E_API_URL ?? "http://localhost:4000";
export const SHOP = process.env.E2E_WEB_URL ?? "http://localhost:3000";
export const SELLER = process.env.E2E_SELLER_URL ?? "http://localhost:3001";
export const ADMIN = process.env.E2E_ADMIN_URL ?? "http://localhost:3002/adminowner";

/** Staff account for admin steps. There is no admin seed: set these to an account with the admin role. */
export const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL;
export const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD;

/** Seeded demo accounts (packages/db/src/seed). */
export const CUSTOMER_PHONE = "+919800000001";
export const SELLER_PHONE = "+919800000101";
/** A product of the seller above, in the demo seed. */
export const PRODUCT_SLUG = "aromatic-black-rice";

/** Saved sign-ins, written once by auth.setup.ts and reused by every test (sign-in codes are rate-limited). */
export const AUTH = { customer: ".auth/customer.json", seller: ".auth/seller.json" } as const;

async function currentCode(page: Page, phone: string): Promise<string | null> {
  const r = await page.request.get(`${API}/dev/otp?phone=${encodeURIComponent(phone)}`);
  return ((await r.json()) as { code: string | null }).code;
}

/** Signs in through the real form: phone number, then the 6-digit code from the API's development outbox. */
export async function signIn(page: Page, url: string, phone: string) {
  await page.goto(url);
  const before = await currentCode(page, phone);
  await page.getByRole("textbox", { name: "Mobile number" }).fill(phone.replace(/^\+91/, ""));
  await page.getByRole("button", { name: "Send code" }).click();
  let code: string | null = null;
  await expect
    .poll(
      async () => {
        code = await currentCode(page, phone);
        return code !== null && code !== before;
      },
      { message: `no new sign-in code for ${phone}` },
    )
    .toBe(true);
  await page.getByRole("textbox", { name: "6-digit code" }).fill(code!);
  await page.getByRole("button", { name: /^Verify/ }).click();
  await expect(page.getByRole("textbox", { name: "6-digit code" })).toBeHidden();
}

/**
 * Admin sign-in: email + password, then the 6-digit authenticator code (computed from the owner's development
 * secret, tests/totp.ts). Needs E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD, and ADMIN_TOTP_SECRET in the repo .env (or
 * E2E_ADMIN_TOTP_SECRET).
 */
export async function adminSignIn(page: Page, email = ADMIN_EMAIL!, password = ADMIN_PASSWORD!) {
  await page.goto(`${ADMIN}/signin`);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel(/^Password/).fill(password);
  await page.getByRole("button", { name: /Sign in/ }).click();
  await adminSecondStep(page);
  await expect(page).not.toHaveURL(/\/signin/);
}

/** The code step after the password (skipped when the panel already let us in). */
export async function adminSecondStep(page: Page, secret = adminTotpSecret()) {
  // By role: the hidden "Confirm it's you" dialog in the layout has its own (hidden) code box.
  const code = page.getByRole("textbox", { name: "Authenticator code" });
  // An account with a passkey opens on "Use my passkey": switch to the authenticator code.
  const useApp = page.getByRole("button", { name: "Use the authenticator app instead" });
  await expect(code.or(useApp).or(page.getByRole("navigation").first())).toBeVisible();
  if (await useApp.isVisible()) await useApp.click();
  if (!(await code.isVisible())) return;
  if (!secret) throw new Error("Set ADMIN_TOTP_SECRET in .env (or E2E_ADMIN_TOTP_SECRET) so tests can sign in as staff");
  await code.fill(totp(secret));
  await page.getByRole("button", { name: /^Verify/ }).click();
}

/** A square PNG drawn in the browser: product photos must be at least 400 × 400. */
export async function productPhoto(
  page: Page,
): Promise<{ name: string; mimeType: string; buffer: Buffer }> {
  const b64 = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = c.height = 600;
    const g = c.getContext("2d")!;
    g.fillStyle = "#022A6D";
    g.fillRect(0, 0, 600, 600);
    g.fillStyle = "#ffffff";
    g.font = "bold 72px sans-serif";
    g.fillText("E2E", 220, 320);
    return c.toDataURL("image/png").split(",")[1]!;
  });
  return { name: "e2e-photo.png", mimeType: "image/png", buffer: Buffer.from(b64, "base64") };
}
