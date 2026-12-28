"use client";

import Link from "@/components/link";
import { useId, useState } from "react";
import { Star } from "@phosphor-icons/react";
import type { ReviewableItem } from "@toumun/contracts";
import { Button, Stars, cn, inputClass } from "@toumun/ui-web";
import { useT } from "@toumun/i18n/react";
import { clientApi, errorMessageFor } from "@/lib/client-api";
import {
  photoIdsOf,
  ReviewPhotoPicker,
  stillUploading,
  type PickedPhoto,
} from "@/components/reviews/review-photos";

const WORDS = [
  null,
  "web.rate.word1",
  "web.rate.word2",
  "web.rate.word3",
  "web.rate.word4",
  "web.rate.word5",
] as const;

/**
 * "Rate this item" under a delivered order line: five stars and an optional sentence.
 * Once reviewed it shows the rating and a link to edit it from Your reviews.
 */
export function RateItem({ item }: { item: ReviewableItem }) {
  const t = useT();
  const [review, setReview] = useState(item.review);
  const [open, setOpen] = useState(false);
  const [rating, setRating] = useState(0);
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [thanks, setThanks] = useState(false);
  const [photos, setPhotos] = useState<PickedPhoto[]>([]);
  const id = useId();

  if (review) {
    return (
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-caption text-ink-2">
        <Stars value={review.rating} className="[&_.fill-ink]:fill-warning" />
        <span>{thanks ? t("web.rate.thanks") : t("web.rate.reviewed")}</span>
        {review.status === "hidden" ? (
          <span className="text-ink-3">{t("web.rate.hidden")}</span>
        ) : null}
        <Link href="/account/reviews" className="font-medium text-navy hover:underline">
          {t("web.rate.edit")}
        </Link>
      </p>
    );
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex min-h-9 items-center gap-1.5 text-body-sm font-medium text-navy hover:underline"
      >
        <Star size={16} aria-hidden /> {t("web.rate.open")}
      </button>
    );
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rating) {
      setError(t("web.rate.chooseStars"));
      return;
    }
    if (stillUploading(photos)) {
      setError(t("web.rate.waitPhotos"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const r = await clientApi.account.createReview({
        orderItemId: item.orderItemId,
        rating,
        body: body.trim(),
        photoIds: photoIdsOf(photos),
      });
      setReview({
        id: r.id,
        rating,
        body: body.trim(),
        status: "published",
        photos: photoIdsOf(photos).map((pid) => ({ id: pid, hidden: false })),
      });
      setThanks(true);
    } catch (err) {
      setError(errorMessageFor(t)(err));
    } finally {
      setBusy(false);
    }
  };

  const shown = rating;
  const word = WORDS[shown];
  return (
    <form
      onSubmit={submit}
      className="max-w-md w-full space-y-2 rounded-sm bg-canvas p-3"
      aria-label={t("web.rate.formLabel", { item: item.title })}
    >
      <fieldset>
        <legend className="text-body-sm font-medium text-ink">{t("web.rate.howWasIt")}</legend>
        <div className="mt-1 flex items-center gap-1">
          {[1, 2, 3, 4, 5].map((n) => (
            <label key={n} className="cursor-pointer">
              <input
                type="radio"
                name={`${id}-rating`}
                value={n}
                checked={rating === n}
                onChange={() => setRating(n)}
                className="peer sr-only"
              />
              <span className="inline-flex size-9 items-center justify-center rounded-xs peer-focus-visible:ring-2 peer-focus-visible:ring-navy">
                <Star
                  size={24}
                  weight={n <= shown ? "fill" : "regular"}
                  className={cn(n <= shown ? "text-warning" : "text-ink-3")}
                  aria-hidden
                />
              </span>
              <span className="sr-only">{t("web.rate.stars", { count: n })}</span>
            </label>
          ))}
          <span className="ml-1 text-caption text-ink-2" aria-hidden>
            {word ? t(word) : ""}
          </span>
        </div>
      </fieldset>
      <label htmlFor={`${id}-body`} className="block text-body-sm font-medium text-ink">
        {t("web.rate.tellOthers")}{" "}
        <span className="font-normal text-ink-3">{t("web.rate.optional")}</span>
      </label>
      <textarea
        id={`${id}-body`}
        value={body}
        onChange={(e) => setBody(e.target.value)}
        maxLength={2000}
        rows={3}
        className={cn(inputClass, "h-auto py-2")}
      />
      <ReviewPhotoPicker orderItemId={item.orderItemId} photos={photos} onChange={setPhotos} />
      {error ? (
        <p role="alert" className="text-caption text-danger">
          {error}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={busy || stillUploading(photos)}>
          {busy ? t("web.rate.posting") : t("web.rate.post")}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>
          {t("common.cancel")}
        </Button>
      </div>
      <p className="text-caption text-ink-3">
        {t("web.rate.nameNote")}
      </p>
    </form>
  );
}
