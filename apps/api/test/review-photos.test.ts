import sharp from "sharp";
import { beforeAll, describe, expect, it } from "vitest";
import type { AdminReviewReportRow, MyReview, ReviewableItem } from "@toumun/contracts";
import { MAX_REVIEW_PHOTOS } from "@toumun/domain";
import { app } from "../src/app";
import {
  type Customer,
  expectError,
  newCustomer,
  ok,
  place,
  q,
  rpc,
  shop,
  signIn,
} from "./helpers";

/** Review photos: upload for a delivered item, attach on create/update, private until visible, admin hide. */

const ADMIN_PHONE = "+919800000300";

async function upload(orderItemId: string, token: string) {
  const img = await sharp({ create: { width: 40, height: 30, channels: 3, background: "#022A6D" } })
    .jpeg()
    .withMetadata({ exif: { IFD0: { Copyright: "secret-location" } } })
    .toBuffer();
  const form = new FormData();
  form.set("orderItemId", orderItemId);
  form.set("file", new File([new Uint8Array(img)], "photo.jpg", { type: "image/jpeg" }));
  return app.request("/upload/review-photo", {
    method: "POST",
    headers: { authorization: `Bearer ${token}` },
    body: form,
  });
}

async function uploaded(orderItemId: string, token: string) {
  const r = await upload(orderItemId, token);
  expect(r.status, await r.clone().text()).toBe(200);
  return ((await r.json()) as { mediaId: string }).mediaId;
}

const view = (id: string, token?: string) =>
  app.request(`/reviews/photo/${id}`, {
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });

async function boughtItem(c: Customer, deliver = true) {
  const s = await shop(103);
  const v = s.variants.find((x) => x.available > 2)!;
  const { orderId } = await place(c, [{ variantId: v.id, qty: 1 }], "cod");
  if (deliver) {
    // Packing takes held stock off the shelf; do the same so the reserved-stock invariant holds.
    await q(
      `update inventory i set on_hand = i.on_hand - oi.qty, reserved = i.reserved - oi.qty
         from order_items oi join seller_orders so on so.id = oi.seller_order_id
        where so.order_id = $1 and i.variant_id = oi.variant_id`,
      [orderId],
    );
    await q(
      `update seller_orders set status = 'delivered', delivered_at = now() where order_id = $1`,
      [orderId],
    );
  }
  const [oi] = await q<{ id: string; slug: string }>(
    `select oi.id, p.slug from order_items oi join seller_orders so on so.id = oi.seller_order_id
     join products p on p.id = oi.product_id where so.order_id = $1`,
    [orderId],
  );
  return { orderItemId: oi!.id, slug: oi!.slug, orderId };
}

describe("review photos", () => {
  let c: Customer;
  let stranger: Customer;
  let admin: string;
  let item: { orderItemId: string; slug: string; orderId: string };
  let reviewId: string;
  let photos: string[];

  beforeAll(async () => {
    c = await newCustomer();
    stranger = await newCustomer();
    admin = await signIn(ADMIN_PHONE);
    item = await boughtItem(c);
  });

  it("only the buyer can upload, and only after delivery", async () => {
    expect((await upload(item.orderItemId, stranger.token)).status).toBe(404);
    const waiting = await newCustomer();
    const notYet = await boughtItem(waiting, false);
    expect((await upload(notYet.orderItemId, waiting.token)).status).toBe(409);
    const anon = await app.request("/upload/review-photo", { method: "POST" });
    expect(anon.status).toBe(401);
  });

  it("re-encodes to WebP without metadata, privately", async () => {
    const id = await uploaded(item.orderItemId, c.token);
    const [m] = await q<{ owner_type: string; owner_id: string; mime: string }>(
      `select owner_type, owner_id, mime from media where id = $1`,
      [id],
    );
    expect(m).toMatchObject({
      owner_type: "review",
      owner_id: item.orderItemId,
      mime: "image/webp",
    });
    // Not attached yet: the author sees it, nobody else does.
    const mine = await view(id, c.token);
    expect(mine.status).toBe(200);
    expect(mine.headers.get("cache-control")).toBe("private, no-store");
    const meta = await sharp(Buffer.from(await mine.arrayBuffer())).metadata();
    expect(meta.format).toBe("webp");
    expect(meta.exif).toBeUndefined();
    expect((await view(id)).status).toBe(404);
    expect((await view(id, stranger.token)).status).toBe(404);
    expect((await view(id, admin)).status).toBe(200);
    photos = [id];
  });

  it("attaches only my own unattached photos for that item, up to the cap", async () => {
    const otherItem = await boughtItem(c);
    const wrongItem = await uploaded(otherItem.orderItemId, c.token);
    const strangerItem = await boughtItem(stranger);
    const theirs = await uploaded(strangerItem.orderItemId, stranger.token);

    for (const bad of [wrongItem, theirs])
      expectError(
        await rpc(
          "account.createReview",
          { orderItemId: item.orderItemId, rating: 5, body: "Nice", photoIds: [photos[0]!, bad] },
          c.token,
        ),
        "BAD_REQUEST",
      );
    // The failed attempts didn't leave a review behind.
    expect(
      (await q(`select 1 from reviews where order_item_id = $1`, [item.orderItemId])).length,
    ).toBe(0);
    const tooMany = Array.from({ length: MAX_REVIEW_PHOTOS + 1 }, () => photos[0]!);
    expectError(
      await rpc(
        "account.createReview",
        { orderItemId: item.orderItemId, rating: 5, body: "Nice", photoIds: tooMany },
        c.token,
      ),
      "BAD_REQUEST",
    );

    photos.push(await uploaded(item.orderItemId, c.token));
    reviewId = (
      await ok<{ id: string }>(
        "account.createReview",
        { orderItemId: item.orderItemId, rating: 5, body: "Nice", photoIds: photos },
        c.token,
      )
    ).id;
    const rows = await q<{ id: string; owner_id: string; sort: number }>(
      `select id, owner_id, sort from media where id = any($1::uuid[]) order by sort`,
      [photos],
    );
    expect(rows.map((r) => [r.id, r.owner_id])).toEqual(photos.map((p) => [p, reviewId]));

    const mine = await ok<MyReview[]>("account.reviews", {}, c.token);
    expect(mine.find((r) => r.id === reviewId)!.photos).toEqual(
      photos.map((id) => ({ id, hidden: false })),
    );
    const [reviewable] = await ok<ReviewableItem[]>(
      "account.reviewable",
      { orderId: item.orderId },
      c.token,
    );
    expect(reviewable!.review!.photos.map((p) => p.id)).toEqual(photos);

    // An already-attached photo can't be moved onto another review.
    const other = await ok<{ id: string }>(
      "account.createReview",
      { orderItemId: otherItem.orderItemId, rating: 4, body: "" },
      c.token,
    );
    expectError(
      await rpc(
        "account.updateReview",
        { id: other.id, rating: 4, body: "", photoIds: [photos[0]!] },
        c.token,
      ),
      "BAD_REQUEST",
    );
  });

  it("is public once the review is published, and on the product page", async () => {
    const pub = await view(photos[0]!);
    expect(pub.status).toBe(200);
    expect(pub.headers.get("cache-control")).toBe("public, max-age=300");
    const detail = await ok<{ reviews: { id: string; photos: string[] }[] }>("catalog.product", {
      slug: item.slug,
    });
    expect(detail.reviews.find((r) => r.id === reviewId)!.photos).toEqual(photos);

    // A hidden review's photos go private again.
    await q(`update reviews set status = 'hidden' where id = $1`, [reviewId]);
    expect((await view(photos[0]!)).status).toBe(404);
    expect((await view(photos[0]!, c.token)).status).toBe(200);
    await q(`update reviews set status = 'published' where id = $1`, [reviewId]);
  });

  it("editing reorders, adds and removes photos", async () => {
    const extra = await uploaded(item.orderItemId, c.token);
    const r = await ok<MyReview>(
      "account.updateReview",
      { id: reviewId, rating: 4, body: "Still nice", photoIds: [extra, photos[1]!] },
      c.token,
    );
    expect(r.photos.map((p) => p.id)).toEqual([extra, photos[1]!]);
    expect((await q(`select 1 from media where id = $1`, [photos[0]!])).length).toBe(0);
    photos = [extra, photos[1]!];
    // Leaving photoIds out keeps them.
    const same = await ok<MyReview>(
      "account.updateReview",
      { id: reviewId, rating: 4, body: "Still nice" },
      c.token,
    );
    expect(same.photos.map((p) => p.id)).toEqual(photos);
  });

  it("an admin can hide one photo; it stays hidden through edits", async () => {
    expectError(
      await rpc("admin.reviewPhotoVisibility", { mediaId: photos[0]!, hidden: true }, c.token),
      "FORBIDDEN",
    );
    await ok("account.reportReview", { reviewId, reason: "personal_info" }, stranger.token);
    const queue = await ok<{ items: AdminReviewReportRow[] }>("admin.reviewReports", {}, admin);
    expect(queue.items.find((x) => x.reviewId === reviewId)!.photos.map((p) => p.id)).toEqual(
      photos,
    );

    await ok(
      "admin.reviewPhotoVisibility",
      { mediaId: photos[0]!, hidden: true, note: "Shows a face" },
      admin,
    );
    expect((await view(photos[0]!)).status).toBe(404);
    expect((await view(photos[1]!)).status).toBe(200);
    const detail = await ok<{ reviews: { id: string; photos: string[] }[] }>("catalog.product", {
      slug: item.slug,
    });
    expect(detail.reviews.find((r) => r.id === reviewId)!.photos).toEqual([photos[1]]);
    const logs = await q(
      `select 1 from audit_logs where entity_id = $1 and action = 'review.photo_hide'`,
      [reviewId],
    );
    expect(logs.length).toBe(1);

    // The author still sees it (marked hidden) and can't bring it back by editing.
    const r = await ok<MyReview>(
      "account.updateReview",
      { id: reviewId, rating: 4, body: "Edited", photoIds: [photos[1]!] },
      c.token,
    );
    expect(r.photos).toContainEqual({ id: photos[0]!, hidden: true });
    expect((await view(photos[0]!)).status).toBe(404);

    await ok("admin.reviewPhotoVisibility", { mediaId: photos[0]!, hidden: false }, admin);
    expect((await view(photos[0]!)).status).toBe(200);
  });

  it("stops uploads past the per-item limit", async () => {
    const fresh = await boughtItem(c);
    await q(
      `insert into media (owner_type, owner_id, uploaded_by, storage_key, mime, status)
       select 'review', $1, $2, 'reviews/x.webp', 'image/webp', 'ready' from generate_series(1, $3::int)`,
      [fresh.orderItemId, c.userId, MAX_REVIEW_PHOTOS * 3],
    );
    expect((await upload(fresh.orderItemId, c.token)).status).toBe(429);
  });
});
