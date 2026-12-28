import { expect, test, type Page } from "@playwright/test";
import { ADMIN, ADMIN_EMAIL, ADMIN_PASSWORD, API, adminSignIn } from "./helpers";

/**
 * Admin orders (phase2plan.md 4.4 and section 7): find an order, refund it above the owner's limit (it waits for a
 * second person; the person who asked can't approve it; a finance teammate approves), and give a delivery to a
 * rider. Needs E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD (and the TOTP secret in .env); the finance teammate is the dev
 * demo account (same password and code). Orders are picked through the API so the test works on any demo data
 * with a paid online order of more than ₹2,001 left to refund.
 */

test.describe.configure({ mode: "serial" });
test.skip(!ADMIN_EMAIL || !ADMIN_PASSWORD, "set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD");
test.beforeEach(({}, info) => test.skip(info.project.name !== "desktop", "one run is enough"));

const FINANCE_EMAIL = process.env.E2E_FINANCE_EMAIL ?? "finance@demo.neikart.test";
const ABOVE_LIMIT_RUPEES = 2001;

/** Calls an API procedure from inside the page (its cookies and origin). Throws the API's message. */
async function rpc<T>(page: Page, path: string, input: unknown): Promise<T> {
  return page.evaluate(
    async ({ api, path, input }) => {
      const r = await fetch(`${api}/rpc/${path}`, {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ json: input }),
      });
      const body = (await r.json().catch(() => ({}))) as { json?: unknown };
      if (!r.ok) throw new Error(`${path}: ${r.status} ${JSON.stringify(body).slice(0, 300)}`);
      return body.json as never;
    },
    { api: API, path, input },
  );
}

type OrderList = { items: { id: string; orderNo: string }[] };
type OrderDetail = {
  id: string;
  orderNo: string;
  sellerOrders: { id: string; subOrderNo: string; canRefund: boolean; canAssignRider: boolean; rider: { id: string | null } | null }[];
};

let ownerPage: Page;
let target: { orderId: string; orderNo: string; subOrderNo: string } | null = null;

test("find an order and ask for a refund above the limit", async ({ browser }) => {
  const ctx = await browser.newContext();
  ownerPage = await ctx.newPage();
  await adminSignIn(ownerPage);

  // A paid online order with more than ₹2,001 still refundable.
  const list = await rpc<OrderList>(ownerPage, "admin/orders", { payment: "online", pageSize: 100 });
  for (const o of list.items) {
    const d = await rpc<OrderDetail>(ownerPage, "admin/order", { id: o.id });
    for (const so of d.sellerOrders.filter((s) => s.canRefund)) {
      const opts = await rpc<{ refundablePaise: number; blocked: string | null }>(ownerPage, "admin/orderActions/refundOptions", {
        sellerOrderId: so.id,
      });
      if (!opts.blocked && opts.refundablePaise > ABOVE_LIMIT_RUPEES * 100) {
        target = { orderId: d.id, orderNo: d.orderNo, subOrderNo: so.subOrderNo };
        break;
      }
    }
    if (target) break;
  }
  test.skip(!target, "no paid online order with more than ₹2,001 left to refund in this database");

  // Find it from the order list search.
  await ownerPage.goto(`${ADMIN}/orders`);
  const search = ownerPage.getByRole("searchbox", { name: /Order number/ });
  await search.fill(target!.orderNo);
  await search.press("Enter");
  await expect(ownerPage).toHaveURL(new RegExp(`q=${target!.orderNo}`));
  await ownerPage.getByRole("link", { name: target!.orderNo, exact: true }).first().click();
  await expect(ownerPage.getByRole("heading", { level: 1, name: target!.orderNo })).toBeVisible();

  // Refund ₹2,001 of one part: above the limit, so it asks for approval.
  await ownerPage.getByRole("button", { name: "Refund", exact: true }).first().click();
  const dialog = ownerPage.getByRole("dialog", { name: "Refund the customer" });
  const part = dialog.getByLabel("Shop's part");
  if (await part.isVisible()) {
    const label = await part.locator("option", { hasText: target!.subOrderNo }).first().textContent();
    await part.selectOption({ label: label!.trim() });
  }
  await dialog.getByRole("radio", { name: "An amount" }).check();
  await dialog.getByRole("textbox", { name: "Amount" }).fill(String(ABOVE_LIMIT_RUPEES));
  await dialog.getByLabel("Reason").fill("E2E: customer returned part of the order");
  await expect(dialog.getByText(/a second person with refund approval must approve it/)).toBeVisible();
  await dialog.getByRole("button", { name: /^Ask for approval of ₹2,001/ }).click();
  await expect(dialog).toBeHidden();
  await expect(ownerPage.getByText(/Above the limit: waiting for a second person/).first()).toBeVisible();

  // Whoever asked can't approve it.
  const waiting = ownerPage.locator("li").filter({ hasText: "₹2,001" }).filter({ hasText: "Needs approval" }).first();
  await expect(waiting).toBeVisible();
  await waiting.getByRole("button", { name: "Approve" }).click();
  const approve = ownerPage.getByRole("dialog").filter({ hasText: /₹2,001/ });
  await approve.getByRole("button", { name: "Approve and send" }).click();
  await expect(approve.getByRole("alert")).toContainText(/someone else|can't|another person/i);
  await approve.getByRole("button", { name: "Go back" }).click();
});

test("a finance teammate approves the refund", async ({ browser }) => {
  test.skip(!target, "no refund was asked for");
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await adminSignIn(page, FINANCE_EMAIL, ADMIN_PASSWORD!);
  await page.goto(`${ADMIN}/refunds?status=awaiting_approval`);
  // A teammate's first visit asks them to agree to the staff terms.
  const agree = page.getByRole("button", { name: "Continue to the panel" });
  if (await agree.isVisible()) {
    await page.getByRole("checkbox", { name: /I agree/ }).check();
    await agree.click();
    await expect(agree).toBeHidden();
    await page.goto(`${ADMIN}/refunds?status=awaiting_approval`);
  }
  const row = page.locator("tr, li").filter({ hasText: target!.subOrderNo }).filter({ hasText: "₹2,001" }).first();
  await expect(row).toBeVisible();
  await expect(row.getByText("Needs a second person")).toBeVisible();
  await row.getByRole("button", { name: "Approve" }).click();
  const approve = page.getByRole("dialog").filter({ hasText: /₹2,001/ });
  await approve.getByRole("button", { name: "Approve and send" }).click();
  await expect(approve).toBeHidden();

  // The order page now shows it on its way, approved by finance.
  await page.goto(`${ADMIN}/orders/${target!.orderId}`);
  const refund = page.locator("li").filter({ hasText: "₹2,001" }).filter({ hasText: /decided by/ }).first();
  await expect(refund).toBeVisible();
  await expect(refund.getByText("Needs approval")).toHaveCount(0);
  await ctx.close();
});

test("give a delivery to a rider", async () => {
  // An open order whose delivery can go to a NEIKart rider.
  let orderId: string | null = null;
  for (const status of ["packed", "ready_for_pickup", "accepted", "out_for_delivery"]) {
    const list = await rpc<OrderList>(ownerPage, "admin/orders", { status, pageSize: 30 });
    for (const o of list.items) {
      const d = await rpc<OrderDetail>(ownerPage, "admin/order", { id: o.id });
      // One with no rider yet, so there is always someone to give it to.
      if (d.sellerOrders.some((s) => s.canAssignRider && !s.rider?.id)) {
        orderId = d.id;
        break;
      }
    }
    if (orderId) break;
  }
  test.skip(!orderId, "no open order that a NEIKart rider can take");
  await ownerPage.goto(`${ADMIN}/orders/${orderId}`);
  await ownerPage.getByRole("button", { name: /^(Assign|Reassign) rider$/ }).first().click();
  const dialog = ownerPage.getByRole("dialog").filter({ has: ownerPage.getByLabel("Rider") });
  const rider = dialog.getByLabel("Rider");
  await expect(rider).toBeEnabled(); // the rider list loads when the dialog opens
  const options = await rider.locator("option:not([disabled])").count();
  test.skip(options === 0, "no other rider to give it to");
  await rider.selectOption({ index: 1 });
  await dialog.getByLabel("Reason").fill("E2E: nearer rider is free");
  await dialog.locator('button[type="submit"]').click();
  await expect(dialog).toBeHidden();
  await expect(ownerPage.getByText(/is now with/).first()).toBeVisible();
});
