"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Camera, X } from "@phosphor-icons/react";
import { MAX_DISPUTE_REPLY_PHOTOS } from "@toumun/contracts";
import { ts } from "@toumun/i18n/seller";
import { Button, inputClass } from "@toumun/ui-web";
import { API_URL, clientApi, errorMessage } from "@/lib/client-api";
import { uploadFile } from "@/lib/upload";

const photoUrl = (id: string) => `${API_URL}/returns/photo/${id}`;

/** Evidence photos in square frames that never overflow; a tap opens the photo full size. */
export function PhotoStrip({ ids, label }: { ids: string[]; label: string }) {
  const [zoom, setZoom] = useState<string | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  if (!ids.length) return null;
  return (
    <>
      <ul aria-label={label} className="max-w-md mt-3 grid grid-cols-3 gap-2 sm:grid-cols-4">
        {ids.map((id, i) => (
          <li key={id} className="min-w-0">
            <button
              type="button"
              onClick={() => {
                setZoom(id);
                dialog.current?.showModal();
              }}
              aria-label={ts("seller.disputes.photoOpen", { index: i + 1, total: ids.length })}
              className="block aspect-square w-full overflow-hidden rounded-xs border border-line bg-sunken hover:border-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-navy"
            >
              {/* Private photo streamed by the API with the session cookie; next/image can't proxy it. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={photoUrl(id)}
                alt={ts("seller.disputes.photoAlt", { index: i + 1, total: ids.length })}
                loading="lazy"
                className="size-full object-cover"
              />
            </button>
          </li>
        ))}
      </ul>
      <dialog
        ref={dialog}
        aria-label={ts("seller.disputes.photoDialog")}
        onClose={() => setZoom(null)}
        className="m-auto max-h-[90dvh] max-w-[min(56rem,calc(100vw-2rem))] rounded-sm bg-surface p-0 shadow-e2 backdrop:bg-ink/60"
      >
        {zoom ? (
          <div className="flex flex-col">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={photoUrl(zoom)}
              alt={ts("seller.disputes.photoFullAlt")}
              className="max-h-[78dvh] w-auto max-w-full object-contain"
            />
            <div className="flex justify-end border-t border-line p-3">
              <Button variant="secondary" size="sm" onClick={() => dialog.current?.close()}>
                {ts("seller.common.close")}
              </Button>
            </div>
          </div>
        ) : null}
      </dialog>
    </>
  );
}

type Pending = { key: string; preview: string; mediaId: string | null };

/** Reply box under the thread. On a dispute the shop can add photos (uploaded at once, sent with the reply). */
export function DisputeReply({
  id,
  isDispute,
  canAttach,
}: {
  id: string;
  isDispute: boolean;
  canAttach: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [photos, setPhotos] = useState<Pending[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);
  const uploading = photos.some((p) => !p.mediaId);

  // Free the local previews when leaving the page.
  const previews = useRef<Pending[]>([]);
  useEffect(() => {
    previews.current = photos;
  }, [photos]);
  useEffect(() => () => previews.current.forEach((p) => URL.revokeObjectURL(p.preview)), []);

  async function addFiles(files: FileList | null) {
    if (!files?.length) return;
    setError(null);
    const room = MAX_DISPUTE_REPLY_PHOTOS - photos.length;
    const chosen = [...files].slice(0, Math.max(0, room));
    if (files.length > room)
      setError(ts("seller.disputes.tooManyPhotos", { max: MAX_DISPUTE_REPLY_PHOTOS }));
    for (const file of chosen) {
      const key = `${file.name}-${file.size}-${Math.random().toString(36).slice(2)}`;
      const preview = URL.createObjectURL(file);
      setPhotos((p) => [...p, { key, preview, mediaId: null }]);
      try {
        const r = await uploadFile<{ mediaId: string }>("/upload/dispute-photo", file, {
          ticketId: id,
        });
        setPhotos((p) => p.map((x) => (x.key === key ? { ...x, mediaId: r.mediaId } : x)));
      } catch (e) {
        URL.revokeObjectURL(preview);
        setPhotos((p) => p.filter((x) => x.key !== key));
        setError(errorMessage(e));
      }
    }
    if (fileInput.current) fileInput.current.value = "";
  }

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const message = String(new FormData(form).get("message") ?? "").trim();
        if (message.length < 2) return setError(ts("seller.disputes.replyTooShort"));
        setBusy(true);
        setError(null);
        setSent(false);
        try {
          await clientApi.seller.disputes.reply({
            id,
            message,
            mediaIds: photos.flatMap((p) => (p.mediaId ? [p.mediaId] : [])),
          });
          form.reset();
          photos.forEach((p) => URL.revokeObjectURL(p.preview));
          setPhotos([]);
          setSent(true);
          router.refresh();
        } catch (err) {
          setError(errorMessage(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      <div className="flex flex-col gap-1.5">
        <label htmlFor="dispute-reply" className="text-body-sm font-medium text-ink">
          {isDispute ? ts("seller.disputes.replyTitle") : ts("seller.disputes.replyTitleTicket")}
        </label>
        <textarea
          id="dispute-reply"
          name="message"
          rows={4}
          minLength={2}
          maxLength={2000}
          required
          aria-describedby="dispute-reply-hint"
          className={`${inputClass} h-auto min-h-28 py-2.5`}
        />
        <p id="dispute-reply-hint" className="text-caption text-ink-3">
          {isDispute ? ts("seller.disputes.replyHint") : ts("seller.disputes.replyHintTicket")}
        </p>
      </div>

      {canAttach ? (
        <div className="flex flex-col gap-2">
          {photos.length ? (
            <ul
              aria-label={ts("seller.disputes.pendingPhotos")}
              className="max-w-md grid grid-cols-4 gap-2"
            >
              {photos.map((p, i) => (
                <li key={p.key} className="relative min-w-0">
                  <div className="aspect-square w-full overflow-hidden rounded-xs border border-line bg-sunken">
                    {/* Local preview of the chosen file (a blob: URL). */}
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={p.preview}
                      alt=""
                      className={
                        p.mediaId ? "size-full object-cover" : "size-full object-cover grayscale"
                      }
                    />
                    {p.mediaId ? null : (
                      <span className="absolute inset-x-0 bottom-0 bg-surface/90 px-1 py-0.5 text-center text-caption text-ink-2">
                        {ts("seller.disputes.uploading")}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={!p.mediaId || busy}
                    onClick={() => {
                      URL.revokeObjectURL(p.preview);
                      setPhotos((x) => x.filter((y) => y.key !== p.key));
                    }}
                    aria-label={ts("seller.disputes.removePhoto", { index: i + 1 })}
                    className="absolute -top-2 -right-2 inline-flex size-7 items-center justify-center rounded-full border border-line bg-surface text-ink shadow-e1 hover:bg-sunken disabled:hidden"
                  >
                    <X size={14} aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <input
              ref={fileInput}
              id="dispute-photos"
              type="file"
              accept="image/jpeg,image/png,image/webp,image/heic,image/heif"
              multiple
              // Opened by the "Add photos" button, which is the control people (and screen readers) use.
              hidden
              tabIndex={-1}
              onChange={(e) => void addFiles(e.currentTarget.files)}
              disabled={photos.length >= MAX_DISPUTE_REPLY_PHOTOS || busy}
            />
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={photos.length >= MAX_DISPUTE_REPLY_PHOTOS || busy}
              onClick={() => fileInput.current?.click()}
            >
              <Camera size={16} aria-hidden /> {ts("seller.disputes.addPhotos")}
            </Button>
            <span className="text-caption text-ink-3">
              {ts("seller.disputes.photosHint", { max: MAX_DISPUTE_REPLY_PHOTOS })}
            </span>
          </div>
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="text-body-sm text-danger">
          {error}
        </p>
      ) : null}
      {sent ? (
        <p role="status" className="text-body-sm text-success">
          {ts("seller.disputes.sent")}
        </p>
      ) : null}
      <div>
        <Button type="submit" loading={busy} disabled={uploading}>
          {ts("seller.disputes.send")}
        </Button>
      </div>
    </form>
  );
}
