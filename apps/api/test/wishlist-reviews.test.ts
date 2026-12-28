import { beforeAll, describe, expect, it } from "vitest";
import type {
  AdminReviewReportRow,
  ProductCard,
  ReviewableItem,
  SellerReviewRow,
} from "@toumun/contracts";
import { publicAuthorName } from "../src/modules/account/reviews";
import {
  type Customer,
  expectError,
  newCustomer,
  ok,
  place,
  q,
  rpc,
  type Shop,
  shop,
  signIn,
} from "./helpers";

const ADMIN_PHONE = "+919800000300";

/** Marks every seller order of an order delivered (the delivery flow itself is covered in order-flow.test.ts). */
async function markDelivered(orderId: string) {
  // Packing takes held stock off the shelf; do the same here so the reserved-stock invariant holds.
  await q(
    `update inventory i set on_hand = i.on_hand - oi.qty, reserved = i.reserved - oi.qty
       from order_items oi join seller_orders so on so.id = oi.seller_order_id
      where so.order_id = $1 and so.status not in ('packed', 'ready', 'out_for_delivery', 'delivered')
        and i.variant_id = oi.variant_id`,
    [orderId],
  );
  await q(
    `update seller_orders set status = 'delivered', delivered_at = now() where order_id = $1`,
    [orderId],
  );
}

describe("wishlist", () => {
  let c: Customer;
  let s: Shop;
  beforeAll(async () => {
    c = await newCustomer();
    s = await shop(101);
  });

  it("guests are asked to sign in", async () => {
    expectError(
      await rpc("engagement.addToWishlist", { productId: s.variants[0]!.productId }),
      "UNAUTHORIZED",
    );
    expectError(await rpc("engagement.wishlist", {}), "UNAUTHORIZED");
  });

  it("adds, lists newest first, is idempotent and removes", async () => {
    const [a, b] = [
      s.variants[0]!.productId,
      s.variants.find((v) => v.productId !== s.variants[0]!.productId)!.productId,
    ];
    await ok("engagement.addToWishlist", { productId: a }, c.token);
    await ok("engagement.addToWishlist", { productId: b }, c.token);
    await ok("engagement.addToWishlist", { productId: a }, c.token); // again: no error, no duplicate
    const ids = await ok<string[]>("engagement.wishlistIds", {}, c.token);
    expect(ids).toEqual([b, a]);
    const cards = await ok<ProductCard[]>("engagement.wishlist", {}, c.token);
    expect(cards.map((p) => p.id)).toEqual([b, a]);

    // Another customer's list is separate.
    const other = await newCustomer();
    expect(await ok<string[]>("engagement.wishlistIds", {}, other.token)).toEqual([]);

    await ok("engagement.removeFromWishlist", { productId: a }, c.token);
    expect(await ok<string[]>("engagement.wishlistIds", {}, c.token)).toEqual([b]);
  });

  it("refuses a product that doesn't exist", async () => {
    expectError(
      await rpc(
        "engagement.addToWishlist",
        { productId: "018f4e2a-7c1b-7000-8000-00000000abcd" },
        c.token,
      ),
      "NOT_FOUND",
    );
  });
});

describe("buy again and popular searches", () => {
  it("shows only products from delivered orders", async () => {
    const c = await newCustomer();
    const s = await shop(102);
    const v = s.variants.find((x) => x.available > 2)!;
    expect(await ok<ProductCard[]>("engagement.buyAgain", {}, c.token)).toEqual([]);
    const placed = await place(c, [{ variantId: v.id, qty: 1 }], "cod");
    expect(await ok<ProductCard[]>("engagement.buyAgain", {}, c.token)).toEqual([]);
    await markDelivered(placed.orderId);
    const again = await ok<ProductCard[]>("engagement.buyAgain", {}, c.token);
    expect(again.map((p) => p.id)).toEqual([v.productId]);
  });

  it("lists a query only once several different people searched it", async () => {
    const word = `kwaktest${Date.now() % 100000}`;
    const people = await Promise.all([newCustomer(), newCustomer(), newCustomer()]);
    await ok("engagement.recordSearch", { q: word }, people[0]!.token);
    await ok("engagement.recordSearch", { q: word.toUpperCase() }, people[0]!.token);
    await ok("engagement.recordSearch", { q: word }, people[1]!.token);
    let popular = await ok<string[]>("engagement.popularSearches", { limit: 10 });
    expect(popular.map((x) => x.toLowerCase())).not.toContain(word);
    await ok("engagement.recordSearch", { q: word }, people[2]!.token);
    // Public, so a guest can see it.
    popular = await ok<string[]>("engagement.popularSearches", { limit: 10 });
    expect(popular.map((x) => x.toLowerCase())).toContain(word);
  });
});

describe("listing: delivery today and popularity sort", () => {
  it("delivery today only returns in-stock items from open shops", async () => {
    const r = await ok<{ page: { items: ProductCard[]; total: number } }>("catalog.search", {
      q: "",
      filters: { deliveryToday: true },
      limit: 48,
    });
    expect(r.page.items.every((p) => p.inStock)).toBe(true);
    const closed = await q<{ slug: string }>(`select slug from stores where not is_open`);
    expect(r.page.items.some((p) => closed.some((s) => s.slug === p.store.slug))).toBe(false);
  });

  it("sorts by units sold", async () => {
    const r = await ok<{ page: { items: ProductCard[] } }>("catalog.search", {
      q: "",
      sort: "popular",
      limit: 24,
    });
    const ids = r.page.items.map((p) => p.id);
    const sold = await q<{ id: string; sold_count: number }>(
      `select id, sold_count from products where id = any($1::uuid[])`,
      [ids],
    );
    const by = new Map(sold.map((x) => [x.id, x.sold_count]));
    const counts = ids.map((id) => by.get(id)!);
    expect([...counts].sort((a, b) => b - a)).toEqual(counts);
  });
});

describe("reviews", () => {
  let c: Customer;
  let s: Shop;
  let orderId: string;
  let item: ReviewableItem;
  let reviewId: string;

  beforeAll(async () => {
    c = await newCustomer();
    await ok("account.updateName", { name: "Lalremruati Hmar" }, c.token);
    s = await shop(103);
    const v = s.variants.find((x) => x.available > 2)!;
    orderId = (await place(c, [{ variantId: v.id, qty: 1 }], "cod")).orderId;
  });

  it("can't review before delivery", async () => {
    expect(await ok<ReviewableItem[]>("account.reviewable", { orderId }, c.token)).toEqual([]);
    const [oi] = await q<{ id: string }>(
      `select oi.id from order_items oi join seller_orders so on so.id = oi.seller_order_id where so.order_id = $1`,
      [orderId],
    );
    expectError(
      await rpc("account.createReview", { orderItemId: oi!.id, rating: 5, body: "" }, c.token),
      "BAD_REQUEST",
    );
  });

  it("reviews a delivered item once, as a verified purchase with a short name", async () => {
    await markDelivered(orderId);
    [item] = await ok<ReviewableItem[]>("account.reviewable", { orderId }, c.token);
    expect(item!.review).toBeNull();

    // Someone else can't review my item.
    const stranger = await newCustomer();
    expectError(
      await rpc(
        "account.createReview",
        { orderItemId: item!.orderItemId, rating: 1, body: "x" },
        stranger.token,
      ),
      "NOT_FOUND",
    );

    reviewId = (
      await ok<{ id: string }>(
        "account.createReview",
        { orderItemId: item!.orderItemId, rating: 4, body: "Fresh and well packed" },
        c.token,
      )
    ).id;
    expectError(
      await rpc(
        "account.createReview",
        { orderItemId: item!.orderItemId, rating: 5, body: "Again" },
        c.token,
      ),
      "CONFLICT",
    );

    const [row] = await q<{ author_name: string; order_item_id: string }>(
      `select author_name, order_item_id from reviews where id = $1`,
      [reviewId],
    );
    expect(row!.author_name).toBe("Lalremruati H.");
    const detail = await ok<{ reviews: { id: string; verified: boolean; edited: boolean }[] }>(
      "catalog.product",
      { slug: item!.productSlug },
    );
    const mine = detail.reviews.find((r) => r.id === reviewId)!;
    expect(mine).toMatchObject({ verified: true, edited: false });

    const [again] = await ok<ReviewableItem[]>("account.reviewable", { orderId }, c.token);
    expect(again!.review).toMatchObject({ id: reviewId, rating: 4 });
  });

  it("the author edits their own review; others can't", async () => {
    const other = await newCustomer();
    expectError(
      await rpc("account.updateReview", { id: reviewId, rating: 1, body: "hacked" }, other.token),
      "NOT_FOUND",
    );
    await ok(
      "account.updateReview",
      { id: reviewId, rating: 5, body: "Even better the second time" },
      c.token,
    );
    const detail = await ok<{ reviews: { id: string; edited: boolean; rating: number }[] }>(
      "catalog.product",
      { slug: item.productSlug },
    );
    expect(detail.reviews.find((r) => r.id === reviewId)).toMatchObject({
      edited: true,
      rating: 5,
    });
  });

  it("customers report others' reviews (not their own), once each", async () => {
    expectError(
      await rpc("account.reportReview", { reviewId, reason: "spam" }, c.token),
      "BAD_REQUEST",
    );
    const reporter = await newCustomer();
    await ok(
      "account.reportReview",
      { reviewId, reason: "spam", note: "Looks copied" },
      reporter.token,
    );
    await ok("account.reportReview", { reviewId, reason: "abusive" }, reporter.token);
    const n = await q<{ n: number }>(
      `select count(*)::int as n from review_reports where review_id = $1`,
      [reviewId],
    );
    expect(n[0]!.n).toBe(1);
  });

  it("a shop reports reviews of its own products only", async () => {
    const otherShop = await shop(104);
    expectError(
      await rpc("reviews.report", { reviewId, reason: "abusive" }, otherShop.token),
      "NOT_FOUND",
    );
    expectError(await rpc("reviews.report", { reviewId, reason: "abusive" }, c.token), "FORBIDDEN");
    await ok("reviews.report", { reviewId, reason: "abusive", note: "Insults our staff" }, s.token);
    const list = await ok<SellerReviewRow[]>("reviews.list", {}, s.token);
    expect(list.find((r) => r.id === reviewId)).toMatchObject({ reported: true, verified: true });
  });

  it("only admins see the queue; hiding takes the review down and restoring brings it back", async () => {
    expectError(await rpc("admin.reviewReports", {}, c.token), "FORBIDDEN");
    expectError(
      await rpc("admin.reviewReportDecision", { reviewId, decision: "hide" }, s.token),
      "FORBIDDEN",
    );

    const admin = await signIn(ADMIN_PHONE);
    const queue = await ok<{ items: AdminReviewReportRow[]; counts: { open: number } }>(
      "admin.reviewReports",
      {},
      admin,
    );
    const entry = queue.items.find((x) => x.reviewId === reviewId)!;
    expect(entry.reports.map((r) => r.reporterRole).sort()).toEqual(["customer", "seller"]);
    expect(queue.counts.open).toBeGreaterThanOrEqual(1);

    await ok(
      "admin.reviewReportDecision",
      { reviewId, decision: "hide", note: "Abusive language" },
      admin,
    );
    let detail = await ok<{ reviews: { id: string }[] }>("catalog.product", {
      slug: item.productSlug,
    });
    expect(detail.reviews.some((r) => r.id === reviewId)).toBe(false);
    const upheld = await ok<{ items: AdminReviewReportRow[] }>(
      "admin.reviewReports",
      { status: "upheld" },
      admin,
    );
    expect(upheld.items.find((x) => x.reviewId === reviewId)?.decisionNote).toBe(
      "Abusive language",
    );
    const logs = await q(
      `select 1 from audit_logs where entity_type = 'review' and entity_id = $1 and action = 'review.hide'`,
      [reviewId],
    );
    expect(logs.length).toBe(1);

    await ok("admin.reviewReportDecision", { reviewId, decision: "restore" }, admin);
    detail = await ok<{ reviews: { id: string }[] }>("catalog.product", { slug: item.productSlug });
    expect(detail.reviews.some((r) => r.id === reviewId)).toBe(true);
    expectError(
      await rpc("admin.reviewReportDecision", { reviewId, decision: "keep" }, admin),
      "BAD_REQUEST",
    );
  });

  it("never shows a full name or a phone number", () => {
    expect(publicAuthorName("Mary")).toBe("Mary");
    expect(publicAuthorName("  Thang  Lian  Mung ")).toBe("Thang M.");
    expect(publicAuthorName("+91 98000 00001")).toBe("NEIKart customer");
    expect(publicAuthorName(null)).toBe("NEIKart customer");
  });
});
