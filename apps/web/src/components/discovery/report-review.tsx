"use client";

import Link from "@/components/link";
import { useId, useState } from "react";
import { Flag } from "@/components/icons";
import type { ReviewReportReason } from "@toumun/contracts";
import { REVIEW_REPORT_REASONS } from "@toumun/contracts/constants";
import { useT } from "@toumun/i18n/react";
import { Button, cn, inputClass } from "@toumun/ui-web";
import { useSignedIn } from "@/components/session-hint";
import { clientApi, errorMessage } from "@/lib/client-api";

/**
 * Quiet "Report" link under a review. Opens a short form (reason + optional note); our team reads
 * every report and decides. A report never hides a review by itself.
 */
export function ReportReview({ reviewId, slug }: { reviewId: string; slug: string }) {
  const t = useT();
  const signedIn = useSignedIn();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<ReviewReportReason | "">("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const id = useId();

  if (done) {
    return (
      <p role="status" className="mt-2 text-caption text-ink-2">
        {t("web.reviews.reportThanks")}
      </p>
    );
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="mt-2 inline-flex min-h-8 items-center gap-1 text-caption text-ink-3 hover:text-ink hover:underline"
      >
        <Flag size={12} aria-hidden /> {t("web.reviews.report")}
      </button>
    );
  }

  if (!signedIn) {
    // The link sits inside the sentence: split the message where {link} goes.
    const [before, after] = t("web.reviews.signInToReport", { link: "\u0000" }).split("\u0000");
    return (
      <p className="mt-2 text-caption text-ink-2">
        {before}
        <Link
          href={`/account?next=${encodeURIComponent(`/p/${slug}#reviews`)}`}
          className="font-medium text-navy underline hover:text-navy-pressed"
        >
          {t("web.reviews.signInLink")}
        </Link>
        {after}{" "}
        <button type="button" onClick={() => setOpen(false)} className="underline hover:text-ink">
          {t("common.cancel")}
        </button>
      </p>
    );
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason) {
      setError(t("web.reviews.chooseWhatsWrong"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await clientApi.account.reportReview({ reviewId, reason, note: note.trim() || undefined });
      setDone(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      onSubmit={submit}
      className="max-w-md mt-3 space-y-2 rounded-sm bg-canvas p-3"
      aria-label={t("web.reviews.reportForm")}
    >
      <label htmlFor={`${id}-reason`} className="block text-body-sm font-medium text-ink">
        {t("web.reviews.whatsWrong")}
      </label>
      <select
        id={`${id}-reason`}
        value={reason}
        onChange={(e) => setReason(e.target.value as ReviewReportReason)}
        className={inputClass}
      >
        <option value="">{t("web.reviews.chooseReason")}</option>
        {REVIEW_REPORT_REASONS.map((r) => (
          <option key={r} value={r}>
            {t(`reviewReport.${r}`)}
          </option>
        ))}
      </select>
      <label htmlFor={`${id}-note`} className="block text-body-sm font-medium text-ink">
        {t("web.reviews.anythingElse")}{" "}
        <span className="font-normal text-ink-3">{t("web.reviews.optional")}</span>
      </label>
      <textarea
        id={`${id}-note`}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        maxLength={500}
        rows={2}
        className={cn(inputClass, "h-auto py-2")}
      />
      {error ? (
        <p role="alert" className="text-caption text-danger">
          {error}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={busy}>
          {busy ? t("web.reviews.sending") : t("web.reviews.sendReport")}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>
          {t("common.cancel")}
        </Button>
      </div>
    </form>
  );
}
