import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
} from "@playwright/test";
import { ADMIN, ADMIN_EMAIL, ADMIN_PASSWORD, API, SELLER, adminSignIn } from "./helpers";

/**
 * The admin seller approval queue (phase2plan.md 4.2): a seller application is approved from the split view on a
 * desktop and on a 360 px phone, and a third one is sent back with a templated "request changes" reason. Each test
 * makes its own application as a brand-new shopkeeper through the real APIs (phone sign-in with the development
 * code, onboarding business / shop / payout, four papers, submit), so seeded shops are never touched.
 * Needs E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD (and the TOTP secret in .env).
 */

test.describe.configure({ mode: "serial" });
test.setTimeout(240_000);

type State = Awaited<ReturnType<BrowserContext["storageState"]>>;
let adminState: State | null = null;

/** Calls an API procedure from inside a page (its cookies and origin are used). Throws the API's message. */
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

async function devCode(page: Page, phone: string): Promise<string | null> {
  const r = await page.request.get(`${API}/dev/otp?phone=${encodeURIComponent(phone)}`);
  return ((await r.json()) as { code: string | null }).code;
}

/**
 * A new shopkeeper signs up on the seller website with a fresh phone number. Sign-in codes are limited to a few a
 * minute per address, so a refused send waits for the window and tries again.
 */
async function newShopkeeper(browser: Browser, phone: string) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(`${SELLER}/signin`);
  await page.getByRole("textbox", { name: "Mobile number" }).fill(phone.slice(3));
  let code: string | null = null;
  for (let attempt = 0; attempt < 3 && !code; attempt++) {
    await page.getByRole("button", { name: "Send code" }).click();
    for (let i = 0; i < 40 && !code; i++) {
      await page.waitForTimeout(250);
      code = await devCode(page, phone);
    }
    if (!code) await page.waitForTimeout(61_000);
  }
  expect(code, `no sign-in code for ${phone}`).toBeTruthy();
  await page.getByRole("textbox", { name: "6-digit code" }).fill(code!);
  await page.getByRole("button", { name: /^Verify/ }).click();
  // New numbers: agree to the terms, then give a name.
  const agree = page.getByRole("checkbox", { name: /I agree to the Terms/ });
  const name = page.getByRole("textbox", { name: "Your name" });
  await expect
    .poll(
      async () =>
        !new URL(page.url()).pathname.startsWith("/signin") ||
        (await agree.isVisible()) ||
        (await name.isVisible()),
      { timeout: 20_000 },
    )
    .toBe(true);
  if (await agree.isVisible()) {
    await agree.check();
    // The dev API restarts when code changes; a refused request shows "offline", so press again.
    for (let i = 0; i < 4 && (await agree.isVisible()); i++) {
      await page.getByRole("button", { name: "Agree and continue" }).click();
      await expect
        .poll(
          async () =>
            !new URL(page.url()).pathname.startsWith("/signin") || (await name.isVisible()),
          { timeout: 10_000 },
        )
        .toBe(true)
        .catch(() => undefined);
    }
  }
  if (await name.isVisible()) {
    await name.fill("Lalthanmawia Hmar");
    await page.getByRole("button", { name: "Continue" }).click();
  }
  await page.waitForURL((u) => !u.pathname.startsWith("/signin"), { waitUntil: "commit" });
  return { ctx, page };
}

/** Fills in and sends a complete application (business with the terms, shop, bank payout, 4 papers). */
async function applyAsSeller(browser: Browser, shop: string) {
  const phone = `+917${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`;
  const { ctx, page } = await newShopkeeper(browser, phone);
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  const pan = `${Array.from({ length: 5 }, () => letters[Math.floor(Math.random() * 26)]).join("")}${1000 + Math.floor(Math.random() * 9000)}K`;
  const localities = await rpc<{ id: string; serviceable: boolean }[]>(
    page,
    "location/localities",
    {},
  );
  const locality = localities.find((l) => l.serviceable);
  if (!locality) throw new Error("no serviceable locality");
  await rpc(page, "onboarding/saveBusiness", {
    legalName: `${shop} Traders`,
    displayName: shop,
    businessType: "proprietorship",
    pan,
    panHolderName: `${shop} Traders`,
    acceptTerms: true,
    channel: "web",
  });
  await rpc(page, "onboarding/saveShop", {
    name: shop,
    ownerName: "Lalthanmawia Hmar",
    phone,
    contactEmail: "e2e-shop@example.com",
    line1: "Shop 7, Tedim Road",
    localityId: locality.id,
    deliveryRadiusM: 5000,
    prepMinutes: 15,
  });
  await rpc(page, "onboarding/savePayout", {
    method: "bank",
    holderName: `${shop} Traders`,
    accountNumber: "123456789012",
    ifsc: "SBIN0001234",
  });
  await page.evaluate(async (api) => {
    const docs: [string, number, number, string][] = [
      ["pan", 1200, 760, "#5b6b8c"],
      ["shop_photo", 1600, 900, "#2f6f4f"],
      ["owner_photo", 600, 800, "#8c5b3b"],
      ["address_proof", 900, 1300, "#555555"],
    ];
    for (const [docType, w, h, colour] of docs) {
      const c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      const g = c.getContext("2d")!;
      g.fillStyle = colour;
      g.fillRect(0, 0, w, h);
      g.fillStyle = "#ffffff";
      g.font = "bold 64px sans-serif";
      g.fillText("E2E", 40, h / 2);
      const blob = await new Promise<Blob>((ok) => c.toBlob((b) => ok(b!), "image/png"));
      const body = new FormData();
      body.set("docType", docType);
      body.set("file", new File([blob], `${docType}.png`, { type: "image/png" }));
      const r = await fetch(`${api}/upload/kyc`, { method: "POST", credentials: "include", body });
      if (!r.ok) throw new Error(`upload ${docType}: ${r.status} ${await r.text()}`);
    }
  }, API);
  await rpc(page, "onboarding/submit", {});
  const state = await rpc<{ status: string }>(page, "onboarding/state", {});
  expect(state.status).toBe("kyc_pending");
  await ctx.close();
  return { phone };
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

/** The application's id, from the queue (newest of that name). */
async function applicationId(page: Page, shop: string) {
  const q = await rpc<{ items: { id: string; storeName: string }[] }>(
    page,
    "admin/sellerAdmin/queue",
    {
      status: "kyc_pending",
      q: shop,
    },
  );
  const hit = q.items.find((i) => i.storeName === shop);
  if (!hit) throw new Error(`${shop} isn't in the queue`);
  return hit.id;
}

/**
 * Presses a button until `done` shows. The dev API restarts whenever someone changes its code, and a request
 * that lands in that gap fails as "offline" (the UI keeps the form so staff can press again, as here).
 */
async function pressUntil(button: Locator, done: Locator, tries = 3) {
  for (let i = 0; i < tries; i++) {
    await button.click();
    try {
      await expect(done).toBeVisible({ timeout: 10_000 });
      return;
    } catch (e) {
      if (i === tries - 1) throw e;
    }
  }
}

async function tickAllChecks(page: Page) {
  const checks = page
    .getByRole("group", { name: "Before you approve, check each of these" })
    .getByRole("checkbox");
  await expect(checks).toHaveCount(5);
  const approve = page.getByRole("button", { name: "Approve shop" });
  for (let i = 0; i < 5; i++) {
    await expect(approve).toBeDisabled();
    await checks.nth(i).check();
  }
  await expect(approve).toBeEnabled();
  return approve;
}

test.beforeEach(({}, info) => {
  test.skip(!ADMIN_EMAIL || !ADMIN_PASSWORD, "set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD to run");
  test.skip(
    info.project.name !== "desktop",
    "one run is enough: it creates seller applications each time",
  );
});

test("approves a seller from the queue on a desktop", async ({ browser }) => {
  const shop = `E2E Bamboo Crafts ${Date.now().toString(36)}`;
  await applyAsSeller(browser, shop);

  const { ctx, page } = await adminPage(browser);
  await page.goto(`${ADMIN}/sellers/approvals`);
  const id = await applicationId(page, shop);

  // The list shows it with its waiting time and automatic checks; opening it puts its id in the URL.
  const row = page
    .getByRole("list", { name: "Applications" })
    .getByRole("link", { name: new RegExp(shop) });
  await expect(row).toBeVisible();
  await expect(row).toContainText(/of 5 checks passed/);
  await row.click();
  await expect(page).toHaveURL(new RegExp(`[?&]id=${id}`));
  const pane = page.getByRole("region", { name: "Application" });
  await expect(pane.getByRole("heading", { level: 2, name: shop })).toBeVisible();

  // Papers, bank state and the map link are there.
  await expect(pane.getByText("PAN card", { exact: true })).toBeVisible();
  await expect(pane.getByText("Shop photo", { exact: true })).toBeVisible();
  await expect(
    pane.getByText("Automatic bank check isn't set up yet — check a cancelled cheque or passbook."),
  ).toBeVisible();
  await expect(pane.getByRole("link", { name: /Open the map/ })).toHaveAttribute(
    "target",
    "_blank",
  );

  // Approve stays off, and says why, until all 5 checks are ticked.
  await expect(pane.getByText(/Approve is off: tick 5 more checks first/)).toBeVisible();
  const approve = await tickAllChecks(page);
  await pressUntil(approve, page.getByText(`${shop} is approved and live`));
  await expect(
    page.getByRole("list", { name: "Applications" }).getByRole("link", { name: new RegExp(shop) }),
  ).toHaveCount(0);

  const seller = await rpc<{ status: string }>(page, "admin/seller", { id });
  expect(seller.status).toBe("active");

  // The seller page shows the live shop with its actions.
  await page.goto(`${ADMIN}/sellers/${id}`);
  await expect(page.getByRole("heading", { level: 1, name: shop })).toBeVisible();
  await expect(page.getByRole("link", { name: "View as seller" })).toBeVisible();
  await ctx.close();
});

test("approves a seller from a 360 px phone", async ({ browser }) => {
  const shop = `E2E Spice House ${Date.now().toString(36)}`;
  await applyAsSeller(browser, shop);

  const { ctx, page } = await adminPage(browser, { width: 360, height: 780 });
  await page.goto(`${ADMIN}/sellers/approvals`);
  const id = await applicationId(page, shop);

  // Phones: the list fills the screen; tapping opens the pane full-screen with a way back.
  const list = page.getByRole("list", { name: "Applications" });
  await expect(list).toBeVisible();
  await list.getByRole("link", { name: new RegExp(shop) }).click();
  await expect(page).toHaveURL(new RegExp(`[?&]id=${id}`));
  await expect(list).toBeHidden();
  await expect(page.getByRole("button", { name: "All applications" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);

  const approve = await tickAllChecks(page);
  await pressUntil(approve, page.getByText(`${shop} is approved and live`));
  const seller = await rpc<{ status: string }>(page, "admin/seller", { id });
  expect(seller.status).toBe("active");
  await ctx.close();
});

test("requests changes with a templated reason", async ({ browser }) => {
  const shop = `E2E Fresh Mart ${Date.now().toString(36)}`;
  await applyAsSeller(browser, shop);

  const { ctx, page } = await adminPage(browser);
  await page.goto(`${ADMIN}/sellers/approvals`);
  const id = await applicationId(page, shop);
  await page.goto(`${ADMIN}/sellers/approvals?id=${id}`);
  const pane = page.getByRole("region", { name: "Application" });
  await expect(pane.getByRole("heading", { level: 2, name: shop })).toBeVisible();

  await pane.getByRole("button", { name: "Request changes" }).click();
  const dialog = page.getByRole("dialog", { name: `Ask ${shop} to fix something` });
  await expect(dialog).toBeVisible();

  // Nothing picked: it says what's missing instead of sending an empty message.
  await dialog.getByRole("button", { name: "Send to the seller" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Tick at least one reason");

  // A templated reason shows the exact words the seller will read.
  const text =
    "Your PAN card photo is unclear. Upload a sharp photo where every letter can be read.";
  await dialog.getByRole("checkbox", { name: "PAN card photo is unclear" }).check();
  await expect(dialog.getByText(text)).toBeVisible();
  await pressUntil(
    dialog.getByRole("button", { name: "Send to the seller" }),
    page.getByText(`Sent back to ${shop} to correct`),
  );
  await expect(dialog).toBeHidden();

  const review = await rpc<{
    status: string;
    reviewNote: string | null;
    documents: { docType: string; status: string }[];
  }>(page, "admin/sellerAdmin/review", { id });
  expect(review.status).toBe("needs_changes");
  expect(review.reviewNote).toBe(text);
  expect(review.documents.find((d) => d.docType === "pan")?.status).toBe("rejected");

  // It now waits under "Corrections needed".
  await page.goto(`${ADMIN}/sellers/approvals?status=needs_changes`);
  await expect(
    page.getByRole("list", { name: "Applications" }).getByRole("link", { name: new RegExp(shop) }),
  ).toBeVisible();
  await ctx.close();
});
