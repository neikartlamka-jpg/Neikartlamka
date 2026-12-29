"use client";

import { useState } from "react";
import Image from "@/components/img";
import Link from "@/components/link";
import { useRouter } from "next/navigation";
import { PencilSimple, Star, Trash } from "@phosphor-icons/react";
import type { MyReview } from "@toumun/contracts";
import { Badge, Button, cn, EmptyState, Stars } from "@toumun/ui-web";
import { clientApi, errorMessage } from "@/lib/client-api";
import { useT } from "@toumun/i18n/react";
import {
  pickedFromReview,
  photoIdsOf,
  ReviewPhotoPicker,
  reviewPhotoUrl,
  stillUploading,
  type PickedPhoto,
} from "@/components/reviews/review-photos";

const PANEL = "rounded-md bg-surface shadow-e1 ring-1 ring-line/70";
const fmt = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "Asia/Kolkata",
});

export function ReviewList({ initial }: { initial: MyReview[] }) {
  const t = useT();
  const [reviews, setReviews] = useState(initial);
  if (reviews.length === 0) {
    return (
      <EmptyState
        className={PANEL}
        title={t("web.account.reviews.empty")}
        body={t("web.account.reviews.emptyBody")}
        action={
          <Link href="/orders" className="font-medium text-navy hover:underline">
            {t("web.account.goToOrders")}
          </Link>
        }
      />
    );
  }
  return (
    <ul className="flex flex-col gap-2">
      {reviews.map((r) => (
        <ReviewCard
          key={r.id}
          review={r}
          onChange={(next) =>
            setReviews((all) =>
              next
                ? all.map((x) => (x.id === next.id ? next : x))
                : all.filter((x) => x.id !== r.id),
            )
          }
        />
      ))}
    </ul>
  );
}

function ReviewCard({
  review: r,
  onChange,
}: {
  review: MyReview;
  onChange: (r: MyReview | null) => void;
}) {
  const router = useRouter();
  const t = useT();
  const [editing, setEditing] = useState(false);
  const [rating, setRating] = useState(r.rating);
  const [body, setBody] = useState(r.body);
  const [photos, setPhotos] = useState<PickedPhoto[]>(() => pickedFromReview(r.photos));
  const [busy, setBusy] = useState<"save" | "delete" | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setBusy("save");
    setError(null);
    try {
      onChange(
        await clientApi.account.updateReview({
          id: r.id,
          rating,
          body,
          ...(r.orderItemId ? { photoIds: photoIdsOf(photos) } : {}),
        }),
      );
      setEditing(false);
      router.refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }
  async function remove() {
    setBusy("delete");
    setError(null);
    try {
      await clientApi.account.deleteReview({ id: r.id });
      onChange(null);
      router.refresh();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(null);
    }
  }

  return (
    <li className={cn(PANEL, "p-4 sm:p-5")}>
      <div className="flex gap-3">
        <Link
          href={`/p/${r.product.slug}`}
          className="relative size-16 shrink-0 overflow-hidden rounded-sm bg-sunken"
        >
          {r.product.imageKey ? (
            <Image src={r.product.imageKey} alt="" fill sizes="64px" className="object-cover" />
          ) : null}
        </Link>
        <div className="min-w-0 flex-1">
          <Link
            href={`/p/${r.product.slug}`}
            className="line-clamp-2 text-body-sm font-semibold text-ink hover:underline"
          >
            {r.product.title}
          </Link>
          <p className="text-caption text-ink-3">
            {r.storeName} · {fmt.format(new Date(r.createdAt))}
          </p>
          {!editing ? (
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              <Stars value={r.rating} />
              {r.status !== "published" ? (
                <Badge tone="warning">
                  {r.status === "hidden"
                    ? t("web.account.reviews.hiddenByNeikart")
                    : t("web.account.reviews.underReview")}
                </Badge>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>

      {editing ? (
        <div className="mt-3 flex flex-col gap-3">
          <fieldset>
            <legend className="text-body-sm font-medium text-ink">
              {t("web.account.reviews.yourRating")}
            </legend>
            <div className="mt-1 flex gap-1" role="radiogroup">
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  type="button"
                  role="radio"
                  aria-checked={rating === n}
                  aria-label={t("web.account.reviews.stars", { count: n })}
                  onClick={() => setRating(n)}
                  className="inline-flex size-10 items-center justify-center rounded-sm text-warning hover:bg-sunken"
                >
                  <Star size={26} weight={n <= rating ? "fill" : "regular"} aria-hidden />
                </button>
              ))}
            </div>
          </fieldset>
          <label className="flex flex-col gap-1.5">
            <span className="text-body-sm font-medium text-ink">
              {t("web.account.reviews.yourReview")}
            </span>
            <textarea
              value={body}
              maxLength={2000}
              rows={4}
              onChange={(e) => setBody(e.target.value)}
              className="rounded-sm border border-control bg-surface px-3 py-2 text-body text-ink hover:border-ink"
            />
          </label>
          {r.orderItemId ? (
            <ReviewPhotoPicker orderItemId={r.orderItemId} photos={photos} onChange={setPhotos} />
          ) : null}
          <div className="flex gap-2">
            <Button onClick={save} loading={busy === "save"} disabled={stillUploading(photos)}>
              {t("web.account.reviews.save")}
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                setEditing(false);
                setRating(r.rating);
                setBody(r.body);
                setPhotos(pickedFromReview(r.photos));
              }}
            >
              {t("common.cancel")}
            </Button>
          </div>
        </div>
      ) : (
        <>
          {r.body ? (
            <p className="mt-3 text-body-sm whitespace-pre-line text-ink">{r.body}</p>
          ) : null}
          {r.photos.length ? (
            <ul className="mt-3 flex flex-wrap gap-2">
              {r.photos.map((ph, i) => (
                <li key={ph.id} className="relative">
                  {/* Private until the review shows; the API checks it's mine. */}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    loading="lazy"
                    decoding="async"
                    src={reviewPhotoUrl(ph.id)}
                    alt={t(
                      ph.hidden
                        ? "web.account.reviews.photoAltHidden"
                        : "web.account.reviews.photoAlt",
                      { n: i + 1, total: r.photos.length },
                    )}
                    className={cn(
                      "size-16 rounded-sm border border-line object-cover",
                      ph.hidden && "opacity-50",
                    )}
                  />
                  {ph.hidden ? (
                    <span className="absolute inset-x-0 bottom-0 rounded-b-sm bg-ink/70 px-1 text-center text-[10px] text-surface">
                      {t("web.account.reviews.hidden")}
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}
          {r.sellerReply ? (
            <div className="mt-3 rounded-sm bg-canvas px-3 py-2 text-body-sm text-ink-2">
              <span className="font-semibold text-ink">
                {t("web.account.reviews.replyFrom", { store: r.storeName })}
              </span>
              {r.sellerReply}
            </div>
          ) : null}
          <div className="mt-3 flex flex-wrap items-center gap-1 border-t border-line pt-2">
            <Button variant="ghost" size="sm" className="-ml-3" onClick={() => setEditing(true)}>
              <PencilSimple size={16} aria-hidden /> {t("web.account.reviews.edit")}
            </Button>
            {confirming ? (
              <span className="flex items-center gap-1 text-body-sm text-ink-2">
                {t("web.account.reviews.deleteConfirm")}
                <Button variant="danger" size="sm" loading={busy === "delete"} onClick={remove}>
                  {t("web.account.reviews.delete")}
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setConfirming(false)}>
                  {t("web.account.reviews.keep")}
                </Button>
              </span>
            ) : (
              <Button variant="ghost" size="sm" onClick={() => setConfirming(true)}>
                <Trash size={16} aria-hidden /> {t("web.account.reviews.delete")}
              </Button>
            )}
          </div>
        </>
      )}
      {error ? (
        <p role="alert" className="mt-2 text-body-sm text-danger">
          {error}
        </p>
      ) : null}
    </li>
  );
}
