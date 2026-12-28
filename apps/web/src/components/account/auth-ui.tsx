"use client";

import { useId, useRef, type KeyboardEvent, type ReactNode } from "react";
import { useT } from "@toumun/i18n/react";
import { cn } from "@toumun/ui-web";
import { richText } from "@/lib/rich-text";

/**
 * Shared pieces of every sign-in / sign-up / password screen, so each step looks the same:
 * title → one-line subtitle → fields → primary button → secondary links.
 */


export function AuthHeading({
  title,
  subtitle,
  eyebrow,
}: {
  title: string;
  subtitle?: ReactNode;
  eyebrow?: ReactNode;
}) {
  return (
    <div>
      {eyebrow ? <p className="mb-2 text-caption font-medium text-ink-3">{eyebrow}</p> : null}
      <h1 className="text-h1 font-semibold text-balance text-ink">{title}</h1>
      {subtitle ? <p className="mt-1.5 text-body-sm text-pretty text-ink-2">{subtitle}</p> : null}
    </div>
  );
}

/** Errors that belong to no single field (network, rate limit). Field errors sit under their field. */
export function FormError({ error }: { error: string | null }) {
  return error ? (
    <p role="alert" className="rounded-sm bg-danger-subtle px-3 py-2.5 text-body-sm text-danger">
      {error}
    </p>
  ) : null;
}

export function OrDivider() {
  const t = useT();
  return (
    <div
      className="flex items-center gap-3 text-caption text-ink-3"
      role="separator"
      aria-label={t("web.auth.or")}
    >
      <span className="h-px flex-1 bg-line" /> {t("web.auth.or")}{" "}
      <span className="h-px flex-1 bg-line" />
    </div>
  );
}

/** "Step 1 of 2" with two small bars. */
export function StepIndicator({ step, of }: { step: number; of: number }) {
  const t = useT();
  return (
    <p className="flex items-center gap-2 text-caption font-medium text-ink-3">
      <span className="flex gap-1" aria-hidden="true">
        {Array.from({ length: of }, (_, i) => (
          <span
            key={i}
            className={cn(
              "h-1 w-6 rounded-full transition-colors duration-200",
              i < step ? "bg-navy" : "bg-line",
            )}
          />
        ))}
      </span>
      {t("web.auth.stepOf", { step, total: of })}
    </p>
  );
}

/**
 * Two-option segmented control with tab semantics: arrow keys move between options,
 * the panel below is labelled by the selected tab.
 */
export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
  size = "md",
}: {
  label: string;
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  size?: "md" | "sm";
}) {
  const id = useId();
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const index = options.findIndex((o) => o.value === value);
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    const n = (index + (e.key === "ArrowRight" ? 1 : -1) + options.length) % options.length;
    onChange(options[n]!.value);
    refs.current[n]?.focus();
  };
  return (
    <div
      role="tablist"
      aria-label={label}
      className={cn(
        "relative grid rounded-sm bg-sunken p-1",
        options.length === 2 ? "grid-cols-2" : "grid-cols-3",
      )}
    >
      {/* The sliding thumb: transform only. */}
      <span
        aria-hidden="true"
        className="absolute inset-y-1 left-1 rounded-xs bg-surface shadow-e1 ring-1 ring-line/60 transition-transform duration-200 ease-[var(--ease-out-strong)] motion-reduce:transition-none"
        style={{
          width: `calc((100% - 0.5rem) / ${options.length})`,
          transform: `translateX(${index * 100}%)`,
        }}
      />
      {options.map((o, i) => {
        const selected = o.value === value;
        return (
          <button
            key={o.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            id={`${id}-${o.value}`}
            type="button"
            role="tab"
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(o.value)}
            onKeyDown={onKey}
            className={cn(
              "relative z-10 inline-flex items-center justify-center rounded-xs font-medium transition-colors duration-150",
              size === "md" ? "h-11 text-body-sm" : "h-9 text-body-sm",
              selected ? "text-ink" : "text-ink-2 hover:text-ink",
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

export function GoogleMark() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5">
      <path
        fill="#4285F4"
        d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.4h6.5a5.6 5.6 0 0 1-2.4 3.6v3h3.9c2.2-2.1 3.5-5.1 3.5-8.7z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.2 0 6-1.1 8-2.9l-3.9-3c-1.1.7-2.5 1.2-4.1 1.2-3.1 0-5.8-2.1-6.7-5H1.3v3.1A12 12 0 0 0 12 24z"
      />
      <path fill="#FBBC05" d="M5.3 14.3a7.2 7.2 0 0 1 0-4.6V6.6H1.3a12 12 0 0 0 0 10.8l4-3.1z" />
      <path
        fill="#EA4335"
        d="M12 4.8c1.8 0 3.3.6 4.6 1.8l3.4-3.4A12 12 0 0 0 1.3 6.6l4 3.1c.9-2.9 3.6-4.9 6.7-4.9z"
      />
    </svg>
  );
}

/** Secondary text link used under every form ("Back to sign in", "Edit"). */
export const authLink =
  "inline-flex min-h-11 items-center font-medium text-navy underline-offset-2 hover:underline";

/** After a failed submit, move focus to the first field marked invalid (once React has rendered it). */
export function focusFirstInvalid(form: HTMLFormElement) {
  requestAnimationFrame(() => form.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
}

/**
 * The consent checkboxes (phase1plan.md 9.9): the terms box is never pre-ticked and must be ticked to
 * continue; marketing is a separate, optional choice. Read them with FormData: "agree" and "marketing".
 */
export function ConsentChecks({
  error,
  focusFirst = false,
}: {
  error: string | null;
  focusFirst?: boolean;
}) {
  const t = useT();
  return (
    <>
      <label className="flex min-h-11 items-start gap-3 py-1 text-body-sm text-ink">
        <input
          type="checkbox"
          name="agree"
          required
          aria-invalid={!!error || undefined}
          aria-describedby={error ? "agree-error" : undefined}
          className="mt-0.5 size-5 shrink-0 accent-navy"
          ref={focusFirst ? (el) => el?.focus() : undefined}
        />
        <span>
          <AgreeTerms />
        </span>
      </label>
      {error ? (
        <p id="agree-error" className="-mt-2 text-body-sm text-danger">
          {error}
        </p>
      ) : null}
      <label className="flex min-h-11 items-start gap-3 py-1 text-body-sm text-ink-2">
        <input type="checkbox" name="marketing" className="mt-0.5 size-5 shrink-0 accent-navy" />
        <span>{t("web.auth.marketingOptIn")}</span>
      </label>
    </>
  );
}

/** "I agree to the Terms of Use and the Privacy Notice." with both links opening in a new tab. */
export function AgreeTerms({
  terms = "/legal/terms",
  privacy = "/legal/privacy",
}: {
  terms?: string;
  privacy?: string;
}) {
  const t = useT();
  return richText(t("web.auth.agreeTerms"), {
    terms: (
      <a href={terms} target="_blank" rel="noopener noreferrer" className="underline">
        {t("web.auth.termsOfUse")}
      </a>
    ),
    privacy: (
      <a href={privacy} target="_blank" rel="noopener noreferrer" className="underline">
        {t("web.auth.privacyNotice")}
      </a>
    ),
  });
}
