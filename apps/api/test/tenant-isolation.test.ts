import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import type { Address, OrderSummary, SellerHome, SellerOrderRow, SellerProduct } from "@toumun/contracts";
import { expectBooksAndStockConsistent, expectError, idemKey, newCustomer, ok, place, q, rpc, sellerOrderStatus, shop, type Customer, type Placed, type Shop } from "./helpers";

const TABS = ["new", "preparing", "ready", "history"] as const;
const ACTIONS = ["accept", "reject", "pack", "ready", "cancel"] as const;

describe("shop A cannot see or change shop B", () => {
  let a: Shop;
  let b: Shop;
  let orderAtA: Placed;
  let orderAtB: Placed;

  beforeAll(async () => {
    [a, b] = await Promise.all([shop(101), shop(102)]);
    const [x, y] = await Promise.all([newCustomer(), newCustomer()]);
    orderAtA = await place(x, [{ variantId: a.variants[0]!.id, qty: 1 }], "cod");
    orderAtB = await place(y, [{ variantId: b.variants[0]!.id, qty: 1 }], "cod");
    expect(await sellerOrderStatus(orderAtB.sellerOrderIds[0]!)).toBe("confirmed");
  });

  it("each shop's order tabs hold only its own orders", async () => {
    const seen = { a: new Set<string>(), b: new Set<string>() };
    for (const tab of TABS) {
      for (const o of await ok<SellerOrderRow[]>("seller.orders", { tab }, a.token)) seen.a.add(o.id);
      for (const o of await ok<SellerOrderRow[]>("seller.orders", { tab }, b.token)) seen.b.add(o.id);
    }
    expect(seen.a.has(orderAtA.sellerOrderIds[0]!)).toBe(true);
    expect(seen.b.has(orderAtB.sellerOrderIds[0]!)).toBe(true);
    expect(seen.a.has(orderAtB.sellerOrderIds[0]!)).toBe(false);
    expect(seen.b.has(orderAtA.sellerOrderIds[0]!)).toBe(false);
    const foreign = await q(`select id from seller_orders where id = any($1::uuid[]) and store_id <> $2`, [[...seen.a], a.storeId]);
    expect(foreign).toEqual([]);
  });

  it.each(ACTIONS)("A cannot %s B's order (NOT_FOUND, nothing changes)", async (action) => {
    const id = orderAtB.sellerOrderIds[0]!;
    const before = await q(`select status, version, reject_reason, cancel_reason from seller_orders where id = $1`, [id]);
    expectError(await rpc("seller.orderAction", { id, action, reason: "Out of stock" }, a.token), "NOT_FOUND");
    expect(await q(`select status, version, reject_reason, cancel_reason from seller_orders where id = $1`, [id])).toEqual(before);
    expect(await q(`select 1 from order_status_history where seller_order_id = $1 and actor_type = 'seller'`, [id])).toEqual([]);
  });

  it("B can act on its own order (the same call works for the owner)", async () => {
    const row = await ok<SellerOrderRow>("seller.orderAction", { id: orderAtB.sellerOrderIds[0]!, action: "accept" }, b.token);
    expect(row.status).toBe("accepted");
  });

  it("A cannot change B's variant price or stock", async () => {
    const v = b.variants[0]!;
    const before = await q(`select v.price_paise, v.mrp_paise, v.is_active, i.on_hand, i.reserved from product_variants v join inventory i on i.variant_id = v.id where v.id = $1`, [v.id]);
    expectError(await rpc("seller.updateVariant", { variantId: v.id, pricePaise: 100, mrpPaise: 100, onHand: 0, isActive: false }, a.token), "NOT_FOUND");
    expect(await q(`select v.price_paise, v.mrp_paise, v.is_active, i.on_hand, i.reserved from product_variants v join inventory i on i.variant_id = v.id where v.id = $1`, [v.id])).toEqual(before);
    expect(await q(`select 1 from price_history where variant_id = $1 and price_paise = 100`, [v.id])).toEqual([]);
  });

  it("A cannot hide or show B's product", async () => {
    const productId = b.variants[0]!.productId;
    for (const visible of [false, true]) {
      const r = await rpc("seller.setProductVisible", { productId, visible }, a.token);
      expect(r.status, JSON.stringify(r.body)).toBeGreaterThanOrEqual(400);
      expect(r.status).toBeLessThan(500);
    }
    expect(await q(`select status from products where id = $1`, [productId])).toEqual([{ status: "active" }]);
  });

  it("each shop's product list holds only its own products, whatever the filter", async () => {
    for (const filter of ["all", "low", "out", "hidden"]) {
      const mine = await ok<SellerProduct[]>("seller.products", { filter }, a.token);
      const ids = mine.map((p) => p.id);
      const foreign = await q(`select id from products where id = any($1::uuid[]) and store_id <> $2`, [ids, a.storeId]);
      expect(foreign, filter).toEqual([]);
    }
    const all = await ok<SellerProduct[]>("seller.products", {}, a.token);
    expect(all.length).toBe(new Set(a.variants.map((v) => v.productId)).size);
    const bTitle = b.variants[0]!.title;
    expect(await ok<SellerProduct[]>("seller.products", { q: bTitle }, a.token)).toEqual([]);
    expect((await ok<SellerProduct[]>("seller.products", { q: bTitle }, b.token)).length).toBeGreaterThan(0);
  });

  it("payout lines and the balance belong to the calling shop only", async () => {
    const [so] = await q<{ sub_order_no: string }>(`select sub_order_no from seller_orders where id = $1`, [orderAtB.sellerOrderIds[0]!]);
    const [mineSo] = await q<{ sub_order_no: string }>(`select sub_order_no from seller_orders where id = $1`, [orderAtA.sellerOrderIds[0]!]);
    const pa = await ok<{ lines: { subOrderNo: string }[] }>("seller.payouts", {}, a.token);
    const pb = await ok<{ lines: { subOrderNo: string }[] }>("seller.payouts", {}, b.token);
    expect(pa.lines.map((l) => l.subOrderNo)).toContain(mineSo!.sub_order_no);
    expect(pa.lines.map((l) => l.subOrderNo)).not.toContain(so!.sub_order_no);
    expect(pb.lines.map((l) => l.subOrderNo)).toContain(so!.sub_order_no);
    expect(pb.lines.map((l) => l.subOrderNo)).not.toContain(mineSo!.sub_order_no);
  });

  it("the dashboard describes the calling shop", async () => {
    const ha = await ok<SellerHome>("seller.home", {}, a.token);
    const hb = await ok<SellerHome>("seller.home", {}, b.token);
    expect(ha.store.id).toBe(a.storeId);
    expect(ha.seller.id).toBe(a.sellerId);
    expect(hb.store.id).toBe(b.storeId);
    const [n] = await q<{ n: number }>(`select count(*)::int as n from seller_orders where store_id = $1 and status = 'confirmed'`, [a.storeId]);
    expect(ha.counts.new).toBe(n!.n);
  });

  it("opening or closing a shop changes only that shop", async () => {
    await ok("seller.setOpen", { isOpen: false }, a.token);
    try {
      expect(await q(`select is_open from stores where id = $1`, [a.storeId])).toEqual([{ is_open: false }]);
      expect(await q(`select count(*)::int as n from stores where not is_open`)).toEqual([{ n: 1 }]);
    } finally {
      await ok("seller.setOpen", { isOpen: true }, a.token);
    }
  });

  it("A cannot attach a photo B uploaded to its own product", async () => {
    const key = `u/${randomUUID()}`;
    const [owner] = await q<{ id: string }>(`select id from users where phone_number = $1`, [b.phone]);
    await q(`insert into media (owner_type, uploaded_by, storage_key, mime, width, height, bytes, status) values ('product', $1, $2, 'image/webp', 1600, 1600, 1000, 'ready')`, [owner!.id, key]);
    const [cat] = await ok<{ id: string }[]>("seller.categories", {}, a.token);
    const before = await q(`select count(*)::int as n from products where store_id = $1`, [a.storeId]);
    expectError(await rpc("seller.createProduct", { title: "Borrowed photo", categoryId: cat!.id, pricePaise: 1000, mrpPaise: 1000, onHand: 1, imageKeys: [key] }, a.token), "BAD_REQUEST");
    expect(await q(`select count(*)::int as n from products where store_id = $1`, [a.storeId])).toEqual(before);
    expect(await q(`select owner_id from media where storage_key = $1`, [key])).toEqual([{ owner_id: null }]);
  });

  it("a shop owner cannot open a customer's order through the customer API", async () => {
    expectError(await rpc("orders.get", { id: orderAtB.orderId }, b.token), "NOT_FOUND");
    expectError(await rpc("orders.cancel", { sellerOrderId: orderAtB.sellerOrderIds[0]!, reason: "Not mine" }, b.token), "NOT_FOUND");
  });

  // phase3plan.md section 10 (19 Dec): the seller's stock, reviews, promotions and reports pages.
  describe("stock, reviews, promotions and reports pages", () => {
    const skus = async (storeId: string) =>
      new Set((await q<{ sku: string }>(`select v.sku from product_variants v join products p on p.id = v.product_id where p.store_id = $1`, [storeId])).map((r) => r.sku));

    it("stock: each shop lists only its own variants, and cannot change or read B's stock history", async () => {
      const [mineSkus, theirSkus] = await Promise.all([skus(a.storeId), skus(b.storeId)]);
      for (const filter of ["all", "low", "out"] as const) {
        const rows = await ok<{ variantId: string; sku: string }[]>("stock.list", { filter }, a.token);
        expect(rows.every((r) => mineSkus.has(r.sku)), filter).toBe(true);
        expect(rows.some((r) => theirSkus.has(r.sku)), filter).toBe(false);
      }
      const v = b.variants[0]!;
      const before = await q(`select on_hand, reserved from inventory where variant_id = $1`, [v.id]);
      const upd = await rpc("stock.update", { variantId: v.id, onHand: 0 }, a.token);
      expect(upd.status, JSON.stringify(upd.body)).toBeGreaterThanOrEqual(400);
      expect(upd.status).toBeLessThan(500);
      expect(await q(`select on_hand, reserved from inventory where variant_id = $1`, [v.id])).toEqual(before);
      const moves = await rpc<unknown[]>("stock.movements", { variantId: v.id }, a.token);
      if (moves.status === 200) expect(moves.body).toEqual([]);
      else expect(moves.status).toBeLessThan(500);
    });

    it("reviews: A doesn't see B's reviews and can't reply to or report them", async () => {
      const [buyer] = await q<{ id: string }>(`select id from users where phone_number = $1`, [b.phone]);
      const [review] = await q<{ id: string }>(
        `insert into reviews (product_id, user_id, author_name, rating, body) values ($1, $2, 'Test buyer', 4, 'Good rice, delivered fast.') returning id`,
        [b.variants[0]!.productId, buyer!.id],
      );
      try {
        expect((await ok<{ id: string }[]>("reviews.list", {}, a.token)).map((r) => r.id)).not.toContain(review!.id);
        expect((await ok<{ id: string }[]>("reviews.list", {}, b.token)).map((r) => r.id)).toContain(review!.id);
        const reply = await rpc("reviews.reply", { reviewId: review!.id, reply: "Thanks from shop A" }, a.token);
        expect(reply.status).toBeGreaterThanOrEqual(400);
        expect(reply.status).toBeLessThan(500);
        expect(await q(`select seller_reply from reviews where id = $1`, [review!.id])).toEqual([{ seller_reply: null }]);
        const report = await rpc("reviews.report", { reviewId: review!.id, reason: "spam" }, a.token);
        expect(report.status).toBeGreaterThanOrEqual(400);
        expect(report.status).toBeLessThan(500);
      } finally {
        await q(`delete from review_reports where review_id = $1`, [review!.id]);
        await q(`delete from reviews where id = $1`, [review!.id]);
      }
    });

    it("promotions: A doesn't see B's offers, can't read, change or end them, and can't put B's products in its own", async () => {
      const startsAt = new Date(Date.now() + 86_400_000).toISOString();
      const endsAt = new Date(Date.now() + 8 * 86_400_000).toISOString();
      const promo = await ok<{ id: string }>(
        "promotions.create",
        { title: "B's weekend offer", kind: "percent", value: 1000, productIds: [b.variants[0]!.productId], startsAt, endsAt },
        b.token,
      );
      try {
        expect((await ok<{ id: string }[]>("promotions.list", {}, a.token)).map((p) => p.id)).not.toContain(promo.id);
        for (const [path, input] of [
          ["promotions.products", { id: promo.id }],
          ["promotions.pause", { id: promo.id }],
          ["promotions.update", { id: promo.id, title: "Hijacked", kind: "percent", value: 9000, productIds: [a.variants[0]!.productId], startsAt, endsAt }],
        ] as const) {
          const r = await rpc(path, input, a.token);
          expect(r.status, `${path}: ${JSON.stringify(r.body)}`).toBeGreaterThanOrEqual(400);
          expect(r.status).toBeLessThan(500);
        }
        expect(await q(`select title, value from promotions where id = $1`, [promo.id])).toEqual([{ title: "B's weekend offer", value: 1000 }]);
        const borrow = await rpc(
          "promotions.create",
          { title: "A borrows B's product", kind: "flat", value: 100, productIds: [b.variants[0]!.productId], startsAt, endsAt },
          a.token,
        );
        expect(borrow.status, JSON.stringify(borrow.body)).toBeGreaterThanOrEqual(400);
        expect(borrow.status).toBeLessThan(500);
      } finally {
        await q(`delete from promotion_products where promotion_id = $1`, [promo.id]);
        await q(`delete from promotions where id = $1`, [promo.id]);
      }
    });

    it("reports: sales, stock and product breakdowns cover the calling shop only", async () => {
      const [mineSkus, theirSkus] = await Promise.all([skus(a.storeId), skus(b.storeId)]);
      const stock = await ok<{ sku: string }[]>("reports.stock", {}, a.token);
      expect(stock.length).toBeGreaterThan(0);
      expect(stock.every((r) => mineSkus.has(r.sku))).toBe(true);
      expect(stock.some((r) => theirSkus.has(r.sku))).toBe(false);

      const breakdown = await ok<{ products: { productId: string }[] }>("reports.breakdown", { days: 90 }, a.token);
      const foreign = await q(`select id from products where id = any($1::uuid[]) and store_id <> $2`, [breakdown.products.map((p) => p.productId), a.storeId]);
      expect(foreign).toEqual([]);

      // Sales: A's totals match A's own orders in the database, never B's.
      const sales = await ok<{ orders: number }[]>("reports.sales", { days: 90 }, a.token);
      const [own] = await q<{ n: number }>(
        `select count(*)::int as n from seller_orders where store_id = $1 and created_at > now() - interval '90 days' and status not in ('cancelled', 'rejected')`,
        [a.storeId],
      );
      expect(sales.reduce((t, d) => t + d.orders, 0)).toBeLessThanOrEqual(own!.n);
    });
  });
});

describe("customer A cannot see or change customer B", () => {
  let a: Customer;
  let b: Customer;
  let s: Shop;
  let bOrder: Placed;

  beforeAll(async () => {
    [a, b, s] = await Promise.all([newCustomer(), newCustomer(), shop(101)]);
    bOrder = await place(b, [{ variantId: s.variants[0]!.id, qty: 1 }], "cod");
  });

  it("orders.get on B's order is NOT_FOUND", async () => {
    expectError(await rpc("orders.get", { id: bOrder.orderId }, a.token), "NOT_FOUND");
    expect((await rpc("orders.get", { id: bOrder.orderId }, b.token)).status).toBe(200);
  });

  it("orders.list never shows B's order", async () => {
    expect(await ok<OrderSummary[]>("orders.list", {}, a.token)).toEqual([]);
    expect((await ok<OrderSummary[]>("orders.list", {}, b.token)).map((o) => o.id)).toEqual([bOrder.orderId]);
  });

  it("orders.cancel on B's order is NOT_FOUND and the order stays as it was", async () => {
    expectError(await rpc("orders.cancel", { sellerOrderId: bOrder.sellerOrderIds[0]!, reason: "Not my order" }, a.token), "NOT_FOUND");
    expect(await sellerOrderStatus(bOrder.sellerOrderIds[0]!)).toBe("confirmed");
  });

  it("B's address cannot be used at checkout, in a quote, or removed", async () => {
    const lines = [{ variantId: s.variants[0]!.id, qty: 1 }];
    expectError(await rpc("checkout.place", { lines, paymentMethod: "cod", addressId: b.addressId, idempotencyKey: idemKey() }, a.token), "NOT_FOUND");
    expectError(await rpc("checkout.quote", { lines, addressId: b.addressId }, a.token), "NOT_FOUND");
    expectError(await rpc("account.removeAddress", { id: b.addressId }, a.token), "NOT_FOUND");
    expect(await q(`select deleted_at, is_default from addresses where id = $1`, [b.addressId])).toEqual([{ deleted_at: null, is_default: true }]);
    expect(await q(`select 1 from orders where user_id = $1`, [a.userId])).toEqual([]);
  });

  it("address lists are per person, and adding a default address leaves other people's defaults alone", async () => {
    const mine = await ok<Address[]>("account.addresses", {}, a.token);
    expect(mine.map((x) => x.id)).toEqual([a.addressId]);
    const [loc] = await q<{ id: string }>(`select id from localities where name = 'Bungmual'`);
    await ok("account.addAddress", { name: "Second Home", phone: a.phone, line1: "House 2", landmark: "Opposite the school", localityId: loc!.id, makeDefault: true }, a.token);
    expect(await q(`select is_default from addresses where id = $1`, [b.addressId])).toEqual([{ is_default: true }]);
    expect((await ok<Address[]>("account.addresses", {}, a.token)).filter((x) => x.isDefault).length).toBe(1);
  });

  it("a removed address can no longer be used to order", async () => {
    const c = await newCustomer();
    await ok("account.removeAddress", { id: c.addressId }, c.token);
    expectError(await rpc("checkout.place", { lines: [{ variantId: s.variants[0]!.id, qty: 1 }], paymentMethod: "cod", addressId: c.addressId, idempotencyKey: idemKey() }, c.token), "NOT_FOUND");
    expectError(await rpc("account.removeAddress", { id: c.addressId }, c.token), "NOT_FOUND");
  });

  it("updateName changes only the caller", async () => {
    await ok("account.updateName", { name: "Renamed Person" }, a.token);
    expect(await q(`select name from users where id = $1`, [a.userId])).toEqual([{ name: "Renamed Person" }]);
    expect(await q(`select count(*)::int as n from users where name = 'Renamed Person'`)).toEqual([{ n: 1 }]);
  });

  it("A cannot pay for, or settle, B's online order", async () => {
    const online = await place(b, [{ variantId: s.variants[1]!.id, qty: 1 }], "online");
    expectError(await rpc("checkout.simulatePayment", { orderId: online.orderId, outcome: "success" }, a.token), "NOT_FOUND");
    expectError(await rpc("checkout.confirmPayment", { orderId: online.orderId, providerOrderId: online.payment!.providerOrderId }, a.token), "NOT_FOUND");
    expect(await sellerOrderStatus(online.sellerOrderIds[0]!)).toBe("payment_pending");
  });
});

describe("after the isolation tests", () => {
  it("books and stock still add up", expectBooksAndStockConsistent);
});
