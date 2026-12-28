import { Check } from "@phosphor-icons/react/ssr";
import { TIMELINE_STEPS, timelineStep, type OrderStatus, type TimelineStep } from "@toumun/domain";
import type { MessageKey } from "@toumun/i18n";
import { cn } from "@toumun/ui-web";
import { getT } from "@/lib/prefs";

const STEP: Record<TimelineStep, { label: MessageKey; note: MessageKey }> = {
  placed: { label: "web.order.step.placed", note: "web.order.step.placedNote" },
  accepted: { label: "web.order.step.accepted", note: "web.order.step.acceptedNote" },
  packed: { label: "web.order.step.packed", note: "web.order.step.packedNote" },
  on_the_way: { label: "web.order.step.onTheWay", note: "web.order.step.onTheWayNote" },
  delivered: { label: "web.order.step.delivered", note: "web.order.step.deliveredNote" },
};

const timeFmt = new Intl.DateTimeFormat("en-IN", {
  weekday: "short",
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "Asia/Kolkata",
});

/**
 * Vertical timeline: done steps are filled navy with the time they happened,
 * the current step is ringed, later steps are quiet. A server component (order and tracking pages).
 */
export async function OrderProgress({
  step,
  events = [],
}: {
  step: TimelineStep;
  events?: { status: OrderStatus; at: string }[];
}) {
  const t = await getT();
  const at = TIMELINE_STEPS.indexOf(step);
  const whenOf = (s: TimelineStep) => {
    const hit = events.find((e) => timelineStep(e.status) === s && e.status !== "payment_pending");
    return hit ? timeFmt.format(new Date(hit.at)) : null;
  };
  return (
    <ol aria-label={t("web.order.progress")} className="flex flex-col">
      {TIMELINE_STEPS.map((s, i) => {
        const done = i < at || (i === at && s === "delivered");
        const current = i === at && s !== "delivered";
        const last = i === TIMELINE_STEPS.length - 1;
        const when = done || current ? whenOf(s) : null;
        return (
          <li
            key={s}
            aria-current={current ? "step" : undefined}
            className="relative flex gap-3.5 pb-5 last:pb-0"
          >
            {!last ? (
              <span
                aria-hidden="true"
                className={cn(
                  "absolute top-7 bottom-0 left-3.5 w-0.5 -translate-x-1/2",
                  i < at ? "bg-navy" : "bg-line",
                )}
              />
            ) : null}
            <span
              className={cn(
                "relative z-10 inline-flex size-7 shrink-0 items-center justify-center rounded-full border-2",
                done
                  ? "border-navy bg-navy text-white"
                  : current
                    ? "border-navy bg-surface ring-4 ring-navy-subtle"
                    : "border-line bg-surface",
              )}
            >
              {done ? (
                <Check size={14} weight="bold" aria-hidden />
              ) : current ? (
                <span className="size-2.5 rounded-full bg-navy" />
              ) : null}
            </span>
            <div className="min-w-0 pt-0.5">
              <p
                className={cn(
                  "text-body-sm font-semibold",
                  done || current ? "text-ink" : "text-ink-3",
                )}
              >
                {t(STEP[s].label)}
                <span className="sr-only">
                  {t(done ? "web.order.stepDone" : current ? "web.order.stepNow" : "web.order.stepLater")}
                </span>
              </p>
              {when ? <p className="text-caption text-ink-3 tabular-nums">{when}</p> : null}
              {current ? <p className="mt-0.5 text-caption text-ink-2">{t(STEP[s].note)}</p> : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
