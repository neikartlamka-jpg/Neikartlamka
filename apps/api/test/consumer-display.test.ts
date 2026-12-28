import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ok, q, shop } from "./helpers";

/**
 * Consumer Protection (E-Commerce) Rules 2020 + Amendment Rules 2026 (phase3plan.md section 10): the product page
 * names the seller with address, GSTIN and MSME number, and the lowest price of the last 30 days is there whenever a
 * price drop is shown.
 */
interface Detail {
  variants: { id: string; pricePaise: number; mrpPaise: number; lowest30dPaise: number }[];
  store: { sellerLegalName: string; gstin: string | null; msmeNo: string | null; address: string; phone: string };
}

async function productOf(n: 101 | 102 | 103) {
  const s = await shop(n);
  const v = s.variants[0]!;
  const [p] = await q<{ slug: string }>(`select slug from products where id = $1`, [v.productId]);
  return { s, v, slug: p!.slug };
}

describe("product page: who sells it, and the 30-day lowest price", () => {
  it("names the seller with legal name, address, GSTIN and MSME number", async () => {
    const { s, slug } = await productOf(101);
    const [before] = await q<{ msme_no: string | null }>(`select msme_no from sellers where id = $1`, [s.sellerId]);
    await q(`update sellers set msme_no = 'UDYAM-MN-01-0012345' where id = $1`, [s.sellerId]);
    try {
      const d = await ok<Detail>("catalog.product", { slug });
      const [seller] = await q<{ legal_name: string; gstin: string | null }>(`select legal_name, gstin from sellers where id = $1`, [s.sellerId]);
      expect(d.store.sellerLegalName).toBe(seller!.legal_name);
      expect(d.store.gstin).toBe(seller!.gstin);
      expect(d.store.msmeNo).toBe("UDYAM-MN-01-0012345");
      expect(d.store.address.length).toBeGreaterThan(5);
    } finally {
      await q(`update sellers set msme_no = $2 where id = $1`, [s.sellerId, before!.msme_no]);
    }
  });

  it("the lowest price of the last 30 days counts recent prices and ignores older ones", async () => {
    // A product of its own: price history is append-only, so the rows added here stay with it.
    const s = await shop(103);
    const key = `u/${randomUUID()}`;
    const [owner] = await q<{ id: string }>(`select id from users where phone_number = $1`, [s.phone]);
    await q(`insert into media (owner_type, uploaded_by, storage_key, mime, width, height, bytes, status) values ('product', $1, $2, 'image/webp', 1600, 1600, 1000, 'ready')`, [owner!.id, key]);
    // Kitchenware: not packaged food, so no Legal Metrology declarations are needed for this check.
    const [cat] = await q<{ id: string }>(`select id from categories where slug = 'kitchen'`);
    const created = await ok<{ id: string }>(
      "seller.createProduct",
      { title: `Price history test ${randomUUID().slice(0, 6)}`, categoryId: cat!.id, pricePaise: 20_000, mrpPaise: 25_000, onHand: 3, imageKeys: [key] },
      s.token,
    );
    await q(`update products set status = 'active' where id = $1`, [created.id]);
    const [row] = await q<{ slug: string; variant_id: string }>(
      `select p.slug, v.id as variant_id from products p join product_variants v on v.product_id = p.id where p.id = $1`,
      [created.id],
    );
    await q(
      `insert into price_history (variant_id, mrp_paise, price_paise, created_at) values
         ($1, 25000, 18000, now() - interval '10 days'), ($1, 25000, 15000, now() - interval '40 days')`,
      [row!.variant_id],
    );
    const v = (await ok<Detail>("catalog.product", { slug: row!.slug })).variants[0]!;
    expect(v.pricePaise).toBe(20_000);
    expect(v.lowest30dPaise).toBe(18_000);
  });
});
