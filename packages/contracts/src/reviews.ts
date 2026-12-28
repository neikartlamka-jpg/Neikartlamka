import { oc } from "@orpc/contract";
import { z } from "zod";
import { MAX_REVIEW_PHOTOS } from "@toumun/domain";
import { Uuid } from "./common";
import { REVIEW_REPORT_REASONS } from "./constants";

/**
 * Writing, reporting and moderating reviews (phase1plan.md "reviews: create (verified purchase only), list, report").
 * Rules: one review per order item, only once that item has been delivered, so every review is a verified purchase.
 * A report never hides a review by itself; an admin decides from the moderation queue.
 */

const Ok = z.object({ ok: z.literal(true) });

export const ReviewReportReason = z.enum(REVIEW_REPORT_REASONS);
export type ReviewReportReason = z.infer<typeof ReviewReportReason>;

export const REVIEW_REPORT_STATUSES = ["open", "upheld", "dismissed"] as const;
export type ReviewReportStatus = (typeof REVIEW_REPORT_STATUSES)[number];

export const ReviewRating = z.number().int().min(1).max(5);
export const ReviewBody = z.string().trim().max(2000);

/**
 * Photo media ids from POST /upload/review-photo, in display order. On create they are attached to the new review;
 * on update the list is the full set to keep (photos left out are removed; ones an admin hid stay hidden either way).
 */
export const ReviewPhotoIds = z.array(Uuid).max(MAX_REVIEW_PHOTOS);
/** A photo on my own review, as the author sees it. Served by GET /reviews/photo/:id. */
export const MyReviewPhoto = z.object({ id: Uuid, hidden: z.boolean() });

const ReportInput = z
  .object({
    reviewId: Uuid,
    reason: ReviewReportReason,
    note: z.string().trim().max(500).optional(),
  })
  .strict();

/** An item from one of my delivered orders, with my review of it if I wrote one. */
export const ReviewableItem = z.object({
  orderItemId: Uuid,
  productId: Uuid,
  productSlug: z.string(),
  title: z.string(),
  variantLabel: z.string().nullable(),
  imageKey: z.string().nullable(),
  review: z
    .object({
      id: Uuid,
      rating: ReviewRating,
      body: z.string(),
      status: z.enum(["published", "hidden", "reported"]),
      photos: z.array(MyReviewPhoto).default([]),
    })
    .nullable(),
});
export type ReviewableItem = z.infer<typeof ReviewableItem>;

/** Mounted on `account` (customer side). */
export const customerReviewsContract = {
  /** Items I can review: from delivered orders, optionally one order. Already-reviewed items carry `review`. */
  reviewable: oc
    .input(z.object({ orderId: Uuid.optional() }).strict())
    .output(z.array(ReviewableItem)),
  createReview: oc
    .input(
      z
        .object({
          orderItemId: Uuid,
          rating: ReviewRating,
          body: ReviewBody,
          photoIds: ReviewPhotoIds.optional(),
        })
        .strict(),
    )
    .output(z.object({ id: Uuid })),
  /** Flags someone else's review for the moderation team. Reporting the same review twice is a no-op. */
  reportReview: oc.input(ReportInput).output(Ok),
};

/** Mounted on `reviews` (seller side): a shop can report an abusive review of its own products. */
export const sellerReviewReportContract = {
  report: oc.input(ReportInput).output(Ok),
};

export const AdminReviewReportRow = z.object({
  /** The review being reported; one row per review, with every report about it. */
  reviewId: Uuid,
  rating: z.number().int(),
  body: z.string(),
  authorName: z.string(),
  reviewStatus: z.enum(["published", "hidden", "reported"]),
  verified: z.boolean(),
  sellerReply: z.string().nullable(),
  createdAt: z.string(),
  product: z.object({ id: Uuid, slug: z.string(), title: z.string() }),
  storeName: z.string(),
  status: z.enum(REVIEW_REPORT_STATUSES),
  reports: z.array(
    z.object({
      id: Uuid,
      reason: ReviewReportReason,
      note: z.string().nullable(),
      reporterRole: z.enum(["customer", "seller"]),
      createdAt: z.string(),
    }),
  ),
  lastReportedAt: z.string(),
  decisionNote: z.string().nullable(),
  decidedAt: z.string().nullable(),
  /** Photos on the review (GET /reviews/photo/:id); an admin can hide one without hiding the review. */
  photos: z.array(MyReviewPhoto).default([]),
});
export type AdminReviewReportRow = z.infer<typeof AdminReviewReportRow>;

/** Mounted on `admin`: the moderation queue. */
export const adminReviewsContract = {
  reviewReports: oc
    .input(z.object({ status: z.enum(REVIEW_REPORT_STATUSES).default("open") }).strict())
    .output(
      z.object({
        items: z.array(AdminReviewReportRow),
        counts: z.object({
          open: z.number().int(),
          upheld: z.number().int(),
          dismissed: z.number().int(),
        }),
      }),
    ),
  /** "hide" takes the review down (reports upheld); "keep" leaves it up (reports dismissed); "restore" puts a hidden review back. */
  reviewReportDecision: oc
    .input(
      z
        .object({
          reviewId: Uuid,
          decision: z.enum(["hide", "keep", "restore"]),
          note: z.string().trim().max(500).optional(),
        })
        .strict(),
    )
    .output(z.object({ reviewStatus: z.enum(["published", "hidden", "reported"]) })),
  /** Hides (or shows again) one photo on a review; the review itself stays as it is. Audited. */
  reviewPhotoVisibility: oc
    .input(
      z
        .object({
          mediaId: Uuid,
          hidden: z.boolean(),
          note: z.string().trim().max(500).optional(),
        })
        .strict(),
    )
    .output(z.object({ hidden: z.boolean() })),
};
