"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ts } from "@toumun/i18n/seller";
import { Button, inputClass } from "@toumun/ui-web";
import { clientApi, errorMessage } from "@/lib/client-api";

/** One public reply per review: it can't be changed once posted (the API refuses a second reply). */
export function ReviewReply({ reviewId }: { reviewId: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!open)
    return (
      <Button size="sm" variant="ghost" className="-ml-3" onClick={() => setOpen(true)}>
        {ts("seller.reviews.reply")}
      </Button>
    );
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        const reply = String(new FormData(e.currentTarget).get("reply") ?? "").trim();
        if (reply.length < 2) return setError(ts("seller.reviews.replyTooShort"));
        setBusy(true);
        setError(null);
        try {
          await clientApi.reviews.reply({ reviewId, reply });
          setOpen(false);
          router.refresh();
        } catch (err) {
          setError(errorMessage(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      <label htmlFor={`reply-${reviewId}`} className="text-body-sm font-medium text-ink">
        {ts("seller.reviews.publicReply")}
      </label>
      <p className="text-caption text-ink-3">
        {ts("seller.reviews.replyHelp")}
      </p>
      <textarea
        id={`reply-${reviewId}`}
        name="reply"
        rows={3}
        maxLength={1000}
        className={`${inputClass} h-auto py-2.5`}
      />
      {error ? (
        <p role="alert" className="text-body-sm text-danger">
          {error}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button type="submit" size="sm" loading={busy}>
          {ts("seller.reviews.postReply")}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setOpen(false)} disabled={busy}>
          {ts("seller.common.cancel")}
        </Button>
      </div>
    </form>
  );
}
