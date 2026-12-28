import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type {
  CompareItem,
  DeliveryFeeRule,
  ProductDetail,
  ProductForEdit,
  Quote,
  SellerOrderRow,
  ShopSettings,
  StoreCard,
} from "@toumun/contracts";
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
  type Customer,
  type Shop,
} from "./helpers";

/**
 * The delivery promise before payment (plan-md-gaps CW3, CW5, CW8):
 *  - every delivery fee shown before the cart is the fee checkout charges, after admin rule changes;
 *  - made-to-order items show their own time ("Ready in N days, then delivered"), on the page and in the cart;
 *  - the seller's WhatsApp chat with the customer stays for 7 days after delivery, never for cancelled orders.
 */

const ADMIN_PHONE = "+919800000300";
let admin: string;

/** The customer's map point, pincode and locality, as the websites send it to the catalogue. */
async function pointOf(c: Customer) {
  const [a] = await q<{ lng: number; lat: number; pincode: string; locality: string }>(
    `select ST_X(location::geometry) as lng, ST_Y(location::geometry) as lat, pincode, locality from addresses where id = $1`,
    [c.addressId],
  );
  return { lng: Number(a!.lng), lat: Number(a!.lat), pincode: a!.pincode, locality: a!.locality };
}

beforeAll(async () => {
  admin = await signIn(ADMIN_PHONE);
});

afterAll(async () => {
  await expectBooksAndStockConsistent();
});

describe("CW3: the fee shown before the cart is the fee charged", () => {
  const rules: string[] = [];
  let zoneId: string | null = null;
  let s: Shop;
  let c: Customer;
  let point: Awaited<ReturnType<typeof pointOf>>;
  let v: Shop["variants"][number];
  let slug: string;
  let storeSlug: string;

  beforeAll(async () => {
    s = await shop(101);
    c = await newCustomer();
    point = await pointOf(c);
    // The cheapest item with stock, so the cart stays below the shop's own free-delivery threshold.
    v = s.variants.filter((x) => x.onHand > 3).sort((a, b) => a.pricePaise - b.pricePaise)[0]!;
    const [p] = await q<{ slug: string; store_slug: string }>(
      `select p.slug, st.slug as store_slug from products p join stores st on st.id = p.store_id where p.id = $1`,
      [v.productId],
    );
    slug = p!.slug;
    storeSlug = p!.store_slug;
  });

  afterAll(async () => {
    if (rules.length) await q(`delete from delivery_fee_rules where id = any($1::uuid[])`, [rules]);
    if (zoneId) await q(`delete from delivery_zones where id = $1`, [zoneId]);
  });

  const saveRule = async (input: Record<string, unknown>) => {
    const r = await ok<DeliveryFeeRule>("admin.saveDeliveryFeeRule", input, admin);
    rules.push(r.id);
    return r;
  };

  /** Every place a customer sees this shop's fee before the cart, and the fee the checkout quote charges. */
  async function shown() {
    const [product, store, stores, compare, home, quote] = await Promise.all([
      ok<ProductDetail>("catalog.product", { slug, point }),
      ok<{ store: StoreCard }>("catalog.store", { slug: storeSlug, point }),
      ok<StoreCard[]>("catalog.stores", { point }),
      ok<{ items: CompareItem[] }>("catalog.compare", { ids: [v.productId], point }),
      ok<{ shopsNear: StoreCard[]; trustedSellers: StoreCard[] }>("catalog.home", { point }),
      ok<Quote>(
        "checkout.quote",
        { lines: [{ variantId: v.id, qty: 1 }], paymentMethod: "cod", addressId: c.addressId },
        c.token,
      ),
    ]);
    expect(product.delivery.deliverable).toBe(true);
    const listed = stores.find((x) => x.id === s.storeId);
    const onHome = [...home.shopsNear, ...home.trustedSellers].filter((x) => x.id === s.storeId);
    const fees = {
      product: product.delivery.feePaise,
      productStore: product.store.deliveryFeePaise,
      store: store.store.deliveryFeePaise,
      compare: compare.items[0]!.delivery.feePaise,
      ...(listed ? { stores: listed.deliveryFeePaise } : {}),
      ...Object.fromEntries(onHome.map((x, i) => [`home${i}`, x.deliveryFeePaise])),
    };
    return {
      fees,
      freeAbove: product.delivery.freeAbovePaise,
      storeFreeAbove: store.store.freeDeliveryAbovePaise,
      charged: quote.stores[0]!.deliveryFeePaise,
      chargedFreeAbove: quote.stores[0]!.freeDeliveryAbovePaise,
    };
  }

  const expectAll = (fees: Record<string, number>, value: number) =>
    expect(fees).toEqual(Object.fromEntries(Object.keys(fees).map((k) => [k, value])));

  it("matches with no rule, a platform rule, a zone rule and a shop exception, and the seller sees it", async () => {
    // No rule: the shop's own fee everywhere. The cart stays below any free-delivery threshold set below.
    const before = await shown();
    expectAll(before.fees, before.charged);

    await saveRule({ scope: "platform", feePaise: 2_700, freeAbovePaise: null });
    const platform = await shown();
    expect(platform.charged).toBe(2_700);
    expectAll(platform.fees, 2_700);
    expect(platform.freeAbove).toBeNull();
    expect(platform.chargedFreeAbove).toBeNull();
    const owner = await ok<ShopSettings>("onboarding.settings", {}, s.token);
    expect(owner).toMatchObject({ deliveryFeePaise: 2_700, freeDeliveryAbovePaise: null, deliveryFeeVariesByZone: false });

    // A zone drawn around the customer's address: its rule wins over the platform rule there.
    const [z] = await q<{ id: string }>(
      `insert into delivery_zones (name, area) values ($1,
         ST_Multi(ST_Buffer(ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography, 300)::geometry)::geography) returning id`,
      [`Test zone ${randomUUID().slice(0, 8)}`, point.lng, point.lat],
    );
    zoneId = z!.id;
    await saveRule({ scope: "zone", zoneId, feePaise: 1_900, freeAbovePaise: 9_999_900 });
    const zone = await shown();
    expect(zone.charged).toBe(1_900);
    expectAll(zone.fees, 1_900);
    expect(zone.freeAbove).toBe(9_999_900);
    expect(zone.storeFreeAbove).toBe(9_999_900);
    expect(zone.chargedFreeAbove).toBe(9_999_900);
    // The seller is shown the charge at the shop's own location, and told zones can differ.
    const [inZone] = await q<{ covers: boolean }>(
      `select ST_Covers(z.area, s.location) as covers from delivery_zones z, stores s where z.id = $1 and s.id = $2`,
      [zoneId, s.storeId],
    );
    expect(await ok<ShopSettings>("onboarding.settings", {}, s.token)).toMatchObject({
      deliveryFeePaise: inZone!.covers ? 1_900 : 2_700,
      deliveryFeeVariesByZone: true,
    });

    // A shop exception wins everywhere, for customers and in the seller's read-only view.
    await saveRule({ scope: "store", storeId: s.storeId, feePaise: 1_300, freeAbovePaise: null });
    const exception = await shown();
    expect(exception.charged).toBe(1_300);
    expectAll(exception.fees, 1_300);
    expect(await ok<ShopSettings>("onboarding.settings", {}, s.token)).toMatchObject({
      deliveryFeePaise: 1_300,
      freeDeliveryAbovePaise: null,
      deliveryFeeVariesByZone: false,
    });

    // The order stores the same fee.
    const o = await place(c, [{ variantId: v.id, qty: 1 }], "cod");
    const [so] = await q<{ delivery_fee_paise: string }>(
      `select delivery_fee_paise from seller_orders where order_id = $1`,
      [o.orderId],
    );
    expect(Number(so!.delivery_fee_paise)).toBe(1_300);
    await ok("orders.cancel", { sellerOrderId: o.sellerOrderIds[0], reason: "Changed my mind" }, c.token);
  });
});

describe("CW5: made-to-order items show their own time", () => {
  it("the seeded puan says 'ready in 12 days' on the page and in the cart, and never 'delivery today'", async () => {
    const c = await newCustomer();
    const point = await pointOf(c);
    const [puan] = await q<{ id: string; slug: string; days: number; variant_id: string }>(
      `select p.id, p.slug, p.made_to_order_days as days, v.id as variant_id from products p
       join product_variants v on v.product_id = p.id where p.title = 'Handwoven puan, maroon and black' limit 1`,
    );
    expect(puan!.days).toBe(12);

    const page = await ok<ProductDetail>("catalog.product", { slug: puan!.slug, point });
    expect(page.delivery).toMatchObject({
      deliverable: true,
      madeToOrderDays: 12,
      etaText: "Made to order: ready in 12 days, then delivered",
    });

    const quote = await ok<Quote>(
      "checkout.quote",
      { lines: [{ variantId: puan!.variant_id, qty: 1 }], paymentMethod: "cod", addressId: c.addressId },
      c.token,
    );
    expect(quote.stores[0]).toMatchObject({ etaShort: "Ready in 12 days", express: false });

    const compare = await ok<{ items: CompareItem[] }>("catalog.compare", { ids: [puan!.id], point });
    expect(compare.items[0]!.delivery.etaText).toBe("Made to order: ready in 12 days, then delivered");

    const today = await ok<{ page: { items: { id: string }[] } }>("catalog.search", {
      q: "puan",
      point,
      filters: { deliveryToday: true },
    });
    expect(today.page.items.map((i) => i.id)).not.toContain(puan!.id);
  });

  it("the seller sets, changes and clears the lead time; nonsense is refused", async () => {
    const s = await shop(102);
    const cats = await ok<{ id: string; isSecondHand: boolean; requiresLegalMetrology: boolean }[]>(
      "seller.categories",
      {},
      s.token,
    );
    const cat = cats.find((x) => !x.isSecondHand && !x.requiresLegalMetrology)!;
    const [o] = await q<{ owner_user_id: string }>(`select owner_user_id from sellers where id = $1`, [s.sellerId]);
    const upload = async () => {
      const key = `u/${randomUUID()}`;
      await q(
        `insert into media (owner_type, uploaded_by, storage_key, mime, status) values ('product', $1, $2, 'image/webp', 'ready')`,
        [o!.owner_user_id, key],
      );
      return key;
    };
    const base = { title: "Puan woven to order", categoryId: cat.id, pricePaise: 300_000, mrpPaise: 300_000, onHand: 2, submit: false };

    expectError(
      await rpc("seller.createProduct", { ...base, imageKeys: [await upload()], madeToOrderDays: 0 }, s.token),
      "BAD_REQUEST",
    );
    expectError(
      await rpc("seller.createProduct", { ...base, imageKeys: [await upload()], madeToOrderDays: 61 }, s.token),
      "BAD_REQUEST",
    );
    const created = await ok<{ id: string }>(
      "seller.createProduct",
      { ...base, imageKeys: [await upload()], madeToOrderDays: 10 },
      s.token,
    );
    const p = await ok<ProductForEdit>("seller.product", { id: created.id }, s.token);
    expect(p.madeToOrderDays).toBe(10);

    const edit = {
      id: p.id,
      title: p.title,
      categoryId: p.categoryId,
      description: p.description,
      imageKeys: p.imageKeys,
      submit: false,
    };
    await ok("seller.updateProduct", { ...edit, madeToOrderDays: 14 }, s.token);
    expect((await ok<ProductForEdit>("seller.product", { id: p.id }, s.token)).madeToOrderDays).toBe(14);
    // Older clients that don't send it keep it.
    await ok("seller.updateProduct", edit, s.token);
    expect((await ok<ProductForEdit>("seller.product", { id: p.id }, s.token)).madeToOrderDays).toBe(14);
    await ok("seller.updateProduct", { ...edit, madeToOrderDays: null }, s.token);
    expect((await ok<ProductForEdit>("seller.product", { id: p.id }, s.token)).madeToOrderDays).toBeNull();
    await ok("seller.deleteProduct", { id: p.id }, s.token);
  });
});

describe("CW8: the seller's WhatsApp chat with the customer", () => {
  it("is there while active and for 7 days after delivery, never for a cancelled order", async () => {
    const s = await shop(101);
    const v = [...s.variants].sort((a, b) => b.available - a.available)[0]!;
    const c = await newCustomer();
    const phoneOf = async (tab: "preparing" | "history", id: string) =>
      (await ok<SellerOrderRow[]>("seller.orders", { tab }, s.token)).find((o) => o.id === id)?.customerPhone;

    const o = await place(c, [{ variantId: v.id, qty: 1 }], "cod");
    const so = o.sellerOrderIds[0]!;
    await ok("seller.orderAction", { id: so, action: "accept" }, s.token);
    expect(await phoneOf("preparing", so)).toBe(c.phone);

    // Delivered two days ago (the delivery flow itself is covered in order-flow.test.ts); the held unit leaves with it.
    await q(`update seller_orders set status = 'delivered', delivered_at = now() - interval '2 days' where id = $1`, [so]);
    await q(`update inventory set reserved = reserved - 1, on_hand = on_hand - 1 where variant_id = $1`, [v.id]);
    expect(await phoneOf("history", so)).toBe(c.phone);

    await q(`update seller_orders set delivered_at = now() - interval '7 days' + interval '5 minutes' where id = $1`, [so]);
    expect(await phoneOf("history", so)).toBe(c.phone);
    await q(`update seller_orders set delivered_at = now() - interval '8 days' where id = $1`, [so]);
    expect(await phoneOf("history", so)).toBeNull();

    const cancelled = await place(c, [{ variantId: v.id, qty: 1 }], "cod");
    const cso = cancelled.sellerOrderIds[0]!;
    await ok("orders.cancel", { sellerOrderId: cso, reason: "Changed my mind" }, c.token);
    expect(await phoneOf("history", cso)).toBeNull();
  });
});
