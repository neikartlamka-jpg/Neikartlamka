import type { ReactNode } from "react";
import { cn } from "./cn";

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden="true" className={cn("rounded-sm bg-sunken motion-safe:animate-[tb-pulse_1.2s_ease-in-out_infinite]", className)} />;
}

/** Calm empty state: one line of what happened, one line of what to do, one action. */
export function EmptyState({ title, body, action, className }: { title: string; body?: string; action?: ReactNode; className?: string }) {
  return (
    <div className={cn("flex flex-col items-center gap-2 px-6 py-16 text-center", className)}>
      <svg aria-hidden="true" viewBox="0 0 48 48" className="mb-2 size-12 text-line">
        <path d="M24 4 44 24 24 44 4 24Z M24 14 34 24 24 34 14 24Z" fill="none" stroke="currentColor" strokeWidth="2" />
      </svg>
      <p className="text-h3 font-semibold text-ink">{title}</p>
      {body ? <p className="max-w-sm text-body-sm text-ink-2">{body}</p> : null}
      {action ? <div className="mt-3">{action}</div> : null}
    </div>
  );
}

export function SectionHeading({ title, action, id }: { title: string; action?: ReactNode; id?: string }) {
  return (
    <div className="mb-4 flex items-center justify-between gap-4 md:mb-5">
      <h2 id={id} className="text-h2 font-semibold text-ink">
        {title}
      </h2>
      {action}
    </div>
  );
}
