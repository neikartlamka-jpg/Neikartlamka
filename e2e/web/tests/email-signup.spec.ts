import { expect, test } from "@playwright/test";
import { SHOP } from "./helpers";

const MAILPIT = process.env.E2E_MAILPIT_URL ?? "http://localhost:8025";

/** Email registration sends a real confirmation email (Mailpit in development) whose link confirms the account. */
test("customer signs up with email and confirms it", async ({ page, request }, info) => {
  test.skip(info.project.name !== "desktop", "one run is enough; it creates an account");
  const email = `e2e+${Date.now()}@example.com`;
  await page.goto(`${SHOP}/account`);
  await page.getByRole("tab", { name: "Email" }).click();
  await page.getByRole("tab", { name: "Create account" }).click();
  await page.getByRole("textbox", { name: "Your name" }).fill("Test Shopper");
  await page.getByRole("textbox", { name: "Email" }).fill(email);
  await page.getByLabel(/^Password/).fill("lamka-test-2026");
  await page.getByRole("checkbox", { name: /I agree/ }).check();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { name: "Check your inbox" })).toBeVisible();
  await expect(page.getByText(email)).toBeVisible();

  // The confirmation email arrives with a link.
  let link: string | null = null;
  await expect
    .poll(
      async () => {
        const r = await request.get(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}`);
        const { messages } = (await r.json()) as { messages: { ID: string }[] };
        if (!messages?.length) return false;
        const m = await (await request.get(`${MAILPIT}/api/v1/message/${messages[0].ID}`)).json();
        link = /https?:\/\/[^\s"'<>]+/.exec(`${m.Text ?? ""} ${m.HTML ?? ""}`)?.[0] ?? null;
        return link !== null;
      },
      { message: `no confirmation email for ${email}` },
    )
    .toBe(true);
  const res = await page.goto(link!.replace(/&amp;/g, "&"));
  expect(res?.status()).toBeLessThan(400);
});
