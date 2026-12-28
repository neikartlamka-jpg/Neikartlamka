/**
 * Customers writing and reporting reviews. Every review hangs off one delivered order item
 * (phase1plan.md: "one per order item = verified purchase"), so a review can't be written for
 * something the customer never received, and an item can't be reviewed twice.
 */
import { sql } from "drizzle-orm";
import type { ReviewableItem, ReviewReportReason } from "@toumun/contracts";
import type { Db } from "../../db";
import { badRequest, conflict, notFound, os, requireUser } from "../../orpc";
import { refreshRatings } from "./extras";
import { reviewPhotos, setReviewPhotos } from "./review-photos";

/** "Lalremruati Hmar" → "Lalremruati H." Reviews never show a full name or a phone number. */
export function publicAuthorName(name: string | null | undefined): string {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length || /^\+?\d[\d\s-]*$/.test(parts.join(""))) return "NEIKart customer";
  const first = parts[0]!.slice(0, 30);
  return parts.length > 1 ? `${first} ${parts.at(-1)![0]!.toUpperCase()}.` : first;
}

/** A person can send this many reports a day; enough for real use, too few to flood the queue. */
const REPORTS_PER_DAY = 20;

export async function fileReport(
  db: Db,
  opts: {
    reviewId: string;
    reporterId: string;
    role: "customer" | "seller";
    reason: ReviewReportReason;
    note?: string;
  },
) {
  const recent = await db.execute<{ n: number }>(sql`
    select count(*)::int as n from review_reports where reporter_id = ${opts.reporterId} and created_at > now() - interval '1 day'`);
  if ((recent.rows[0]?.n ?? 0) >= REPORTS_PER_DAY)
    throw badRequest(
      "You've sent a lot of reports today. Our team will look at them; please try again tomorrow.",
    );
  await db.execute(sql`
    insert into review_reports (review_id, reporter_id, reporter_role, reason, note)
    values (${opts.reviewId}, ${opts.reporterId}, ${opts.role}, ${opts.reason}, ${opts.note || null})
    on conflict (review_id, reporter_id) do nothing`);
}

type ReviewableDb = {
  order_item_id: string;
  product_id: string;
  slug: string;
  title: string;
  variant_label: string | null;
  image_key: string | null;
  review_id: string | null;
  rating: number | null;
  body: string | null;
  status: "published" | "hidden" | "reported" | null;
};

const reviewable = os.account.reviewable
  .use(requireUser)
  .handler(async ({ input, context: { db, user } }) => {
    const r = await db.execute<ReviewableDb>(sql`
    select oi.id as order_item_id, p.id as product_id, p.slug, oi.title_snapshot as title, oi.variant_label, oi.image_key,
      rv.id as review_id, rv.rating, rv.body, rv.status
    from order_items oi
    join seller_orders so on so.id = oi.seller_order_id
    join orders o on o.id = so.order_id
    join products p on p.id = oi.product_id
    left join reviews rv on rv.order_item_id = oi.id
    where o.user_id = ${user.id} and so.delivered_at is not null and p.deleted_at is null
      and (${input.orderId ?? null}::uuid is null or o.id = ${input.orderId ?? null}::uuid)
    order by so.delivered_at desc, oi.id
    limit 100`);
    const photos = await reviewPhotos(
      db,
      r.rows.flatMap((x) => (x.review_id ? [x.review_id] : [])),
      false,
    );
    return r.rows.map((x): ReviewableItem => ({
      orderItemId: x.order_item_id,
      productId: x.product_id,
      productSlug: x.slug,
      title: x.title,
      variantLabel: x.variant_label,
      imageKey: x.image_key,
      review: x.review_id
        ? {
            id: x.review_id,
            rating: Number(x.rating),
            body: x.body ?? "",
            status: x.status!,
            photos: photos.get(x.review_id) ?? [],
          }
        : null,
    }));
  });

const createReview = os.account.createReview
  .use(requireUser)
  .handler(async ({ input, context: { db, user } }) => {
    const item = await db.execute<{
      product_id: string;
      delivered: boolean;
      reviewed: boolean;
      name: string | null;
    }>(sql`
    select oi.product_id, so.delivered_at is not null as delivered,
      exists (select 1 from reviews rv where rv.order_item_id = oi.id) as reviewed, u.name
    from order_items oi
    join seller_orders so on so.id = oi.seller_order_id
    join orders o on o.id = so.order_id
    join products p on p.id = oi.product_id
    join users u on u.id = o.user_id
    where oi.id = ${input.orderItemId} and o.user_id = ${user.id} and p.deleted_at is null`);
    const row = item.rows[0];
    // Someone else's order item looks the same as a missing one.
    if (!row) throw notFound("Order item");
    if (!row.delivered) throw badRequest("You can rate this once it has been delivered.");
    if (row.reviewed)
      throw conflict(
        "You've already reviewed this item. You can edit your review from My reviews.",
      );
    const id = await db.transaction(async (tx) => {
      const r = await tx.execute<{ id: string }>(sql`
      insert into reviews (product_id, order_item_id, user_id, author_name, rating, body)
      values (${row.product_id}, ${input.orderItemId}, ${user.id}, ${publicAuthorName(row.name)}, ${input.rating}, ${input.body})
      on conflict (order_item_id) do nothing
      returning id`);
      if (!r.rows[0])
        throw conflict(
          "You've already reviewed this item. You can edit your review from My reviews.",
        );
      if (input.photoIds?.length)
        await setReviewPhotos(tx, {
          userId: user.id,
          reviewId: r.rows[0].id,
          orderItemId: input.orderItemId,
          photoIds: input.photoIds,
        });
      return r.rows[0].id;
    });
    await refreshRatings(db, row.product_id);
    return { id };
  });

const reportReview = os.account.reportReview
  .use(requireUser)
  .handler(async ({ input, context: { db, user } }) => {
    const r = await db.execute<{ user_id: string }>(
      sql`select user_id from reviews where id = ${input.reviewId} and status = 'published'`,
    );
    const review = r.rows[0];
    if (!review) throw notFound("Review");
    if (review.user_id === user.id)
      throw badRequest("This is your own review. You can edit or delete it from My reviews.");
    await fileReport(db, {
      reviewId: input.reviewId,
      reporterId: user.id,
      role: "customer",
      reason: input.reason,
      note: input.note,
    });
    return { ok: true as const };
  });

export const customerReviewsRouter = { reviewable, createReview, reportReview };
