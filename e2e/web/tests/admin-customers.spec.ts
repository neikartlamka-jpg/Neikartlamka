import { expect, test, type Page } from "@playwright/test";
import { ADMIN, ADMIN_EMAIL, ADMIN_PASSWORD, API, AUTH, SHOP, adminSignIn } from "./helpers";

/**
 * Admin → Customers and customer care (phase2plan.md 4.5, 4.6): find a customer, turn off cash on delivery with a
 * reason (and back on), and take a grievance from "raised" to "resolved" within its legal deadlines.
 */
test.describe("Customers and grievances", () => {
  test.skip(!ADMIN_EMAIL || !ADMIN_PASSWORD, "set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD to run");
  // One staff sign-in for the whole file: staff sign-in is rate limited.
  test.describe.configure({ mode: "serial", timeout: 180_000 });
  let page: Page;
  test.beforeAll(async ({ browser }, info) => {
    test.skip(info.project.name !== "desktop", "one run is enough");
    page = await browser.newPage();
    await adminSignIn(page);
  });
  test.afterAll(async () => {
    await page?.close();
  });

  test("find a customer and turn cash on delivery off with a reason", async () => {
    await page.goto(`${ADMIN}/customers`);
    await expect(page.getByRole("heading", { level: 1, name: "Customers" })).toBeVisible();
    // Search by name (phone, email and order number work the same way). A demo customer nobody else's tests use.
    await page.getByPlaceholder("Name, phone, email or order number").fill("Paominlal");
    await page.getByPlaceholder("Name, phone, email or order number").press("Enter");
    const row = page.getByRole("link", { name: /Paominlal/ }).first();
    await expect(row).toBeVisible();
    // Phone numbers are masked in the list.
    await expect(page.getByText(/•+\d{4}/).first()).toBeVisible();
    await row.click();
    await expect(page.getByRole("heading", { level: 1, name: "Paominlal" })).toBeVisible();

    // Start from "allowed" whatever an earlier run left behind.
    const allow = page.getByRole("button", { name: "Allow cash on delivery" }).first();
    if (await allow.isVisible()) {
      await allow.click();
      const d = page.getByRole("dialog", { name: /Allow cash on delivery/ });
      await d.getByLabel("Reason").fill("Reset by the end-to-end test");
      await d.getByRole("button", { name: "Allow cash on delivery" }).click();
      await expect(page.getByRole("button", { name: "Turn off cash on delivery" }).first()).toBeVisible();
    }

    await page.getByRole("button", { name: "Turn off cash on delivery" }).first().click();
    const dialog = page.getByRole("dialog", { name: /Turn off cash on delivery for/ });
    await expect(dialog).toBeVisible();
    // A reason is required (the browser won't submit the form without one).
    await expect(dialog.getByLabel("Reason")).toHaveAttribute("required", "");
    await dialog.getByLabel("Reason").fill("Refused 3 cash orders at the door (e2e)");
    await dialog.getByRole("button", { name: "Turn off cash on delivery" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText("Off: Refused 3 cash orders at the door (e2e)")).toBeVisible();
    await expect(page.getByRole("button", { name: "Allow cash on delivery" }).first()).toBeVisible();

    // The decision is in the history with its reason.
    await expect(page.getByText(/Refused 3 cash orders at the door \(e2e\)/).last()).toBeVisible();

    // Put it back so the demo customer keeps cash on delivery.
    await page.getByRole("button", { name: "Allow cash on delivery" }).first().click();
    const back = page.getByRole("dialog", { name: /Allow cash on delivery/ });
    await back.getByLabel("Reason").fill("Spoke to the customer (e2e)");
    await back.getByRole("button", { name: "Allow cash on delivery" }).click();
    await expect(page.getByText("Allowed", { exact: true })).toBeVisible();
  });

  test("acknowledge and resolve a grievance", async ({ browser }) => {
    // The customer raises a grievance from the shop (same API the Help page uses).
    const customer = await browser.newContext({ storageState: AUTH.customer });
    const shop = await customer.newPage();
    await shop.goto(SHOP);
    const raised = await shop.evaluate(async (api) => {
      const r = await fetch(`${api}/rpc/support/report`, {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ json: { topic: "other", message: "The parcel was left outside in the rain (e2e grievance).", grievance: true } }),
      });
      return { ok: r.ok, body: (await r.json()) as { json?: { ticketNo: string } } };
    }, API);
    await customer.close();
    test.skip(!raised.ok, "the saved customer session has expired; run the setup project first");
    const ticketNo = raised.body.json!.ticketNo;

    await page.goto(`${ADMIN}/support/grievances?status=open`);
    await expect(page.getByRole("heading", { level: 1, name: "Grievances" })).toBeVisible();
    await page.getByPlaceholder("Ticket number, customer or subject").fill(ticketNo);
    await page.getByPlaceholder("Ticket number, customer or subject").press("Enter");
    // The 48-hour reply clock shows on the row.
    await expect(page.getByText(/Reply in \d+ (hours|min)/).first()).toBeVisible();
    await page.getByRole("row", { name: new RegExp(ticketNo) }).getByRole("link").first().click();
    await expect(page.getByText(ticketNo).first()).toBeVisible();

    await page.getByRole("button", { name: "Acknowledge" }).click();
    const ack = page.getByRole("dialog", { name: "Acknowledge this complaint?" });
    await ack.getByRole("button", { name: "Acknowledge" }).click();
    await expect(ack).toBeHidden();
    await expect(page.getByText(/Resolve in \d+ days/).first()).toBeVisible();

    await page.getByRole("button", { name: "Resolve" }).first().click();
    const resolve = page.getByRole("dialog", { name: "Resolve and tell everyone the decision" });
    await resolve.getByLabel(/Decision/).fill("We spoke to the courier; the parcel will be redelivered and the delivery fee refunded.");
    await resolve.getByRole("button", { name: "Resolve" }).click();
    await expect(resolve).toBeHidden();
    await expect(page.getByText("Resolved", { exact: true }).first()).toBeVisible();
    // The decision went to the customer as a public message.
    await expect(page.getByText(/Decision: We spoke to the courier/)).toBeVisible();
  });
});
