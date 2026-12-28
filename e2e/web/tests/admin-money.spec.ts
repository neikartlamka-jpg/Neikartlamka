import { expect, test, type Page } from "@playwright/test";
import { ADMIN, ADMIN_EMAIL, ADMIN_PASSWORD, adminSignIn } from "./helpers";

/**
 * Money (phase2plan.md 4.8), main flow as the owner: overview → hold a shop's money and release it → ask for a manual
 * adjustment (it waits for a second person) → run payouts in test mode (prepare, approve, paid with a test reference)
 * → the ledger is still balanced. One sign-in for the whole flow (staff sign-ins are rate limited).
 * Needs E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD and the demo data (`pnpm --filter @toumun/api money:demo`).
 */

test.describe.configure({ mode: "serial" });

async function pickShop(page: Page, dialog: ReturnType<Page["getByRole"]>, name: string) {
  const box = dialog.getByRole("combobox", { name: "Shop" });
  await box.fill(name.slice(0, 5));
  await dialog.getByRole("option", { name: new RegExp(name) }).click();
  await expect(dialog.getByText(name, { exact: true })).toBeVisible();
}

test("money: holds, adjustments and a test-mode payout run", async ({ page }, info) => {
  test.skip(!ADMIN_EMAIL || !ADMIN_PASSWORD, "set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD to run");
  test.skip(info.project.name !== "desktop", "one run is enough");
  test.setTimeout(120_000);
  await adminSignIn(page);
  const stamp = Date.now().toString(36);

  // Overview.
  await page.goto(`${ADMIN}/money`);
  await expect(page.getByRole("heading", { level: 1, name: "Money" })).toBeVisible();
  await expect(page.getByText("Owed to sellers")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Money pages" })).toBeVisible();

  // Hold a shop's money, then release it.
  await page.goto(`${ADMIN}/money/adjustments`);
  await page.getByRole("button", { name: "Hold money" }).first().click();
  const hold = page.getByRole("dialog", { name: "Hold a shop's money" });
  await pickShop(page, hold, "Lamka Fresh Farm");
  const holdReason = `E2E check ${stamp}`;
  await hold.getByLabel("Reason").fill(holdReason);
  await hold.getByRole("button", { name: "Hold money" }).click();
  await expect(page.getByText("Money held")).toBeVisible();
  const row = page.getByRole("row").filter({ hasText: holdReason });
  await expect(row).toBeVisible();
  await row.getByRole("button", { name: "Release" }).click();
  const release = page.getByRole("dialog", { name: "Release this hold?" });
  await release.getByLabel("What was checked").fill("Checked in the E2E test");
  await release.getByRole("button", { name: "Release" }).click();
  await expect(page.getByText("Hold released")).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: holdReason })).toHaveCount(0);

  // A manual adjustment waits for a second person.
  await page.goto(`${ADMIN}/money/adjustments?view=adjustments`);
  await page.getByRole("button", { name: "New adjustment" }).first().click();
  const adj = page.getByRole("dialog", { name: "Correct what we owe a shop" });
  await pickShop(page, adj, "Lamka Fresh Farm");
  await adj.getByLabel("Amount in ₹").fill("abc");
  const adjReason = `E2E goodwill ${stamp}`;
  await adj.getByLabel("Reason").fill(adjReason);
  await adj.getByRole("button", { name: "Ask for approval" }).click();
  await expect(adj.getByText("Type an amount between ₹1 and ₹1,00,000.")).toBeVisible();
  await adj.getByLabel("Amount in ₹").fill("15");
  await adj.getByRole("button", { name: "Ask for approval" }).click();
  await expect(page.getByText("Sent for a second person to approve")).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Waiting for a second person" }).getByText(adjReason),
  ).toBeVisible();

  // Payout run in test mode: prepare → approve → paid with a test reference.
  await page.goto(`${ADMIN}/money/payouts`);
  await expect(page.getByRole("heading", { level: 1, name: "Payouts" })).toBeVisible();
  const openRun = page.getByRole("link", { name: /^Open run PR-/ });
  const start = page.getByRole("button", { name: "Start payout run" });
  await expect(openRun.or(start).first()).toBeVisible();
  if (await openRun.isVisible()) {
    await openRun.click();
  } else {
    await start.click();
    const dialog = page.getByRole("dialog", { name: "Start a payout run" });
    if (await dialog.getByText(/No shop is ready to be paid/).isVisible()) {
      info.annotations.push({
        type: "note",
        description: "No payable shop in the demo data; run step skipped.",
      });
      return;
    }
    await dialog.getByRole("radio", { name: /Test mode/ }).check();
    await dialog.getByRole("button", { name: "Prepare run" }).click();
  }
  await expect(page).toHaveURL(/\/money\/payouts\/runs\/[0-9a-f-]{36}$/);
  const approve = page.getByRole("button", { name: "Approve run" });
  if (await approve.isVisible()) {
    await approve.click();
    const dlg = page.getByRole("dialog", { name: /^Approve PR-/ });
    await dlg.getByLabel("Why this run").fill("Weekly payouts (E2E)");
    await dlg.getByRole("button", { name: "Approve run" }).click();
  }
  await expect(
    page
      .getByText("Completed", { exact: true })
      .or(page.getByText("Waiting for approval", { exact: true }))
      .first(),
  ).toBeVisible();
  if (await page.getByText("Completed", { exact: true }).first().isVisible()) {
    await expect(page.getByText(/^SIM[0-9A-F]{12}$/).first()).toBeVisible();
  }

  // COD hand-in: the dialog lists the rider's cash and shows the difference as you type (closed without saving).
  await page.goto(`${ADMIN}/money/cod`);
  const handIn = page.getByRole("button", { name: "Record hand-in" }).first();
  if (await handIn.isVisible()) {
    await handIn.click();
    const cod = page.getByRole("dialog", { name: /^Record cash from / });
    await cod.getByLabel("Counted ₹").fill("1");
    await expect(cod.getByText(/^Short by ₹/)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(cod).toBeHidden();
  }

  // The books still balance.
  await page.goto(`${ADMIN}/money/ledger`);
  await expect(page.getByText("Balanced", { exact: true }).first()).toBeVisible();
});
