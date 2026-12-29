"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowCounterClockwise, Camera, X } from "@phosphor-icons/react";
import type { ReturnInfo, ReturnOffer } from "@toumun/contracts";
import { MAX_RETURN_PHOTOS, RETURN_REASON_CODES, type ReturnReasonCode } from "@toumun/domain";
import type { Translate } from "@toumun/i18n";
import { useT } from "@toumun/i18n/react";
import { Button, Field, cn, inputClass } from "@toumun/ui-web";
import { API_URL, clientApi, errorMessageFor } from "@/lib/client-api";
import { formatDayTime } from "@toumun/utils/date";

// Same text on the server and in the browser (am/pm casing differs between them with Intl): see formatDayTime.
const dayFmt = { format: (d: Date) => formatDayTime(d) };

/** A return reason in the shopper's language; an unknown code keeps the server's label (or the code). */
const reasonLabel = (t: Translate, code: string, serverLabel?: string) =>
  (RETURN_REASON_CODES as readonly string[]).includes(code)
    ? t(`returnReason.${code as ReturnReasonCode}`)
    : (serverLabel ?? code);

/** Sends one photo to the private return-photo store. Returns its media id or throws a readable sentence. */
async function uploadPhoto(t: Translate, sellerOrderId: string, file: File): Promise<string> {
  const body = new FormData();
  body.set("sellerOrderId", sellerOrderId);
  body.set("file", file);
  let res: Response;
  try {
    res = await fetch(`${API_URL}/upload/return-photo`, {
      method: "POST",
      credentials: "include",
      body,
    });
  } catch {
    throw new Error(t("web.error.offline"));
  }
  const json = (await res.json().catch(() => ({}))) as { mediaId?: string; message?: string };
  if (!res.ok || !json.mediaId) throw new Error(json.message ?? t("web.return.uploadFailed"));
  return json.mediaId;
}

const photoUrl = (id: string) => `${API_URL}/returns/photo/${id}`;

/**
 * Return entry on one shop's part of an order (phase1plan.md 9.3): the button and form while the window is
 * open, a quiet line once it has closed, and the return's progress once asked.
 */
export function ReturnSection({
  sellerOrderId,
  storeName,
  offer,
  ret,
}: {
  sellerOrderId: string;
  storeName: string;
  offer: ReturnOffer | null;
  ret: ReturnInfo | null;
}) {
  const t = useT();
  if (ret) return <ReturnStatus ret={ret} />;
  if (!offer) return null;
  if (!offer.open) {
    return (
      <p className="text-caption text-ink-3">
        {offer.deadline
          ? t("web.return.windowClosed", { date: dayFmt.format(new Date(offer.deadline)) })
          : offer.rule}
      </p>
    );
  }
  return <ReturnForm sellerOrderId={sellerOrderId} storeName={storeName} offer={offer} />;
}

function ReturnStatus({ ret }: { ret: ReturnInfo }) {
  const t = useT();
  const reason = reasonLabel(t, ret.reasonCode, ret.reasonLabel);
  const tone =
    ret.status === "rejected"
      ? "bg-danger-subtle text-ink"
      : ret.status === "refunded"
        ? "bg-success-subtle text-ink"
        : "bg-navy-subtle text-ink";
  return (
    <div role="status" className={cn("rounded-sm px-3 py-2.5 text-body-sm", tone)}>
      <p className="flex items-center gap-2 font-medium">
        <ArrowCounterClockwise size={16} aria-hidden className="text-navy" />
        {t("web.return.status", { status: ret.statusLabel })}
      </p>
      <p className="mt-1 text-ink-2">
        {ret.note
          ? t("web.return.reasonWithNote", { reason, note: ret.note })
          : t("web.return.reason", { reason })}
      </p>
      {ret.decisionNote ? (
        <p className="mt-1 text-ink-2">
          {ret.status === "rejected"
            ? t("web.return.shopSaid", { note: ret.decisionNote })
            : t("web.return.note", { note: ret.decisionNote })}
        </p>
      ) : null}
      {ret.photoIds.length ? (
        <ul className="mt-2 flex flex-wrap gap-2" aria-label={t("web.return.yourPhotos")}>
          {ret.photoIds.map((id, i) => (
            <li key={id}>
              <a href={photoUrl(id)} target="_blank" rel="noopener noreferrer">
                {/* Private photo served with the session cookie; next/image can't proxy it. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  loading="lazy"
                  decoding="async"
                  src={photoUrl(id)}
                  alt={t("web.return.photoAlt", { n: i + 1, total: ret.photoIds.length })}
                  width={64}
                  height={64}
                  className="size-16 rounded-sm border border-line object-cover"
                />
              </a>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

type Picked = { key: string; preview: string; mediaId: string | null; error: string | null };

function ReturnForm({
  sellerOrderId,
  storeName,
  offer,
}: {
  sellerOrderId: string;
  storeName: string;
  offer: ReturnOffer;
}) {
  const t = useT();
  const errorMessage = errorMessageFor(t);
  const router = useRouter();
  const ref = useRef<HTMLDialogElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [reason, setReason] = useState<string>(offer.reasons[0] ?? "");
  const [note, setNote] = useState("");
  const [upi, setUpi] = useState("");
  const [photos, setPhotos] = useState<Picked[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const uploading = photos.some((p) => !p.mediaId && !p.error);

  async function addFiles(files: FileList | null) {
    if (!files) return;
    const room = MAX_RETURN_PHOTOS - photos.length;
    for (const file of Array.from(files).slice(0, room)) {
      const key = `${file.name}-${file.size}-${Math.random()}`;
      setPhotos((p) => [
        ...p,
        { key, preview: URL.createObjectURL(file), mediaId: null, error: null },
      ]);
      try {
        const mediaId = await uploadPhoto(t, sellerOrderId, file);
        setPhotos((p) => p.map((x) => (x.key === key ? { ...x, mediaId } : x)));
      } catch (e) {
        setPhotos((p) => p.map((x) => (x.key === key ? { ...x, error: errorMessage(e) } : x)));
      }
    }
  }

  return (
    <>
      <div className="flex flex-col gap-1">
        <Button
          variant="secondary"
          size="sm"
          onClick={() => ref.current?.showModal()}
          className="self-start"
        >
          <ArrowCounterClockwise size={16} aria-hidden /> {t("web.return.request")}
        </Button>
        {offer.deadline ? (
          <p className="text-caption text-ink-3">
            {t("web.return.openUntil", { date: dayFmt.format(new Date(offer.deadline)) })}
          </p>
        ) : null}
      </div>
      <dialog
        ref={ref}
        aria-labelledby={`return-${sellerOrderId}`}
        className="m-auto w-[min(30rem,calc(100vw-2rem))] rounded-lg border border-line bg-surface p-0 text-ink backdrop:bg-ink/50"
      >
        <form
          method="dialog"
          className="p-6"
          onSubmit={async (e) => {
            e.preventDefault();
            const ids = photos.filter((p) => p.mediaId).map((p) => p.mediaId!);
            if (offer.photosRequired && ids.length === 0) {
              setError(t("web.return.photoRequired"));
              return;
            }
            if (offer.needsRefundUpi && !upi.trim()) {
              setError(t("web.return.upiRequired"));
              return;
            }
            setBusy(true);
            setError(null);
            try {
              await clientApi.orders.requestReturn({
                sellerOrderId,
                reasonCode: reason as ReturnOffer["reasons"][number],
                note: note.trim() || undefined,
                photoMediaIds: ids,
                refundUpi: offer.needsRefundUpi ? upi.trim() : undefined,
              });
              ref.current?.close();
              router.refresh();
            } catch (err) {
              setError(errorMessage(err));
            } finally {
              setBusy(false);
            }
          }}
        >
          <h2 id={`return-${sellerOrderId}`} className="text-h2 font-semibold text-ink">
            {t("web.return.title", { shop: storeName })}
          </h2>
          <p className="mt-2 text-body-sm text-ink-2">
            {offer.rule} {t("web.return.howItWorks")}
          </p>

          <fieldset className="mt-5">
            <legend className="text-body-sm font-medium text-ink">
              {t("web.return.whatWentWrong")}
            </legend>
            <div className="mt-2 flex flex-col gap-1">
              {offer.reasons.map((r) => (
                <label
                  key={r}
                  className="flex min-h-11 cursor-pointer items-center gap-3 rounded-sm px-2 text-body-sm text-ink hover:bg-sunken"
                >
                  <input
                    type="radio"
                    name="reason"
                    value={r}
                    checked={reason === r}
                    onChange={() => setReason(r)}
                    className="size-4 accent-navy"
                  />
                  {reasonLabel(t, r)}
                </label>
              ))}
            </div>
          </fieldset>

          <Field id={`note-${sellerOrderId}`} label={t("web.return.tellMore")} className="mt-4">
            <textarea
              id={`note-${sellerOrderId}`}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={500}
              rows={3}
              className={cn(inputClass, "h-auto py-2")}
            />
          </Field>

          <div className="mt-4">
            <p className="text-body-sm font-medium text-ink">
              {offer.photosRequired
                ? t("web.return.photosRequired")
                : t("web.return.photosOptional")}
            </p>
            <ul className="mt-2 flex flex-wrap gap-2">
              {photos.map((p, i) => (
                <li key={p.key} className="relative">
                  {/* Local preview of the picked file. */}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    loading="lazy"
                    decoding="async"
                    src={p.preview}
                    alt={t("web.return.selectedAlt", { n: i + 1, total: photos.length })}
                    className={cn(
                      "size-16 rounded-sm border object-cover",
                      p.error ? "border-danger" : "border-line",
                      !p.mediaId && !p.error && "opacity-50",
                    )}
                  />
                  <button
                    type="button"
                    onClick={() => setPhotos((all) => all.filter((x) => x.key !== p.key))}
                    className="absolute -top-2 -right-2 grid size-6 place-items-center rounded-full bg-ink text-surface"
                    aria-label={t("web.return.removePhoto", { n: i + 1 })}
                  >
                    <X size={12} aria-hidden />
                  </button>
                  {p.error ? <span className="sr-only">{p.error}</span> : null}
                </li>
              ))}
              {photos.length < MAX_RETURN_PHOTOS ? (
                <li>
                  <button
                    type="button"
                    onClick={() => fileRef.current?.click()}
                    className="grid size-16 place-items-center rounded-sm border border-dashed border-control text-ink-2 hover:border-ink hover:bg-sunken"
                    aria-label={t("web.return.addPhoto")}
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
            {photos.find((p) => p.error) ? (
              <p className="mt-2 text-caption text-danger">{photos.find((p) => p.error)!.error}</p>
            ) : null}
          </div>

          {offer.needsRefundUpi ? (
            <Field
              id={`upi-${sellerOrderId}`}
              label={t("web.return.upiLabel")}
              hint={t("web.return.upiHint")}
              className="mt-4"
            >
              <input
                id={`upi-${sellerOrderId}`}
                value={upi}
                onChange={(e) => setUpi(e.target.value)}
                placeholder="name@bank"
                autoComplete="off"
                inputMode="email"
                maxLength={100}
                className={inputClass}
              />
            </Field>
          ) : null}

          {error ? (
            <p
              role="alert"
              className="mt-4 rounded-sm bg-danger-subtle px-3 py-2.5 text-body-sm text-danger"
            >
              {error}
            </p>
          ) : null}
          <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
            <Button variant="ghost" onClick={() => ref.current?.close()}>
              {t("web.return.notNow")}
            </Button>
            <Button type="submit" loading={busy} disabled={uploading}>
              {t("web.return.send")}
            </Button>
          </div>
        </form>
      </dialog>
    </>
  );
}
