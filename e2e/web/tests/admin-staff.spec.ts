import { expect, test, type Browser, type Page } from "@playwright/test";
import { adminSignIn } from "./helpers";
import { totp } from "./totp";

/**
 * Staff & security, commission rules, the approvals inbox and the audit log (phase2plan.md 4.7, 4.16).
 *
 * Needs E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD (the owner) and ADMIN_TOTP_SECRET in the repo .env (development only).
 * The demo staff (support@, finance@, catalog@demo.neikart.test) are given the owner's password hash and the same
 * development authenticator secret by the API at start-up (syncDemoStaff, never in production), so the same
 * credentials sign them in.
 */
const ADMIN = process.env.E2E_ADMIN_URL ?? "http://localhost:3002/adminowner";
const EMAIL = process.env.E2E_ADMIN_EMAIL;
const PASSWORD = process.env.E2E_ADMIN_PASSWORD;
const FINANCE = "finance@demo.neikart.test";
const CATALOG = "catalog@demo.neikart.test";

test.describe.configure({ mode: "serial" });
test.beforeEach(({}, info) => {
  test.skip(!EMAIL || !PASSWORD, "set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD to run");
  test.skip(info.project.name !== "desktop", "admin is a desktop tool; one run is enough");
});

/** Staff agree to the terms once (and again when they change) before the panel opens. */
async function consent(page: Page) {
  const heading = page.getByRole("heading", { name: "Before you open the panel" });
  await expect(heading.or(page.getByRole("navigation", { name: "Main menu" }))).toBeVisible();
  if (!(await heading.isVisible())) return;
  await page.getByRole("checkbox", { name: /I agree/ }).check();
  await page.getByRole("button", { name: "Continue to the panel" }).click();
  await expect(page.getByRole("navigation", { name: "Main menu" })).toBeVisible();
}

async function signedIn(browser: Browser, email: string, password = PASSWORD!): Promise<Page> {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await adminSignIn(page, email, password);
  await consent(page);
  return page;
}

test("a commission change needs a second admin, and the seller page links to it", async ({ page, browser }) => {
  await adminSignIn(page);
  // From a seller's page to their commission, with the shop already chosen.
  await page.goto(`${ADMIN}/sellers`);
  // Open a seller's own page (the list also links to the approval queue and "Register a seller").
  const sellerHref = await page
    .locator("main a[href]")
    .evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? "").find((h) => /\/sellers\/[0-9a-f-]{36}$/.test(h)) ?? null);
  expect(sellerHref, "a seller link on /sellers").toBeTruthy();
  await page.goto(sellerHref!.startsWith("http") ? sellerHref! : new URL(sellerHref!, page.url()).toString());
  await page.getByRole("link", { name: /Commission for this (shop|seller)/ }).click();
  await expect(page).toHaveURL(/\/commission\?seller=/);
  await expect(page.getByText(/Showing rules for/)).toBeVisible();

  // A one-day rule far in the future: approved, it prices nothing today, and reruns don't overlap.
  // (The API accepts starts up to two years ahead.)
  const day = new Date(Date.now() + (400 + Math.floor(Math.random() * 300)) * 86_400_000);
  const ymd = day.toISOString().slice(0, 10);
  const note = `E2E ${Date.now()}`;
  await page.getByRole("button", { name: "Add a rule" }).click();
  const form = page.getByRole("dialog", { name: "Add a commission rule" });
  await expect(form.getByRole("radio", { name: /^Shop Everything one shop sells/ })).toBeChecked();
  await form.getByLabel("Percentage of the sale").fill("7.25");
  await expect(form.getByText("On a ₹1,000 sale: commission ₹72.50")).toBeVisible();
  await form.getByRole("radio", { name: "On a date" }).first().check();
  await form.getByLabel("Start date and time").fill(`${ymd}T10:00`);
  await form.getByRole("radio", { name: "On a date" }).nth(1).check();
  await form.getByLabel("End date and time").fill(`${ymd}T20:00`);
  await form.getByLabel(/^Label/).fill(note);
  await form.getByLabel("Why this change").fill(`${note}: two-person rule`);
  await form.getByRole("button", { name: "Send for approval" }).click();
  await expect(page.getByText("Sent for approval. Another admin must approve it.")).toBeVisible();

  await page.getByRole("link", { name: /Waiting for approval/ }).click();
  const row = page.getByRole("row").filter({ hasText: note });
  await expect(row.getByText("Waiting for approval").first()).toBeVisible();

  // The person who asked can't approve it.
  await page.goto(`${ADMIN}/approvals`);
  const mine = page.locator('li[id^="a-"]').filter({ hasText: note });
  await expect(mine.getByText("You asked for this. Someone else must approve it.")).toBeVisible();
  await expect(mine.getByRole("button", { name: /^Approve/ })).toHaveCount(0);

  // Finance approves it.
  const finance = await signedIn(browser, FINANCE);
  await finance.goto(`${ADMIN}/approvals`);
  const card = finance.locator('li[id^="a-"]').filter({ hasText: note });
  await card.getByRole("button", { name: /^Approve/ }).click();
  const dialog = finance.getByRole("dialog", { name: "Approve this request?" });
  await dialog.getByRole("button", { name: "Approve" }).click();
  await expect(finance.getByText("Approved", { exact: true }).first()).toBeVisible();
  await finance.context().close();

  // Live for orders placed from its start (scheduled now).
  await page.goto(`${ADMIN}/commission?status=all`);
  const live = page.getByRole("row").filter({ hasText: note });
  await expect(live.getByText("Starts later")).toBeVisible();
  await expect(live.getByText("Approved by Thang (finance)")).toBeVisible();
});

test("catalogue staff see only their sections", async ({ page }) => {
  await adminSignIn(page, CATALOG);
  await consent(page);
  const menu = page.getByRole("navigation", { name: "Main menu" });
  await expect(menu.getByText("Products", { exact: true })).toBeVisible();
  await expect(menu.getByText("Marketing & website", { exact: true })).toBeVisible();
  for (const hidden of ["Orders", "Customers", "Money"])
    await expect(menu.getByText(hidden, { exact: true })).toHaveCount(0);
  for (const path of ["/orders", "/staff", "/audit", "/commission"]) {
    await page.goto(`${ADMIN}${path}`);
    await expect(page.getByRole("heading", { name: "This page doesn’t exist" }), path).toBeVisible();
  }
  await page.goto(`${ADMIN}/inventory`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});

test("invite → accept → sign in → set up the authenticator → backup codes → panel, then deactivate", async ({
  page,
  browser,
}) => {
  await adminSignIn(page);
  await page.goto(`${ADMIN}/staff`);
  const stamp = Date.now();
  const email = `e2e-${stamp}@demo.neikart.test`;
  const name = `E2E Support ${stamp}`;
  await page.getByRole("button", { name: "Invite staff" }).click();
  const dialog = page.getByRole("dialog", { name: "Invite a staff member" });
  await dialog.getByLabel("Full name").fill(name);
  await dialog.getByLabel("Work email").fill(email);
  await dialog.getByRole("checkbox", { name: /^Customer support/ }).check();
  await dialog.getByRole("button", { name: "Send invitation" }).click();
  const link = (await page.getByTestId("invite-link").textContent())!.trim();
  expect(link).toContain("/invite?token=");
  await page.getByRole("button", { name: "Done" }).click();

  // The invited person, in their own browser.
  const ctx = await browser.newContext();
  const them = await ctx.newPage();
  await them.goto(link);
  await expect(them.getByRole("heading", { name: "Join the NEIKart admin" })).toBeVisible();
  // A password made from the email is refused.
  await them.getByLabel("New password").fill(`${email}-x`);
  await them.getByLabel("Type it again").fill(`${email}-x`);
  await them.getByRole("button", { name: "Create my account" }).click();
  await expect(them.getByText(/can't contain your email name/)).toBeVisible();
  const password = `Blue-Hills-${stamp}`;
  await them.getByLabel("New password").fill(password);
  await them.getByLabel("Type it again").fill(password);
  await them.getByRole("button", { name: "Create my account" }).click();
  await expect(them.getByText("Your account is ready")).toBeVisible();

  // The link works once.
  await them.goto(link);
  await expect(them.getByText("This invitation was already used. Sign in instead.")).toBeVisible();

  // First sign-in: the authenticator must be set up before anything else.
  await them.goto(`${ADMIN}/signin`);
  await them.getByLabel("Email").fill(email);
  await them.getByLabel(/^Password/).fill(password);
  await them.getByRole("button", { name: /Sign in/ }).click();
  await expect(them).toHaveURL(/\/mfa\/setup/);
  await them.getByLabel("Your password").fill(password);
  await them.getByRole("button", { name: "Continue" }).click();
  const key = (await them.locator("p.font-mono").first().textContent())!.replace(/\s/g, "");
  await them.getByLabel("Then type the 6-digit code the app shows").fill(totp(key));
  await them.getByRole("button", { name: "Turn on and continue" }).click();
  await expect(them.getByRole("heading", { name: "Save these backup codes now" })).toBeVisible();
  await them.getByLabel("I have saved my backup codes somewhere safe").check();
  await them.getByRole("button", { name: "Go to the admin panel" }).click();
  await consent(them);
  await expect(them.getByRole("navigation", { name: "Main menu" })).toBeVisible();
  await expect(them.getByRole("navigation", { name: "Main menu" }).getByText("Money", { exact: true })).toHaveCount(0);

  // The owner sees them, then deactivates them (typed name): they are signed out.
  await page.goto(`${ADMIN}/staff?q=${encodeURIComponent(email)}`);
  await page.getByRole("link", { name }).first().click();
  await expect(page.getByText("Authenticator on").first()).toBeVisible();
  await page.getByRole("button", { name: "Deactivate" }).first().click();
  const confirm = page.getByRole("dialog", { name: `Deactivate ${name}?` });
  await confirm.locator("input").last().fill(name);
  await confirm.locator("textarea").fill("E2E: test account");
  await confirm.getByRole("button", { name: "Deactivate" }).click();
  await expect(page.getByText("Deactivated").first()).toBeVisible();
  await them.goto(`${ADMIN}/`);
  await expect(them).toHaveURL(/\/signin/);
  await ctx.close();
});

test("the audit log shows changes and proves it wasn't edited", async ({ page }) => {
  await adminSignIn(page);
  await page.goto(`${ADMIN}/audit?action=staff`);
  await expect(page.getByRole("heading", { name: "Audit log" })).toBeVisible();
  await expect(page.getByText("staff.").first()).toBeVisible();
  await page.getByRole("button", { name: "Check the log is intact" }).click();
  await expect(page.getByText(/^Intact\. All [\d,]+ entries checked/)).toBeVisible({ timeout: 30_000 });
});
