"use client";

/**
 * The countdown on a grievance or dispute: which deadline is running (acknowledge / resolve) and how long is left,
 * or how late it is. Ticks every minute without a reload. Words + a dot, never colour alone.
 *
 *   <SlaChip clock="ack" dueAt={t.acknowledgeBy} minutesLeft={t.minutesLeft} />
 */
import { ta } from "@toumun/i18n/admin";
import { useEffect, useState } from "react";
import { Chip } from "./ui";

/** "45 min", "5 h", "3 days". */
export function span(minutes: number): string {
  const m = Math.abs(minutes);
  if (m < 60) return ta("admin.care.span.min", { count: Math.max(1, m) });
  if (m < 48 * 60) return ta("admin.care.span.hours", { count: Math.floor(m / 60) });
  return ta("admin.care.span.days", { count: Math.floor(m / 1440) });
}

export function SlaChip({
  clock,
  dueAt,
  minutesLeft,
  className,
}: {
  clock: "ack" | "resolve" | null;
  dueAt: string | null;
  minutesLeft: number | null;
  className?: string;
}) {
  // The server's figure first (no hydration mismatch), then a clock that ticks each minute. `left` is worked out
  // from the props on every render, so a refresh after "Acknowledge" switches deadlines straight away.
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    if (!dueAt || !clock) return;
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, [dueAt, clock]);
  const left = now !== null && dueAt ? Math.floor((new Date(dueAt).getTime() - now) / 60_000) : minutesLeft;
  if (!clock || left === null) return null;
  const late = left < 0;
  // Acknowledgement: worry in the last 12 hours. Resolution: in the last 3 days.
  const soon = !late && left < (clock === "ack" ? 12 * 60 : 3 * 1440);
  const text = late
    ? ta(clock === "ack" ? "admin.care.sla.ackLate" : "admin.care.sla.resolveLate", { span: span(left) })
    : ta(clock === "ack" ? "admin.care.sla.ackIn" : "admin.care.sla.resolveIn", { span: span(left) });
  return (
    <Chip tone={late ? "danger" : soon ? "warning" : "info"} className={className}>
      {text}
    </Chip>
  );
}
