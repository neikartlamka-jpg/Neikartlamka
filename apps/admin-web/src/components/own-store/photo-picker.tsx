"use client";

import { ta } from "@toumun/i18n/admin";
import { useId, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Plus, X } from "@phosphor-icons/react";
import { cn, Spinner } from "@toumun/ui-web";
import { FieldHint } from "@/components/field-hint";
import { MediaFrame } from "@/components/media-frame";
import { uploadImage as upload } from "@/components/catalogue-ui";

export const MAX_PHOTOS = 6;

/**
 * Product photos: upload several at once, reorder (the first is the cover) and remove. Every preview sits in a
 * fixed square frame, so any photo fits its tile and the grid never shifts or overflows.
 */
export function PhotoPicker({
  value,
  onChange,
  error,
}: {
  value: string[];
  /** Gets an updater (uploads finish late; staff may remove or reorder meanwhile). */
  onChange: (update: (keys: string[]) => string[]) => void;
  error?: string;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(0);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const room = MAX_PHOTOS - value.length - busy;

  async function pick(files: FileList | null) {
    if (!files?.length) return;
    setUploadError(null);
    const list = [...files].slice(0, Math.max(0, room));
    if (files.length > list.length) setUploadError(ta("admin.ownStore.form.photoLimit"));
    setBusy((n) => n + list.length);
    for (const f of list) {
      try {
        const key = await upload(f);
        onChange((keys) => (keys.includes(key) ? keys : [...keys, key]).slice(0, MAX_PHOTOS));
      } catch (e) {
        setUploadError(e instanceof Error ? e.message : ta("admin.errors.generic"));
      } finally {
        setBusy((n) => n - 1);
      }
    }
    if (input.current) input.current.value = "";
  }

  const move = (i: number, d: -1 | 1) =>
    onChange((keys) => {
      const next = [...keys];
      const [k] = next.splice(i, 1);
      next.splice(i + d, 0, k!);
      return next;
    });

  const describedBy = [`${id}-hint`, error || uploadError ? `${id}-err` : null]
    .filter(Boolean)
    .join(" ");

  return (
    <div>
      <ul
        className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,8.5rem),1fr))] gap-3"
        aria-label={ta("admin.ownStore.form.photos")}
      >
        {value.map((key, i) => (
          <li key={key} className="relative min-w-0">
            <MediaFrame
              src={key}
              alt={ta("admin.ownStore.form.photoAlt", { n: i + 1 })}
              ratio="1/1"
              sizes="200px"
            />
            {i === 0 ? (
              <span className="absolute top-1.5 left-1.5 rounded-xs bg-navy px-1.5 py-0.5 text-micro font-semibold text-white">
                {ta("admin.ownStore.form.cover")}
              </span>
            ) : null}
            <div className="mt-1.5 flex items-center justify-between gap-1">
              <span className="flex gap-1">
                <button
                  type="button"
                  disabled={i === 0}
                  onClick={() => move(i, -1)}
                  className="inline-flex size-9 items-center justify-center rounded-sm border border-line bg-surface text-ink-2 hover:border-control hover:text-ink disabled:opacity-40"
                  aria-label={ta("admin.ownStore.form.moveEarlier", { n: i + 1 })}
                >
                  <ArrowLeft size={14} aria-hidden />
                </button>
                <button
                  type="button"
                  disabled={i === value.length - 1}
                  onClick={() => move(i, 1)}
                  className="inline-flex size-9 items-center justify-center rounded-sm border border-line bg-surface text-ink-2 hover:border-control hover:text-ink disabled:opacity-40"
                  aria-label={ta("admin.ownStore.form.moveLater", { n: i + 1 })}
                >
                  <ArrowRight size={14} aria-hidden />
                </button>
              </span>
              <button
                type="button"
                onClick={() => onChange((keys) => keys.filter((k) => k !== key))}
                className="inline-flex size-9 items-center justify-center rounded-sm border border-line bg-surface text-ink-2 hover:border-danger hover:text-danger"
                aria-label={ta("admin.ownStore.form.removePhoto", { n: i + 1 })}
              >
                <X size={14} aria-hidden />
              </button>
            </div>
          </li>
        ))}
        {Array.from({ length: busy }, (_, i) => (
          <li key={`busy-${i}`} className="min-w-0">
            <span className="flex aspect-square w-full flex-col items-center justify-center gap-2 rounded-sm border border-dashed border-control bg-sunken text-caption text-ink-3">
              <Spinner />
              {ta("admin.ownStore.form.uploading")}
            </span>
          </li>
        ))}
        {room > 0 ? (
          <li className="min-w-0">
            <label
              htmlFor={id}
              className={cn(
                "flex aspect-square w-full cursor-pointer flex-col items-center justify-center gap-1.5 rounded-sm border border-dashed bg-surface text-center text-body-sm font-medium text-navy focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-navy hover:bg-navy-subtle",
                error ? "border-danger" : "border-control",
              )}
            >
              <Plus size={22} aria-hidden />
              {ta("admin.ownStore.form.addPhotos")}
              <input
                ref={input}
                id={id}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/heic,image/avif"
                multiple
                className="sr-only"
                aria-describedby={describedBy}
                aria-invalid={error ? true : undefined}
                onChange={(e) => void pick(e.target.files)}
              />
            </label>
          </li>
        ) : null}
      </ul>
      <FieldHint id={`${id}-hint`}>{ta("admin.ownStore.form.photosHint")}</FieldHint>
      {error || uploadError ? (
        <FieldHint id={`${id}-err`} tone="error">
          {uploadError ?? error}
        </FieldHint>
      ) : null}
    </div>
  );
}
