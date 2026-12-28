"use client";

import type { ReactNode } from "react";
import { cn } from "@toumun/ui-web";

/**
 * Small pieces shared by the Notifications page (Marketing & website → Notifications): an on/off switch with a
 * 44 px touch target, and a readiness dot. Channel names: notifications-copy.ts (server-safe).
 */

export { channelName, type ChannelKey } from "./notifications-copy";

/** The bare switch control (role="switch", 44 px hit area). Name it with a <label htmlFor> or aria-label. */
export function SwitchButton({
  id,
  checked,
  onChange,
  disabled,
  describedBy,
  label,
}: {
  id: string;
  checked: boolean;
  onChange: (on: boolean) => void;
  disabled?: boolean;
  describedBy?: string;
  /** Only when no <label> points at it. */
  label?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      id={id}
      aria-checked={checked}
      aria-label={label}
      aria-describedby={describedBy}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="group relative -my-2.5 inline-flex h-11 w-12 shrink-0 cursor-pointer items-center justify-center rounded-full disabled:cursor-not-allowed"
    >
      <span
        aria-hidden
        className={cn(
          "relative h-6 w-10 rounded-full transition-colors duration-150",
          // Disabled: the knob keeps its place (on/off), the track takes the disabled colour.
          checked ? "bg-navy" : "bg-control",
          "group-disabled:bg-disabled",
        )}
      >
        <span
          className={cn(
            "shadow-sm absolute top-0.5 left-0.5 size-5 rounded-full bg-white transition-transform duration-150 motion-reduce:transition-none",
            checked && "translate-x-4",
          )}
        />
      </span>
    </button>
  );
}

/** A switch with its label and an optional hint beside it. */
export function Switch({
  checked,
  onChange,
  label,
  hint,
  disabled,
  id,
}: {
  checked: boolean;
  onChange: (on: boolean) => void;
  label: ReactNode;
  hint?: ReactNode;
  disabled?: boolean;
  id: string;
}) {
  return (
    <div className="flex items-start gap-3">
      <SwitchButton
        id={id}
        checked={checked}
        disabled={disabled}
        onChange={onChange}
        describedBy={hint ? `${id}-hint` : undefined}
      />
      <span className="min-w-0">
        <label htmlFor={id} className="block cursor-pointer text-body-sm font-medium text-ink">
          {label}
        </label>
        {hint ? (
          <span id={`${id}-hint`} className="block text-caption text-ink-3">
            {hint}
          </span>
        ) : null}
      </span>
    </div>
  );
}

/** A quiet status word with a dot, for "Connected" / "Not set up" next to a provider. */
export function Readiness({ ok, children }: { ok: boolean; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-caption text-ink-2">
      <span aria-hidden className={cn("size-2 rounded-full", ok ? "bg-success" : "bg-warning")} />
      {children}
    </span>
  );
}
