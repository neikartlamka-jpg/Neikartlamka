import { expect, test, type Page } from "@playwright/test";
import { ADMIN, ADMIN_EMAIL, ADMIN_PASSWORD, SHOP, adminSignIn } from "./helpers";

/**
 * Website management (phase2plan.md 4.10). (1) The homepage manager: a change goes into a draft, is published
 * and shows on the customer site; then the approved layout is put back. (2) A policy page is edited, published
 * as a new version and shows on the site.
 */

/** Homepage block keys → the id of their section on the customer home page (apps/web/src/app/page.tsx). */
const SECTION_ID: Record<string, string> = {
  categories: "cats",
  recommended: "sec-popular",
  made_in_lamka: "sec-local",
  shops_near: "shops",
  new_arrivals: "latest",
  banners: "home-banners",
};

/** Whether the section with id `a` comes before the one with id `b` on the customer home page. */
async function before(page: Page, a: string, b: string) {
  return page.evaluate(
    ([x, y]) => {
      const ex = document.getElementById(x!);
      const ey = document.getElementById(y!);
      if (!ex || !ey) return null;
      return Boolean(ex.compareDocumentPosition(ey) & Node.DOCUMENT_POSITION_FOLLOWING);
    },
    [a, b],
  );
}

async function publishHomepage(page: Page) {
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Publish the new home page?" });
  await dialog.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(page.getByText("Home page published").first()).toBeVisible();
  await expect(dialog).toBeHidden();
}

test("the homepage manager publishes a new order to the site and resets to the approved layout", async ({
  page,
}, info) => {
  test.skip(!ADMIN_EMAIL || !ADMIN_PASSWORD, "set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD to run");
  test.skip(info.project.name !== "desktop", "admin is a desktop tool; one run is enough");
  test.setTimeout(150_000);
  await adminSignIn(page);

  await page.goto(`${ADMIN}/website/homepage`);
  await expect(page.getByRole("heading", { level: 1, name: "Homepage manager" })).toBeVisible();

  // Start from what the site shows: drop any draft left from an earlier run.
  const discard = page.getByRole("button", { name: "Discard draft" });
  if (await discard.isVisible()) {
    await discard.click();
    await page
      .getByRole("dialog", { name: "Discard the draft?" })
      .getByRole("button", { name: "Discard draft" })
      .click();
    await expect(page.getByText("Draft discarded").first()).toBeVisible();
  }

  // The block just above "Shops near you": after the move, Shops comes before it on the site.
  const blocks = page.locator("#hp-blocks [data-reorder-key]");
  const keys = await blocks.evaluateAll((els) =>
    els.map((e) => e.getAttribute("data-reorder-key")!),
  );
  const i = keys.indexOf("shops_near");
  expect(i, "Shops near you is on the home page list").toBeGreaterThan(0);
  const above = keys[i - 1]!;

  // 1. Move it up one: a draft only, so the site doesn't change.
  await page.getByRole("button", { name: "Move Shops near you up" }).click();
  await expect(page.getByText("Shops near you moved to position", { exact: false })).toBeAttached();
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(
    page.getByText("Draft saved. The site changes when you publish.").first(),
  ).toBeVisible();
  await expect(page.getByText("Unpublished changes").first()).toBeVisible();

  // 2. Publish, then the customer home page shows Shops near you above its old neighbour.
  await publishHomepage(page);
  const site = await page.context().newPage();
  const aboveId = SECTION_ID[above];
  if (aboveId) {
    await expect
      .poll(
        async () => {
          await site.goto(`${SHOP}/`);
          return before(site, "shops", aboveId);
        },
        { timeout: 30_000, message: `#shops should come before #${aboveId}` },
      )
      .toBe(true);
  } else {
    test.info().annotations.push({ type: "note", description: `no section id known for ${above}` });
  }

  // 3. Put back the approved layout and publish it, so the site is left as approved.
  await page.getByRole("button", { name: "Reset to the approved layout" }).click();
  await page
    .getByRole("dialog", { name: "Reset to the approved layout?" })
    .getByRole("button", { name: "Reset to the approved layout" })
    .click();
  await expect(page.getByText("Approved layout put back as a draft").first()).toBeVisible();
  await publishHomepage(page);
  if (aboveId) {
    await expect
      .poll(
        async () => {
          await site.goto(`${SHOP}/`);
          return before(site, aboveId, "shops");
        },
        { timeout: 30_000 },
      )
      .toBe(true);
  }
});

/**
 * Pages & policies (phase2plan.md 4.10): edit the "ranking" page, save a draft (the site doesn't change),
 * publish it with a change note, see the new version in the history and the new text on the customer site.
 * Then publish the original text again, so the site is left as it was.
 */
test("a policy page is edited as a draft, published as a new version and shows on the site", async ({
  page,
}, info) => {
  test.skip(!ADMIN_EMAIL || !ADMIN_PASSWORD, "set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD to run");
  test.skip(info.project.name !== "desktop", "admin is a desktop tool; one run is enough");
  test.setTimeout(120_000);
  await adminSignIn(page);

  await page.goto(`${ADMIN}/website/pages`);
  await expect(page.getByRole("heading", { level: 1, name: "Pages & policies" })).toBeVisible();
  await page.locator("tbody tr", { hasText: "/legal/ranking" }).first().click();
  await expect(page).toHaveURL(/\/website\/pages\/[0-9a-f-]{36}$/);

  const body = page.getByRole("textbox", { name: "Page text" });
  const original = await body.inputValue();
  const stamp = `Checked by the end-to-end test ${Date.now()}.`;

  // 1. Save a draft: the site still shows the published text.
  await body.fill(`${original.trimEnd()}\n\n${stamp}`);
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByText("Draft saved. The site hasn't changed yet.").first()).toBeVisible();
  const site = await page.context().newPage();
  await site.goto(`${SHOP}/legal/ranking`);
  await expect(site.getByText(stamp)).toHaveCount(0);

  // 2. Publish with a change note.
  const publish = async (note: string) => {
    await page.getByRole("button", { name: "Publish", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByRole("textbox", { name: "What changed" }).fill(note);
    await dialog.getByRole("button", { name: /^Publish version \d+$/ }).click();
    await expect(page.getByText(/^Version \d+ published$/).first()).toBeVisible();
    await expect(dialog).toBeHidden();
  };
  const note = `End-to-end check ${stamp.match(/\d+/)![0]}`;
  await publish(note);

  // 3. The new version is in the history with its note…
  const versions = page.locator("#page-versions");
  await expect(versions.getByText(`“${note}”`)).toBeVisible();
  await expect(versions.getByText("Live now")).toBeVisible();

  // …and the text is on the customer site.
  await expect
    .poll(
      async () => {
        await site.goto(`${SHOP}/legal/ranking`);
        return site.getByText(stamp).count();
      },
      { timeout: 30_000 },
    )
    .toBeGreaterThan(0);

  // 4. Put the original text back as the next version.
  await body.fill(original);
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByText("Draft saved. The site hasn't changed yet.").first()).toBeVisible();
  await publish("Removed the end-to-end test line");
  await expect
    .poll(
      async () => {
        await site.goto(`${SHOP}/legal/ranking`);
        return site.getByText(stamp).count();
      },
      { timeout: 30_000 },
    )
    .toBe(0);
});
