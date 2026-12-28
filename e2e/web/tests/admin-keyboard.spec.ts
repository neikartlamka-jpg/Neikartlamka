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
 * Keyboard-only admin (phase2plan.md 1, exit criteria: "Keyboard-only use works for the main tasks — approve seller,
 * find and refund an order, change commission"). After sign-in every step is a key press: no clicks, no fills. Locators
 * are only used to check where focus is and what is on screen. Along the way it checks the skip link, a visible focus
 * ring on what has focus, focus moving to the new page after a route change, dialogs keeping focus inside while open,
 * and Esc closing a dialog and giving focus back to the button that opened it.
 * Needs E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD (and the TOTP secret in .env).
 */

test.describe.configure({ mode: "serial" });
test.setTimeout(240_000);

type State = Awaited<ReturnType<BrowserContext["storageState"]>>;
let adminState: State | null = null;

test.beforeEach(({}, info) => {
  test.skip(!ADMIN_EMAIL || !ADMIN_PASSWORD, "set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD to run");
  test.skip(info.project.name !== "desktop", "keyboard use is checked on a desktop");
});

/* Keyboard helpers ------------------------------------------------------------------------------------------- */

const isFocused = (l: Locator) => l.evaluate((el) => el === document.activeElement);

/** Presses Tab (or Shift+Tab) until `target` has focus. Fails if it can't be reached by Tab. */
async function tabTo(page: Page, target: Locator, { max = 120, back = false } = {}) {
  await expect(target).toBeVisible();
  for (let i = 0; i <= max; i++) {
    if (await isFocused(target)) return;
    await page.keyboard.press(back ? "Shift+Tab" : "Tab");
  }
  throw new Error(`Couldn't reach ${target} with ${back ? "Shift+Tab" : "Tab"} in ${max} presses`);
}

/** What has focus shows a focus ring (an outline or a box-shadow ring; for a radio or box, possibly on its label). */
async function expectFocusRing(page: Page) {
  const ring = await page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (!el || el === document.body) return "nothing has focus";
    const shows = (e: Element) => {
      const s = getComputedStyle(e);
      const outline = s.outlineStyle !== "none" && parseFloat(s.outlineWidth) > 0;
      return outline || (s.boxShadow !== "none" && s.boxShadow !== "");
    };
    const label = el.closest("label");
    // Table rows draw their ring on their cells.
    const cell = el.tagName === "TR" ? el.querySelector("td") : null;
    if (shows(el) || (label && shows(label)) || (cell && shows(cell))) return "ok";
    return `${el.tagName} "${(el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 60)}" has no focus ring`;
  });
  expect(ring).toBe("ok");
}

/** While a modal dialog is open, Tab and Shift+Tab never take focus out of it. */
async function expectFocusTrapped(page: Page, dialog: Locator, presses = 25) {
  const inside = () => dialog.evaluate((d) => d.contains(document.activeElement));
  expect(await inside(), "focus moves into the dialog when it opens").toBe(true);
  for (let i = 0; i < presses; i++) {
    await page.keyboard.press("Tab");
    expect(await inside(), `Tab ${i + 1} stayed in the dialog`).toBe(true);
  }
  for (let i = 0; i < presses; i++) {
    await page.keyboard.press("Shift+Tab");
    expect(await inside(), `Shift+Tab ${i + 1} stayed in the dialog`).toBe(true);
  }
}

/** Esc closes the dialog and focus goes back to the button that opened it. */
async function expectEscReturnsFocus(page: Page, dialog: Locator, trigger: Locator) {
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect
    .poll(() => isFocused(trigger), { message: "focus is back on the opener" })
    .toBe(true);
}

/** After a route change focus is on the new page's main content (its heading or <main>), not lost on <body>. */
async function expectFocusOnNewPage(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(() => {
        const el = document.activeElement;
        return Boolean(el && el !== document.body && document.getElementById("main")?.contains(el));
      }),
    )
    .toBe(true);
}

/** ⌘K / Ctrl K, type, move with the arrows to the option matching `option`, Enter. */
async function paletteGo(page: Page, text: string, option: RegExp) {
  await page.keyboard.press("ControlOrMeta+k");
  const palette = page.getByRole("dialog", { name: "Command palette" });
  await expect(palette).toBeVisible();
  const box = palette.getByRole("combobox");
  await expect(box).toBeFocused();
  await page.keyboard.type(text);
  const want = palette.getByRole("option", { name: option }).first();
  await expect(want).toBeVisible();
  for (let i = 0; i < 30 && (await want.getAttribute("aria-selected")) !== "true"; i++) {
    await page.keyboard.press("ArrowDown");
  }
  await expect(want).toHaveAttribute("aria-selected", "true");
  // The box keeps focus (its caret shows it) and the chosen option is highlighted: that is the focus indicator here.
  const highlight = await want.evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(highlight).not.toMatch(/^(transparent|rgba\(0, 0, 0, 0\))$/);
  // The highlighted option is what the combobox points at.
  const activeId = await box.getAttribute("aria-activedescendant");
  expect(activeId).toBe(await want.getAttribute("id"));
  await page.keyboard.press("Enter");
  await expect(palette).toBeHidden();
}

/* Data set-up (through the API, as other specs do) ---------------------------------------------------------- */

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

/** A new shopkeeper signs up on the seller website and sends a complete application (as admin-seller-approvals). */
async function applyAsSeller(browser: Browser, shop: string) {
  const phone = `+917${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`;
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
      const blob = await new Promise<Blob>((ok) => c.toBlob((b) => ok(b!), "image/png"));
      const body = new FormData();
      body.set("docType", docType);
      body.set("file", new File([blob], `${docType}.png`, { type: "image/png" }));
      const r = await fetch(`${api}/upload/kyc`, { method: "POST", credentials: "include", body });
      if (!r.ok) throw new Error(`upload ${docType}: ${r.status} ${await r.text()}`);
    }
  }, API);
  await rpc(page, "onboarding/submit", {});
  await ctx.close();
}

/** A signed-in admin page on a desktop (signs in once per run; the session is reused by the next tests). */
async function adminPage(browser: Browser) {
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    ...(adminState ? { storageState: adminState } : {}),
  });
  const page = await ctx.newPage();
  if (!adminState) {
    await adminSignIn(page);
    adminState = await ctx.storageState();
  }
  return { ctx, page };
}

/* Tests ------------------------------------------------------------------------------------------------------ */

test("approve a seller with the keyboard only", async ({ browser }) => {
  const shop = `E2E Keyboard Looms ${Date.now().toString(36)}`;
  await applyAsSeller(browser, shop);
  const { ctx, page } = await adminPage(browser);
  await page.goto(ADMIN);
  const queue = await rpc<{ items: { id: string; storeName: string }[] }>(
    page,
    "admin/sellerAdmin/queue",
    {
      status: "kyc_pending",
      q: shop,
    },
  );
  const id = queue.items.find((i) => i.storeName === shop)?.id;
  expect(id, `${shop} is in the queue`).toBeTruthy();

  // First Tab: the skip link. Enter puts focus on the main content.
  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "Skip to content" });
  await expect(skip).toBeFocused();
  await expect(skip).toBeInViewport();
  await expectFocusRing(page);
  await page.keyboard.press("Enter");
  await expect(page.locator("main#main")).toBeFocused();

  // ⌘K → "Approval queue" (the sellers one).
  await paletteGo(page, "approval queue", /^Approval queue.*Sellers/);
  await expect(page).toHaveURL(/\/sellers\/approvals/);
  await expectFocusOnNewPage(page);

  // Tab to the new application in the list, Enter opens it in the pane.
  const row = page
    .getByRole("list", { name: "Applications" })
    .getByRole("link", { name: new RegExp(shop) });
  await tabTo(page, row);
  await expectFocusRing(page);
  await page.keyboard.press("Enter");
  const pane = page.getByRole("region", { name: "Application" });
  await expect(pane.getByRole("heading", { level: 2, name: shop })).toBeVisible();

  // "Request changes" opens a dialog that keeps focus; Esc closes it and focus goes back to the button.
  const requestChanges = pane.getByRole("button", { name: "Request changes" });
  await tabTo(page, requestChanges);
  await expectFocusRing(page);
  await page.keyboard.press("Enter");
  const ask = page.getByRole("dialog", { name: `Ask ${shop} to fix something` });
  await expect(ask).toBeVisible();
  await expectFocusTrapped(page, ask);
  await expectEscReturnsFocus(page, ask, requestChanges);

  // Tick the five checks with Space, then Approve with Enter.
  const checks = pane
    .getByRole("group", { name: "Before you approve, check each of these" })
    .getByRole("checkbox");
  await expect(checks).toHaveCount(5);
  for (let i = 0; i < 5; i++) {
    await tabTo(page, checks.nth(i), { back: true });
    await expectFocusRing(page);
    await page.keyboard.press("Space");
    await expect(checks.nth(i)).toBeChecked();
  }
  const approve = pane.getByRole("button", { name: "Approve shop" });
  await expect(approve).toBeEnabled();
  await tabTo(page, approve);
  await expectFocusRing(page);
  await page.keyboard.press("Enter");
  await expect(page.getByText(`${shop} is approved and live`)).toBeVisible({ timeout: 20_000 });

  expect((await rpc<{ status: string }>(page, "admin/seller", { id })).status).toBe("active");
  await ctx.close();
});

test("find an order and refund it with the keyboard only", async ({ browser }) => {
  const { ctx, page } = await adminPage(browser);
  await page.goto(ADMIN);

  // A paid online order with ₹10 left to refund, where ₹10 more stays within the owner's own limit.
  const AMOUNT = 10;
  type Detail = {
    id: string;
    orderNo: string;
    sellerOrders: { id: string; subOrderNo: string; canRefund: boolean }[];
  };
  let target: { orderNo: string; subOrderNo: string } | null = null;
  const list = await rpc<{ items: { id: string }[] }>(page, "admin/orders", {
    payment: "online",
    pageSize: 100,
  });
  for (const o of list.items) {
    const d = await rpc<Detail>(page, "admin/order", { id: o.id });
    for (const so of d.sellerOrders.filter((s) => s.canRefund)) {
      const opts = await rpc<{
        refundablePaise: number;
        blocked: string | null;
        staffRefundedPaise: number;
        selfLimitPaise: number;
      }>(page, "admin/orderActions/refundOptions", { sellerOrderId: so.id });
      if (
        !opts.blocked &&
        opts.refundablePaise >= AMOUNT * 100 &&
        opts.staffRefundedPaise + AMOUNT * 100 <= opts.selfLimitPaise
      ) {
        target = {
          orderNo: d.orderNo,
          subOrderNo: so.subOrderNo,
        };
        break;
      }
    }
    // With more than one shop in the order, the part picker is used too (type-ahead on its select).
    if (target) break;
  }
  test.skip(!target, "no paid online order with ₹10 left to refund in this database");

  // The orders list: Tab to its search, type the number, Enter; J moves to the first row, Enter opens it.
  await paletteGo(page, "all orders", /^All orders/);
  await expect(page).toHaveURL(/\/orders$/);
  await expectFocusOnNewPage(page);
  const search = page.getByRole("searchbox", { name: /Order number/ });
  await tabTo(page, search);
  await expectFocusRing(page);
  await page.keyboard.type(target!.orderNo);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`q=${target!.orderNo}`));
  const firstRow = page.locator("tbody tr[data-row]").first();
  await expect(firstRow).toContainText(target!.orderNo);
  // J/K work when not typing in a field: Tab out of the search box first.
  await page.keyboard.press("Tab");
  await page.keyboard.press("j");
  await expect(firstRow).toBeFocused();
  await expectFocusRing(page);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: target!.orderNo })).toBeVisible();
  await expectFocusOnNewPage(page);

  // And from anywhere: ⌘K, type the order number, arrow to the order, Enter.
  await paletteGo(page, target!.orderNo, new RegExp(target!.orderNo));
  await expect(page.getByRole("heading", { level: 1, name: target!.orderNo })).toBeVisible();
  await expectFocusOnNewPage(page);

  // Refund → the dialog keeps focus; Esc gives it back to the button.
  const refund = page.getByRole("button", { name: "Refund", exact: true }).first();
  await tabTo(page, refund);
  await expectFocusRing(page);
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Refund the customer" });
  await expect(dialog).toBeVisible();
  const how = dialog.getByRole("group", { name: /How/ }).or(dialog.locator("fieldset").first());
  await expect(how.getByRole("radio").first()).toBeVisible(); // options loaded
  await expectFocusTrapped(page, dialog);
  await expectEscReturnsFocus(page, dialog, refund);

  // Again, for real: pick the shop's part, "An amount", ₹10, a reason, send.
  await page.keyboard.press("Enter");
  await expect(dialog).toBeVisible();
  const part = dialog.getByLabel("Shop's part");
  if (await part.isVisible()) {
    await tabTo(page, part);
    // Type-ahead picks the option starting with the part number (no pop-up needed).
    await page.keyboard.type(target!.subOrderNo);
    await expect(part.locator("option:checked")).toHaveText(new RegExp(target!.subOrderNo));
  }
  const amountRadio = dialog.getByRole("radio", { name: "An amount" });
  await expect(amountRadio).toBeVisible();
  // Tab lands on the chosen option of the radio group; arrows move within it.
  await tabTo(page, dialog.getByRole("radio", { checked: true }).first());
  await expectFocusRing(page);
  for (let i = 0; i < 3 && !(await amountRadio.isChecked()); i++)
    await page.keyboard.press("ArrowDown");
  await expect(amountRadio).toBeChecked();
  const amount = dialog.getByRole("textbox", { name: "Amount" });
  await tabTo(page, amount);
  await expectFocusRing(page);
  await page.keyboard.type(String(AMOUNT));
  const reason = dialog.getByLabel("Reason");
  await tabTo(page, reason);
  await page.keyboard.type("E2E keyboard: item damaged in transit");
  const send = dialog.getByRole("button", { name: new RegExp(`^(Refund|Record) .*₹${AMOUNT}`) });
  await tabTo(page, send);
  await expectFocusRing(page);
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden({ timeout: 20_000 });
  await expect(
    page.getByText(new RegExp(`Refund of ₹${AMOUNT}|₹${AMOUNT}.*(sent|recorded)`)).first(),
  ).toBeVisible();
  await ctx.close();
});

test("change the commission with the keyboard only", async ({ browser }) => {
  const { ctx, page } = await adminPage(browser);
  await page.goto(ADMIN);

  // ⌘K → Commission.
  await paletteGo(page, "commission", /^Commission(?! earned)/);
  await expect(page).toHaveURL(/\/commission$/);
  await expect(page.getByRole("heading", { level: 1, name: "Commission" })).toBeVisible();
  await expectFocusOnNewPage(page);

  // Change the platform default ("Every sale").
  const change = page.getByRole("button", { name: "Change the rule for Every sale" }).first();
  test.skip(
    !(await change.isVisible()),
    "the platform default already has a change waiting for approval",
  );
  await tabTo(page, change);
  await expectFocusRing(page);
  await page.keyboard.press("Enter");
  const form = page.getByRole("dialog", { name: "Change a commission rule" });
  await expect(form).toBeVisible();
  await expectFocusTrapped(page, form);
  await expectEscReturnsFocus(page, form, change);

  await page.keyboard.press("Enter");
  await expect(form).toBeVisible();
  const percent = form.getByLabel("Percentage of the sale");
  await tabTo(page, percent);
  await expectFocusRing(page);
  const current = await percent.inputValue();
  const next = current === "7.25" ? "7.5" : "7.25";
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type(next);
  await expect(form.getByText(/On a ₹1,000 sale|₹1,000/).first()).toBeVisible();
  await tabTo(page, form.getByLabel("Why this change"));
  await page.keyboard.type("E2E keyboard: festive season rate");
  const submit = form.getByRole("button", { name: "Send for approval" });
  await tabTo(page, submit);
  await expectFocusRing(page);
  await page.keyboard.press("Enter");
  await expect(form).toBeHidden({ timeout: 20_000 });
  await expect(page.getByText("Sent for approval. Another admin must approve it.")).toBeVisible();

  // It waits for a second admin; withdraw it again (also by keyboard) so the next run starts clean.
  const withdraw = page.getByRole("button", { name: /^Withdraw · Every sale/ }).first();
  await tabTo(page, withdraw, { back: true, max: 200 });
  await expectFocusRing(page);
  await page.keyboard.press("Enter");
  const confirm = page.getByRole("dialog", { name: "Withdraw this request?" });
  await expect(confirm).toBeVisible();
  await expectFocusTrapped(page, confirm, 8);
  await tabTo(page, confirm.getByRole("button", { name: "Withdraw", exact: true }));
  await expectFocusRing(page);
  await page.keyboard.press("Enter");
  await expect(page.getByText("Request withdrawn")).toBeVisible();
  await ctx.close();
});
