"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { ReviewReportReason } from "@toumun/contracts";
import { REVIEW_REPORT_REASON_LABEL, REVIEW_REPORT_REASONS } from "@toumun/contracts/constants";
import { ts } from "@toumun/i18n/seller";
import { Button, inputClass } from "@toumun/ui-web";
import { clientApi, errorMessage } from "@/lib/client-api";

/**
 * "Report to NEIKart": a shop flags an abusive review of its own product. The review stays up
 * until the NEIKart team decides, so the copy never promises it will be removed.
 */
export function ReviewReport({ reviewId }: { reviewId: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!open)
    return (
      <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>
        {ts("seller.reviews.reportToNeikart")}
      </Button>
    );
  return (
    <form
      className="mt-2 flex w-full flex-col gap-2 rounded-sm border border-line bg-canvas p-3"
      onSubmit={async (e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        const reason = String(fd.get("reason") ?? "") as ReviewReportReason;
        const note = String(fd.get("note") ?? "").trim();
        if (!reason) return setError(ts("seller.reviews.report.reasonMissing"));
        setBusy(true);
        setError(null);
        try {
          await clientApi.reviews.report({ reviewId, reason, ...(note ? { note } : {}) });
          setOpen(false);
          router.refresh();
        } catch (err) {
          setError(errorMessage(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      <p className="text-body-sm text-ink-2">
        {ts("seller.reviews.report.body")}
      </p>
      <label htmlFor={`reason-${reviewId}`} className="text-body-sm font-medium text-ink">
        {ts("seller.reviews.report.whatsWrong")}
      </label>
      <select
        id={`reason-${reviewId}`}
        name="reason"
        defaultValue=""
        required
        className={inputClass}
      >
        <option value="" disabled>
          {ts("seller.reviews.report.chooseReason")}
        </option>
        {REVIEW_REPORT_REASONS.map((r) => (
          <option key={r} value={r}>
            {REVIEW_REPORT_REASON_LABEL[r]}
          </option>
        ))}
      </select>
      <label htmlFor={`note-${reviewId}`} className="text-body-sm font-medium text-ink">
        {ts("seller.reviews.report.anything")}{" "}
        <span className="font-normal text-ink-3">{ts("seller.reviews.report.optional")}</span>
      </label>
      <textarea
        id={`note-${reviewId}`}
        name="note"
        rows={2}
        maxLength={500}
        className={`${inputClass} h-auto py-2.5`}
      />
      {error ? (
        <p role="alert" className="text-body-sm text-danger">
          {error}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button type="submit" size="sm" loading={busy}>
          {ts("seller.reviews.report.send")}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setOpen(false)} disabled={busy}>
          {ts("seller.common.cancel")}
        </Button>
      </div>
    </form>
  );
}
