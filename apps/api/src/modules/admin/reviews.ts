/**
 * Review moderation queue: reports from customers and shops, grouped per review.
 * Hiding a review upholds its open reports; keeping it dismisses them. Every decision is audited.
 */
import { sql } from "drizzle-orm";
import {
  REVIEW_REPORT_STATUSES,
  type AdminReviewReportRow,
  type ReviewReportStatus,
} from "@toumun/contracts";
import { badRequest, notFound, os, requireStaff } from "../../orpc";
import { refreshRatings } from "../account/extras";
import { reviewPhotos } from "../account/review-photos";
import { audit, iso, isoOrNull } from "./audit";

type Row = {
  review_id: string;
  rating: number;
  body: string;
  author_name: string;
  review_status: AdminReviewReportRow["reviewStatus"];
  verified: boolean;
  seller_reply: string | null;
  created_at: Date;
  product_id: string;
  slug: string;
  title: string;
  store_name: string;
  reports: {
    id: string;
    reason: AdminReviewReportRow["reports"][number]["reason"];
    note: string | null;
    reporterRole: "customer" | "seller";
    createdAt: string;
  }[];
  last_reported_at: Date;
  decision_note: string | null;
  decided_at: Date | null;
};

const reviewReports = os.admin.reviewReports
  .use(requireStaff("care.manage"))
  .handler(async ({ input, context: { db } }) => {
    const r = await db.execute<Row>(sql`
    select rv.id as review_id, rv.rating, rv.body, rv.author_name, rv.status as review_status, rv.order_item_id is not null as verified,
      rv.seller_reply, rv.created_at, p.id as product_id, p.slug, p.title, st.name as store_name,
      json_agg(json_build_object('id', rr.id, 'reason', rr.reason, 'note', rr.note, 'reporterRole', rr.reporter_role, 'createdAt', rr.created_at)
        order by rr.created_at desc) as reports,
      max(rr.created_at) as last_reported_at,
      (array_agg(rr.decision_note order by rr.decided_at desc nulls last))[1] as decision_note,
      max(rr.decided_at) as decided_at
    from review_reports rr
    join reviews rv on rv.id = rr.review_id
    join products p on p.id = rv.product_id
    join stores st on st.id = p.store_id
    where rr.status = ${input.status}
    group by rv.id, p.id, st.name
    order by ${input.status === "open" ? sql`count(*) desc, max(rr.created_at) asc` : sql`max(rr.decided_at) desc nulls last`}
    limit 200`);
    const c = await db.execute<{ status: ReviewReportStatus; n: number }>(sql`
    select status, count(distinct review_id)::int as n from review_reports group by status`);
    const counts = Object.fromEntries(
      REVIEW_REPORT_STATUSES.map((s) => [s, c.rows.find((x) => x.status === s)?.n ?? 0]),
    ) as Record<ReviewReportStatus, number>;
    const photos = await reviewPhotos(
      db,
      r.rows.map((x) => x.review_id),
      false,
    );
    return {
      items: r.rows.map((x): AdminReviewReportRow => ({
        reviewId: x.review_id,
        rating: Number(x.rating),
        body: x.body,
        authorName: x.author_name,
        reviewStatus: x.review_status,
        verified: x.verified,
        sellerReply: x.seller_reply,
        createdAt: iso(x.created_at),
        product: { id: x.product_id, slug: x.slug, title: x.title },
        storeName: x.store_name,
        status: input.status,
        reports: x.reports.map((rep) => ({ ...rep, createdAt: iso(rep.createdAt) })),
        lastReportedAt: iso(x.last_reported_at),
        decisionNote: x.decision_note,
        decidedAt: isoOrNull(x.decided_at),
        photos: photos.get(x.review_id) ?? [],
      })),
      counts,
    };
  });

const reviewReportDecision = os.admin.reviewReportDecision
  .use(requireStaff("care.manage"))
  .handler(async ({ input, context }) => {
    const { db, user } = context;
    const actor = {
      user,
      adminRole: context.adminRole,
      ip: context.ip,
      requestId: context.requestId,
    };
    return db.transaction(async (tx) => {
      const r = await tx.execute<{
        status: "published" | "hidden" | "reported";
        product_id: string;
        open: number;
      }>(sql`
      select rv.status, rv.product_id,
        (select count(*)::int from review_reports rr where rr.review_id = rv.id and rr.status = 'open') as open
      from reviews rv where rv.id = ${input.reviewId} for update`);
      const review = r.rows[0];
      if (!review) throw notFound("Review");
      const note = input.note || null;
      let next = review.status;
      if (input.decision === "hide") {
        next = "hidden";
        await tx.execute(sql`
        update review_reports set status = 'upheld', decided_by = ${user.id}, decided_at = now(), decision_note = ${note}
        where review_id = ${input.reviewId} and status = 'open'`);
      } else if (input.decision === "keep") {
        if (review.open === 0) throw badRequest("There are no open reports on this review.");
        next = "published";
        await tx.execute(sql`
        update review_reports set status = 'dismissed', decided_by = ${user.id}, decided_at = now(), decision_note = ${note}
        where review_id = ${input.reviewId} and status = 'open'`);
      } else {
        if (review.status !== "hidden") throw badRequest("This review is already showing.");
        next = "published";
      }
      if (next !== review.status)
        await tx.execute(sql`update reviews set status = ${next} where id = ${input.reviewId}`);
      await audit(tx, actor, {
        action: `review.${input.decision}`,
        entityType: "review",
        entityId: input.reviewId,
        before: { status: review.status },
        after: { status: next },
        reason: note,
      });
      await refreshRatings(tx, review.product_id);
      return { reviewStatus: next };
    });
  });

/** Hides one photo on a review (or shows it again). Only photos already on a review; pending uploads aren't public anyway. */
const reviewPhotoVisibility = os.admin.reviewPhotoVisibility
  .use(requireStaff("care.manage"))
  .handler(async ({ input, context }) => {
    const { db, user } = context;
    const actor = {
      user,
      adminRole: context.adminRole,
      ip: context.ip,
      requestId: context.requestId,
    };
    return db.transaction(async (tx) => {
      const r = await tx.execute<{ status: string; review_id: string }>(sql`
      select m.status, rv.id as review_id from media m join reviews rv on rv.id = m.owner_id
      where m.id = ${input.mediaId} and m.owner_type = 'review' for update of m`);
      const photo = r.rows[0];
      if (!photo) throw notFound("Photo");
      const next = input.hidden ? "hidden" : "ready";
      if (photo.status !== next) {
        await tx.execute(sql`update media set status = ${next} where id = ${input.mediaId}`);
        await audit(tx, actor, {
          action: input.hidden ? "review.photo_hide" : "review.photo_show",
          entityType: "review",
          entityId: photo.review_id,
          before: { mediaId: input.mediaId, status: photo.status },
          after: { mediaId: input.mediaId, status: next },
          reason: input.note || null,
        });
      }
      return { hidden: input.hidden };
    });
  });

export const reviewsAdminRouter = { reviewReports, reviewReportDecision, reviewPhotoVisibility };
