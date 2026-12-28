import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ProductCard, ProductDetail } from "@toumun/contracts";
import { ok, q } from "./helpers";

// "Sponsored" is shown only for real paid adverts (ad_placements), which carry an adId and are counted. The old
// per-product flag (products.is_sponsored, deprecated) must not label anything or change any ranking.

type SearchOut = { page: { items: ProductCard[]; total: number } };
type Home = { sections: { products: ProductCard[] }[] };

describe("the old per-product sponsored flag is ignored", () => {
  let product: { id: string; slug: string; title: string };

  beforeAll(async () => {
    [product] = (await q<{ id: string; slug: string; title: string }>(
      `select id, slug, title from products where status = 'active' and deleted_at is null and title = 'Dried king chilli' limit 1`,
    )) as [{ id: string; slug: string; title: string }];
  });
  afterAll(async () => {
    await q(`update products set is_sponsored = false where id = $1`, [product.id]);
  });

  it("the seed no longer marks any product sponsored", async () => {
    expect(await q(`select 1 from products where is_sponsored and title in ('Dried king chilli', 'Woven shawl, natural white')`)).toHaveLength(0);
  });

  it("search, product page and home never say Sponsored from it, and its rank doesn't move", async () => {
    const before = await ok<SearchOut>("catalog.search", { q: "chilli" });
    await q(`update products set is_sponsored = true where id = $1`, [product.id]);
    const after = await ok<SearchOut>("catalog.search", { q: "chilli" });
    expect(after.page.items.map((p) => p.id)).toEqual(before.page.items.map((p) => p.id));
    const card = after.page.items.find((p) => p.id === product.id);
    expect(card).toMatchObject({ isSponsored: false });
    expect(card?.adId).toBeUndefined();

    expect((await ok<ProductDetail>("catalog.product", { slug: product.slug })).isSponsored).toBe(false);

    const home = await ok<Home>("catalog.home", {});
    for (const p of home.sections.flatMap((s) => s.products)) expect(p.isSponsored).toBe(Boolean(p.adId));
  });
});
