import { describe, expect, it } from "vitest";
import type { CompareItem, ProductCard, ProductForEdit, StockAlert } from "@toumun/contracts";
import { db } from "../src/db";
import { sendStockAlerts } from "../src/jobs";
import { ensureBrand } from "../src/lib/brands";
import { applyProductChanges } from "../src/modules/seller/product-edit";
import { expectError, newCustomer, ok, q, rpc, shop, signIn } from "./helpers";

const ADMIN_PHONE = "+919800000300";

type Facets = {
  brands: { slug: string; name: string; count: number }[];
  availability: { inStock: number; newCount: number; secondHandCount: number };
};
type SearchOut = { facets: Facets; page: { items: ProductCard[]; total: number } };

describe("brands", () => {
  it("search matches the brand, and the brand filter narrows to it with counts", async () => {
    const r = await ok<SearchOut>("catalog.search", { q: "Kitchen Pro" });
    expect(r.page.total).toBeGreaterThanOrEqual(3);
    const facet = r.facets.brands.find((b) => b.slug === "kitchen-pro");
    expect(facet?.count).toBeGreaterThanOrEqual(3);

    const all = await ok<SearchOut>("catalog.search", {
      q: "",
      filters: { brands: ["kitchen-pro"] },
    });
    expect(all.page.items.length).toBe(facet!.count);
    // Other brands still show their counts while one is ticked (multi-select).
    expect(all.facets.brands.length).toBeGreaterThan(1);
  });

  it("filters new and second-hand items and counts what is in stock", async () => {
    const used = await ok<SearchOut>("catalog.search", {
      q: "",
      filters: { condition: "second_hand" },
      limit: 48,
    });
    expect(used.page.total).toBeGreaterThan(0);
    expect(used.page.items.every((p) => p.isSecondHand)).toBe(true);
    const fresh = await ok<SearchOut>("catalog.search", {
      q: "",
      filters: { condition: "new" },
      limit: 48,
    });
    expect(fresh.page.items.some((p) => p.isSecondHand)).toBe(false);
    expect(fresh.facets.availability.secondHandCount).toBe(used.page.total);
    const inStock = await ok<SearchOut>("catalog.search", {
      q: "",
      filters: { inStock: true },
      limit: 48,
    });
    expect(inStock.page.items.every((p) => p.inStock)).toBe(true);
    expect(inStock.page.total).toBe(fresh.facets.availability.inStock);
  });

  it("finds a brand case-insensitively instead of making a duplicate", async () => {
    const a = await ensureBrand(db, "  Test   Brandco ");
    const b = await ensureBrand(db, "test brandco");
    expect(a).not.toBeNull();
    expect(b!.id).toBe(a!.id);
    expect(a!.name).toBe("Test Brandco");
    expect(await ensureBrand(db, "   ")).toBeNull();
  });

  it("a seller's brand change goes through approval and keeps brand text and brand_id in step", async () => {
    const s = await shop(103);
    const v = s.variants[0]!;
    const before = await ok<ProductForEdit>("seller.product", { id: v.productId }, s.token);
    await ok(
      "seller.updateProduct",
      {
        id: v.productId,
        title: before.title,
        categoryId: before.categoryId,
        description: before.description,
        imageKeys: before.imageKeys,
        brand: "Fresh Hills Test",
      },
      s.token,
    );
    expect((await ok<ProductForEdit>("seller.product", { id: v.productId }, s.token)).brand).toBe(
      "Fresh Hills Test",
    );
    const [row] = await q<{ pending_changes: Parameters<typeof applyProductChanges>[2] }>(
      `select pending_changes from products where id = $1`,
      [v.productId],
    );
    await db.transaction((tx) => applyProductChanges(tx, v.productId, row!.pending_changes));
    const [p] = await q<{ brand: string; brand_name: string }>(
      `select p.brand, b.name as brand_name from products p join brands b on b.id = p.brand_id where p.id = $1`,
      [v.productId],
    );
    expect(p).toEqual({ brand: "Fresh Hills Test", brand_name: "Fresh Hills Test" });
    const found = await ok<SearchOut>("catalog.search", { q: "Fresh Hills" });
    expect(found.page.items.map((i) => i.id)).toContain(v.productId);
  });

  it("an admin can rename and merge brands; products follow", async () => {
    const admin = await signIn(ADMIN_PHONE);
    const x = (await ensureBrand(db, "Merge From Test"))!;
    const y = (await ensureBrand(db, "Merge Into Test"))!;
    const s = await shop(105);
    const pid = s.variants[0]!.productId;
    await q(`update products set brand_id = $1, brand = $2 where id = $3`, [x.id, x.name, pid]);

    const renamed = await ok<{ name: string; slug: string }>(
      "catalogAdmin.renameBrand",
      { id: x.id, name: "Merge From Renamed" },
      admin,
    );
    expect(renamed).toMatchObject({ name: "Merge From Renamed", slug: "merge-from-renamed" });
    expect(
      (await q<{ brand: string }>(`select brand from products where id = $1`, [pid]))[0]!.brand,
    ).toBe("Merge From Renamed");
    expectError(
      await rpc("catalogAdmin.renameBrand", { id: x.id, name: "merge into test" }, admin),
      "CONFLICT",
    );

    expect(await ok("catalogAdmin.mergeBrands", { fromId: x.id, intoId: y.id }, admin)).toEqual({
      moved: 1,
    });
    const [p] = await q<{ brand: string; brand_id: string }>(
      `select brand, brand_id from products where id = $1`,
      [pid],
    );
    expect(p).toEqual({ brand: "Merge Into Test", brand_id: y.id });
    expect(await q(`select 1 from brands where id = $1`, [x.id])).toEqual([]);
  });
});

describe("home sections and featured", () => {
  it("shows admin-chosen featured items first, in the chosen order", async () => {
    const admin = await signIn(ADMIN_PHONE);
    const s = await shop(101);
    const ids = [...new Set(s.variants.map((v) => v.productId))].slice(0, 2).reverse();
    await ok("catalogAdmin.setFeatured", { productIds: ids }, admin);
    // Featured, best sellers and trusted sellers are off on the approved default home page; the team switches them
    // on in Website → Homepage (phase2plan.md 4.10).
    const page = await ok<{
      published: { key: string; enabled: boolean; limit: number; pinned: { id: string }[]; hidden: { id: string }[]; sellers: { id: string }[] }[];
    }>("admin.homepage", {}, admin);
    const sections = page.published.map((x) => ({
      key: x.key,
      enabled: x.enabled || ["featured_products", "best_selling", "trusted_sellers"].includes(x.key),
      pinnedProductIds: x.key === "featured_products" ? ids : x.pinned.map((p) => p.id),
      hiddenProductIds: x.hidden.map((p) => p.id),
      sellerIds: x.sellers.map((p) => p.id),
      limit: x.limit,
    }));
    await ok("admin.homepageSaveDraft", { sections }, admin);
    await ok("admin.homepagePublish", { note: "Discovery test" }, admin);
    const home = await ok<{
      sections: { key: string; products: ProductCard[] }[];
      trustedSellers: unknown[];
    }>("catalog.home", {});
    expect(home.sections.find((x) => x.key === "featured")?.products.map((p) => p.id)).toEqual(ids);
    expect(home.sections.some((x) => x.key === "best_selling")).toBe(true);
    expect(home.trustedSellers.length).toBeGreaterThan(0);
    const listed = await ok<{ id: string }[]>("catalogAdmin.featured", {}, admin);
    expect(listed.map((p) => p.id)).toEqual(ids);
    await ok("catalogAdmin.setFeatured", { productIds: [] }, admin);
    await ok("admin.homepageResetDraft", {}, admin);
    await ok("admin.homepagePublish", { note: "Back to the default" }, admin);
  });
});

describe("recently viewed and search history", () => {
  it("records views newest first, merges a guest's device history, and clears", async () => {
    const c = await newCustomer();
    const s = await shop(104);
    const [a, b, d] = [...new Set(s.variants.map((v) => v.productId))];
    await ok("engagement.recordView", { productId: a }, c.token);
    await ok("engagement.recordView", { productId: b }, c.token);
    let seen = await ok<ProductCard[]>("engagement.recentlyViewed", {}, c.token);
    expect(seen.map((p) => p.id)).toEqual([b, a]);

    // A guest's views from before signing in; one is from "the future" (bad clock) and must not jump the queue forever.
    await ok(
      "engagement.mergeGuest",
      {
        views: [{ productId: d ?? a, at: Date.now() - 60_000 }],
        searches: ["sticky rice", "honey"],
      },
      c.token,
    );
    seen = await ok<ProductCard[]>("engagement.recentlyViewed", {}, c.token);
    expect(seen[0]!.id).toBe(b);
    expect(seen.map((p) => p.id)).toContain(d ?? a);

    await ok("engagement.recordSearch", { q: "Sticky Rice" }, c.token);
    expect(await ok<string[]>("engagement.searchHistory", {}, c.token)).toEqual([
      "Sticky Rice",
      "honey",
    ]);
    await ok("engagement.removeSearch", { q: "honey" }, c.token);
    expect(await ok<string[]>("engagement.searchHistory", {}, c.token)).toEqual(["Sticky Rice"]);
    await ok("engagement.clearSearchHistory", {}, c.token);
    await ok("engagement.clearRecentlyViewed", {}, c.token);
    expect(await ok("engagement.searchHistory", {}, c.token)).toEqual([]);
    expect(await ok("engagement.recentlyViewed", {}, c.token)).toEqual([]);
  });

  it("gives a guest cards for ids kept on the device, in that order", async () => {
    const s = await shop(102);
    const ids = [...new Set(s.variants.map((v) => v.productId))].slice(0, 2).reverse();
    const cards = await ok<ProductCard[]>("engagement.productCards", {
      ids: [...ids, "018f4e2a-7c1b-7000-8000-00000000abcd"],
    });
    expect(cards.map((p) => p.id)).toEqual(ids);
  });
});

describe("compare", () => {
  it("returns side-by-side data and says whether the items share a category", async () => {
    const s = await shop(106);
    const ids = [...new Set(s.variants.map((v) => v.productId))].slice(0, 2);
    const r = await ok<{ items: CompareItem[]; sameCategory: boolean }>("catalog.compare", { ids });
    expect(r.items.map((i) => i.id)).toEqual(ids);
    expect(r.items[0]).toMatchObject({ condition: expect.any(String), store: { name: s.name } });
    expect(typeof r.sameCategory).toBe("boolean");
    expectError(await rpc("catalog.compare", { ids: [...ids, ...ids, ids[0]] }), "BAD_REQUEST");
  });
});

describe("stock and price alerts", () => {
  it("sends a back-in-stock alert once, when stock returns", async () => {
    const c = await newCustomer();
    const s = await shop(107);
    const v = s.variants[0]!;
    expectError(
      await rpc("engagement.createAlert", { variantId: v.id, kind: "back_in_stock" }, c.token),
      "BAD_REQUEST",
    );

    await q(`update inventory set on_hand = reserved where variant_id = $1`, [v.id]);
    const { id } = await ok<{ id: string }>(
      "engagement.createAlert",
      { variantId: v.id, kind: "back_in_stock" },
      c.token,
    );
    expect(
      await ok<{ kind: string }[]>(
        "engagement.alertsForProduct",
        { productId: v.productId },
        c.token,
      ),
    ).toEqual([{ id, variantId: v.id, kind: "back_in_stock" }]);
    await sendStockAlerts(db);
    expect(
      (
        await q<{ notified_at: Date | null }>(
          `select notified_at from stock_alerts where id = $1`,
          [id],
        )
      )[0]!.notified_at,
    ).toBeNull();

    await q(`update inventory set on_hand = reserved + 3 where variant_id = $1`, [v.id]);
    await sendStockAlerts(db);
    await sendStockAlerts(db); // idempotent
    const sent = await q(
      `select 1 from notifications where user_id = $1 and template_code = 'alert.back_in_stock' and channel = 'inapp'`,
      [c.userId],
    );
    expect(sent.length).toBe(1);
    const list = await ok<StockAlert[]>("engagement.alerts", {}, c.token);
    expect(list[0]).toMatchObject({ id, kind: "back_in_stock", notifiedAt: expect.any(String) });
    await q(`update inventory set on_hand = $2 where variant_id = $1`, [v.id, v.onHand]);
  });

  it("sends a price-drop alert when the price goes below the price at sign-up, and only to its owner", async () => {
    const c = await newCustomer();
    const other = await newCustomer();
    const s = await shop(107);
    const v = s.variants[s.variants.length - 1]!;
    const { id } = await ok<{ id: string }>(
      "engagement.createAlert",
      { variantId: v.id, kind: "price_drop" },
      c.token,
    );
    expectError(await rpc("engagement.removeAlert", { id }, other.token), "NOT_FOUND");

    await q(`update product_variants set price_paise = price_paise - 100 where id = $1`, [v.id]);
    await sendStockAlerts(db);
    const sent = await q<{ body: string }>(
      `select body from notifications where user_id = $1 and template_code = 'alert.price_drop' and channel = 'inapp'`,
      [c.userId],
    );
    expect(sent.length).toBe(1);
    expect(await q(`select 1 from notifications where user_id = $1`, [other.userId])).toEqual([]);
    await q(`update product_variants set price_paise = price_paise + 100 where id = $1`, [v.id]);

    expect(await ok("engagement.removeAlert", { id }, c.token)).toEqual({ ok: true });
    expect(await ok("engagement.alerts", {}, c.token)).toEqual([]);
  });
});
