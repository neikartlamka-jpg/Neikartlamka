import { expect, test, type Browser, type Page } from "@playwright/test";
import { ADMIN, ADMIN_EMAIL, ADMIN_PASSWORD, API, AUTH, SELLER, adminSignIn } from "./helpers";

/**
 * The admin product approval queue (phase2plan.md 4.3): a change to a live product is approved from the split view
 * with BEFORE / AFTER on a desktop, and a new product is approved from a 360 px phone. The test makes its own
 * products as the demo shop (through the API, from the seller website's page so the shop's session is used), so it
 * never changes seeded data. Needs E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD (and the TOTP secret in .env).
 */

test.describe.configure({ mode: "serial" });

let adminState: Awaited<ReturnType<import("@playwright/test").BrowserContext["storageState"]>> | null = null;

/** Calls an API procedure from inside a page (so its cookies and origin are used). Throws the API's message. */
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
      if (!r.ok) throw new Error(`${path}: ${r.status} ${JSON.stringify(body).slice(0, 400)}`);
      return body.json as never;
    },
    { api: API, path, input },
  );
}

/** Uploads a 600 × 600 photo of one colour as the signed-in user; returns its media key. */
async function uploadPhoto(page: Page, colour: string): Promise<string> {
  return page.evaluate(
    async ({ api, colour }) => {
      const c = document.createElement("canvas");
      c.width = c.height = 600;
      const g = c.getContext("2d")!;
      g.fillStyle = colour;
      g.fillRect(0, 0, 600, 600);
      g.fillStyle = "#ffffff";
      g.font = "bold 80px sans-serif";
      g.fillText("E2E", 210, 330);
      const blob = await new Promise<Blob>((ok) => c.toBlob((b) => ok(b!), "image/png"));
      const body = new FormData();
      body.set("file", new File([blob], "e2e.png", { type: "image/png" }));
      const r = await fetch(`${api}/upload/image`, { method: "POST", credentials: "include", body });
      const j = (await r.json()) as { key?: string; message?: string };
      if (!r.ok || !j.key) throw new Error(`upload: ${r.status} ${j.message ?? ""}`);
      return j.key;
    },
    { api: API, colour },
  );
}

/** The demo shop's session, on its own website. */
async function sellerPage(browser: Browser) {
  const ctx = await browser.newContext({ storageState: AUTH.seller });
  const page = await ctx.newPage();
  await page.goto(`${SELLER}/products`);
  return { ctx, page };
}

/** A plain (not second-hand, no packaging rules) category the shop can use. */
async function plainCategory(page: Page) {
  const cats = await rpc<{ id: string; name: string; isSecondHand: boolean; requiresLegalMetrology: boolean }[]>(
    page,
    "seller/categories",
    {},
  );
  const c =
    cats.find((x) => x.name === "Kitchen" && !x.isSecondHand && !x.requiresLegalMetrology) ??
    cats.find((x) => !x.isSecondHand && !x.requiresLegalMetrology);
  if (!c) throw new Error("no plain category for the demo shop");
  return c.id;
}

async function newSellerProduct(page: Page, title: string, photo: string) {
  const categoryId = await plainCategory(page);
  const r = await rpc<{ id: string; status: string }>(page, "seller/createProduct", {
    title,
    categoryId,
    description: "A small brass lamp for the reading table. Made by the e2e tests.",
    pricePaise: 49_900,
    mrpPaise: 59_900,
    onHand: 5,
    imageKeys: [photo],
    submit: true,
  });
  return { id: r.id, categoryId };
}

/** A signed-in admin page (signs in once per run; the session is reused). */
async function adminPage(browser: Browser, viewport = { width: 1440, height: 900 }) {
  const ctx = await browser.newContext({
    viewport,
    ...(viewport.width < 500 ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}),
    ...(adminState ? { storageState: adminState } : {}),
  });
  const page = await ctx.newPage();
  if (!adminState) {
    await adminSignIn(page);
    adminState = await ctx.storageState();
  }
  return { ctx, page };
}

test.beforeEach(({}, info) => {
  test.skip(!ADMIN_EMAIL || !ADMIN_PASSWORD, "set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD to run");
  test.skip(info.project.name !== "desktop", "one run is enough: it creates products each time");
});

test("approves a change to a live product, with before and after side by side", async ({ browser }) => {
  const stamp = Date.now().toString(36);
  const title = `E2E brass lamp ${stamp}`;

  // The shop lists a product; staff approve it so it is live.
  const shop = await sellerPage(browser);
  const photo1 = await uploadPhoto(shop.page, "#022A6D");
  const { id, categoryId } = await newSellerProduct(shop.page, title, photo1);
  const admin = await adminPage(browser);
  await admin.page.goto(`${ADMIN}/products`);
  await rpc(admin.page, "admin/catalog/decide", { id, decision: "approve", checklist: {} });

  // The shop changes the live listing: new title, description and a second photo. It waits for approval.
  const photo2 = await uploadPhoto(shop.page, "#B4462B");
  const changed = `${title} with shade`;
  const r = await rpc<{ pendingChanges: boolean }>(shop.page, "seller/updateProduct", {
    id,
    title: changed,
    categoryId,
    description: "A small brass lamp for the reading table, now with a cloth shade. Made by the e2e tests.",
    imageKeys: [photo1, photo2],
    submit: true,
  });
  expect(r.pendingChanges).toBe(true);
  await shop.ctx.close();

  // Staff open it in the queue: BEFORE / AFTER for each changed part.
  const a = admin.page;
  await a.goto(`${ADMIN}/products/approvals?kind=change&q=${encodeURIComponent(stamp)}`);
  await a.getByRole("link", { name: new RegExp(stamp) }).first().click();
  await expect(a).toHaveURL(new RegExp(`id=${id}`));
  const pane = a.getByRole("region", { name: "Review" });
  await expect(pane.getByRole("heading", { level: 2, name: changed })).toBeVisible();
  await expect(pane.getByRole("heading", { name: "What the seller changed" })).toBeVisible();
  const titleRow = pane.locator("section").filter({ has: a.getByRole("heading", { level: 3, name: /^Title/ }) });
  await expect(titleRow.getByText("Live now")).toBeVisible();
  await expect(titleRow.getByText("Seller's change")).toBeVisible();
  // Before and after sit side by side on a desktop.
  const [before, after] = await Promise.all([
    titleRow.getByText("Live now").boundingBox(),
    titleRow.getByText("Seller's change").boundingBox(),
  ]);
  expect(after!.x).toBeGreaterThan(before!.x + 100);
  expect(Math.abs(after!.y - before!.y)).toBeLessThan(4);
  await expect(pane.getByRole("heading", { level: 3, name: /^Photos/ })).toBeVisible();
  await expect(pane.getByRole("heading", { level: 3, name: /^Description/ })).toBeVisible();
  await expect(pane.locator("ins").filter({ hasText: "shade" }).first()).toBeVisible();

  await pane.getByRole("button", { name: "Approve changes" }).click();
  await expect(a.getByText(`Changes to “${changed}” approved and live`)).toBeVisible();
  await expect(a.getByRole("link", { name: new RegExp(stamp) })).toHaveCount(0);

  // The product page shows the approved version and nothing waiting.
  await a.goto(`${ADMIN}/products/${id}`);
  await expect(a.getByRole("heading", { level: 1, name: changed })).toBeVisible();
  await expect(a.getByText("Review the change")).toHaveCount(0);
  await admin.ctx.close();
});

test("approves a new product from a 360 px phone", async ({ browser }) => {
  const stamp = Date.now().toString(36);
  const title = `E2E clay pot ${stamp}`;
  const shop = await sellerPage(browser);
  const photo = await uploadPhoto(shop.page, "#3C6E47");
  const { id } = await newSellerProduct(shop.page, title, photo);
  await shop.ctx.close();

  const { ctx, page: a } = await adminPage(browser, { width: 360, height: 780 });
  await a.goto(`${ADMIN}/products/approvals?kind=new&q=${encodeURIComponent(stamp)}`);
  // Phones: the list first; the pane opens when an item is tapped.
  const item = a.getByRole("link", { name: new RegExp(stamp) }).first();
  await expect(item).toBeVisible();
  await expect(a.getByRole("button", { name: "Approve and publish" })).toHaveCount(0);
  await item.tap();
  await expect(a).toHaveURL(new RegExp(`id=${id}`));
  await expect(a.getByRole("button", { name: "Back to the list" })).toBeVisible();
  await expect(a.getByRole("heading", { level: 2, name: title })).toBeVisible();
  await expect(a.getByRole("heading", { name: "The listing, as customers will see it" })).toBeVisible();

  // Nothing is wider than the screen.
  const overflow = await a.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);

  const approve = a.getByRole("button", { name: "Approve and publish" });
  await approve.scrollIntoViewIfNeeded();
  await approve.tap();
  await expect(a.getByText(`“${title}” approved and live`)).toBeVisible();

  await a.goto(`${ADMIN}/products/${id}`);
  await expect(a.getByRole("heading", { level: 1, name: title })).toBeVisible();
  await expect(a.getByText("Live", { exact: true }).first()).toBeVisible();
  await ctx.close();
});

test("hides a live product and puts it back with Undo; approves two new products at once", async ({ browser }) => {
  const stamp = Date.now().toString(36);
  const title = `E2E bamboo stool ${stamp}`;
  const shop = await sellerPage(browser);
  const { id } = await newSellerProduct(shop.page, title, await uploadPhoto(shop.page, "#6B4E2E"));
  const bulk = [`E2E cane mat ${stamp}`, `E2E cane tray ${stamp}`];
  const bulkIds: string[] = [];
  for (const t of bulk) bulkIds.push((await newSellerProduct(shop.page, t, await uploadPhoto(shop.page, "#2E5E6B"))).id);
  await shop.ctx.close();

  const { ctx, page: a } = await adminPage(browser);
  await a.goto(`${ADMIN}/products`);
  await rpc(a, "admin/catalog/decide", { id, decision: "approve", checklist: {} });
  const statusOf = async (pid: string) =>
    (await rpc<{ items: { id: string; status: string }[] }>(a, "admin/catalog/products", { q: stamp })).items.find((i) => i.id === pid)?.status;

  // Hide asks for the reason the seller will read; the toast offers Undo, which puts it back on sale as it was.
  await a.goto(`${ADMIN}/products?q=${encodeURIComponent(title)}`);
  await a.getByRole("button", { name: "Hide", exact: true }).first().click();
  const dialog = a.getByRole("dialog", { name: `Hide “${title}”?` });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Why are you hiding it?").fill("Checking the photos with the shop.");
  await dialog.getByRole("button", { name: "Hide product" }).click();
  await expect(a.getByText("Product hidden")).toBeVisible();
  expect(await statusOf(id)).toBe("rejected");
  await a.getByRole("button", { name: "Undo" }).click();
  await expect(a.getByText("Undone")).toBeVisible();
  expect(await statusOf(id)).toBe("active");

  // Bulk: tick every product on the page, approve, and watch the progress finish.
  await a.goto(`${ADMIN}/products/approvals?kind=new&q=${encodeURIComponent(stamp)}`);
  const list = a.getByRole("list", { name: "Waiting products" });
  for (const t of bulk) await expect(list.getByRole("link", { name: new RegExp(t) })).toBeVisible();
  await a.getByLabel("Select all on this page").click();
  await expect(a.getByText("2 selected")).toBeVisible();
  await a.getByRole("button", { name: "Approve selected" }).click();
  await expect(a.getByRole("status").filter({ hasText: "2 products approved" })).toBeVisible({ timeout: 20_000 });
  for (const pid of bulkIds) expect(await statusOf(pid)).toBe("active");
  await ctx.close();
});
