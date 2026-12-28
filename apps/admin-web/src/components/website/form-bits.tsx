"use client";

/** Small form pieces shared by the website editors: a labelled text field with a counter, hint and error. */
import { ta } from "@toumun/i18n/admin";
import type { ReactNode } from "react";
import { cn, inputClass } from "@toumun/ui-web";
import { FieldHint } from "@/components/field-hint";

export function TextField({
  id,
  label,
  value,
  onChange,
  hint,
  error,
  max,
  optional,
  multiline,
  rows = 3,
  placeholder,
  inputMode,
  type = "text",
  className,
  prefix,
  onBlur,
  spellCheck,
}: {
  id: string;
  label: ReactNode;
  value: string;
  onChange: (v: string) => void;
  hint?: ReactNode;
  error?: string | null;
  max?: number;
  optional?: boolean;
  multiline?: boolean;
  rows?: number;
  placeholder?: string;
  inputMode?: "text" | "url" | "numeric";
  type?: "text" | "url" | "datetime-local";
  className?: string;
  /** Fixed text before the input (e.g. the site address before a slug). */
  prefix?: string;
  onBlur?: () => void;
  spellCheck?: boolean;
}) {
  const describedBy = [hint ? `${id}-hint` : "", error ? `${id}-err` : "", max ? `${id}-count` : ""]
    .filter(Boolean)
    .join(" ");
  const common = {
    id,
    value,
    placeholder,
    maxLength: max,
    onBlur,
    spellCheck,
    "aria-invalid": error ? true : undefined,
    "aria-describedby": describedBy || undefined,
  } as const;
  return (
    <div className={cn("flex min-w-0 flex-col", className)}>
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="text-body-sm font-medium text-ink">
          {label}
          {optional ? (
            <span className="font-normal text-ink-3"> {ta("admin.website.optional")}</span>
          ) : null}
        </label>
        {max ? (
          <span
            id={`${id}-count`}
            className={cn(
              "num shrink-0 text-caption",
              value.length > max * 0.9 ? "text-warning" : "text-ink-3",
            )}
          >
            <span aria-hidden="true">
              {value.length}/{max}
            </span>
            <span className="sr-only">
              {ta("admin.website.characters", { count: value.length, max })}
            </span>
          </span>
        ) : null}
      </div>
      {multiline ? (
        <textarea
          {...common}
          rows={rows}
          onChange={(e) => onChange(e.target.value)}
          className={cn(inputClass, "leading-relaxed mt-1.5 h-auto py-2.5")}
        />
      ) : prefix ? (
        <div className="mt-1.5 flex min-w-0">
          <span className="inline-flex h-11 max-w-[45%] shrink-0 items-center truncate rounded-l-sm border border-r-0 border-control bg-sunken px-3 text-body-sm text-ink-3">
            {prefix}
          </span>
          <input
            {...common}
            type={type}
            inputMode={inputMode}
            onChange={(e) => onChange(e.target.value)}
            className={cn(inputClass, "min-w-0 rounded-l-none")}
          />
        </div>
      ) : (
        <input
          {...common}
          type={type}
          inputMode={inputMode}
          onChange={(e) => onChange(e.target.value)}
          className={cn(inputClass, "mt-1.5")}
        />
      )}
      {hint ? <FieldHint id={`${id}-hint`}>{hint}</FieldHint> : null}
      {error ? (
        <FieldHint id={`${id}-err`} tone="error">
          {error}
        </FieldHint>
      ) : null}
    </div>
  );
}

/** "/c/local" or "https://…" (same rule as the API's Href). */
export const isHref = (v: string) => /^\/(?!\/)[^\s]*$/.test(v) || /^https:\/\/[^\s]+$/.test(v);

/** "Christmas gifts 2026!" → "christmas-gifts-2026". */
export const slugify = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");
