"use client";

/**
 * Small form pieces shared by the coupon, special-offer and advert forms: a labelled field with its hint and
 * error tied to the input (aria-describedby), radio cards, ₹ / % inputs, and the API's field errors.
 */
import { ta } from "@toumun/i18n/admin";
import {
  cloneElement,
  isValidElement,
  type InputHTMLAttributes,
  type ReactElement,
  type ReactNode,
} from "react";
import { cn, inputClass } from "@toumun/ui-web";
import { FieldHint } from "@/components/field-hint";
import { errorMessage } from "@/lib/client-api";

export type FieldErrors = Record<string, string>;

/**
 * Field errors from an API answer: zod issues arrive as `data.issues[].path` (["coupon", "value"]); the last
 * part names the field. Anything without a field comes back as `form`.
 */
export function apiErrors(e: unknown): FieldErrors {
  const out: FieldErrors = {};
  const issues = (
    e as { data?: { issues?: { path?: (string | number)[]; message?: string }[] } } | null
  )?.data?.issues;
  if (Array.isArray(issues) && issues.length) {
    for (const i of issues) {
      const key = String(i.path?.filter((p) => typeof p === "string").at(-1) ?? "form");
      if (!out[key]) out[key] = i.message ?? ta("admin.errors.generic");
    }
    return out;
  }
  out.form = errorMessage(e);
  return out;
}

/** Label above; hint, then error, below; both tied to the control. The control must be one element. */
export function FormField({
  id,
  label,
  hint,
  error,
  optional,
  children,
  className,
}: {
  id: string;
  label: ReactNode;
  hint?: ReactNode;
  error?: string;
  optional?: boolean;
  children: ReactElement<{ id?: string; "aria-describedby"?: string; "aria-invalid"?: boolean }>;
  className?: string;
}) {
  const described = [hint ? `${id}-hint` : null, error ? `${id}-err` : null]
    .filter(Boolean)
    .join(" ");
  const control = isValidElement(children)
    ? cloneElement(children, {
        id,
        "aria-describedby": described || undefined,
        "aria-invalid": error ? true : undefined,
      })
    : children;
  return (
    <div className={cn("flex min-w-0 flex-col", className)}>
      <label htmlFor={id} className="mb-1.5 text-body-sm font-medium text-ink">
        {label}
        {optional ? (
          <span className="font-normal text-ink-3"> {ta("admin.common.optional")}</span>
        ) : null}
      </label>
      {control}
      {hint ? <FieldHint id={`${id}-hint`}>{hint}</FieldHint> : null}
      {error ? (
        <FieldHint id={`${id}-err`} tone="error">
          {error}
        </FieldHint>
      ) : null}
    </div>
  );
}

/** A text input with a fixed prefix or suffix ("₹", "%"). Takes the props of <input>. */
export function AffixInput({
  prefix,
  suffix,
  className,
  ...rest
}: InputHTMLAttributes<HTMLInputElement> & { prefix?: string; suffix?: string }) {
  const affix =
    "inline-flex h-11 shrink-0 items-center border border-control bg-sunken px-3 text-body-sm text-ink-2";
  return (
    <div className="flex min-w-0">
      {prefix ? (
        <span aria-hidden="true" className={cn(affix, "rounded-l-sm border-r-0")}>
          {prefix}
        </span>
      ) : null}
      <input
        {...rest}
        className={cn(
          inputClass,
          "num min-w-0",
          prefix && "rounded-l-none",
          suffix && "rounded-r-none",
          className,
        )}
      />
      {suffix ? (
        <span aria-hidden="true" className={cn(affix, "rounded-r-sm border-l-0")}>
          {suffix}
        </span>
      ) : null}
    </div>
  );
}

/**
 * Choices as cards with a title and a line of explanation. A real radio group (arrow keys move between the
 * options); the whole card is the label.
 */
export function RadioCards<T extends string>({
  name,
  legend,
  value,
  onChange,
  options,
  disabled,
  hint,
  error,
  cols = 3,
}: {
  name: string;
  legend: string;
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string; desc?: string; disabled?: boolean; icon?: ReactNode }[];
  disabled?: boolean;
  hint?: ReactNode;
  error?: string;
  cols?: 2 | 3 | 4;
}) {
  const described = [hint ? `${name}-hint` : null, error ? `${name}-err` : null]
    .filter(Boolean)
    .join(" ");
  return (
    <fieldset className="min-w-0" aria-describedby={described || undefined} disabled={disabled}>
      <legend className="mb-1.5 text-body-sm font-medium text-ink">{legend}</legend>
      <div
        className={cn(
          "grid gap-2",
          cols === 2 && "sm:grid-cols-2",
          cols === 3 && "sm:grid-cols-3",
          cols === 4 && "sm:grid-cols-2 2xl:grid-cols-4",
        )}
      >
        {options.map((o) => {
          const on = value === o.value;
          const off = disabled || o.disabled;
          return (
            <label
              key={o.value}
              className={cn(
                "relative flex min-h-11 min-w-0 gap-3 rounded-sm border px-3 py-2.5 transition-colors",
                "has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-navy",
                on
                  ? "border-navy bg-navy-subtle/60 ring-1 ring-navy ring-inset"
                  : "border-control bg-surface",
                off ? "cursor-not-allowed opacity-60" : !on && "cursor-pointer hover:border-ink",
              )}
            >
              <input
                type="radio"
                name={name}
                value={o.value}
                checked={on}
                disabled={off}
                onChange={() => onChange(o.value)}
                className="mt-0.5 size-4 shrink-0 accent-navy focus-visible:outline-none"
              />
              <span className="min-w-0">
                <span className="flex items-center gap-1.5 text-body-sm font-medium text-ink">
                  {o.icon}
                  {o.label}
                </span>
                {o.desc ? (
                  <span className="mt-0.5 block text-caption text-ink-3">{o.desc}</span>
                ) : null}
              </span>
            </label>
          );
        })}
      </div>
      {hint ? <FieldHint id={`${name}-hint`}>{hint}</FieldHint> : null}
      {error ? (
        <FieldHint id={`${name}-err`} tone="error">
          {error}
        </FieldHint>
      ) : null}
    </fieldset>
  );
}

/** A titled block of a long form: heading on the left from lg, fields on the right. */
export function FormSection({
  title,
  desc,
  children,
  id,
}: {
  title: string;
  desc?: ReactNode;
  children: ReactNode;
  id?: string;
}) {
  return (
    <section
      aria-labelledby={id ? `${id}-t` : undefined}
      className="grid min-w-0 gap-4 border-b border-line px-4 py-5 last:border-b-0 md:px-5 lg:grid-cols-[minmax(0,16rem)_minmax(0,1fr)] lg:gap-8"
    >
      <div className="min-w-0">
        <h2 id={id ? `${id}-t` : undefined} className="text-body font-semibold text-ink">
          {title}
        </h2>
        {desc ? <p className="mt-1 text-body-sm text-ink-2">{desc}</p> : null}
      </div>
      <div className="flex min-w-0 flex-col gap-4">{children}</div>
    </section>
  );
}

export const selectClass = cn(inputClass, "pr-8");

/** The error summary at the top of a form after a failed save; focused so screen readers hear it. */
export function FormError({ text, id }: { text?: string; id: string }) {
  if (!text) return null;
  return (
    <p
      id={id}
      role="alert"
      tabIndex={-1}
      className="mx-4 mt-4 rounded-sm bg-danger-subtle px-3 py-2 text-body-sm text-danger md:mx-5"
    >
      {text}
    </p>
  );
}
