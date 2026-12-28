import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type {
  AdminProductDetail,
  ProductDetail,
  ProductForEdit,
  PromotionRow,
  Quote,
  SellerVariant,
  ShopSettings,
} from "@toumun/contracts";
import { app } from "../src/app";
import {
  expectBooksAndStockConsistent,
  expectError,
  newCustomer,
  ok,
  place,
  q,
  rpc,
  shop,
  signIn,
  type Shop,
} from "./helpers";

type Category = {
  id: string;
  name: string;
  isSecondHand: boolean;
  requiresLegalMetrology: boolean;
  isPhone: boolean;
  lastUsedAt: string | null;
};
type Created = { id: string; slug: string; status: string };

const ADMIN_PHONE = "+919800000300";
const VALID_IMEI = "490154203237518";
const LEGAL = {
  manufacturer: "Lamka Foods, Tuibuong, Churachandpur 795128",
  packer: "",
  importer: "",
  netQuantity: "500 g",
  mfgMonthYear: "Nov 2026",
  bestBefore: "9 months",
  consumerCare: "+91 98000 00104",
};

/** A fresh upload owned by this shop's owner, as /upload/image would leave it. */
async function upload(s: Shop): Promise<string> {
  const key = `u/${randomUUID()}`;
  const [o] = await q<{ owner_user_id: string }>(
    `select owner_user_id from sellers where id = $1`,
    [s.sellerId],
  );
  await q(
    `insert into media (owner_type, uploaded_by, storage_key, mime, status) values ('product', $1, $2, 'image/webp', 'ready')`,
    [o!.owner_user_id, key],
  );
  return key;
}
const uploads = (s: Shop, n: number) => Promise.all(Array.from({ length: n }, () => upload(s)));

describe("seller catalogue editor (S1, S2, S13, AD8)", () => {
  let s: Shop;
  let cats: Category[];
  let plain: Category;
  let packaged: Category;
  let usedPhones: Category;

  beforeAll(async () => {
    s = await shop(103);
    cats = await ok<Category[]>("seller.categories", {}, s.token);
    plain = cats.find((c) => !c.isSecondHand && !c.requiresLegalMetrology)!;
    packaged = cats.find((c) => c.requiresLegalMetrology && !c.isSecondHand)!;
    usedPhones = cats.find((c) => c.isSecondHand && c.isPhone)!;
    expect(plain && packaged && usedPhones).toBeTruthy();
  });

  it("saves a draft without the legal fields, then needs them to send it for approval", async () => {
    const draft = await ok<Created>(
      "seller.createProduct",
      {
        title: "Black sesame, roasted",
        categoryId: packaged.id,
        pricePaise: 12_000,
        mrpPaise: 15_000,
        onHand: 4,
        imageKeys: [await upload(s)],
        submit: false,
      },
      s.token,
    );
    expect(draft.status).toBe("draft");
    const queue = await ok<{ items: { id: string }[] }>(
      "admin.products",
      { queue: "new", q: "Black sesame" },
      await signIn(ADMIN_PHONE),
    );
    expect(queue.items.map((i) => i.id)).not.toContain(draft.id);

    const r = await rpc("seller.submitProduct", { id: draft.id }, s.token);
    expectError(r, "BAD_REQUEST");

    const p = await ok<ProductForEdit>("seller.product", { id: draft.id }, s.token);
    const saved = await ok<{ status: string }>(
      "seller.updateProduct",
      {
        id: p.id,
        title: p.title,
        categoryId: p.categoryId,
        description: "",
        imageKeys: p.imageKeys,
        legal: LEGAL,
        countryOfOrigin: "India",
        submit: false,
      },
      s.token,
    );
    expect(saved.status).toBe("draft");
    expect(await ok("seller.submitProduct", { id: draft.id }, s.token)).toEqual({
      status: "pending_review",
    });
    const after = await ok<{ items: { id: string }[] }>(
      "admin.products",
      { queue: "new", q: "Black sesame" },
      await signIn(ADMIN_PHONE),
    );
    expect(after.items.map((i) => i.id)).toContain(draft.id);

    // Sending a packaged product straight away without the declarations is refused.
    expectError(
      await rpc(
        "seller.createProduct",
        {
          title: "Mustard oil 1 litre",
          categoryId: packaged.id,
          pricePaise: 20_000,
          mrpPaise: 22_000,
          onHand: 2,
          imageKeys: [await upload(s)],
        },
        s.token,
      ),
      "BAD_REQUEST",
    );
  });

  it("creates sizes and colours with the seller's own SKUs, specifications and legal metrology", async () => {
    const sku = `TST-${Date.now() % 1_000_000}`;
    const created = await ok<Created>(
      "seller.createProduct",
      {
        title: "Handloom shawl",
        categoryId: packaged.id,
        pricePaise: 90_000,
        mrpPaise: 100_000,
        onHand: 3,
        variantLabel: "Small",
        colour: "Maroon",
        sku: `${sku}-S`,
        moreVariants: [
          {
            size: "Large",
            colour: "Maroon",
            sku: `${sku}-L`,
            pricePaise: 110_000,
            mrpPaise: 120_000,
            onHand: 2,
          },
        ],
        specs: [
          { key: "material", value: "Cotton" },
          { key: "Weave", value: "Paite puan" },
        ],
        legal: LEGAL,
        countryOfOrigin: "India",
        imageKeys: [await upload(s)],
      },
      s.token,
    );
    expect(created.status).toBe("pending_review");
    const p = await ok<ProductForEdit>("seller.product", { id: created.id }, s.token);
    expect(p.variants.map((v) => [v.size, v.colour, v.sku])).toEqual([
      ["Small", "Maroon", `${sku}-S`],
      ["Large", "Maroon", `${sku}-L`],
    ]);
    expect(p.specs).toEqual(
      expect.arrayContaining([
        { key: "material", value: "Cotton" },
        { key: "Weave", value: "Paite puan" },
      ]),
    );
    expect(p.legal.netQuantity).toBe("500 g");
    expect(p.requiresLegalMetrology).toBe(true);

    // SKUs are unique in the shop.
    expectError(
      await rpc(
        "seller.createProduct",
        {
          title: "Another shawl",
          categoryId: plain.id,
          pricePaise: 1000,
          mrpPaise: 1000,
          onHand: 1,
          sku: `${sku}-l`,
          imageKeys: [await upload(s)],
        },
        s.token,
      ),
      "BAD_REQUEST",
    );
    // Recently used categories come back with a date.
    const again = await ok<Category[]>("seller.categories", {}, s.token);
    expect(again.find((c) => c.id === packaged.id)!.lastUsedAt).not.toBeNull();

    // Once approved, customers see the declarations and specifications.
    await q(`update products set status = 'active' where id = $1`, [created.id]);
    const shown = await ok<ProductDetail>("catalog.product", { slug: created.slug });
    expect(shown.legal).toMatchObject({
      manufacturer: LEGAL.manufacturer,
      netQuantity: "500 g",
      consumerCare: LEGAL.consumerCare,
    });
    expect(shown.attrs).toMatchObject({ material: "Cotton", Weave: "Paite puan" });
    expect(shown.variants).toHaveLength(2);
  });

  it("adds, edits and removes variants; the last one on sale stays", async () => {
    const created = await ok<Created>(
      "seller.createProduct",
      {
        title: "Bamboo basket",
        categoryId: plain.id,
        pricePaise: 30_000,
        mrpPaise: 30_000,
        onHand: 5,
        variantLabel: "Medium",
        imageKeys: [await upload(s)],
      },
      s.token,
    );
    const added = await ok<SellerVariant>(
      "seller.saveVariant",
      {
        productId: created.id,
        variant: {
          size: "Large",
          colour: "",
          sku: "",
          pricePaise: 40_000,
          mrpPaise: 45_000,
          onHand: 2,
        },
      },
      s.token,
    );
    expect(added).toMatchObject({ size: "Large", pricePaise: 40_000, onHand: 2 });
    expect(added.sku).toMatch(/^TB-/);
    expectError(
      await rpc(
        "seller.saveVariant",
        {
          productId: created.id,
          variant: { size: "Large", pricePaise: 40_000, mrpPaise: 45_000, onHand: 1 },
        },
        s.token,
      ),
      "BAD_REQUEST",
    );
    const edited = await ok<SellerVariant>(
      "seller.saveVariant",
      {
        productId: created.id,
        variantId: added.id,
        variant: {
          size: "Large",
          colour: "Natural",
          sku: "BASKET-L",
          pricePaise: 38_000,
          mrpPaise: 45_000,
          onHand: 6,
        },
      },
      s.token,
    );
    expect(edited).toMatchObject({
      label: "Large · Natural",
      sku: "BASKET-L",
      pricePaise: 38_000,
      onHand: 6,
    });

    const p = await ok<ProductForEdit>("seller.product", { id: created.id }, s.token);
    const medium = p.variants.find((v) => v.size === "Medium")!;
    expect(await ok("seller.removeVariant", { variantId: medium.id }, s.token)).toEqual({
      deleted: true,
    });
    expectError(await rpc("seller.removeVariant", { variantId: added.id }, s.token), "BAD_REQUEST");

    // Another shop can't touch these.
    const other = await shop(105);
    expectError(
      await rpc("seller.removeVariant", { variantId: added.id }, other.token),
      "NOT_FOUND",
    );
    expectError(
      await rpc(
        "seller.saveVariant",
        {
          productId: created.id,
          variant: { size: "XL", pricePaise: 1000, mrpPaise: 1000, onHand: 1 },
        },
        other.token,
      ),
      "NOT_FOUND",
    );
  });

  it("asks used phones for a valid IMEI, keeps it from customers and shows it to the reviewer", async () => {
    const base = {
      title: "Used phone, 64 GB",
      categoryId: usedPhones.id,
      pricePaise: 600_000,
      mrpPaise: 600_000,
      onHand: 1,
    };
    const used = {
      condition: "good",
      conditionNote: "Small scratch on the back, battery lasts a day.",
      priceWhenNewPaise: null,
      hasBillAndBox: true,
      ownershipDeclared: true,
      usedAge: "About 2 years",
      warrantyLeft: "",
    };
    expectError(
      await rpc(
        "seller.createProduct",
        { ...base, imageKeys: await uploads(s, 3), secondHand: used },
        s.token,
      ),
      "BAD_REQUEST",
    );
    expectError(
      await rpc(
        "seller.createProduct",
        {
          ...base,
          imageKeys: await uploads(s, 3),
          secondHand: { ...used, imei: "490154203237519" },
        },
        s.token,
      ),
      "BAD_REQUEST",
    );
    const created = await ok<Created>(
      "seller.createProduct",
      { ...base, imageKeys: await uploads(s, 3), secondHand: { ...used, imei: VALID_IMEI } },
      s.token,
    );

    const admin = await ok<AdminProductDetail>(
      "admin.product",
      { id: created.id },
      await signIn(ADMIN_PHONE),
    );
    expect(admin.current.secondHand).toMatchObject({
      imei: VALID_IMEI,
      usedAge: "About 2 years",
      ownershipDeclared: true,
    });

    await q(`update products set status = 'active' where id = $1`, [created.id]);
    const shown = await ok<ProductDetail>("catalog.product", { slug: created.slug });
    expect(shown.secondHand).toMatchObject({ usedAge: "About 2 years", warrantyLeft: null });
    expect(JSON.stringify(shown)).not.toContain(VALID_IMEI);
  });
});

describe("promotion sales, reports and delivery areas (S5, S4, S12)", () => {
  let s: Shop;
  let promoId: string;

  beforeAll(async () => {
    s = await shop(107);
  });

  afterAll(async () => {
    await q(`delete from promotions where id = $1`, [promoId]);
    await q(
      `update stores set delivery_mode = 'radius', delivery_pincodes = '{}', delivery_localities = '{}' where id = $1`,
      [s.storeId],
    );
    await expectBooksAndStockConsistent();
  });

  it("shows the units and money each offer sold", async () => {
    const v = s.variants.find((x) => x.available >= 3 && x.pricePaise >= 1000) ?? s.variants[0]!;
    const created = await ok<PromotionRow>(
      "promotions.create",
      {
        title: "Test week",
        kind: "percent",
        value: 1000,
        productIds: [v.productId],
        startsAt: new Date(Date.now() - 60_000).toISOString(),
        endsAt: new Date(Date.now() + 86_400_000).toISOString(),
      },
      s.token,
    );
    promoId = created.id;
    expect(created).toMatchObject({ unitsSold: 0, salesPaise: 0 });
    await q(`update promotions set status = 'approved' where id = $1`, [promoId]);
    const c = await newCustomer();
    await place(c, [{ variantId: v.id, qty: 2 }], "cod");
    const off = Math.floor((v.pricePaise * 1000) / 10_000);
    const row = (await ok<PromotionRow[]>("promotions.list", {}, s.token)).find(
      (p) => p.id === promoId,
    )!;
    expect(row).toMatchObject({
      unitsSold: 2,
      salesPaise: (v.pricePaise - off) * 2,
      discountPaise: off * 2,
    });
  });

  it("reports sales by product and category with fast and slow movers, and downloads a PDF", async () => {
    const r = await ok<{
      products: { productId: string; movement: string; inStock: number }[];
      categories: unknown[];
    }>("reports.breakdown", { days: 30 }, s.token);
    expect(r.products.length).toBeGreaterThan(0);
    for (const p of r.products) expect(["fast", "steady", "slow"]).toContain(p.movement);

    const pdf = await app.request("/pdf/report?days=30", {
      headers: { authorization: `Bearer ${s.token}` },
    });
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get("content-type")).toBe("application/pdf");
    expect(
      Buffer.from(await pdf.arrayBuffer())
        .subarray(0, 5)
        .toString(),
    ).toBe("%PDF-");
    expect((await app.request("/pdf/report?days=30")).status).toBe(401);
    const c = await newCustomer();
    expect(
      (await app.request("/pdf/report", { headers: { authorization: `Bearer ${c.token}` } }))
        .status,
    ).toBe(403);
    expect(
      (
        await app.request("/pdf/report?days=500", {
          headers: { authorization: `Bearer ${s.token}` },
        })
      ).status,
    ).toBe(400);
  });

  it("delivers only to chosen pincodes or localities when the shop says so", async () => {
    const c = await newCustomer();
    const [addr] = await q<{ pincode: string; locality: string }>(
      `select pincode, locality from addresses where id = $1`,
      [c.addressId],
    );
    const v = s.variants[0]!;
    const quote = () =>
      ok<Quote>(
        "checkout.quote",
        { lines: [{ variantId: v.id, qty: 1 }], paymentMethod: "cod", addressId: c.addressId },
        c.token,
      );
    const settings = await ok<ShopSettings>("onboarding.settings", {}, s.token);
    const base = {
      tagline: settings.tagline,
      story: settings.story,
      phone: settings.phone,
      prepMinutes: settings.prepMinutes,
      deliveryRadiusM: settings.deliveryRadiusM,
      minOrderPaise: settings.minOrderPaise,
      openingHours: settings.openingHours,
    };
    expect((await quote()).stores[0]!.deliverable).toBe(true);

    const otherPin = addr!.pincode === "795006" ? "795128" : "795006";
    const pins = await ok<ShopSettings>(
      "onboarding.updateSettings",
      { ...base, deliveryMode: "pincodes", deliveryPincodes: [otherPin] },
      s.token,
    );
    expect(pins).toMatchObject({ deliveryMode: "pincodes", deliveryPincodes: [otherPin] });
    expect((await quote()).stores[0]!.deliverable).toBe(false);
    expectError(
      await rpc(
        "checkout.place",
        {
          lines: [{ variantId: v.id, qty: 1 }],
          paymentMethod: "cod",
          addressId: c.addressId,
          idempotencyKey: `test-${randomUUID()}`,
        },
        c.token,
      ),
      "BAD_REQUEST",
    );

    await ok(
      "onboarding.updateSettings",
      { ...base, deliveryMode: "zones", deliveryLocalities: [addr!.locality] },
      s.token,
    );
    expect((await quote()).stores[0]!.deliverable).toBe(true);
    expectError(
      await rpc(
        "onboarding.updateSettings",
        { ...base, deliveryMode: "zones", deliveryLocalities: ["Nowhere town"] },
        s.token,
      ),
      "BAD_REQUEST",
    );
    expectError(
      await rpc(
        "onboarding.updateSettings",
        { ...base, deliveryMode: "pincodes", deliveryPincodes: [] },
        s.token,
      ),
      "BAD_REQUEST",
    );

    await ok("onboarding.updateSettings", { ...base, deliveryMode: "radius" }, s.token);
    expect((await quote()).stores[0]!.deliverable).toBe(true);
  });
});
