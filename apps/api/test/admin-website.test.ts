import { randomInt, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  DEFAULT_HOME_LAYOUT_KINDS,
  type AdminAdRow,
  type AdminBannerRow,
  type AdminCollectionRow,
  type AdminHelpArticle,
  type AdminHomeSection,
  type AdminHomepage,
  type AdminPageDetail,
  type AdminPageRow,
  type BannerInput,
  type HelpArticleInput,
  type HomeBanner,
  type HomeLayoutBlock,
  type HomeSectionDraft,
  type ProductCard,
} from "@toumun/contracts";
import { db } from "../src/db";
import { acceptVersions, acceptVersionString } from "../src/lib/legal-versions";
import { cleanMarkdown, excerptOf } from "../src/lib/markdown-clean";
import { resetHomeLayoutForTests, signPreview } from "../src/modules/catalog/home-layout";
import { expectBooksAndStockConsistent, expectError, newCustomer, newPhone, ok, q, rpc, shop, signIn, type Shop } from "./helpers";

/**
 * Admin Website (phase2plan.md 4.10): home banners, the homepage manager (draft → preview → publish), collections,
 * policy pages with every published version kept, and help articles — and what the customer site shows from them.
 */

const OWNER_PHONE = "+919800000300"; // admin,superadmin
const PREFIX = "Web test";
const NEW_LAMKA = { lng: 93.6911, lat: 24.3378 };

async function staff(role: string) {
  const phone = newPhone();
  const token = await signIn(phone);
  const [u] = await q<{ id: string }>(`update users set role = $1, name = $2 where phone_number = $3 returning id`, [role, `Test ${role}`, phone]);
  return { token, id: u!.id };
}

const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const ahead = (ms: number) => new Date(Date.now() + ms).toISOString();
const DAY = 86_400_000;
const rand = () => randomInt(100_000, 999_999);

const lastAudit = async (action: string, entityId: string) =>
  (
    await q<{ actor_id: string; before: unknown; after: unknown; reason: string | null }>(
      `select actor_id, before, after, reason from audit_logs where action = $1 and entity_id = $2 order by seq desc limit 1`,
      [action, entityId],
    )
  )[0];

type Home = { layout: HomeLayoutBlock[]; banners: HomeBanner[]; sections: { key: string; title: string; products: ProductCard[] }[] };
type Point = { lng: number; lat: number; pincode?: string; locality?: string };
const home = (input: { point?: Point; preview?: string } = {}) => ok<Home>("catalog.home", input);
const layoutKeys = async (input: { point?: Point; preview?: string } = {}) => (await home(input)).layout.map((b) => b.key);

let owner: string;
let ownerId: string;
let catalog: Awaited<ReturnType<typeof staff>>;
let admin: Awaited<ReturnType<typeof staff>>;
let support: Awaited<ReturnType<typeof staff>>;
let finance: Awaited<ReturnType<typeof staff>>;
let grocer: Shop;

beforeAll(async () => {
  resetHomeLayoutForTests();
  owner = await signIn(OWNER_PHONE);
  ownerId = (await ok<{ id: string }>("account.me", {}, owner)).id;
  [catalog, admin, support, finance] = [await staff("catalog"), await staff("admin"), await staff("support"), await staff("finance")];
  grocer = await shop(101);
});

afterAll(async () => {
  // Leave the home page as the approved default for the files after this one.
  await ok("admin.homepageResetDraft", {}, owner);
  await ok("admin.homepagePublish", { note: "Test clean-up" }, owner);
  await q(`update ad_placements set status = 'cancelled' where status in ('scheduled', 'active', 'paused')`);
  await q(`update banners set archived_at = now() where title like $1`, [`${PREFIX}%`]);
  await expectBooksAndStockConsistent();
});

// Roles -------------------------------------------------------------------------------------------------------------

describe("who may manage the website", () => {
  it("the catalogue manager, admins and the owner may; support and finance may not; guests must sign in", async () => {
    const reads: [string, unknown][] = [
      ["admin.banners", {}],
      ["admin.homepage", {}],
      ["admin.collections", {}],
      ["admin.pages", {}],
      ["admin.helpArticles", {}],
    ];
    for (const [path, input] of reads) {
      for (const who of [catalog.token, admin.token, owner]) expect((await rpc(path, input, who)).status, path).toBe(200);
      expectError(await rpc(path, input, support.token), "FORBIDDEN");
      expectError(await rpc(path, input, finance.token), "FORBIDDEN");
      expectError(await rpc(path, input, null), "UNAUTHORIZED");
    }
    const [terms] = await q<{ id: string; version: number }>(`select id, version from cms_pages where slug = 'terms'`);
    for (const who of [support.token, finance.token]) {
      expectError(await rpc("admin.bannerSave", { banner: bannerIn() }, who), "FORBIDDEN");
      expectError(await rpc("admin.homepagePublish", {}, who), "FORBIDDEN");
      expectError(await rpc("admin.homepagePreviewLink", {}, who), "FORBIDDEN");
      expectError(await rpc("admin.pagePublish", { id: terms!.id, expectedVersion: terms!.version, changeNote: "Not allowed", requiresReaccept: false }, who), "FORBIDDEN");
      expectError(await rpc("admin.helpArticleSave", { article: helpIn() }, who), "FORBIDDEN");
    }
    expectError(await rpc("admin.homepagePreviewLink", {}, (await newCustomer()).token), "FORBIDDEN");
  });
});

// Banners -----------------------------------------------------------------------------------------------------------

function bannerIn(over: Partial<BannerInput> = {}): BannerInput {
  return {
    title: `${PREFIX} banner ${rand()}`,
    subtitle: null,
    href: "/c/local",
    imageKey: null,
    alt: "Handwoven shawls in a row",
    isSponsored: false,
    pincodes: [],
    localities: [],
    activeFrom: ago(60_000),
    activeTo: null,
    ...over,
  };
}
const saveBanner = (over: Partial<BannerInput> = {}, id?: string) =>
  ok<AdminBannerRow>("admin.bannerSave", { ...(id ? { id } : {}), banner: bannerIn(over) }, owner);
const homeTitles = async (point?: Point) => (await home(point ? { point } : {})).banners.map((b) => b.title);

describe("banners", () => {
  it("alt text is required and links must stay on the site or use https", async () => {
    const bad = async (over: Partial<BannerInput>) => expectError(await rpc("admin.bannerSave", { banner: bannerIn(over) }, owner), "BAD_REQUEST");
    await bad({ alt: "" });
    await bad({ alt: "pic" });
    await bad({ href: "javascript:alert(1)" });
    await bad({ href: "//evil.com" });
    await bad({ href: "http://example.com" });
    await bad({ href: "c/local" });
    await bad({ href: "/c/local and more" });
    await bad({ activeTo: ago(DAY) });
    await bad({ pincodes: ["12345"] });
    expect((await saveBanner({ href: "https://neikart.in/c/local" })).href).toBe("https://neikart.in/c/local");
  });

  it("the photo must be an uploaded banner photo (or none)", async () => {
    const key = () => `u/${randomUUID()}`;
    const bannerKey = key();
    const productKey = key();
    const notReady = key();
    await q(`insert into media (owner_type, storage_key, mime, width, height, status) values ('banner', $1, 'image/jpeg', 1800, 600, 'ready')`, [bannerKey]);
    await q(`insert into media (owner_type, storage_key, mime, width, height, status) values ('product', $1, 'image/jpeg', 1800, 600, 'ready')`, [productKey]);
    await q(`insert into media (owner_type, storage_key, mime, width, height, status) values ('banner', $1, 'image/jpeg', 1800, 600, 'uploading')`, [notReady]);
    expectError(await rpc("admin.bannerSave", { banner: bannerIn({ imageKey: productKey }) }, owner), "BAD_REQUEST");
    expectError(await rpc("admin.bannerSave", { banner: bannerIn({ imageKey: notReady }) }, owner), "BAD_REQUEST");
    expectError(await rpc("admin.bannerSave", { banner: bannerIn({ imageKey: key() }) }, owner), "BAD_REQUEST");
    expectError(await rpc("admin.bannerSave", { banner: bannerIn({ imageKey: "banners/../../etc" }) }, owner), "BAD_REQUEST");
    const b = await saveBanner({ title: `${PREFIX} with photo`, imageKey: bannerKey, alt: "Woven shawls in the sun" });
    expect(b.imageKey).toBe(bannerKey);
    const shown = (await home()).banners.find((x) => x.title === `${PREFIX} with photo`);
    expect(shown).toMatchObject({ image: { key: bannerKey, alt: "Woven shawls in the sun" }, isSponsored: false });
    expect(shown?.adId).toBeUndefined();
    // Editing other fields keeps the same photo without re-checking it.
    const edited = await saveBanner({ title: `${PREFIX} with photo 2`, imageKey: bannerKey }, b.id);
    expect(edited.imageKey).toBe(bannerKey);
    expect(await lastAudit("banner.update", b.id)).toMatchObject({ actor_id: ownerId });
    expect((await lastAudit("banner.create", b.id))!.after).toMatchObject({ title: `${PREFIX} with photo` });
  });

  it("scheduling: only banners inside their dates show", async () => {
    const live = await saveBanner({ title: `${PREFIX} live now` });
    const later = await saveBanner({ title: `${PREFIX} starts tomorrow`, activeFrom: ahead(DAY) });
    const over = await saveBanner({ title: `${PREFIX} ended`, activeFrom: ago(2 * DAY), activeTo: ago(DAY) });
    expect([live.state, later.state, over.state]).toEqual(["live", "scheduled", "ended"]);
    const titles = await homeTitles();
    expect(titles).toContain(`${PREFIX} live now`);
    expect(titles).not.toContain(`${PREFIX} starts tomorrow`);
    expect(titles).not.toContain(`${PREFIX} ended`);
    const list = await ok<{ items: AdminBannerRow[]; counts: Record<string, number> }>("admin.banners", { state: "scheduled" }, owner);
    expect(list.items.map((b) => b.id)).toContain(later.id);
    expect(list.counts.ended).toBeGreaterThanOrEqual(1);
  });

  it("targeting by pincode or locality: only customers there see it; unknown location hides it", async () => {
    await saveBanner({ title: `${PREFIX} pincode only`, pincodes: ["795128", "795128"] });
    const byLocality = await saveBanner({ title: `${PREFIX} Bungmual only`, localities: ["Bungmual"] });
    expect(byLocality).toMatchObject({ localities: ["Bungmual"], pincodes: [] });
    expect(await homeTitles()).not.toContain(`${PREFIX} pincode only`);
    expect(await homeTitles()).not.toContain(`${PREFIX} Bungmual only`);
    expect(await homeTitles({ ...NEW_LAMKA, pincode: "795128" })).toContain(`${PREFIX} pincode only`);
    expect(await homeTitles({ ...NEW_LAMKA, pincode: "795006" })).not.toContain(`${PREFIX} pincode only`);
    expect(await homeTitles({ ...NEW_LAMKA, locality: "bungmual" })).toContain(`${PREFIX} Bungmual only`);
    expect(await homeTitles({ ...NEW_LAMKA, locality: "Pearsonmun" })).not.toContain(`${PREFIX} Bungmual only`);
    // Untargeted banners show everywhere.
    expect(await homeTitles({ ...NEW_LAMKA, pincode: "795128" })).toContain(`${PREFIX} live now`);
    // Taking the targeting off shows it to everyone.
    await saveBanner({ title: `${PREFIX} Bungmual only`, localities: [] }, byLocality.id);
    expect(await homeTitles()).toContain(`${PREFIX} Bungmual only`);
  });

  it("can't be archived while a live advert uses it; archived banners don't show and can't be edited", async () => {
    const b = await saveBanner({ title: `${PREFIX} paid` });
    const ad = await ok<AdminAdRow>(
      "admin.adSave",
      {
        ad: { kind: "banner", title: "Paid banner", bannerId: b.id, productId: null, sellerId: null, brandId: null, startsAt: ago(60_000), endsAt: ahead(DAY), pricePaise: 100_000, notes: null },
      },
      owner,
    );
    expect((await ok<{ items: AdminBannerRow[] }>("admin.banners", {}, owner)).items.find((x) => x.id === b.id)?.hasLiveAd).toBe(true);
    expect((await home()).banners.find((x) => x.title === `${PREFIX} paid`)).toMatchObject({ isSponsored: true, adId: ad.id });
    expectError(await rpc("admin.bannerArchive", { id: b.id, archived: true }, owner), "CONFLICT");

    await ok("admin.adSetStatus", { id: ad.id, action: "cancel", reason: "Advertiser left" }, owner);
    const archived = await ok<AdminBannerRow>("admin.bannerArchive", { id: b.id, archived: true }, owner);
    expect(archived.state).toBe("archived");
    expect(await lastAudit("banner.archive", b.id)).toMatchObject({ actor_id: ownerId });
    expect(await homeTitles()).not.toContain(`${PREFIX} paid`);
    expectError(await rpc("admin.bannerSave", { id: b.id, banner: bannerIn({ title: `${PREFIX} paid` }) }, owner), "CONFLICT");
    expect((await ok<{ items: AdminBannerRow[] }>("admin.banners", {}, owner)).items.map((x) => x.id)).not.toContain(b.id);
    // An archived banner can't be advertised.
    expectError(
      await rpc(
        "admin.adSave",
        { ad: { kind: "banner", title: "Again", bannerId: b.id, productId: null, sellerId: null, brandId: null, startsAt: ago(1000), endsAt: ahead(DAY), pricePaise: 0, notes: null } },
        owner,
      ),
      "BAD_REQUEST",
    );
    await ok("admin.bannerArchive", { id: b.id, archived: false }, owner);
    expect(await homeTitles()).toContain(`${PREFIX} paid`);
  });

  it("reorder changes the order customers see; a stale list is refused", async () => {
    // The home page shows at most 8 banners: put this file's earlier ones away first.
    await q(`update banners set archived_at = now() where title like $1 and archived_at is null`, [`${PREFIX}%`]);
    const [a, b, c] = [await saveBanner({ title: `${PREFIX} order A` }), await saveBanner({ title: `${PREFIX} order B` }), await saveBanner({ title: `${PREFIX} order C` })];
    const ours = async () => (await homeTitles()).filter((t) => t.startsWith(`${PREFIX} order`));
    expect(await ours()).toEqual([`${PREFIX} order A`, `${PREFIX} order B`, `${PREFIX} order C`]);
    expect(await ok("admin.bannerReorder", { ids: [c.id, a.id, b.id] }, owner)).toEqual({ ok: true });
    expect(await ours()).toEqual([`${PREFIX} order C`, `${PREFIX} order A`, `${PREFIX} order B`]);
    expect((await lastAudit("banner.reorder", "home_top"))!.after).toEqual({ ids: [c.id, a.id, b.id] });
    await ok("admin.bannerArchive", { id: b.id, archived: true }, owner);
    expectError(await rpc("admin.bannerReorder", { ids: [b.id, a.id] }, owner), "CONFLICT");
    expectError(await rpc("admin.bannerReorder", { ids: [randomUUID()] }, owner), "CONFLICT");
  });
});

// Homepage ----------------------------------------------------------------------------------------------------------

const HIDDEN_KINDS = ["featured_products", "best_selling", "special_offers", "trusted_sellers"];
const draftOf = (s: AdminHomeSection): HomeSectionDraft => ({
  key: s.key,
  enabled: s.enabled,
  pinnedProductIds: s.pinned.map((p) => p.id),
  hiddenProductIds: s.hidden.map((p) => p.id),
  sellerIds: s.sellers.map((x) => x.id),
  limit: s.limit,
});
const published = async () => (await ok<AdminHomepage>("admin.homepage", {}, owner)).published.map(draftOf);

describe("homepage manager", () => {
  it("the default published layout is exactly the approved home page", async () => {
    const h = await home();
    expect(h.layout.map((b) => b.kind)).toEqual([...DEFAULT_HOME_LAYOUT_KINDS]);
    expect(h.layout.map((b) => b.kind)).toEqual([
      "categories",
      "hero",
      "banners",
      "recommended",
      "made_in_lamka",
      "shops_near",
      "recently_viewed",
      "buy_again",
      "new_arrivals",
      "customer_support",
    ]);
    for (const k of HIDDEN_KINDS) expect(h.layout.map((b) => b.kind)).not.toContain(k);
    expect(h.layout.find((b) => b.kind === "recommended")?.sectionKey).toBe("popular");
    expect(h.layout.find((b) => b.kind === "made_in_lamka")?.sectionKey).toBe("local");
    expect(h.sections.map((s) => s.key)).not.toContain("best_selling");

    const view = await ok<AdminHomepage>("admin.homepage", {}, owner);
    expect(view.draft).toBeNull();
    expect(view.published.filter((s) => s.enabled).map((s) => s.kind)).toEqual([...DEFAULT_HOME_LAYOUT_KINDS]);
    expect(view.published.filter((s) => !s.enabled).map((s) => s.kind)).toEqual(HIDDEN_KINDS);
  });

  it("a saved draft changes nothing on the site; the preview link shows it; a tampered or expired link doesn't", async () => {
    const sections = await published();
    const moved = [sections.find((s) => s.key === "new_arrivals")!, ...sections.filter((s) => s.key !== "new_arrivals")].map((s) =>
      s.key === "best_selling" ? { ...s, enabled: true } : s,
    );
    const view = await ok<AdminHomepage>("admin.homepageSaveDraft", { sections: moved }, owner);
    expect(view.draft!.map((s) => s.key).slice(0, 2)).toEqual(["new_arrivals", "categories"]);
    expect(view.draftUpdatedBy).toBeTruthy();
    expect(await lastAudit("homepage.save_draft", "home")).toMatchObject({ actor_id: ownerId });

    expect(await layoutKeys()).toEqual([...DEFAULT_HOME_LAYOUT_KINDS]);

    const link = await ok<{ token: string; expiresAt: string }>("admin.homepagePreviewLink", {}, catalog.token);
    expect(new Date(link.expiresAt).getTime()).toBeGreaterThan(Date.now() + 25 * 60_000);
    const preview = await layoutKeys({ preview: link.token });
    expect(preview[0]).toBe("new_arrivals");
    expect(preview).toContain("best_selling");
    expect((await home({ preview: link.token })).sections.map((s) => s.key)).toContain("best_selling");

    const [body, sig] = link.token.split(".") as [string, string];
    const forgedBody = Buffer.from(JSON.stringify({ exp: Date.now() + 10 * DAY })).toString("base64url");
    const flipped = `${sig.slice(0, -2)}${sig.endsWith("AA") ? "BB" : "AA"}`;
    for (const bad of [`${body}.${flipped}`, `${forgedBody}.${sig}`, signPreview(Date.now() - 31 * 60_000).token, "nonsense", `${body}.`, `.${sig}`]) {
      expect(await layoutKeys({ preview: bad }), bad).toEqual([...DEFAULT_HOME_LAYOUT_KINDS]);
    }
    // Still valid until it expires.
    expect(signPreview(Date.now() - 29 * 60_000).token).toBeTruthy();
    expect((await layoutKeys({ preview: signPreview(Date.now() - 29 * 60_000).token }))[0]).toBe("new_arrivals");
  });

  it("publishing puts the draft live, clears it and is audited with the note", async () => {
    const view = await ok<AdminHomepage>("admin.homepagePublish", { note: "New arrivals first for Christmas" }, owner);
    expect(view.draft).toBeNull();
    expect(view.publishedAt).toBeTruthy();
    const keys = await layoutKeys();
    expect(keys[0]).toBe("new_arrivals");
    expect(keys).toContain("best_selling");
    expect(keys.filter((k) => k !== "best_selling" && k !== "new_arrivals")).toEqual(DEFAULT_HOME_LAYOUT_KINDS.filter((k) => k !== "new_arrivals"));
    expect(await lastAudit("homepage.publish", "home")).toMatchObject({ actor_id: ownerId, reason: "New arrivals first for Christmas" });
    expectError(await rpc("admin.homepagePublish", {}, owner), "CONFLICT"); // nothing to publish
  });

  it("checks drafts: unknown or repeated sections, products that aren't on sale, impossible limits", async () => {
    const sections = await published();
    expectError(await rpc("admin.homepageSaveDraft", { sections: [...sections, { ...sections[0]!, key: "no_such_block" }] }, owner), "BAD_REQUEST");
    expectError(await rpc("admin.homepageSaveDraft", { sections: [...sections, sections[0]!] }, owner), "BAD_REQUEST");
    const withGhost = sections.map((s) => (s.key === "new_arrivals" ? { ...s, pinnedProductIds: [randomUUID()] } : s));
    expectError(await rpc("admin.homepageSaveDraft", { sections: withGhost }, owner), "BAD_REQUEST");
    expectError(await rpc("admin.homepageSaveDraft", { sections: sections.map((s) => ({ ...s, limit: 3 })) }, owner), "BAD_REQUEST");
    expectError(await rpc("admin.homepageSaveDraft", { sections: sections.map((s) => (s.key === "trusted_sellers" ? { ...s, sellerIds: [randomUUID()] } : s)) }, owner), "BAD_REQUEST");
    expect((await ok<AdminHomepage>("admin.homepage", {}, owner)).draft).toBeNull();
  });

  it("pins and hidden items for Latest products reach the site", async () => {
    const [pin, hide] = [grocer.variants[0]!.productId, grocer.variants.find((v) => v.productId !== grocer.variants[0]!.productId)!.productId];
    const sections = (await published()).map((s) => (s.key === "new_arrivals" ? { ...s, pinnedProductIds: [pin, pin], hiddenProductIds: [hide] } : s));
    const view = await ok<AdminHomepage>("admin.homepageSaveDraft", { sections }, owner);
    expect(view.draft!.find((s) => s.key === "new_arrivals")).toMatchObject({ pinned: [{ id: pin }], hidden: [{ id: hide }] });
    expect((await home()).layout.find((b) => b.kind === "new_arrivals")).toMatchObject({ pinned: [], hiddenIds: [] });
    await ok("admin.homepagePublish", {}, owner);
    const block = (await home()).layout.find((b) => b.kind === "new_arrivals")!;
    expect(block.pinned.map((p) => p.id)).toEqual([pin]);
    expect(block.hiddenIds).toEqual([hide]);
  });

  it("discard drops the draft; reset puts back the approved layout as a draft to publish", async () => {
    const sections = (await published()).map((s) => (s.key === "customer_support" ? { ...s, enabled: false } : s));
    await ok("admin.homepageSaveDraft", { sections }, owner);
    const discarded = await ok<AdminHomepage>("admin.homepageDiscardDraft", {}, owner);
    expect(discarded.draft).toBeNull();
    expect(await lastAudit("homepage.discard_draft", "home")).toBeTruthy();
    expect(await layoutKeys()).toContain("customer_support");

    const reset = await ok<AdminHomepage>("admin.homepageResetDraft", {}, owner);
    expect(reset.draft!.filter((s) => s.enabled).map((s) => s.kind)).toEqual([...DEFAULT_HOME_LAYOUT_KINDS]);
    expect((await layoutKeys())[0]).toBe("new_arrivals"); // not live until published
    await ok("admin.homepagePublish", { note: "Back to the approved page" }, owner);
    expect(await layoutKeys()).toEqual([...DEFAULT_HOME_LAYOUT_KINDS]);
    // The team's picks survive a reset.
    expect((await home()).layout.find((b) => b.kind === "new_arrivals")!.pinned).toHaveLength(1);
  });

  it("collections: saved, added to the homepage as their own block (after publishing), and taken off when archived", async () => {
    const ids = [...new Set(grocer.variants.map((v) => v.productId))].slice(0, 3);
    const slug = `xmas-gifts-${rand()}`;
    const input = { title: `${PREFIX} gifts`, slug, description: "Gifts from the hills", productIds: ids, isActive: true, startsAt: null, endsAt: null };
    const col = await ok<AdminCollectionRow>("admin.collectionSave", { collection: input }, owner);
    expect(col).toMatchObject({ productCount: ids.length, onHomepage: "no", slug });
    expect(col.preview.map((p) => p.id)).toEqual(ids);
    expectError(await rpc("admin.collectionSave", { collection: { ...input, title: "Another one" } }, owner), "CONFLICT"); // slug taken
    expectError(await rpc("admin.collectionSave", { collection: { ...input, slug: "Bad Slug" } }, owner), "BAD_REQUEST");
    expectError(await rpc("admin.collectionSave", { collection: { ...input, slug: `x-${rand()}`, productIds: [randomUUID()] } }, owner), "BAD_REQUEST");

    const off = await ok<AdminCollectionRow>("admin.collectionSave", { collection: { ...input, slug: `off-${rand()}`, isActive: false } }, owner);
    expectError(await rpc("admin.collectionHomepage", { id: off.id, show: true }, owner), "CONFLICT");

    // With a draft already open, a new collection also goes just before "Latest products".
    await ok("admin.homepageSaveDraft", { sections: await published() }, owner);
    const other = await ok<AdminCollectionRow>("admin.collectionSave", { collection: { ...input, title: `${PREFIX} other`, slug: `other-${rand()}` } }, owner);
    const withDraft = (await ok<AdminHomepage>("admin.collectionHomepage", { id: other.id, show: true }, owner)).draft!.map((s) => s.key);
    expect(withDraft.indexOf(`collection:${other.id}`)).toBe(withDraft.indexOf("new_arrivals") - 1);
    const hidden = (await ok<AdminHomepage>("admin.collectionHomepage", { id: other.id, show: false }, owner)).draft!;
    expect(hidden.find((s) => s.key === `collection:${other.id}`)?.enabled).toBe(false);
    await ok("admin.homepageDiscardDraft", {}, owner);

    const view = await ok<AdminHomepage>("admin.collectionHomepage", { id: col.id, show: true }, owner);
    const draftKeys = view.draft!.map((s) => s.key);
    const key = `collection:${col.id}`;
    expect(draftKeys.indexOf(key)).toBe(draftKeys.indexOf("new_arrivals") - 1);
    expect(view.draft!.find((s) => s.key === key)).toMatchObject({ kind: "collection", enabled: true, collection: { id: col.id, slug } });
    expect(await layoutKeys()).not.toContain(key);

    await ok("admin.homepagePublish", { note: "Gift collection" }, owner);
    const h = await home();
    const block = h.layout.find((b) => b.key === key);
    expect(block).toMatchObject({ kind: "collection", title: `${PREFIX} gifts`, sectionKey: key });
    expect(h.layout.map((b) => b.key).indexOf(key)).toBe(h.layout.map((b) => b.key).indexOf("new_arrivals") - 1);
    const section = h.sections.find((s) => s.key === key)!;
    expect(section.title).toBe(`${PREFIX} gifts`);
    expect(section.products.map((p) => p.id).sort()).toEqual([...ids].sort());
    expect((await ok<AdminCollectionRow[]>("admin.collections", { q: slug }, owner))[0]!.onHomepage).toBe("on");

    // Renaming flows to the home block.
    await ok("admin.collectionSave", { id: col.id, collection: { ...input, title: `${PREFIX} gifts renamed` } }, owner);
    expect((await home()).layout.find((b) => b.key === key)?.title).toBe(`${PREFIX} gifts renamed`);

    const archived = await ok<AdminCollectionRow>("admin.collectionArchive", { id: col.id, archived: true }, owner);
    expect(archived).toMatchObject({ onHomepage: "off" });
    expect(archived.archivedAt).not.toBeNull();
    expect(await layoutKeys()).not.toContain(key);
    expect((await ok<AdminCollectionRow[]>("admin.collections", { archived: true, q: slug }, owner)).map((c) => c.id)).toEqual([col.id]);
    expectError(await rpc("admin.collectionSave", { id: col.id, collection: input }, owner), "CONFLICT");
    expectError(await rpc("admin.collectionHomepage", { id: col.id, show: true }, owner), "CONFLICT");
    expect(await lastAudit("collection.archive", col.id)).toMatchObject({ actor_id: ownerId });
    // The collection block left in the draft-less layout is off; the default kinds are untouched.
    expect((await home()).layout.map((b) => b.kind).filter((k) => k !== "collection")).toEqual([...DEFAULT_HOME_LAYOUT_KINDS]);
  });
});

// Pages & policies --------------------------------------------------------------------------------------------------

describe("cleanMarkdown", () => {
  it("removes raw HTML, scripts, comments, images and unsafe links; keeps safe Markdown", () => {
    const out = cleanMarkdown(
      [
        "# Terms",
        "Hello <b>world</b> <script>alert('x')</script><style>body{}</style>",
        "<img src=x onerror=alert(1)> <iframe src=https://evil.com></iframe>",
        "<!-- hidden note -->",
        "[bad](javascript:alert(1)) [bad2](JavaScript:alert(1)) [data](data:text/html;base64,PHNjcmlwdD4=)",
        "[plain](http://evil.com) [proto](//evil.com) [slash](/\\evil.com) [vb](vbscript:msgbox)",
        "![tracker](https://evil.com/pixel.png)",
        "[home](/help) [site](https://neikart.in/terms) [mail](mailto:help@neikart.in)",
        "<javascript:alert(1)> <a href=\"javascript:alert(1)\">click</a>",
        "Bell\u0007 and null\u0000 chars",
        "",
        "",
        "",
        "End.",
      ].join("\r\n"),
    );
    for (const bad of ["<", "script", "onerror", "javascript:", "JavaScript:", "vbscript:", "data:", "http://", "//evil.com", "\\evil", "pixel.png", "hidden note", "\u0007", "\u0000"]) {
      expect(out, bad).not.toContain(bad);
    }
    expect(out).toContain("[home](/help)");
    expect(out).toContain("[site](https://neikart.in/terms)");
    expect(out).toContain("[mail](mailto:help@neikart.in)");
    expect(out).toContain("Hello world");
    expect(out).toContain("bad bad2 data");
    expect(out).toContain("plain proto slash vb");
    expect(out).toContain("tracker");
    expect(out).toContain("click");
    expect(out).not.toMatch(/\n{3,}/);
    expect(out.startsWith("# Terms")).toBe(true);
    expect(out.endsWith("End.")).toBe(true);
  });

  it("can't be tricked into joining what is left into a new tag or link", () => {
    expect(cleanMarkdown("Safe [[z](q)](//evil.com) text")).toBe("Safe z text");
    expect(cleanMarkdown("Safe [[z](q)](/\\evil.com) text")).toBe("Safe z text");
    expect(cleanMarkdown("<<b>script>alert(1)<</b>/script> done")).not.toMatch(/[<>]/);
    expect(cleanMarkdown("<scr<script></script>ipt>alert(1)</script>")).toBe("alert(1)");
    expect(cleanMarkdown("[[[[[[[[[[[[[[[[[[[[[[[[x](q)](q)](q)](q)](q)](q)](q)](q)](q)](q)](q)](q)](q)](q)](q)](q)](q)](q)](q)](q)](q)](q)](q)](q)(//evil.com)")).not.toMatch(/[[\]()]/);
    expect(cleanMarkdown("[ok]( /help ) and [w](https://neikart.in/a)")).toBe("[ok](/help) and [w](https://neikart.in/a)");
  });

  it("excerpts are plain text, first sentence only", () => {
    expect(excerptOf("## How to\nTrack your **order** from [Orders](/account/orders). Then wait.")).toBe("Track your order from Orders.");
  });
});

/** pg advisory lock key for tests that change the shared Terms page. */
const TERMS_TEST_LOCK = 7_406_001;

describe("policy pages", () => {
  let terms: AdminPageRow;
  let returnsPage: AdminPageRow;
  let early: Awaited<ReturnType<typeof newCustomer>>;
  const meConsent = async (token: string) => (await ok<{ consentRequired: boolean }>("account.me", {}, token)).consentRequired;

  // The Terms page is shared with admin-consent.test.ts (another worker): hold the same lock while either changes it.
  let lock: Awaited<ReturnType<typeof db.$client.connect>>;
  afterAll(async () => {
    await lock.query("select pg_advisory_unlock($1)", [TERMS_TEST_LOCK]);
    lock.release();
  });

  beforeAll(async () => {
    lock = await db.$client.connect();
    await lock.query("select pg_advisory_lock($1)", [TERMS_TEST_LOCK]);
    // admin-consent.test.ts may have moved the Terms counter back after its run; line it up with the versions on file.
    await q(`update cms_pages p set version = greatest(p.version, (select coalesce(max(v.version), 0) from cms_page_versions v where v.page_id = p.id))
      where slug = 'terms'`);
    early = await newCustomer();
    const pages = await ok<AdminPageRow[]>("admin.pages", {}, owner);
    terms = pages.find((p) => p.slug === "terms")!;
    returnsPage = pages.find((p) => p.slug === "returns")!;
  });

  it("the Terms are a draft, not in force, until staff publish them", async () => {
    expect(terms).toMatchObject({ inForce: false, hasDraft: false, href: "/legal/terms" });
    expect((await ok<{ inForce: boolean }>("content.page", { slug: "terms" })).inForce).toBe(false);
    expect((await ok<{ inForce: boolean }>("content.page", { slug: "privacy" })).inForce).toBe(true);
    expect(await meConsent(early.token)).toBe(false);
  });

  it("drafts are cleaned and don't change the live page", async () => {
    const live = await ok<{ bodyMd: string; version: number }>("content.page", { slug: "terms" });
    const dirty = "## Our terms\n\nBe kind. <script>steal()</script>[Click](javascript:alert(1)) ![x](https://evil.com/x.png) [Help](/help)";
    const d = await ok<AdminPageDetail>("admin.pageSaveDraft", { id: terms.id, title: "Terms of Use", bodyMd: dirty }, owner);
    expect(d.hasDraft).toBe(true);
    expect(d.draftBodyMd).toBe("## Our terms\n\nBe kind. Click x [Help](/help)");
    expect(d.draftTitle).toBe("Terms of Use");
    expect(await ok("content.page", { slug: "terms" })).toMatchObject({ bodyMd: live.bodyMd, version: live.version });
    expect(await lastAudit("cms_page.save_draft", terms.id)).toMatchObject({ actor_id: ownerId });
    // Nothing left after cleaning: refused.
    expectError(await rpc("admin.pageSaveDraft", { id: terms.id, title: "Terms", bodyMd: "<script>aaaaaaaaaaaaaaaaaaaaaaaaa</script>ok" }, owner), "BAD_REQUEST");
    expectError(await rpc("admin.pageSaveDraft", { id: randomUUID(), title: "Terms", bodyMd: "Long enough body text here." }, owner), "NOT_FOUND");
  });

  it("publishing needs the version the editor saw; each version is kept; the Terms come into force", async () => {
    expectError(await rpc("admin.pagePublish", { id: terms.id, expectedVersion: terms.version - 1, changeNote: "Stale editor", requiresReaccept: false }, owner), "CONFLICT");
    expectError(await rpc("admin.pagePublish", { id: terms.id, expectedVersion: terms.version, changeNote: "ok", requiresReaccept: false }, owner), "BAD_REQUEST"); // note too short
    // Pages people accept are published by the owner only (a new version can make everyone accept again); the
    // catalogue manager (marketing.manage) can still edit the draft and sees why Publish is off.
    expect((await ok<AdminPageDetail>("admin.page", { id: terms.id }, catalog.token)).mayPublish).toBe(false);
    expect((await ok<AdminPageDetail>("admin.page", { id: terms.id }, owner)).mayPublish).toBe(true);
    const refused = await rpc("admin.pagePublish", { id: terms.id, expectedVersion: terms.version, changeNote: "Client's own terms", requiresReaccept: false }, catalog.token);
    expectError(refused, "FORBIDDEN");
    expect(refused.message).toContain("Only the owner can publish this page");
    // Other files may have published Terms versions before this one: every one of them must still be listed.
    const kept = (await ok<AdminPageDetail>("admin.page", { id: terms.id }, owner)).versionList.map((v) => v.version);
    expect(kept[0]).toBe(terms.version);
    const v3 = await ok<AdminPageDetail>("admin.pagePublish", { id: terms.id, expectedVersion: terms.version, changeNote: "Client's own terms", requiresReaccept: false }, owner);
    expect(v3).toMatchObject({ version: terms.version + 1, inForce: true, hasDraft: false, title: "Terms of Use", bodyMd: "## Our terms\n\nBe kind. Click x [Help](/help)" });
    const [ownerRow] = await q<{ name: string | null }>(`select name from users where id = $1`, [ownerId]);
    expect(v3.versionList[0]).toMatchObject({ version: terms.version + 1, changeNote: "Client's own terms", requiresReaccept: false, publishedBy: ownerRow!.name });
    expect(v3.versionList.map((v) => v.version)).toEqual([terms.version + 1, ...kept]);
    expect(await ok("content.page", { slug: "terms" })).toMatchObject({ inForce: true, version: terms.version + 1, title: "Terms of Use" });
    expect(await lastAudit("cms_page.publish", terms.id)).toMatchObject({ actor_id: ownerId, reason: "Client's own terms", after: { version: terms.version + 1, requiresReaccept: false } });
    // A small fix without "ask again": nobody has to accept again.
    const privacyV = (await acceptVersions(db, ["privacy"])).privacy;
    expect(await acceptVersionString(db, "terms")).toBe(`${terms.version}:${privacyV}`);
    expect(await meConsent(early.token)).toBe(false);
    // Publishing again from the same (now stale) version is refused; with no draft there's nothing to publish.
    expectError(await rpc("admin.pagePublish", { id: terms.id, expectedVersion: terms.version, changeNote: "Second editor", requiresReaccept: false }, owner), "CONFLICT");
    expectError(await rpc("admin.pagePublish", { id: terms.id, expectedVersion: terms.version + 1, changeNote: "No draft", requiresReaccept: false }, owner), "CONFLICT");
  });

  it("'ask everyone to accept again' makes existing customers re-accept; old versions stay readable and can't be changed", async () => {
    await ok("admin.pageSaveDraft", { id: terms.id, title: "Terms of Use", bodyMd: "## Our terms, version four\n\nNew rules about returns." }, owner);
    const v4 = await ok<AdminPageDetail>("admin.pagePublish", { id: terms.id, expectedVersion: terms.version + 1, changeNote: "New returns rules", requiresReaccept: true }, owner);
    expect(v4.version).toBe(terms.version + 2);
    expect(v4.versionList[0]).toMatchObject({ requiresReaccept: true });
    expect(await acceptVersionString(db, "terms")).toBe(`${terms.version + 2}:${(await acceptVersions(db, ["privacy"])).privacy}`);
    expect(await meConsent(early.token)).toBe(true);
    // Someone signing up now accepts the new version.
    expect(await meConsent((await newCustomer()).token)).toBe(false);

    const old = await ok<{ bodyMd: string; version: number; changeNote: string | null }>("admin.pageVersion", { id: terms.id, version: terms.version + 1 }, owner);
    expect(old).toMatchObject({ version: terms.version + 1, bodyMd: "## Our terms\n\nBe kind. Click x [Help](/help)", changeNote: "Client's own terms" });
    expect((await ok<{ bodyMd: string }>("admin.pageVersion", { id: terms.id, version: terms.version }, owner)).bodyMd.length).toBeGreaterThan(100);
    expectError(await rpc("admin.pageVersion", { id: terms.id, version: 99 }, owner), "NOT_FOUND");

    // The database refuses to change or delete a published version.
    await expect(q(`update cms_page_versions set body_md = 'rewritten' where page_id = $1 and version = $2`, [terms.id, terms.version + 1])).rejects.toThrow();
    await expect(q(`delete from cms_page_versions where page_id = $1`, [terms.id])).rejects.toThrow();
    await expect(q(`truncate cms_page_versions`)).rejects.toThrow();
    expect((await ok<{ bodyMd: string }>("admin.pageVersion", { id: terms.id, version: terms.version + 1 }, owner)).bodyMd).not.toBe("rewritten");
  });

  it("pages nobody accepts never ask for re-acceptance; discard drops a draft", async () => {
    expect((await ok<AdminPageDetail>("admin.page", { id: returnsPage.id }, owner)).acceptable).toBe(false);
    await ok("admin.pageSaveDraft", { id: returnsPage.id, title: "Returns", bodyMd: "Return within seven days of delivery." }, owner);
    const p = await ok<AdminPageDetail>("admin.pagePublish", { id: returnsPage.id, expectedVersion: returnsPage.version, changeNote: "Shorter", requiresReaccept: true }, owner);
    expect(p.versionList[0]!.requiresReaccept).toBe(false);
    expect((await ok<{ bodyMd: string; inForce: boolean }>("content.page", { slug: "returns" })).inForce).toBe(true);

    await ok("admin.pageSaveDraft", { id: returnsPage.id, title: "Returns", bodyMd: "A draft we will throw away later." }, owner);
    const d = await ok<AdminPageDetail>("admin.pageDiscardDraft", { id: returnsPage.id }, owner);
    expect(d).toMatchObject({ hasDraft: false, draftBodyMd: null, bodyMd: "Return within seven days of delivery." });
    expect(d.history.map((h) => h.action)).toEqual(expect.arrayContaining(["cms_page.save_draft", "cms_page.publish", "cms_page.discard_draft"]));
  });
});

// Help articles -----------------------------------------------------------------------------------------------------

function helpIn(over: Partial<HelpArticleInput> = {}): HelpArticleInput {
  return {
    audience: "customer",
    slug: `test-article-${rand()}`,
    title: "How to track your order",
    category: "Orders",
    bodyMd: "Open **Orders** in your account. You will see where it is.",
    isPublished: true,
    ...over,
  };
}

describe("help articles", () => {
  const cat = `Test ${rand()}`;
  type Groups = { category: string; articles: { slug: string; title: string; excerpt: string }[] }[];
  const slugsIn = async (audience: "customer" | "seller") =>
    ((await ok<Groups>("content.helpArticles", { audience })).find((g) => g.category === cat)?.articles ?? []).map((a) => a.slug);
  let c1: AdminHelpArticle;
  let c2: AdminHelpArticle;
  let draft: AdminHelpArticle;
  let seller: AdminHelpArticle;

  it("creates articles for customers and sellers; only published ones, for the right readers, show", async () => {
    c1 = await ok<AdminHelpArticle>("admin.helpArticleSave", { article: helpIn({ category: cat, title: "Track an order", bodyMd: "Open Orders in your account. <script>x()</script>Then tap the order." }) }, owner);
    c2 = await ok<AdminHelpArticle>("admin.helpArticleSave", { article: helpIn({ category: cat, title: "Cancel an order" }) }, owner);
    draft = await ok<AdminHelpArticle>("admin.helpArticleSave", { article: helpIn({ category: cat, title: "Not ready yet", isPublished: false }) }, owner);
    seller = await ok<AdminHelpArticle>("admin.helpArticleSave", { article: helpIn({ audience: "seller", slug: c1.slug, category: cat, title: "Get paid for orders" }) }, owner);
    expect(c1).toMatchObject({ audience: "customer", isPublished: true, href: `/help/${c1.slug}`, category: cat });
    expect(c1.bodyMd).toBe("Open Orders in your account. Then tap the order.");
    expect(c1.publishedAt).not.toBeNull();
    expect(draft).toMatchObject({ isPublished: false, publishedAt: null, href: null });
    expect(seller.href).toBe(`/help/${c1.slug}?for=seller`);
    expect(c2.sort).toBeGreaterThan(c1.sort);
    expect(await lastAudit("help_article.create", c1.id)).toMatchObject({ actor_id: ownerId });

    expect(await slugsIn("customer")).toEqual([c1.slug, c2.slug]);
    expect(await slugsIn("seller")).toEqual([seller.slug]);
    const article = await ok<{ title: string; bodyMd: string; related: { slug: string }[] }>("content.helpArticle", { audience: "customer", slug: c1.slug });
    expect(article).toMatchObject({ title: "Track an order", bodyMd: c1.bodyMd });
    expect(article.related.map((r) => r.slug)).toEqual([c2.slug]);
    expect((await ok<{ title: string }>("content.helpArticle", { audience: "seller", slug: c1.slug })).title).toBe("Get paid for orders");
    expectError(await rpc("content.helpArticle", { audience: "customer", slug: draft.slug }), "NOT_FOUND");
    const groups = await ok<Groups>("content.helpArticles", { audience: "customer" });
    expect(groups.find((g) => g.category === cat)!.articles[0]!.excerpt).toBe("Open Orders in your account.");

    const list = await ok<{ items: AdminHelpArticle[]; counts: Record<string, number>; categories: string[] }>("admin.helpArticles", { q: cat }, owner);
    expect(list.items.map((a) => a.id).sort()).toEqual([c1.id, c2.id, draft.id, seller.id].sort());
    expect(list.counts).toEqual({ published: 3, draft: 1, archived: 0 });
    expect(list.categories).toContain(cat);
    expect((await ok<{ items: AdminHelpArticle[] }>("admin.helpArticles", { q: cat, audience: "seller" }, owner)).items.map((a) => a.id)).toEqual([seller.id]);
  });

  it("validates articles and refuses a taken web address for the same readers", async () => {
    expectError(await rpc("admin.helpArticleSave", { article: helpIn({ slug: c1.slug }) }, owner), "CONFLICT");
    expectError(await rpc("admin.helpArticleSave", { article: helpIn({ title: "Hi" }) }, owner), "BAD_REQUEST");
    expectError(await rpc("admin.helpArticleSave", { article: helpIn({ slug: "Bad_Slug" }) }, owner), "BAD_REQUEST");
    expectError(await rpc("admin.helpArticleSave", { article: helpIn({ bodyMd: "too short" }) }, owner), "BAD_REQUEST");
    expectError(await rpc("admin.helpArticleSave", { article: helpIn({ bodyMd: "<script>aaaaaaaaaaaaaaaaaaaaaaaaa</script>" }) }, owner), "BAD_REQUEST");
  });

  it("publishing a draft shows it; reorder changes the order; a list from the other readers is refused", async () => {
    const published = await ok<AdminHelpArticle>(
      "admin.helpArticleSave",
      { id: draft.id, article: helpIn({ slug: draft.slug, category: cat, title: "Ready now", isPublished: true }) },
      owner,
    );
    expect(published.href).toBe(`/help/${draft.slug}`);
    expect(await lastAudit("help_article.update", draft.id)).toMatchObject({ actor_id: ownerId });
    expect(await slugsIn("customer")).toEqual([c1.slug, c2.slug, draft.slug]);

    expect(await ok("admin.helpArticleReorder", { audience: "customer", ids: [draft.id, c2.id, c1.id] }, owner)).toEqual({ ok: true });
    expect(await slugsIn("customer")).toEqual([draft.slug, c2.slug, c1.slug]);
    expectError(await rpc("admin.helpArticleReorder", { audience: "customer", ids: [seller.id] }, owner), "CONFLICT");
    expect(await lastAudit("help_article.reorder", "customer")).toMatchObject({ after: { ids: [draft.id, c2.id, c1.id] } });
  });

  it("archived articles disappear from the site, can't be edited, and come back when restored", async () => {
    const archived = await ok<AdminHelpArticle>("admin.helpArticleArchive", { id: c2.id, archived: true }, owner);
    expect(archived).toMatchObject({ href: null });
    expect(archived.archivedAt).not.toBeNull();
    expect(await slugsIn("customer")).not.toContain(c2.slug);
    expectError(await rpc("content.helpArticle", { audience: "customer", slug: c2.slug }), "NOT_FOUND");
    expectError(await rpc("admin.helpArticleSave", { id: c2.id, article: helpIn({ slug: c2.slug, category: cat }) }, owner), "CONFLICT");
    expect((await ok<{ items: AdminHelpArticle[] }>("admin.helpArticles", { q: cat }, owner)).items.map((a) => a.id)).not.toContain(c2.id);
    expect((await ok<{ items: AdminHelpArticle[] }>("admin.helpArticles", { q: cat, state: "archived" }, owner)).items.map((a) => a.id)).toEqual([c2.id]);

    await ok("admin.helpArticleArchive", { id: c2.id, archived: false }, owner);
    expect(await slugsIn("customer")).toContain(c2.slug);
    expect(await lastAudit("help_article.restore", c2.id)).toBeTruthy();
  });
});
