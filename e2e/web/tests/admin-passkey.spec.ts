import { expect, test, type Page } from "@playwright/test";
import { adminSignIn } from "./helpers";
import { adminTotpSecret, totp } from "./totp";

/**
 * A passkey as the admin second step (phase2plan.md week 9): add one on the Security page, then sign in with the
 * password and the passkey, then remove it again. Uses Chrome's virtual authenticator (DevTools WebAuthn domain),
 * so it runs on the desktop Chrome project only.
 *
 * Runs as the demo support account (support@demo.neikart.test: the owner's password and development authenticator
 * secret, set by the API in development only), never the owner, and removes the passkey at the end.
 */
const ADMIN = process.env.E2E_ADMIN_URL ?? "http://localhost:3002/adminowner";
const PASSWORD = process.env.E2E_ADMIN_PASSWORD;
const SUPPORT = "support@demo.neikart.test";
const NAME = `E2E key ${Date.now().toString(36)}`;

test.beforeEach(({}, info) => {
  test.skip(!process.env.E2E_ADMIN_EMAIL || !PASSWORD, "set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD to run");
  test.skip(!adminTotpSecret(), "set ADMIN_TOTP_SECRET in .env to run");
  test.skip(info.project.name !== "desktop", "admin is a desktop tool; one run is enough");
});

async function consent(page: Page) {
  const heading = page.getByRole("heading", { name: "Before you open the panel" });
  await expect(heading.or(page.getByRole("navigation", { name: "Main menu" }))).toBeVisible();
  if (!(await heading.isVisible())) return;
  await page.getByRole("checkbox", { name: /I agree/ }).check();
  await page.getByRole("button", { name: "Continue to the panel" }).click();
  await expect(page.getByRole("navigation", { name: "Main menu" })).toBeVisible();
}

/** Removes the test passkey from the Security page, if it's there. */
async function removePasskey(page: Page) {
  await page.goto(`${ADMIN}/security`);
  const remove = page.getByRole("button", { name: `Remove ${NAME}` });
  if (!(await remove.isVisible().catch(() => false))) return;
  await remove.click();
  await page.getByLabel("Your password").fill(PASSWORD!);
  await page.getByRole("button", { name: "Remove passkey" }).click();
  await expect(page.getByText("Passkey removed.")).toBeVisible();
  await expect(page.getByText(NAME)).toBeHidden();
}

test("add a passkey on the Security page, then sign in with the password and the passkey", async ({ page }) => {
  // Chrome's virtual authenticator: a platform key with user verification (like Touch ID) that always says yes.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });

  await adminSignIn(page, SUPPORT, PASSWORD!);
  await consent(page);
  try {
    await page.goto(`${ADMIN}/security`);
    const panel = page.locator("#sec-passkeys");
    await panel.getByRole("button", { name: "Add a passkey" }).click();
    await panel.getByLabel("Name", { exact: true }).fill(NAME);
    await panel.getByLabel("Your password").fill(PASSWORD!);
    await panel.getByLabel("Authenticator code").fill(totp(adminTotpSecret()!));
    await panel.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByText("Passkey added.", { exact: false })).toBeVisible();
    await expect(panel.getByRole("list", { name: "Your passkeys" }).getByText(NAME)).toBeVisible();
    await expect(panel.getByText("Not used yet")).toBeVisible();

    // Signed out, then back in: the second step now opens on the passkey.
    await page.context().clearCookies();
    await page.goto(`${ADMIN}/signin`);
    await page.getByLabel("Email").fill(SUPPORT);
    await page.getByLabel(/^Password/).fill(PASSWORD!);
    await page.getByRole("button", { name: /Sign in/ }).click();
    await expect(page.getByRole("heading", { name: "Confirm with your passkey" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Use the authenticator app instead" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Use a backup code instead" })).toBeVisible();
    await page.getByRole("button", { name: "Use my passkey" }).click();
    await expect(page).not.toHaveURL(/\/signin/);
    await consent(page);

    await page.goto(`${ADMIN}/security`);
    await expect(page.locator("#sec-passkeys").getByText(/Last used/)).toBeVisible();
  } finally {
    await removePasskey(page);
  }
});
