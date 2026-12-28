import { sql } from "drizzle-orm";
import type { SellerReviewRow } from "@toumun/contracts";
import { badRequest, conflict, notFound, os, sellerCan } from "../../orpc";
import { fileReport } from "../account/reviews";

type ReviewDb = {
  id: string;
  product_title: string;
  product_slug: string;
  author_name: string;
  rating: number;
  body: string;
  seller_reply: string | null;
  created_at: Date;
  verified: boolean;
  reported: boolean;
};
const toRow = (r: ReviewDb): SellerReviewRow => ({
  id: r.id,
  productTitle: r.product_title,
  productSlug: r.product_slug,
  authorName: r.author_name,
  rating: r.rating,
  body: r.body,
  sellerReply: r.seller_reply,
  createdAt: new Date(r.created_at).toISOString(),
  verified: r.verified,
  reported: r.reported,
});

/** Columns for a row; `reported` is true when anyone from this shop has an open report on it. */
const columns = (
  storeId: string,
) => sql`rv.id, p.title as product_title, p.slug as product_slug, rv.author_name, rv.rating, rv.body,
  rv.seller_reply, rv.created_at, rv.order_item_id is not null as verified,
  exists (select 1 from review_reports rr join seller_members m on m.user_id = rr.reporter_id
    join stores st on st.seller_id = m.seller_id
    where rr.review_id = rv.id and rr.reporter_role = 'seller' and rr.status = 'open' and st.id = ${storeId}) as reported`;

const list = os.reviews.list.use(sellerCan("catalog")).handler(async ({ context }) => {
  const r = await context.db.execute<ReviewDb>(sql`
    select ${columns(context.storeId)}
    from reviews rv join products p on p.id = rv.product_id
    where p.store_id = ${context.storeId} and rv.status = 'published'
    order by rv.created_at desc limit 200`);
  return r.rows.map(toRow);
});

const reply = os.reviews.reply.use(sellerCan("catalog")).handler(async ({ input, context }) => {
  // One reply per review: only fills an empty reply, so a reply the customer has read is never rewritten.
  const r = await context.db.execute<{ id: string }>(sql`
    update reviews rv set seller_reply = ${input.reply}
    from products p
    where rv.id = ${input.reviewId} and p.id = rv.product_id and p.store_id = ${context.storeId}
      and rv.seller_reply is null
    returning rv.id`);
  if (!r.rows[0]) {
    const existing = await context.db.execute<{ id: string }>(sql`
      select rv.id from reviews rv join products p on p.id = rv.product_id
      where rv.id = ${input.reviewId} and p.store_id = ${context.storeId}`);
    if (existing.rows[0])
      throw conflict("You've already replied to this review. Each review gets one reply.");
    throw badRequest("That review wasn't found.");
  }
  const row = await context.db.execute<ReviewDb>(sql`
    select ${columns(context.storeId)} from reviews rv join products p on p.id = rv.product_id where rv.id = ${input.reviewId}`);
  return toRow(row.rows[0]!);
});

/** A shop flags an abusive review of one of its own products. The admin team decides; the shop can't hide it. */
const report = os.reviews.report.use(sellerCan("catalog")).handler(async ({ input, context }) => {
  const r = await context.db.execute<{ id: string }>(sql`
    select rv.id from reviews rv join products p on p.id = rv.product_id
    where rv.id = ${input.reviewId} and p.store_id = ${context.storeId} and rv.status = 'published'`);
  if (!r.rows[0]) throw notFound("Review");
  await fileReport(context.db, {
    reviewId: input.reviewId,
    reporterId: context.user.id,
    role: "seller",
    reason: input.reason,
    note: input.note,
  });
  return { ok: true as const };
});

export const reviewsRouter = { list, reply, report };
