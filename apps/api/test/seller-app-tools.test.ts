import { beforeAll, describe, expect, it } from "vitest";
import type { PromotionRow, ReviewableItem, SellerReviewRow, StockRow } from "@toumun/contracts";
import {
  expectError,
  idemKey,
  newCustomer,
  ok,
  place,
  q,
  rpc,
  shop,
  stock,
  type Shop,
} from "./helpers";

/** Seller app tools (docs/phase1-gaps.md SA1, SA7): one reply per review, offline stock edits, editing offers. */

describe("seller replies to a review once", () => {
  let s: Shop;
  let reviewId: string;

  beforeAll(async () => {
    s = await shop(106);
    const c = await newCustomer();
    const v = s.variants.find((x) => x.available > 2)!;
    const { orderId } = await place(c, [{ variantId: v.id, qty: 1 }], "cod");
    // Delivered (the delivery flow itself is covered in order-flow.test.ts); the held unit leaves the shop with it.
    await q(
      `update seller_orders set status = 'delivered', delivered_at = now() where order_id = $1`,
      [orderId],
    );
    await q(
      `update inventory set reserved = reserved - 1, on_hand = on_hand - 1 where variant_id = $1`,
      [v.id],
    );
    const [item] = await ok<ReviewableItem[]>("account.reviewable", { orderId }, c.token);
    reviewId = (
      await ok<{ id: string }>(
        "account.createReview",
        { orderItemId: item!.orderItemId, rating: 3, body: "Good, a little late" },
        c.token,
      )
    ).id;
  });

  it("saves the first reply and refuses a second, keeping the first", async () => {
    const row = await ok<SellerReviewRow>(
      "reviews.reply",
      { reviewId, reply: "Thank you, we'll be quicker next time." },
      s.token,
    );
    expect(row.sellerReply).toBe("Thank you, we'll be quicker next time.");
    expectError(
      await rpc("reviews.reply", { reviewId, reply: "Changed my mind" }, s.token),
      "CONFLICT",
    );
    const [db] = await q<{ seller_reply: string }>(
      `select seller_reply from reviews where id = $1`,
      [reviewId],
    );
    expect(db!.seller_reply).toBe("Thank you, we'll be quicker next time.");
  });

  it("another shop can't reply to it", async () => {
    const other = await shop(104);
    expectError(
      await rpc("reviews.reply", { reviewId, reply: "Hello there" }, other.token),
      "BAD_REQUEST",
    );
  });
});

describe("stock edits with an idempotency key (offline queue)", () => {
  let s: Shop;
  let variantId: string;

  beforeAll(async () => {
    s = await shop(106);
    variantId = s.variants[s.variants.length - 1]!.id;
  });

  it("applies a replayed edit once, even after a later edit", async () => {
    const before = await stock(variantId);
    const key = idemKey();
    const target = before.reserved + 7;
    const first = await ok<StockRow>(
      "stock.update",
      { variantId, onHand: target, idempotencyKey: key },
      s.token,
    );
    expect(first.onHand).toBe(target);
    const moves = async () =>
      (
        await q<{ n: number }>(
          `select count(*)::int as n from inventory_movements where variant_id = $1`,
          [variantId],
        )
      )[0]!.n;
    const afterFirst = await moves();

    // A newer edit, then the old one is replayed (its answer was lost): stock stays at the newer value.
    await ok("stock.update", { variantId, onHand: target + 3, idempotencyKey: idemKey() }, s.token);
    await ok("stock.update", { variantId, onHand: target, idempotencyKey: key }, s.token);
    expect((await stock(variantId)).onHand).toBe(target + 3);
    expect(await moves()).toBe(afterFirst + 1);

    // The same key with different details is refused.
    expectError(
      await rpc("stock.update", { variantId, onHand: target + 1, idempotencyKey: key }, s.token),
      "CONFLICT",
    );
    await ok("stock.update", { variantId, onHand: before.onHand }, s.token);
  });

  it("still refuses going below what orders hold, and other shops' stock", async () => {
    const other = await shop(104);
    expectError(
      await rpc("stock.update", { variantId, onHand: 1, idempotencyKey: idemKey() }, other.token),
      "BAD_REQUEST",
    );
    const { reserved } = await stock(variantId);
    if (reserved > 0)
      expectError(
        await rpc(
          "stock.update",
          { variantId, onHand: reserved - 1, idempotencyKey: idemKey() },
          s.token,
        ),
        "BAD_REQUEST",
      );
  });
});

describe("editing an offer", () => {
  let s: Shop;
  const window = () => ({
    startsAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
    endsAt: new Date(Date.now() + 31 * 86_400_000).toISOString(),
  });

  beforeAll(async () => {
    s = await shop(106);
  });

  it("changes a waiting offer and its products; it stays waiting for review", async () => {
    const [p1, p2] = [...new Set(s.variants.map((v) => v.productId))];
    const created = await ok<PromotionRow>(
      "promotions.create",
      { title: "Test edit offer", kind: "percent", value: 1000, productIds: [p1], ...window() },
      s.token,
    );
    const edited = await ok<PromotionRow>(
      "promotions.update",
      {
        id: created.id,
        title: "Test edit offer, bigger",
        kind: "flat",
        value: 5_000,
        productIds: [p1, p2 ?? p1],
        ...window(),
      },
      s.token,
    );
    expect(edited).toMatchObject({
      title: "Test edit offer, bigger",
      kind: "flat",
      value: 5_000,
      status: "pending_review",
    });
    expect((await ok<string[]>("promotions.products", { id: created.id }, s.token)).sort()).toEqual(
      [...new Set([p1, p2 ?? p1])].sort(),
    );

    // Another shop can't see or change it.
    const other = await shop(104);
    expectError(await rpc("promotions.products", { id: created.id }, other.token), "NOT_FOUND");
    expectError(
      await rpc(
        "promotions.update",
        {
          id: created.id,
          title: "Hijack",
          kind: "percent",
          value: 100,
          productIds: [p1],
          ...window(),
        },
        other.token,
      ),
      "BAD_REQUEST", // p1 isn't in their shop
    );

    // Approved offers can't be changed, only ended.
    await q(`update promotions set status = 'approved' where id = $1`, [created.id]);
    expectError(
      await rpc(
        "promotions.update",
        {
          id: created.id,
          title: "Sneaky change",
          kind: "percent",
          value: 9000,
          productIds: [p1],
          ...window(),
        },
        s.token,
      ),
      "CONFLICT",
    );
    expect((await ok<PromotionRow>("promotions.pause", { id: created.id }, s.token)).status).toBe(
      "ended",
    );
  });

  it("a not-approved offer goes back for review when edited", async () => {
    const p1 = s.variants[0]!.productId;
    const created = await ok<PromotionRow>(
      "promotions.create",
      { title: "Rejected offer", kind: "percent", value: 9000, productIds: [p1], ...window() },
      s.token,
    );
    await q(
      `update promotions set status = 'rejected', reject_reason = 'Too steep' where id = $1`,
      [created.id],
    );
    const edited = await ok<PromotionRow>(
      "promotions.update",
      {
        id: created.id,
        title: "Rejected offer, fixed",
        kind: "percent",
        value: 2000,
        productIds: [p1],
        ...window(),
      },
      s.token,
    );
    expect(edited).toMatchObject({ status: "pending_review", rejectReason: null });
    await ok("promotions.pause", { id: created.id }, s.token);
  });
});
