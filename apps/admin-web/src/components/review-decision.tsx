"use client";

import { ta } from "@toumun/i18n/admin";
import { ArrowCounterClockwise, CheckCircle, Eye, EyeSlash } from "@phosphor-icons/react";
import { API_URL, clientApi } from "@/lib/client-api";
import { ActionButton } from "./action-dialog";

/**
 * Moderation for a reported review. "Hide" takes it off the product page (reports upheld),
 * "Keep" leaves it up (reports dismissed), "Restore" puts a hidden review back. All audited.
 */
export function ReviewDecision({
  reviewId,
  product,
  state,
}: {
  reviewId: string;
  product: string;
  state: "open" | "hidden" | "kept";
}) {
  if (state === "hidden")
    return (
      <ActionButton
        label={ta("admin.reviews.restore")}
        size="sm"
        variant="ghost"
        icon={<ArrowCounterClockwise size={16} aria-hidden />}
        title={ta("admin.reviews.restoreTitle", { product })}
        body={ta("admin.reviews.restoreBody")}
        reason="optional"
        reasonLabel={ta("admin.common.noteForRecord")}
        confirmLabel={ta("admin.reviews.restoreConfirm")}
        done={ta("admin.reviews.restoreDone")}
        run={(note) =>
          clientApi.admin.reviewReportDecision({ reviewId, decision: "restore", note })
        }
      />
    );
  if (state === "kept") return null;
  return (
    <>
      <ActionButton
        label={ta("admin.reviews.keep")}
        size="sm"
        variant="ghost"
        icon={<CheckCircle size={16} aria-hidden />}
        title={ta("admin.reviews.keepTitle")}
        body={ta("admin.reviews.keepBody")}
        reason="optional"
        reasonLabel={ta("admin.common.noteForRecord")}
        confirmLabel={ta("admin.reviews.keepConfirm")}
        done={ta("admin.reviews.keepDone")}
        run={(note) => clientApi.admin.reviewReportDecision({ reviewId, decision: "keep", note })}
      />
      <ActionButton
        label={ta("admin.reviews.hide")}
        size="sm"
        variant="primary"
        icon={<EyeSlash size={16} aria-hidden />}
        title={ta("admin.reviews.hideTitle", { product })}
        body={ta("admin.reviews.hideBody")}
        reason="required"
        reasonPlaceholder={ta("admin.reviews.hidePlaceholder")}
        reasonHint={ta("admin.reviews.auditHint")}
        destructive
        confirmLabel={ta("admin.reviews.hideConfirm")}
        done={ta("admin.reviews.hideDone")}
        run={(note) => clientApi.admin.reviewReportDecision({ reviewId, decision: "hide", note })}
      />
    </>
  );
}

/**
 * Photos on a reported review, each with its own Hide (or Show) so a bad photo can come down without hiding
 * the whole review. The API serves them to admins even while hidden. Audited.
 */
export function ReviewPhotoModeration({
  photos,
  product,
}: {
  photos: { id: string; hidden: boolean }[];
  product: string;
}) {
  if (!photos.length) return null;
  return (
    <ul className="mt-3 flex flex-wrap gap-3">
      {photos.map((p, i) => (
        <li key={p.id} className="flex flex-col items-start gap-1">
          <a href={`${API_URL}/reviews/photo/${p.id}`} target="_blank" rel="noopener">
            {/* Private API photo: a plain img (admin session cookie). */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={`${API_URL}/reviews/photo/${p.id}`}
              alt={ta(p.hidden ? "admin.reviews.photoAltHidden" : "admin.reviews.photoAlt", {
                n: i + 1,
                total: photos.length,
              })}
              className={`size-20 rounded-xs border border-line object-cover${p.hidden ? "opacity-40" : ""}`}
            />
          </a>
          {p.hidden ? (
            <ActionButton
              label={ta("admin.reviews.show")}
              size="sm"
              variant="ghost"
              icon={<Eye size={16} aria-hidden />}
              title={ta("admin.reviews.showPhotoTitle")}
              body={ta("admin.reviews.showPhotoBody")}
              reason="optional"
              reasonLabel={ta("admin.common.noteForRecord")}
              confirmLabel={ta("admin.reviews.showPhotoConfirm")}
              done={ta("admin.reviews.showPhotoDone")}
              run={(note) =>
                clientApi.admin.reviewPhotoVisibility({ mediaId: p.id, hidden: false, note })
              }
            />
          ) : (
            <ActionButton
              label={ta("admin.reviews.hide")}
              size="sm"
              variant="ghost"
              icon={<EyeSlash size={16} aria-hidden />}
              title={ta("admin.reviews.hidePhotoTitle", { product })}
              body={ta("admin.reviews.hidePhotoBody")}
              reason="required"
              reasonPlaceholder={ta("admin.reviews.hidePhotoPlaceholder")}
              reasonHint={ta("admin.reviews.auditHint")}
              destructive
              confirmLabel={ta("admin.reviews.hidePhotoConfirm")}
              done={ta("admin.reviews.hidePhotoDone")}
              run={(note) =>
                clientApi.admin.reviewPhotoVisibility({ mediaId: p.id, hidden: true, note })
              }
            />
          )}
        </li>
      ))}
    </ul>
  );
}
