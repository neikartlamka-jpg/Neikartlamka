"use client";

import { useRef } from "react";
import { Camera, X } from "@/components/icons";
import { MAX_REVIEW_PHOTOS } from "@toumun/domain";
import { cn } from "@toumun/ui-web";
import type { Translate } from "@toumun/i18n";
import { useT } from "@toumun/i18n/react";
import { API_URL, errorMessage } from "@/lib/client-api";

/** Review photos are served by the API: public once the review shows, otherwise only to the author. */
export const reviewPhotoUrl = (id: string) => `${API_URL}/reviews/photo/${id}`;

/** One photo in the picker: a local file being uploaded, or one already on the review. */
export type PickedPhoto = {
  key: string;
  preview: string;
  mediaId: string | null;
  error: string | null;
  /** Taken down by our team: shown to the author, can't be shown again by editing. */
  hidden?: boolean;
};

export const pickedFromReview = (photos: { id: string; hidden: boolean }[]): PickedPhoto[] =>
  photos.map((p) => ({
    key: p.id,
    preview: reviewPhotoUrl(p.id),
    mediaId: p.id,
    error: null,
    hidden: p.hidden,
  }));

/** Ids to send with createReview/updateReview: uploaded, not hidden, in order. */
export const photoIdsOf = (photos: PickedPhoto[]) =>
  photos.filter((p) => p.mediaId && !p.hidden).map((p) => p.mediaId!);

export const stillUploading = (photos: PickedPhoto[]) => photos.some((p) => !p.mediaId && !p.error);

async function uploadReviewPhoto(orderItemId: string, file: File, t: Translate): Promise<string> {
  const body = new FormData();
  body.set("orderItemId", orderItemId);
  body.set("file", file);
  let res: Response;
  try {
    res = await fetch(`${API_URL}/upload/review-photo`, {
      method: "POST",
      credentials: "include",
      body,
    });
  } catch {
    throw new Error(t("web.reviews.offline"));
  }
  const json = (await res.json().catch(() => ({}))) as { mediaId?: string; message?: string };
  if (!res.ok || !json.mediaId) throw new Error(json.message ?? t("web.reviews.uploadFailed"));
  return json.mediaId;
}

/** "Add photos" for a review: up to MAX_REVIEW_PHOTOS, uploaded as they're picked, with previews. */
export function ReviewPhotoPicker({
  orderItemId,
  photos,
  onChange,
}: {
  orderItemId: string;
  photos: PickedPhoto[];
  onChange: (update: (all: PickedPhoto[]) => PickedPhoto[]) => void;
}) {
  const t = useT();
  const fileRef = useRef<HTMLInputElement>(null);
  const shown = photos.filter((p) => !p.hidden);

  async function addFiles(files: FileList | null) {
    if (!files) return;
    const room = MAX_REVIEW_PHOTOS - shown.length;
    for (const file of Array.from(files).slice(0, Math.max(0, room))) {
      const key = `${file.name}-${file.size}-${Math.random()}`;
      onChange((p) => [
        ...p,
        { key, preview: URL.createObjectURL(file), mediaId: null, error: null },
      ]);
      try {
        const mediaId = await uploadReviewPhoto(orderItemId, file, t);
        onChange((p) => p.map((x) => (x.key === key ? { ...x, mediaId } : x)));
      } catch (e) {
        onChange((p) => p.map((x) => (x.key === key ? { ...x, error: errorMessage(e) } : x)));
      }
    }
  }

  const failed = photos.find((p) => p.error);
  return (
    <div>
      <p className="text-body-sm font-medium text-ink">
        {t("web.reviews.photos")}{" "}
        <span className="font-normal text-ink-3">
          {t("web.reviews.photosOptional", { max: MAX_REVIEW_PHOTOS })}
        </span>
      </p>
      <ul className="mt-2 flex flex-wrap gap-2">
        {photos.map((p, i) => (
          <li key={p.key} className="relative">
            {/* Local preview, or a private API photo only the author can open: a plain img. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              loading="lazy"
              decoding="async"
              src={p.preview}
              alt={t(p.hidden ? "web.reviews.selectedPhotoHidden" : "web.reviews.selectedPhoto", {
                n: i + 1,
                total: photos.length,
              })}
              className={cn(
                "size-16 rounded-sm border object-cover",
                p.error ? "border-danger" : "border-line",
                ((!p.mediaId && !p.error) || p.hidden) && "opacity-50",
              )}
            />
            {p.hidden ? (
              <span className="absolute inset-x-0 bottom-0 rounded-b-sm bg-ink/70 px-1 text-center text-[10px] text-surface">
                {t("web.reviews.hidden")}
              </span>
            ) : (
              <button
                type="button"
                onClick={() => onChange((all) => all.filter((x) => x.key !== p.key))}
                className="absolute -top-2 -right-2 grid size-6 place-items-center rounded-full bg-ink text-surface"
                aria-label={t("web.reviews.removePhoto", { n: i + 1 })}
              >
                <X size={12} aria-hidden />
              </button>
            )}
            {p.error ? <span className="sr-only">{p.error}</span> : null}
          </li>
        ))}
        {shown.length < MAX_REVIEW_PHOTOS ? (
          <li>
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="grid size-16 place-items-center rounded-sm border border-dashed border-control text-ink-2 hover:border-ink hover:bg-sunken"
              aria-label={t("web.reviews.addPhotos")}
            >
              <Camera size={20} aria-hidden />
            </button>
          </li>
        ) : null}
      </ul>
      <input
        ref={fileRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/heic"
        multiple
        hidden
        onChange={(e) => {
          void addFiles(e.target.files);
          e.target.value = "";
        }}
      />
      {failed ? <p className="mt-2 text-caption text-danger">{failed.error}</p> : null}
      {photos.some((p) => p.hidden) ? (
        <p className="mt-2 text-caption text-ink-3">{t("web.reviews.photoHidden")}</p>
      ) : null}
    </div>
  );
}

/** Thumbnails under a review; each opens the full photo in a new tab. */
export function ReviewPhotoStrip({ ids, author }: { ids: string[]; author: string }) {
  const t = useT();
  if (!ids.length) return null;
  return (
    <ul className="mt-3 flex flex-wrap gap-2">
      {ids.map((id, i) => (
        <li key={id}>
          <a
            href={reviewPhotoUrl(id)}
            target="_blank"
            rel="noopener"
            className="block overflow-hidden rounded-sm ring-1 ring-line hover:ring-ink"
          >
            {/* Served by the API (not a catalogue image), so a plain img. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={reviewPhotoUrl(id)}
              alt={t("web.reviews.photoAlt", { author, n: i + 1, total: ids.length })}
              loading="lazy"
              decoding="async"
              className="size-20 object-cover"
            />
          </a>
        </li>
      ))}
    </ul>
  );
}
