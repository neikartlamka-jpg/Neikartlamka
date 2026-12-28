/**
 * Where something is in its life: Placed → Accepted → Packed → Out for delivery → Delivered. Server and client
 * safe. Across on wide screens, down on phones (so it never overflows). Each step says its state in words
 * for screen readers, not only by colour.
 *
 *   <StatusTimeline steps={[
 *     { label: "Placed", state: "done", at: "2026-12-24T10:02:00Z" },
 *     { label: "Packed", state: "current", note: "Shop is packing" },
 *     { label: "Delivered", state: "upcoming" },
 *   ]} />
 */
import { ta } from "@toumun/i18n/admin";
import { Check, X } from "@phosphor-icons/react/ssr";
import { cn } from "@toumun/ui-web";
import { dateTime } from "@/lib/format";

export interface TimelineStep {
  label: string;
  state: "done" | "current" | "upcoming" | "failed";
  /** ISO time it happened. */
  at?: string | null;
  note?: string;
}

const SR = {
  done: "admin.timeline.done",
  current: "admin.timeline.current",
  upcoming: "admin.timeline.upcoming",
  failed: "admin.timeline.failed",
} as const;

export function StatusTimeline({ steps, label }: { steps: TimelineStep[]; label?: string }) {
  return (
    <ol
      aria-label={label ?? ta("admin.timeline.label")}
      className="flex flex-col md:flex-row md:items-start"
    >
      {steps.map((s, i) => {
        const last = i === steps.length - 1;
        const next = steps[i + 1];
        const lineDone = s.state === "done" && next && next.state !== "upcoming";
        return (
          <li
            key={`${s.label}-${i}`}
            aria-current={s.state === "current" ? "step" : undefined}
            className="relative flex min-w-0 gap-3 pb-5 last:pb-0 md:flex-1 md:flex-col md:gap-2 md:pr-3 md:pb-0"
          >
            {!last ? (
              <span
                aria-hidden="true"
                className={cn(
                  "absolute top-6 bottom-0 left-[11px] w-0.5 md:top-[11px] md:right-0 md:bottom-auto md:left-7 md:h-0.5 md:w-auto",
                  lineDone ? "bg-navy" : "bg-line",
                )}
              />
            ) : null}
            <span
              aria-hidden="true"
              className={cn(
                "relative z-[1] inline-flex size-6 shrink-0 items-center justify-center rounded-full ring-4 ring-surface",
                s.state === "done" && "bg-navy text-white",
                s.state === "current" && "border-2 border-navy bg-surface",
                s.state === "upcoming" && "border-2 border-line bg-surface",
                s.state === "failed" && "bg-danger text-white",
              )}
            >
              {s.state === "done" ? <Check size={12} weight="bold" /> : null}
              {s.state === "failed" ? <X size={12} weight="bold" /> : null}
              {s.state === "current" ? <span className="size-2 rounded-full bg-navy" /> : null}
            </span>
            <div className="min-w-0 md:pr-2">
              <p
                className={cn(
                  "text-body-sm break-words",
                  s.state === "upcoming" ? "text-ink-3" : "font-medium text-ink",
                  s.state === "failed" && "text-danger",
                )}
              >
                {s.label}
                <span className="sr-only">, {ta(SR[s.state])}</span>
              </p>
              {s.at ? <p className="num text-caption text-ink-3">{dateTime(s.at)}</p> : null}
              {s.note ? <p className="text-caption break-words text-ink-2">{s.note}</p> : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
