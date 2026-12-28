"use client";

import { ta } from "@toumun/i18n/admin";
import type { ReactNode } from "react";
import { cn } from "@toumun/ui-web";

/**
 * An on/off switch (role="switch"). With `label` it renders the label next to it; without, pass `aria-label`.
 * The hit area is 44 px tall even though the track is smaller.
 *
 *   <Switch checked={on} onChange={setOn} label="Show on the site" hint="Customers see it at once." />
 */
export function Switch({
  checked,
  onChange,
  label,
  hint,
  id,
  disabled,
  "aria-label": ariaLabel,
  "aria-describedby": describedBy,
  showState = false,
  className,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label?: ReactNode;
  hint?: ReactNode;
  id?: string;
  disabled?: boolean;
  "aria-label"?: string;
  "aria-describedby"?: string;
  /** Show "On" / "Off" next to the track (for switches without a visible label). */
  showState?: boolean;
  className?: string;
}) {
  const hintId = hint && id ? `${id}-hint` : undefined;
  const button = (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label ? undefined : ariaLabel}
      aria-describedby={[describedBy, hintId].filter(Boolean).join(" ") || undefined}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors duration-150 before:absolute before:-inset-2 before:content-[''] disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none",
        checked ? "bg-navy" : "bg-control",
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "inline-block size-5 rounded-full bg-white shadow-e1 transition-transform duration-150 motion-reduce:transition-none",
          checked ? "translate-x-6" : "translate-x-1",
        )}
      />
    </button>
  );
  if (!label)
    return (
      <span className={cn("inline-flex min-h-11 items-center gap-2", className)}>
        {button}
        {showState ? (
          <span aria-hidden="true" className="w-7 text-body-sm text-ink-2">
            {checked ? ta("admin.website.on") : ta("admin.website.off")}
          </span>
        ) : null}
      </span>
    );
  return (
    <div className={cn("flex items-start gap-3", className)}>
      <span className="flex min-h-11 items-center">{button}</span>
      <div className="min-w-0 pt-2.5">
        {/* Clicking the words flips the switch too. */}
        <label htmlFor={id} className="block cursor-pointer text-body-sm font-medium text-ink">
          {label}
        </label>
        {hint ? (
          <p id={hintId} className="mt-0.5 text-caption text-ink-3">
            {hint}
          </p>
        ) : null}
      </div>
    </div>
  );
}
