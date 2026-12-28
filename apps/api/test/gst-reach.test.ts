import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ProductCard, ProductDetail, Quote } from "@toumun/contracts";
import {
  expectError,
  idemKey,
  newCustomer,
  ok,
  q,
  rpc,
  shop,
  type Customer,
  type Shop,
} from "./helpers";

type SearchOut = { page: { items: ProductCard[] } };
const SHOPS = [101, 102, 103, 104, 105, 106, 107, 108] as const;

/** phase1plan.md L477/L567: sellers without a GSTIN only serve Manipur addresses, enforced by the rules. */
describe("sellers without a GSTIN only serve Manipur addresses", () => {
  let noGst: Shop;
  let withGst: Shop;
  let c: Customer;
  let point: { lng: number; lat: number };
  let slug: string;
  let title: string;
  let areas: { id: string; delivery_mode: string; delivery_radius_m: number }[] = [];

  beforeAll(async () => {
    for (const n of SHOPS) {
      const s = await shop(n);
      const [row] = await q<{ gstin: string | null }>(`select gstin from sellers where id = $1`, [
        s.sellerId,
      ]);
      if (row!.gstin) withGst ??= s;
      else noGst ??= s;
    }
    areas = await q(
      `select id, delivery_mode, delivery_radius_m from stores where id = any($1::uuid[])`,
      [[noGst.storeId, withGst.storeId]],
    );
    // Both shops deliver by radius so only the GST rule can say no.
    await q(
      `update stores set delivery_mode = 'radius', delivery_radius_m = 50000 where id = any($1::uuid[])`,
      [[noGst.storeId, withGst.storeId]],
    );
    const [loc] = await q<{ lng: number; lat: number }>(
      `select ST_X(location::geometry) as lng, ST_Y(location::geometry) as lat from stores where id = $1`,
      [noGst.storeId],
    );
    point = { lng: Number(loc!.lng), lat: Number(loc!.lat) };
    const [p] = await q<{ slug: string; title: string }>(
      `select slug, title from products where id = $1`,
      [noGst.variants[0]!.productId],
    );
    slug = p!.slug;
    title = p!.title;
    c = await newCustomer();
  });

  afterAll(async () => {
    await q(`update addresses set pincode = '795006', state_code = 'MN' where id = $1`, [
      c.addressId,
    ]);
    for (const a of areas)
      await q(`update stores set delivery_mode = $2, delivery_radius_m = $3 where id = $1`, [
        a.id,
        a.delivery_mode,
        a.delivery_radius_m,
      ]);
  });

  const moveAddress = (pincode: string, stateCode: string) =>
    q(`update addresses set pincode = $2, state_code = $3 where id = $1`, [
      c.addressId,
      pincode,
      stateCode,
    ]);
  const lines = () => [
    { variantId: noGst.variants[0]!.id, qty: 1 },
    { variantId: withGst.variants[0]!.id, qty: 1 },
  ];

  it("listings and the product page hide a no-GSTIN shop from an out-of-state pincode", async () => {
    const listed = async (pincode?: string) =>
      (
        await ok<SearchOut>("catalog.search", {
          q: title,
          point: pincode ? { ...point, pincode } : point,
          limit: 48,
        })
      ).page.items.some((i) => i.slug === slug);
    expect(await listed("795006")).toBe(true);
    expect(await listed("796001")).toBe(false);
    // A bare map point can't tell the state: the shop still shows, and checkout checks the address.
    expect(await listed()).toBe(true);

    const detail = await ok<ProductDetail>("catalog.product", {
      slug,
      point: { ...point, pincode: "796001" },
    });
    expect(detail.delivery.deliverable).toBe(false);
  });

  it("checkout marks only the no-GSTIN shop undeliverable, says why, and refuses the order", async () => {
    await moveAddress("796001", "MZ");
    const quote = await ok<Quote>(
      "checkout.quote",
      { lines: lines(), paymentMethod: "cod", addressId: c.addressId },
      c.token,
    );
    const blocked = quote.stores.find((s) => s.storeId === noGst.storeId)!;
    const fine = quote.stores.find((s) => s.storeId === withGst.storeId)!;
    expect(blocked.deliverable).toBe(false);
    expect(fine.deliverable).toBe(true);
    expect(quote.problems).toContain(
      `${noGst.name} only delivers within Manipur, so it can't send to this address.`,
    );
    expect(quote.problems.some((p) => p.startsWith(withGst.name))).toBe(false);

    expectError(
      await rpc(
        "checkout.place",
        { lines: lines(), paymentMethod: "cod", addressId: c.addressId, idempotencyKey: idemKey() },
        c.token,
      ),
      "BAD_REQUEST",
    );
  });

  it("the same cart is fine to a Manipur address", async () => {
    await moveAddress("795006", "MN");
    const quote = await ok<Quote>(
      "checkout.quote",
      { lines: lines(), paymentMethod: "cod", addressId: c.addressId },
      c.token,
    );
    expect(quote.stores.every((s) => s.deliverable)).toBe(true);
    expect(quote.problems.some((p) => p.includes("only delivers within Manipur"))).toBe(false);
  });
});
