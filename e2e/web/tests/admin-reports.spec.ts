import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { ADMIN, ADMIN_EMAIL, ADMIN_PASSWORD, adminSignIn } from "./helpers";

/**
 * Reports (phase2plan.md 4.14): pick a report and a period, read the headline numbers and the table, compare with
 * the period before, and download the report as a real Excel file. Needs E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD.
 */

test.describe.configure({ mode: "serial" });

async function open(page: Page, query = "") {
  await page.goto(`${ADMIN}/reports${query}`);
  await expect(page.getByRole("heading", { level: 1, name: "Reports" })).toBeVisible();
}

test.beforeEach(async ({ page }, info) => {
  test.skip(!ADMIN_EMAIL || !ADMIN_PASSWORD, "set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD to run");
  test.skip(info.project.name !== "desktop", "one run is enough");
  await adminSignIn(page);
});

test("pick a report and a period; every report says what it shows", async ({ page }) => {
  await open(page);
  await expect(page.getByRole("heading", { level: 2, name: "Sales by day" })).toBeVisible();
  await expect(page.getByText(/^Orders and sales for each day of the period/)).toBeVisible();
  await expect(
    page
      .getByRole("region", { name: "Sales by day", exact: true })
      .getByText("Sales", { exact: true })
      .first(),
  ).toBeVisible();
  await expect(page.getByRole("region", { name: /^Sales by day,/ })).toBeVisible();

  // Another report from the list keeps the period.
  await page.getByRole("link", { name: "Last 7 days" }).click();
  await expect(page).toHaveURL(/from=\d{4}-\d{2}-\d{2}&to=\d{4}-\d{2}-\d{2}/);
  const period = new URL(page.url()).searchParams.get("from");
  await page
    .getByRole("navigation", { name: "Choose a report" })
    .getByRole("link", { name: "Sales by shop" })
    .click();
  await expect(page.getByRole("heading", { level: 2, name: "Sales by shop" })).toBeVisible();
  expect(new URL(page.url()).searchParams.get("from")).toBe(period);
  await expect(page.getByText(/Compared with/)).toBeVisible();

  // The delivery-time report lives on its own page.
  await expect(page.getByRole("link", { name: /Delivery time/ })).toHaveAttribute(
    "href",
    /\/on-time$/,
  );

  // A custom period through the form; switching comparison off.
  await page.getByRole("textbox", { name: "From", exact: true }).fill("2026-12-01");
  await page.getByRole("textbox", { name: "To", exact: true }).fill("2026-12-25");
  await page.getByLabel("Compare with the period before").uncheck();
  await page.getByRole("button", { name: "Show" }).click();
  await expect(page.getByText("Not compared")).toBeVisible();
  await expect(page.getByText("1 Dec 2026 – 25 Dec 2026", { exact: true })).toBeVisible();
});

test("download a report as Excel", async ({ page }) => {
  await open(page, "?r=sales_by_day");
  const download = page.waitForEvent("download", { timeout: 45_000 });
  await page.getByRole("button", { name: "Download", exact: true }).click();
  await page.getByRole("button", { name: /^Excel/ }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/\.xlsx$/);
  const bytes = readFileSync((await file.path())!);
  expect(bytes.subarray(0, 2).toString()).toBe("PK"); // a real .xlsx (zip), not a CSV renamed
  // It's listed under "Your downloads" with a download button.
  await page.reload();
  const list = page.getByRole("region", { name: "Your downloads" });
  await expect(list.getByText(/^Sales by day, /).first()).toBeVisible();
  await expect(list.getByRole("button", { name: /^Download/ }).first()).toBeVisible();
});

test("read today's sales from a 360 px phone", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await open(page, "?r=sales_by_day");
  await page.getByRole("link", { name: "Today" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Sales by day" })).toBeVisible();
  await expect(
    page
      .getByRole("region", { name: "Sales by day", exact: true })
      .getByText("Sales", { exact: true })
      .first(),
  ).toBeVisible();
  // Nothing sticks out sideways.
  const wide = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(wide).toBeLessThanOrEqual(0);
  // The report list is one tap away.
  await page.getByText(/^Report: Sales by day/).click();
  await expect(page.getByRole("link", { name: "Top products" })).toBeVisible();
});
