"use client";

/**
 * Small building blocks shared by the catalogue pages (categories, attributes, brands, prohibited keywords):
 * a form dialog that fits a 360 px screen, an on/off switch, an image picker that uploads through the API and
 * previews in a fixed-ratio frame, and slug/code helpers.
 */
import { ta } from "@toumun/i18n/admin";
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { UploadSimple, X } from "@phosphor-icons/react";
import { Button, cn } from "@toumun/ui-web";
import { API_URL } from "@/lib/client-api";
import { MediaFrame } from "./media-frame";

/* Dialog ------------------------------------------------------------------------------------------------------- */

/**
 * A modal form: title, one line about it, a scrolling body and a footer with the actions. Rises from the bottom
 * on phones. Controlled: render it with `open` and close with `onClose` (Esc closes too).
 */
export function FormDialog({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  onSubmit,
  size = "md",
  error,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: ReactNode;
  children: ReactNode;
  /** The buttons. Put the submit button (type="submit") last. */
  footer: ReactNode;
  onSubmit: (e: FormEvent<HTMLFormElement>) => void;
  size?: "md" | "lg";
  /** The API's answer when saving failed; shown above the buttons and announced. */
  error?: string | null;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={`${id}-t`}
      aria-describedby={description ? `${id}-d` : undefined}
      data-sheet="bottom"
      onClose={onClose}
      className={cn(
        "m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] overflow-hidden rounded-md border border-line bg-surface p-0 text-ink shadow-e2",
        "max-sm:mb-0 max-sm:max-h-[92dvh] max-sm:w-full max-sm:max-w-none max-sm:rounded-b-none",
        size === "lg" ? "max-w-2xl" : "max-w-lg",
      )}
    >
      {open ? (
        <form
          noValidate
          onSubmit={onSubmit}
          className="flex max-h-[calc(100dvh-2rem)] flex-col max-sm:max-h-[92dvh]"
        >
          <header className="flex items-start gap-3 border-b border-line px-5 py-4">
            <div className="min-w-0 flex-1">
              <h2 id={`${id}-t`} className="text-h3 font-semibold break-words">
                {title}
              </h2>
              {description ? (
                <p id={`${id}-d`} className="mt-1 text-body-sm text-ink-2">
                  {description}
                </p>
              ) : null}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label={ta("admin.cat.close")}
              className="-mt-1.5 -mr-2 inline-flex size-11 shrink-0 items-center justify-center rounded-sm text-ink-3 hover:bg-sunken hover:text-ink"
            >
              <X size={18} aria-hidden />
            </button>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-5">
            {children}
          </div>
          <div className="bg-head border-t border-line px-5 py-3">
            {error ? (
              <p
                role="alert"
                className="mb-3 rounded-sm bg-danger-subtle px-3 py-2 text-body-sm break-words text-danger"
              >
                {error}
              </p>
            ) : null}
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">{footer}</div>
          </div>
        </form>
      ) : null}
    </dialog>
  );
}

/* Fields ------------------------------------------------------------------------------------------------------- */

export const labelClass = "text-body-sm font-medium text-ink";
export const hintClass = "mt-1.5 text-caption text-ink-3";

/** An on/off switch (a checkbox with role="switch") with its label and a hint line. Whole row is the target. */
export function Toggle({
  name,
  label,
  hint,
  checked,
  defaultChecked,
  onChange,
  disabled,
}: {
  name?: string;
  label: ReactNode;
  hint?: ReactNode;
  checked?: boolean;
  defaultChecked?: boolean;
  onChange?: (checked: boolean) => void;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className="flex min-h-11 items-start gap-3">
      <span className="relative mt-0.5 inline-flex shrink-0">
        <input
          id={id}
          type="checkbox"
          role="switch"
          name={name}
          checked={checked}
          defaultChecked={defaultChecked}
          disabled={disabled}
          onChange={onChange ? (e) => onChange(e.target.checked) : undefined}
          aria-describedby={hint ? `${id}-h` : undefined}
          className="peer absolute inset-0 z-10 m-0 size-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
        />
        <span
          aria-hidden="true"
          className="h-6 w-10 rounded-full bg-control transition-colors duration-150 peer-checked:bg-navy peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-navy peer-disabled:opacity-50"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute top-0.5 left-0.5 size-5 rounded-full bg-white shadow-e1 transition-transform duration-150 peer-checked:translate-x-4 motion-reduce:transition-none"
        />
      </span>
      <span className="min-w-0">
        <label htmlFor={id} className={cn(labelClass, "block", disabled ? "" : "cursor-pointer")}>
          {label}
        </label>
        {hint ? (
          <span id={`${id}-h`} className="mt-0.5 block text-caption text-ink-3">
            {hint}
          </span>
        ) : null}
      </span>
    </div>
  );
}

/** A heading inside a long form. */
export function FormSection({
  title,
  description,
  children,
}: {
  title: string;
  description?: ReactNode;
  children: ReactNode;
}) {
  return (
    <fieldset className="min-w-0 border-t border-line pt-5 first:border-t-0 first:pt-0">
      <legend className="float-left w-full text-body font-semibold text-ink">{title}</legend>
      {description ? (
        <p className="clear-both pt-1 text-caption text-ink-3">{description}</p>
      ) : null}
      <div className="clear-both flex flex-col gap-4 pt-4">{children}</div>
    </fieldset>
  );
}

/* Images ------------------------------------------------------------------------------------------------------- */

/** Sends a picture to the API's image upload (re-encoded to square sizes there). Returns the media key. */
export async function uploadImage(file: File): Promise<string> {
  const body = new FormData();
  body.set("file", file);
  let res: Response;
  try {
    res = await fetch(`${API_URL}/upload/image`, { method: "POST", credentials: "include", body });
  } catch {
    throw new Error(ta("admin.errors.offline"));
  }
  const json = (await res.json().catch(() => ({}))) as { key?: string; message?: string };
  if (!res.ok || !json.key) throw new Error(json.message ?? ta("admin.cat.image.failed"));
  return json.key;
}

/**
 * Pick, replace or remove one picture. The preview is a fixed square frame (letterboxed), so any upload fits.
 * `value` is the media key (or null).
 */
export function ImagePicker({
  value,
  onChange,
  label,
  hint,
  alt,
}: {
  value: string | null;
  onChange: (key: string | null) => void;
  label: string;
  hint?: string;
  alt: string;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function pick(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      onChange(await uploadImage(file));
    } catch (e) {
      setError(e instanceof Error ? e.message : ta("admin.cat.image.failed"));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  return (
    <div className="min-w-0">
      <p id={`${id}-l`} className={labelClass}>
        {label}
      </p>
      <div className="mt-1.5 flex items-start gap-4">
        <MediaFrame
          src={value}
          alt={alt}
          ratio="1/1"
          fit="contain"
          sizes="112px"
          zoomable={Boolean(value)}
          className="w-24 shrink-0 bg-surface sm:w-28"
        />
        <div className="flex min-w-0 flex-col items-start gap-2">
          <input
            ref={input}
            id={`${id}-f`}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/avif,image/heic"
            // Opened by the button below; display:none keeps it out of the tab order and the a11y tree.
            className="hidden"
            aria-labelledby={`${id}-l`}
            onChange={(e) => void pick(e.target.files?.[0])}
          />
          <Button
            variant="secondary"
            size="sm"
            loading={busy}
            onClick={() => input.current?.click()}
            aria-describedby={hint ? `${id}-h` : undefined}
          >
            {busy ? null : <UploadSimple size={16} aria-hidden />}
            {busy
              ? ta("admin.cat.image.uploading")
              : value
                ? ta("admin.cat.image.replace")
                : ta("admin.cat.image.upload")}
          </Button>
          {value && !busy ? (
            <Button variant="ghost" size="sm" onClick={() => onChange(null)}>
              {ta("admin.cat.image.remove")}
            </Button>
          ) : null}
          {hint ? (
            <p id={`${id}-h`} className="text-caption text-ink-3">
              {hint}
            </p>
          ) : null}
        </div>
      </div>
      <p
        aria-live="polite"
        className={error ? "mt-1.5 text-caption font-medium text-danger" : "sr-only"}
      >
        {error ?? (busy ? ta("admin.cat.image.uploading") : "")}
      </p>
    </div>
  );
}

/* Text helpers ------------------------------------------------------------------------------------------------- */

/** "Mobile Phones & Accessories" → "mobile-phones-accessories". */
export const slugify = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/, "");

/** "Screen size" → "screen_size" (attribute codes start with a letter). */
export const codeify = (s: string) => {
  const c = s
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^[^a-z]+|_+$/g, "")
    .slice(0, 40)
    .replace(/_+$/, "");
  return c;
};

/** "Choice list", "Number"… for an attribute type. */
export const attrTypeLabel = (t: "text" | "number" | "enum" | "bool") =>
  t === "text"
    ? ta("admin.cat.attr.type.text")
    : t === "number"
      ? ta("admin.cat.attr.type.number")
      : t === "enum"
        ? ta("admin.cat.attr.type.enum")
        : ta("admin.cat.attr.type.bool");

/** "18%" from basis points. */
export const pct = (bps: number) =>
  `${(bps / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}%`;

/** A 44 px square icon button with a spoken name (also shown as a tooltip). */
export function IconButton({
  label,
  onClick,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
      className="inline-flex size-11 items-center justify-center rounded-sm text-ink-2 hover:bg-sunken hover:text-ink disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent"
    >
      {children}
    </button>
  );
}

/** A polite live region: say what just happened (moves, saves) to screen-reader users. */
export function LiveNote({ text }: { text: string }) {
  return (
    <p aria-live="polite" role="status" className="sr-only">
      {text}
    </p>
  );
}
