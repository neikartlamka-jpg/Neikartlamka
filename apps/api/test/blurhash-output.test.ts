import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ProductCard, ProductDetail } from "@toumun/contracts";
import { ok, q } from "./helpers";

/** Photo placeholders (gaps P15): the blurhash made at upload reaches product cards and the product page. */

const HASH = "LEHV6nWB2yk8pyo0adR*.7kCMdnj";
let mediaId: string;
let before: string | null;

beforeAll(async () => {
  const [m] = await q<{ id: string; blurhash: string | null }>(`
    select m.id, m.blurhash from media m join products p on p.id = m.owner_id and m.owner_type = 'product'
    where p.slug = 'aromatic-black-rice' and m.status = 'ready' order by m.sort limit 1`);
  mediaId = m!.id;
  before = m!.blurhash;
  await q(`update media set blurhash = $1 where id = $2`, [HASH, mediaId]);
});

afterAll(async () => {
  await q(`update media set blurhash = $1 where id = $2`, [before, mediaId]);
});

describe("blurhash in catalogue outputs", () => {
  it("is on the product page photos", async () => {
    const p = await ok<ProductDetail>("catalog.product", { slug: "aromatic-black-rice" });
    expect(p.images[0]?.blurhash).toBe(HASH);
  });

  it("is on product cards", async () => {
    const r = await ok<{ page: { items: ProductCard[] } }>("catalog.search", {
      q: "Aromatic black rice",
    });
    const card = r.page.items.find((c) => c.slug === "aromatic-black-rice");
    expect(card?.image?.blurhash).toBe(HASH);
    const cards = await ok<ProductCard[]>("engagement.productCards", { ids: [card!.id] });
    expect(cards[0]?.image?.blurhash).toBe(HASH);
  });
});
